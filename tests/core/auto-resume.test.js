import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import { SettingsStore, normalizeSettings } from '../../src/core/settings.js';
import { portableSettings } from '../../src/shared/auto-resume.js';
import { AutoResume } from '../../src/core/auto-resume.js';
import { resumeAllowed, resumeIdentity, withResumeClient } from '../../src/core/resume-rpc.js';
import { readAccount } from '../../src/core/rpc.js';
import { digest, parseUsageEvent, parserState } from '../../src/core/usage-parser.js';
import { fileURLToPath } from 'node:url';
import { Monitor } from '../../src/main/monitor.js';

const instance = { id: 'a'.repeat(20), processes: [] };
const target = { homeId: instance.id, scope: 'b'.repeat(64), threadId: randomUUID() };
const settings = normalizeSettings({ autoResumeEnabled: true, autoResumeSince: 1000, autoResumeMessage: '接着做' });

// 只提供当前事件的原始定位信息，不向设置写入任何实例、账号或对话选择。
function failure(turn, extra = {}) {
  return { home: instance.id, source: '主任务', thread: target.threadId, turn, status: 'error', time: 2000, usageLimited: true, ...extra };
}
const reading = {
  account: { type: 'chatgpt' }, userId: 'user',
  quota: { accountId: 'account', ordinaryUsageAllowed: true, rateLimits: { primary: { windowDurationMins: 300, usedPercent: 2 } } },
};
const identity = resumeIdentity(reading);

// 全部用例无界面。仅在临时目录中检查持久记录，不读写任何用户账号或真实消息。
async function temp(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-resume-'));
  t.after(() => fs.rm(directory, { force: true, recursive: true }));
  return directory;
}

// 可控的原对话模拟端，独立调整额度、输入和回执状态。
async function fixture(t, overrides = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = await temp(t), sent = [];
  const config = { ...settings, ...overrides };
  const state = { scope: target.scope, turn: { id: randomUUID(), completedAt: 2 }, clientId: randomUUID(), idle: true };
  const client = {
    // 模拟最终额度复核。
    account: async () => ({ identity, ready: true }),
    // 模拟仅查询当前会话，不执行恢复。
    inspect: async () => structuredClone(state),
    // 只对比首条消息编号，不在夹具中保留正文。
    firstClientId: async () => state.clientId,
    // 模拟没有其他待发消息。
    empty: async () => true,
    // 记录合成消息，不调用任何外部服务。
    enqueue: async (...args) => sent.push(args),
  };
  // 新监控器共享落盘记录，覆盖重启和多次调度。
  function create() {
    const service = new AutoResume(root, async (home, work) => {
      assert.equal(home, instance.id);
      return work(client);
    }, () => {});
    service.configure(config, [instance]);
    service.track([failure(state.turn.id)]);
    t.after(() => service.configure(null, []));
    return service;
  }
  const service = create();
  // 前进模拟时钟并等待已经启动的文件操作，避免依赖实际睡眠时长。
  async function tick(ms = 30000, owner = service) {
    t.mock.timers.tick(ms);
    const end = Date.now() + 3000;
    while ([...owner.jobs.values()].some(job => job.checking)) {
      assert.ok(Date.now() < end);
      await setImmediate();
    }
  }
  return { service, client, state, sent, tick, create };
}


// 默认无需配置目标，启用时间由存储器填写。备份、升级和导入都不扩大授权。
test('自动续接默认关闭，只打开开关即可生效，保存高级设置保持启用时间', async t => {
  const store = new SettingsStore(await temp(t));
  const initial = await store.load();
  assert.equal(initial.autoResumeEnabled, false);
  assert.equal(initial.autoResumeSince, 0);
  assert.equal(initial.autoResumeLimit, 1);
  assert.equal(initial.autoResumeDelay, 30);
  assert.equal(initial.autoResumeMessage, '继续');
  const start = Date.now();
  const active = await store.save({ autoResumeEnabled: true });
  assert.equal(active.autoResumeEnabled, true);
  assert.equal('autoResumeTargets' in active, false);
  assert.ok(active.autoResumeSince >= start);
  assert.equal((await store.save({ ...active, autoResumeLimit: 3 })).autoResumeSince, active.autoResumeSince);
  assert.equal((await store.load()).autoResumeLimit, 3);
  assert.equal(portableSettings(active).autoResumeSince, 0);
  assert.equal(portableSettings(active).autoResumeEnabled, false);
  assert.equal(portableSettings(settings).autoResumeMessage, '继续');
  assert.equal(normalizeSettings({ ...active, autoResumeTargets: [target] }).autoResumeEnabled, false);
  for (const n of [0, 1.5, 11, NaN, '2']) assert.equal(normalizeSettings({ autoResumeLimit: n }).autoResumeLimit, 1);
  for (const message of [' ', 'x\n', '\u202ehello', 'a'.repeat(121)])
    assert.equal(normalizeSettings({ ...settings, autoResumeMessage: message }).autoResumeEnabled, false);
  assert.equal((await store.save({ ...active, autoResumeEnabled: false })).autoResumeSince, 0);
});

// 模拟两版 CLI 实际生成的带错误终态，不能将携带限额错误的完成事件当成成功。
test('限额标记来自结构化错误，忽略纯文本、其他异常及主动取消', () => {
  const state = parserState();
  const turn = randomUUID();
  const parse = (type, error) => parseUsageEvent({ type: 'event_msg', timestamp: new Date().toISOString(),
    payload: { type, turn_id: turn, error } }, state, instance.id).task;
  const limited = parse('task_complete', { codex_error_info: 'usage_limit_exceeded' });
  assert.equal(limited.status, 'error');
  assert.equal(limited.usageLimited, true);
  assert.equal(parse('task_complete', null).status, 'complete');
  assert.equal(parse('task_complete', { message: 'usage_limit_exceeded' }).usageLimited, undefined);
  assert.equal(parse('task_failed', { codex_error_info: 'rate_limit_exceeded' }).usageLimited, undefined);
  assert.equal(parse('turn_aborted', { codex_error_info: 'usage_limit_exceeded' }).usageLimited, undefined);
});

// 不能用重置倒计时、百分比、错误的额度桶或残缺窗口推断恢复。
test('只有同一已登录账号、明确允许且有效的套餐额度可以续接', () => {
  assert.equal(resumeAllowed(reading.quota), true);
  assert.equal(resumeIdentity({ ...reading, userId: null }), null);
  assert.equal(resumeIdentity({ ...reading, account: { type: 'apiKey' } }), null);
  for (const patch of [{ ordinaryUsageAllowed: null }, { ordinaryUsageAllowed: false }, { rateLimits: {} }, { rateLimitsByLimitId: {} },
    ...[{ spendControlReached: true }, { rateLimitReachedType: 'weekly' }, { secondary: { usedPercent: 100 } },
      { secondary: { usedPercent: 100, windowDurationMins: 10080 } }, { limitId: 'review' }].map(delta =>
      ({ rateLimits: { ...reading.quota.rateLimits, ...delta } }))])
    assert.equal(resumeAllowed({ ...reading.quota, ...patch }), false);
});

// 模拟真正的限额恢复和连续刷新，第一次倒计时到期前不允许提前发送。
test('同一次失败只发一次，重启与连续刷新不会重发，用户的新轮次重置上限', async t => {
  const { service, sent, tick, state, create } = await fixture(t);
  await service.observe(instance, { ...reading, quota: { ...reading.quota, ordinaryUsageAllowed: false } });
  assert.equal(service.snapshot().status, 'waiting');
  await tick();
  assert.deepEqual(sent, []);
  await service.observe(instance, reading);
  await tick(29999);
  await service.observe(instance, reading);
  assert.deepEqual(sent, []);
  await tick(1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], target.threadId);
  assert.equal(sent[0][2], '接着做');
  const next = create();
  await next.observe(instance, reading);
  await tick(30000, next);
  assert.equal(sent.length, 1);
  state.previous = state.turn.id;
  state.turn.id = randomUUID();
  state.clientId = sent[0][1];
  next.track([failure(state.turn.id)]);
  await next.observe(instance, reading);
  assert.equal(next.snapshot().status, 'limit');
  state.previous = state.turn.id;
  state.turn.id = randomUUID();
  state.clientId = randomUUID();
  next.track([failure(state.turn.id)]);
  await next.observe(instance, reading);
  await tick(30000, next);
  assert.equal(sent.length, 2);
});

// 值为三表示三次独立中断。第四次仍在同一自动链则停止。
test('连续上限跨重启按相邻失败轮次及首条消息编号计算', async t => {
  const { sent, state, tick, create } = await fixture(t, { autoResumeLimit: 3, autoResumeDelay: 5 });
  for (let i = 1; i <= 4; i++) {
    const next = create();
    await next.observe(instance, reading);
    await tick(5000, next);
    assert.equal(sent.length, Math.min(i, 3));
    state.previous = state.turn.id;
    state.turn.id = randomUUID();
    state.clientId = sent.at(-1)[1];
  }
});

// 覆盖倒计时中途的状态变化，用户正在执行的任务没有中断入口。
test('用户接手、队列已有输入、额度撤回、停用和切换账号时都不发', async t => {
  const { service, client, state, sent, tick } = await fixture(t);
  const original = { ...client };
  for (const change of [
    () => { state.turn.id = randomUUID(); },
    () => { client.empty = async () => false; },
    () => { client.inspect = async () => ({}); },
    () => { client.account = async () => ({ identity, ready: false }); },
    () => { service.configure(null, []); },
    () => { service.configure(settings, []); },
    () => { client.account = async () => ({ identity: 'other', ready: true }); },
  ]) {
    service.configure(null, []);
    service.configure(settings, [instance]);
    Object.assign(client, original);
    state.turn.id = randomUUID();
    service.track([failure(state.turn.id)]);
    await service.observe(instance, reading);
    assert.equal(service.snapshot().status, 'delay');
    change();
    await tick();
    assert.equal(sent.length, 0);
  }
});

// 人为把一次状态变化放在落盘与提交之间，检查最后一次复核。
test('启动前已有的失败、复核期间新增的输入和撤销授权都不会触发发送', async t => {
  const { service, state, sent, client, tick } = await fixture(t);
  service.configure(null, []);
  service.configure(settings, [instance]);
  for (const patch of [{ time: 1000 }, { usageLimited: false }, { source: '子代理' }, { home: 'unknown' }, { turn: 'unknown' }])
    service.track([failure(state.turn.id, patch)]);
  assert.equal(service.jobs.size, 0);
  service.track([failure(state.turn.id)]);
  state.turn.completedAt = 0;
  await service.observe(instance, reading);
  assert.equal(service.snapshot().status, 'skipped');
  service.track([failure(state.turn.id)]);
  state.turn.completedAt = 2;
  await service.observe(instance, reading);
  let n = 0;
  // 第二次复核看到手动任务，不能沿用刚写入的预留。
  client.inspect = async () => ++n === 1 ? state : {};
  await tick();
  assert.equal(n, 2);
  assert.equal(sent.length, 0);
  state.turn.id = randomUUID();
  service.track([failure(state.turn.id)]);
  client.inspect = async () => state;
  await service.observe(instance, reading);
  // 最后一次读队列时关闭功能，不能再调入队。
  client.empty = async () => { service.configure(null, []); return true; };
  await tick();
  assert.equal(sent.length, 0);
});

// 回执丢失也必须视为已尝试，不能重启后再次入队。
test('回执不明只核对不重发，多个调度器共享独占记录', async t => {
  const { service, sent, client, tick, create } = await fixture(t);
  const second = create();
  client.enqueue = async (...args) => { sent.push(args); throw Error('没有回执'); };
  await Promise.all([service.observe(instance, reading), second.observe(instance, reading)]);
  await tick();
  await tick(0, second);
  assert.equal(sent.length, 1);
  const third = create();
  await third.observe(instance, reading);
  await tick(30000, third);
  assert.equal(sent.length, 1);
  assert.equal(third.snapshot().status, 'attempted');
});


// 同实例可自动跟踪多个不同的中断，手动接手只撤销对应对话的倒计时。
test('不需要选择对话，两个任务触限后只给未手动接手的对话发送', async t => {
  const { service, sent, tick, state, client } = await fixture(t);
  const other = failure(randomUUID(), { thread: randomUUID() });
  client.inspect = async row => row.threadId === target.threadId ? state :
    { ...state, turn: { ...state.turn, id: other.turn }, scope: 'c'.repeat(64) };
  service.track([other, other]);
  assert.equal(service.jobs.size, 2);
  await service.observe({ id: 'd'.repeat(20) }, reading);
  assert.equal(service.snapshot().status, 'waiting');
  await service.observe(instance, reading);
  assert.equal(service.snapshot().status, 'delay');
  service.track([], [{ ...failure(randomUUID()), status: undefined, start: true, time: 3000 }]);
  await tick();
  assert.deepEqual(sent.map(args => args[0]), [other.thread]);
});

// 本地快照不含文案，重启后只加载同一次启用时的待办，关闭再打开不补发旧中断。
test('等待期间重启可接着监测，旧授权、移除的实例或篡改的轮次不会恢复', async t => {
  const { service, sent, tick, state, create } = await fixture(t);
  await service.observe(instance, { ...reading, quota: { ...reading.quota, ordinaryUsageAllowed: false } });
  const records = JSON.parse(JSON.stringify(service.pending()));
  assert.ok(!JSON.stringify(records).includes('接着做'));
  service.stop();
  const next = create();
  next.configure(null, []);
  next.configure({ ...settings, autoResumeSince: 3000 }, [instance]);
  next.restore(records);
  assert.equal(next.jobs.size, 0);
  next.configure(settings, []);
  next.restore(records);
  assert.equal(next.jobs.size, 0);
  next.configure(settings, [instance]);
  next.restore([{ ...records[0], turnId: 'bad' }]);
  assert.equal(next.jobs.size, 0);
  next.restore(records);
  assert.equal(next.pending()[0].turnId, state.turn.id);
  await next.observe(instance, reading);
  await tick(30000, next);
  assert.equal(sent.length, 1);
  assert.equal(next.pending().length, 0);
});

// 用户占用队列后即使随后清空也不补发。切往其他账号再切回，原授权保持暂停。
test('队列占用记为跳过，切换账号后暂停旧授权', async t => {
  const { service, client, sent, state, tick } = await fixture(t);
  client.empty = async () => false;
  await service.observe(instance, reading);
  client.empty = async () => true;
  await service.observe(instance, reading);
  assert.equal(service.snapshot().status, 'skipped');
  state.turn.id = randomUUID();
  service.track([failure(state.turn.id)]);
  await service.observe(instance, reading);
  await service.observe(instance, { ...reading, userId: 'changed' });
  await service.observe(instance, reading);
  await tick();
  assert.deepEqual(sent, []);
  assert.equal(service.snapshot().status, 'changed');
});

// 实际日志工作线程读取无账号夹具。即使关闭声音、开启免打扰，也必须自动获取原对话编号。
test('真实任务监听自动识别限额终态，重启保留待办，隐藏实例立即撤销', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-resume-'));
  const data = path.join(root, 'data');
  const monitor = new Monitor(data, { testMode: true });
  let restored;
  // 断言失败时也先关闭工作线程和 SQLite，避免 Windows 删目录失败后跳过清理。
  t.after(async () => {
    const active = restored ?? monitor;
    if (!active.stopped) await active.stop();
    await fs.rm(root, { force: true, recursive: true });
  });
  const home = path.join(root, 'test-home');
  const sessions = path.join(home, 'sessions');
  await fs.mkdir(sessions, { recursive: true });
  const store = new SettingsStore(data);
  await store.save({ manualHomes: [home], autoResumeEnabled: true, soundEnabled: false,
    quietStart: '00:00', quietEnd: '23:59' });
  await monitor.start();
  const turn = randomUUID(), thread = randomUUID();
  // 事件必须位于启用后、重启前，防止重放旧日志被误认为成功恢复快照。
  while (Date.now() <= monitor.taskStartedAt) await setImmediate();
  const emitted = new Date();
  const timestamp = emitted.toISOString();
  const payloads = [
    { type: 'session_meta', payload: { id: thread, source: 'vscode', creator_account_id: 'tester' } },
    { type: 'event_msg', payload: { type: 'task_started', turn_id: turn } },
    { type: 'event_msg', payload: { type: 'task_complete', turn_id: turn, error: {
      codex_error_info: 'usage_limit_exceeded', message: '这段错误原文不得保存' } } },
  ];
  // 首扫还会按文件修改时间跳过旧日志。先对齐事件与文件时间，再一次移入监听目录。
  const staged = path.join(root, 'synthetic.tmp');
  await fs.writeFile(staged,
    payloads.map(event => JSON.stringify({ timestamp, ...event })).join('\n') + '\n');
  await fs.utimes(staged, emitted, emitted);
  await fs.rename(staged, path.join(sessions, 'synthetic.jsonl'));
  monitor.reconcileTaskLogs();
  const deadline = Date.now() + 7000;
  while (!monitor.autoResume.jobs.size) {
    assert.ok(Date.now() < deadline, '任务监听未在 7 秒内识别限额终态');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const [candidate] = monitor.autoResume.pending();
  assert.equal(candidate.threadId, thread);
  assert.equal(candidate.turnId, turn);
  assert.equal(candidate.account, digest('tester'));
  assert.equal(monitor.resumeSessions.live, 0);
  await monitor.stop();
  const snapshot = await fs.readFile(path.join(data, 'snapshots.json'), 'utf8');
  assert.ok(!snapshot.includes('错误原文'));
  assert.equal(JSON.parse(snapshot).waitingResumes[0].turnId, turn);
  restored = new Monitor(data, { testMode: true });
  await restored.start();
  assert.equal(restored.autoResume.pending()[0].turnId, turn);
  await restored.saveSettings({ ...restored.settings, hiddenHomes: [await fs.realpath(home)] });
  assert.equal(restored.autoResume.jobs.size, 0);
  await restored.stop();
});

// 从监控器保存开关到独立 stdio 会话实际入队，验证真实字段、登录绑定、会话隔离和停用。
test('监控器只给事件对应的主对话入队，普通额度查询无写权限，不载入也不中断任何轮次', async t => {
  const home = await temp(t);
  const file = path.join(home, 'resume-input.json');
  const server = fileURLToPath(new URL('../fixtures/resume-server.mjs', import.meta.url));
  const cli = { executable: process.execPath, prefixArgs: [server] };
  const local = { ...instance, home };
  const monitor = new Monitor(home, {
    testMode: true,
    accountReader: (directory, config) => readAccount(directory, { ...config, ...cli }),
  });
  t.after(() => monitor.stop());
  monitor.instances = [local];
  monitor.settings = await monitor.settingsStore.load();
  // 测试模式默认禁止真实 CLI。为该监控器显式注入无界面替身。
  await assert.rejects(monitor.resumeClient(local.id, () => {}));
  monitor.resumeClient = (homeId, work) => {
    assert.equal(homeId, local.id);
    return withResumeClient(local, { ...cli, sessions: monitor.resumeSessions }, work);
  };
  const row = { id: target.threadId, name: '临时任务', modelProvider: 'openai', source: 'vscode',
    status: { type: 'notLoaded' }, cwd: '/synthetic/test', preview: '首条输入不能传到管理页' };
  const turn = { id: randomUUID(), status: 'failed', completedAt: Math.ceil(Date.now() / 1000) + 2,
    error: { codexErrorInfo: 'usageLimitExceeded' } };
  const fake = { ...reading, row, turn };
  await fs.writeFile(file, JSON.stringify(fake));
  await monitor.refreshOne(local);
  assert.equal(monitor.resumeSessions.live, 0);
  const config = await monitor.saveSettings({ autoResumeEnabled: true, autoResumeDelay: 1 });
  assert.ok(config.autoResumeSince > 0);
  assert.equal(monitor.readings.get(local.id).userId, undefined);
  await monitor.refreshOne(local);
  assert.equal(monitor.resumeSessions.live, 0);
  const event = failure(turn.id, { time: Date.now() + 1000 });
  // 普通 429、其他错误、中断、成功均不属于额度失败。
  for (const [status, code] of [['failed', 'rateLimitExceeded'], ['failed', 429], ['interrupted', 'usageLimitExceeded'],
    ['completed', null], ['inProgress', null]]) {
    await fs.writeFile(file, JSON.stringify({ ...fake, turn: { ...turn, status, error: { codexErrorInfo: code } } }));
    monitor.autoResume.track([event]);
    await monitor.autoResume.observe(local, fake);
    assert.equal(monitor.autoResume.snapshot().status, 'skipped');
  }
  await fs.writeFile(file, JSON.stringify(fake));
  monitor.receiveTaskEvents([event]);
  await monitor.refreshOne(local);
  const end = Date.now() + 7000;
  while (monitor.autoResume.snapshot().status !== 'queued') {
    assert.ok(Date.now() < end, JSON.stringify(monitor.autoResume.snapshot()));
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const calls = (await fs.readFile(path.join(home, 'resume-calls.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse);
  const handshakes = calls.filter(i => i.method === 'initialize');
  assert.deepEqual(handshakes.map(i => i.params.capabilities.experimentalApi), [false, true]);
  const writes = calls.filter(i => !['initialize', 'account/read', 'account/rateLimits/read', 'thread/list',
    'thread/turns/list', 'thread/items/list', 'thread/queue/list'].includes(i.method));
  assert.equal(writes.length, 1);
  assert.equal(writes[0].pid, handshakes[1].pid);
  assert.equal(writes[0].method, 'thread/queue/add');
  assert.equal(writes[0].params.threadId, row.id);
  assert.equal(writes[0].params.input[0].text, '继续');
  assert.ok(calls.filter(i => i.method === 'thread/list').every(i =>
    i.params.includedThreadIds.length === 1 && i.params.includedThreadIds[0] === row.id));
  monitor.autoResume.track([event]);
  await monitor.autoResume.observe(local, fake);
  assert.equal(monitor.autoResume.snapshot().status, 'attempted');
  await monitor.saveSettings({ ...config, autoResumeEnabled: false });
  assert.equal(monitor.autoResume.snapshot(), null);
  assert.equal(monitor.resumeSessions.entries.size, 0);
});
