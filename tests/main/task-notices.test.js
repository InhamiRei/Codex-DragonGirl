import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { normalizeSettings } from '../../src/core/settings.js';
import { Monitor } from '../../src/main/monitor.js';
import { completionBubble } from '../../src/shared/presentation.js';

// 生成真实 JSONL 结构，避免提醒监听依赖模拟的日志解析器。
function logLine(type, payload, timestamp = new Date().toISOString(), ordinal) {
  return JSON.stringify({ type, payload, timestamp, ordinal }) + '\n';
}

// 主任务和子代理使用同一种任务结果，子代理身份来自会话首行。
function finish(turn, timestamp) {
  return logLine('event_msg', { type: 'task_complete', turn_id: turn }, timestamp);
}

// 新旧日志共享计数字段，缓存始终包含在输入内。
function usage(input, output, cached) {
  return { input_tokens: input, output_tokens: output, cached_input_tokens: cached, total_tokens: input + output };
}

// 旧版 Codex 在本轮期间保存会话累计。
function legacyUsage(total, timestamp) {
  return logLine('event_msg', { type: 'token_count', info: { total_token_usage: total } }, timestamp);
}

// 采用 Codex 的日期目录布局，核对跨日路径使用的本地日期。
function todayFolder(home) {
  const date = new Date();
  return path.join(home, 'sessions', String(date.getFullYear()),
    String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'));
}

// 等待实际提醒到达，使用上限报错而不是依赖固定睡眠时间。
async function until(check, message) {
  const deadline = Date.now() + 7000;
  while (!check()) {
    assert.ok(Date.now() < deadline, message);
    await delay(25);
  }
}

// 升级旧版设置时保持账本的频率，独立验证提醒间隔和开关的默认值及范围。
test('提醒设置默认两秒和关闭子代理，并限制调整范围', () => {
  const legacy = normalizeSettings({ scanSeconds: 30 });
  assert.equal(legacy.scanSeconds, 30);
  assert.equal(legacy.taskCheckSeconds, 2);
  assert.equal(legacy.subagentNotifications, false);
  assert.equal(normalizeSettings({ taskCheckSeconds: 1 }).taskCheckSeconds, 2);
  assert.equal(normalizeSettings({ taskCheckSeconds: 99 }).taskCheckSeconds, 60);
  assert.equal(normalizeSettings({ subagentNotifications: true }).subagentNotifications, true);
});

test('工作动作按实例汇总，短任务不闪现，子代理、重放和迟到的旧轮次不改变当前状态', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-06-01T12:00:00Z') });
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  monitor.instances = [{ id: 'one' }, { id: 'two' }];
  monitor.settings = normalizeSettings({ timezone: 'UTC', quietStart: '11:00', quietEnd: '13:00' });
  const changes = [];
  monitor.on('working-changed', () => changes.push(monitor.workingHomes()));
  const start = { start: true, home: 'one', thread: 'chat', turn: 'a', time: Date.now(), source: '主任务' };
  const finish = ({ start, ...task }, status = 'complete') => ({ ...task, terminal: true, time: Date.now(), status });
  const second = { ...start, thread: 'second' }, other = { ...start, home: 'two' };
  const child = { ...start, source: '子代理' };
  monitor.receiveTaskEvents([finish(start)], [start, child, { ...start, home: 'unknown' }]);
  monitor.receiveTaskEvents([], [start]);
  assert.deepEqual(changes, []);
  t.mock.timers.tick(10);
  const next = { ...start, turn: 'b', time: Date.now() };
  monitor.receiveTaskEvents([], [next]);
  monitor.receiveTaskEvents([], [next, other, second]);
  t.mock.timers.tick(10);
  monitor.receiveTaskEvents([finish(child), finish(start)], [start]);
  monitor.receiveTaskEvents([finish(second, 'error')]);
  assert.deepEqual(changes, [['one'], ['one', 'two']]);
  monitor.receiveTaskEvents([finish(next, 'cancelled')]);
  assert.deepEqual(monitor.workingHomes(), ['two']);
  monitor.updateWorking(new Set(['one']));
  assert.deepEqual(changes, [['one'], ['one', 'two'], ['two'], []]);
});

test('正在追加的长任务续期，静默十分钟收起，迟到的续期不复活动作', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-06-01T12:00:00Z') });
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  monitor.instances = [{ id: 'one' }];
  monitor.settings = normalizeSettings();
  const start = { start: true, home: 'one', thread: 'chat', turn: 'a', time: Date.now(), source: '主任务' };
  const pulse = (turn) => monitor.receiveTaskEvents([], [], [], [{ ...start, turn, time: Date.now() }]);
  const changes = [];
  monitor.on('working-changed', () => changes.push(monitor.workPhase()));
  monitor.receiveTaskEvents([], [start]);
  t.mock.timers.tick(9 * 60000);
  pulse('a');
  t.mock.timers.tick(9 * 60000);
  pulse('old');
  assert.deepEqual(changes, ['thinking', 'typing']);
  t.mock.timers.tick(60000);
  pulse('a');
  monitor.receiveTaskEvents([], [start]);
  assert.deepEqual(changes, ['thinking', 'typing', '']);
});

test('按实例合并工作阶段，执行优先，推理防抖，旧版日志在开场后才敲键盘', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-06-01T12:00:00Z') });
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  monitor.settings = normalizeSettings();
  monitor.instances = [{ id: 'one' }, { id: 'two' }];
  const changes = [];
  monitor.on('working-changed', () => changes.push([monitor.workPhase('one'), monitor.workPhase('two'), monitor.workPhase()]));
  const start = { start: true, home: 'one', thread: 'chat', turn: 'a', time: Date.now(), source: '主任务' };
  const parallel = { ...start, thread: 'other' };
  const second = { ...start, home: 'two' };
  const signal = (task, phase, time = Date.now()) => monitor.receiveTaskEvents([], [], [],
    [{ home: task.home, thread: task.thread, turn: task.turn, phase, time }]);
  monitor.receiveTaskEvents([], [start, parallel, second]);
  signal(start, 'thinking');
  signal(parallel, 'thinking');
  t.mock.timers.tick(2499);
  assert.equal(monitor.workPhase(), 'thinking');
  t.mock.timers.tick(1);
  assert.equal(monitor.workPhase('one'), 'thinking');
  assert.equal(monitor.workPhase(), 'typing');
  signal(start, 'typing');
  t.mock.timers.tick(10);
  signal(start, 'thinking');
  signal(start, 'typing', Date.now() - 1);
  signal({ ...parallel, turn: 'old' }, 'typing');
  t.mock.timers.tick(689);
  assert.equal(monitor.workPhase('one'), 'typing');
  t.mock.timers.tick(1);
  assert.equal(monitor.workPhase('one'), 'thinking');
  monitor.receiveTaskEvents([{ ...second, terminal: true, status: 'cancelled', time: Date.now() }]);
  signal(second, 'typing');
  assert.deepEqual(changes, [
    ['thinking', 'thinking', 'thinking'], ['thinking', 'typing', 'typing'],
    ['typing', 'typing', 'typing'], ['thinking', 'typing', 'typing'], ['thinking', '', 'thinking'],
  ]);
  assert.equal(monitor.workPhase('unknown'), '');
});

test('只有同一实例最后一个已追踪主任务成功才庆祝，排队期间的新任务撤销旧庆祝', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-06-01T12:00:00Z') });
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  monitor.settings = normalizeSettings({ subagentNotifications: true });
  monitor.instances = [{ id: 'one' }];
  const notices = [];
  monitor.on('notice', notice => notices.push(notice));
  const task = id => ({ home: 'one', thread: id, turn: id, source: '主任务', time: Date.now() });
  const start = (...ids) => monitor.receiveTaskEvents([], ids.map(id => ({ ...task(id), start: true })));
  const finish = (id, status = 'complete') => ({ ...task(id), status, terminal: true });
  const drain = () => { for (let i = 0; i < 6; i++) t.mock.timers.tick(2000); };
  start('a', 'b');
  monitor.receiveTaskEvents([finish('a')]);
  monitor.receiveTaskEvents([finish('b')]);
  drain();
  assert.deepEqual(notices.splice(0).map(n => n.workComplete), [undefined, true]);
  start('c', 'd');
  const earlier = finish('c');
  t.mock.timers.tick(1);
  monitor.receiveTaskEvents([finish('d'), earlier]);
  drain();
  assert.deepEqual(notices.splice(0).map(n => n.workComplete), [true, undefined]);
  start('e', 'f', 'g');
  monitor.receiveTaskEvents([finish('e'), finish('f', 'error'), finish('g', 'cancelled'),
    finish('untracked'), { ...finish('child'), source: '子代理' }]);
  drain();
  assert.equal(notices.length, 5);
  assert.ok(notices.splice(0).every(n => !Object.hasOwn(n, 'workComplete')));
  start('first', 'last');
  monitor.receiveTaskEvents([finish('first'), finish('last')]);
  start('new');
  drain();
  assert.deepEqual(notices.map(n => n.workComplete), [undefined, undefined]);
});

test('真实会话按工具、补丁和推理切换，只上报阶段并过滤正文、异轮和子代理', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-phase-'));
  const monitor = new Monitor(home, { testMode: true });
  t.after(async () => {
    await monitor.stop();
    await fs.rm(home, { recursive: true, force: true });
  });
  const sessions = path.join(home, 'sessions');
  const file = path.join(sessions, 'work.jsonl');
  await fs.mkdir(sessions);
  let at = Date.now() - 1000;
  const entry = (type, kind, extra = {}) => logLine(type, { type: kind, ...extra }, new Date(++at));
  const begin = entry('event_msg', 'task_started', { turn_id: 'turn' });
  await fs.writeFile(file, logLine('session_meta', { id: 'chat' }) + begin);
  await fs.writeFile(path.join(sessions, 'child.jsonl'), logLine('session_meta', { id: 'child', source: { subagent: {} } })
    + begin + entry('response_item', 'custom_tool_call', { input: '不转发子任务内容' }));
  monitor.taskStartedAt = at - 5000;
  monitor.settings = normalizeSettings({ taskCheckSeconds: 60 });
  monitor.instances = [{ id: 'one', home }];
  const batch = async () => (await once(monitor.taskWorker, 'message', { signal: AbortSignal.timeout(5000) }))[0];
  monitor.startTaskWorker();
  const first = await batch();
  assert.equal(first.type, 'task-starts');
  assert.equal(first.activity, undefined);
  assert.equal(monitor.workPhase(), 'thinking');
  async function send(lines, phase) {
    await fs.appendFile(file, lines);
    const current = batch();
    monitor.reconcileTaskLogs();
    const message = await current;
    assert.equal(message.type, 'task-activity');
    assert.equal(message.activity.length, 1);
    const [event] = message.activity;
    assert.deepEqual(event, { activity: true, home: 'one', thread: 'chat', turn: 'turn', time: event.time, phase });
    assert.doesNotMatch(JSON.stringify(message), /不转发/);
    await until(() => monitor.workPhase('one') === phase, '工作阶段未切换');
  }
  await send(entry('response_item', 'reasoning', { summary: '不转发推理' })
    + entry('response_item', 'function_call', { name: 'exec_command', arguments: '不转发参数' })
    + entry('response_item', 'message', { content: [{ type: 'reasoning' }] })
    + entry('event_msg', 'agent_reasoning', { turn_id: 'old' }), 'typing');
  await send(entry('event_msg', 'agent_reasoning', { text: '不转发正文' })
    + entry('response_item', 'function_call_output', { output: '不转发执行输出' }), 'thinking');
  await send(entry('event_msg', 'item_started', { item: { type: 'FileChange', path: '不转发路径' } }), 'typing');
  await send(entry('response_item', 'reasoning', { summary: '不转发推理' }), 'thinking');
  await send(entry('event_msg', 'patch_apply_begin', { changes: '不转发补丁' }), 'typing');
});

test('日志追加只传递工作续期，不触发新轮次或泄漏正文，明确失败后立即收起', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-working-'));
  const monitor = new Monitor(home, { testMode: true });
  t.after(async () => {
    await monitor.stop();
    await fs.rm(home, { recursive: true, force: true });
  });
  const sessions = path.join(home, 'sessions');
  const file = path.join(sessions, 'work.jsonl');
  const at = new Date(Date.now() - 9 * 60000);
  await fs.mkdir(sessions);
  await fs.writeFile(file, logLine('session_meta', { id: 'thread' }, at)
    + logLine('event_msg', { type: 'task_started', turn_id: 'turn' }, at));
  await fs.utimes(file, at, at);
  monitor.taskStartedAt = at.getTime() - 5000;
  monitor.settings = normalizeSettings({ taskCheckSeconds: 60 });
  monitor.instances = [{ id: 'one', home }];
  const batch = async () => (await once(monitor.taskWorker, 'message', { signal: AbortSignal.timeout(5000) }))[0];
  monitor.startTaskWorker();
  assert.equal((await batch()).type, 'task-starts');
  assert.deepEqual(monitor.workingHomes(), ['one']);
  await fs.appendFile(file, logLine('response_item', { text: '正文不可随续期发送' }));
  const pulse = batch();
  monitor.reconcileTaskLogs();
  const message = await pulse;
  assert.equal(message.type, 'task-activity');
  assert.equal(message.activity[0].turn, 'turn');
  assert.doesNotMatch(JSON.stringify(message), /正文不可随续期发送/);
  await fs.appendFile(file, logLine('event_msg', { type: 'task_failed', turn_id: 'turn' }));
  const failed = batch();
  monitor.reconcileTaskLogs();
  assert.equal((await failed).tasks[0].terminal, true);
  assert.deepEqual(monitor.workingHomes(), []);
});

// 同时完成时即便 Worker 先读到子代理，也必须先提示主任务，并为每条子代理留出展示时间。
test('并发主任务优先，逐个显示子代理且同一轮只通知一次', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  monitor.settings = normalizeSettings({ subagentNotifications: true });
  monitor.instances = [{ id: 'home', name: '测试实例' }];
  const notices = [];
  monitor.on('notice', (notice) => notices.push(notice));
  const parent = { home: 'home', thread: 'parent', turn: 'shared-turn', source: '主任务', status: 'complete' };
  const child = { ...parent, thread: 'child', source: '子代理' };
  // 同一批次里的错误记录不能抢占随后确认的成功结果。
  monitor.receiveTaskEvents([child, { ...parent, status: 'error' }, parent,
    { ...parent, time: 10 }, { ...child, turn: 'next-turn' }]);
  assert.deepEqual(notices.map((notice) => notice.dialogueKind), ['complete']);
  t.mock.timers.tick(2000);
  assert.equal(notices[1].text, '子代理完成');
  assert.equal(notices[1].expression, undefined);

  // 子代理已经在显示时，新到的主任务可以立刻插队，剩余子代理随后继续。
  monitor.receiveTaskEvents([{ ...parent, turn: 'next-turn' }, { ...child, time: 20 }]);
  assert.equal(notices[2].dialogueKind, 'complete');
  t.mock.timers.tick(2000);
  assert.equal(notices[3].text, '子代理完成');
  t.mock.timers.tick(4000);
  assert.equal(notices.length, 4);
});

// 用实际监听器验证继承日志不会消费父轮次的提醒，同时覆盖首读、分批追加和重启后回读。
test('子代理继承父会话的历史不会误报主任务停止或占用真正的结束提醒', { timeout: 20000 }, async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-inherited-notices-'));
  const sessions = path.join(home, 'sessions');
  await fs.mkdir(sessions);
  const monitor = new Monitor(home, { testMode: true });
  t.after(async () => {
    await monitor.stop();
    await fs.rm(home, { recursive: true, force: true });
  });
  const now = Date.now(), fresh = new Date(now).toISOString(), old = new Date(now - 60000);
  const parentMeta = logLine('session_meta', { id: 'parent', source: 'cli', timestamp: old.toISOString() }, fresh, 1);
  // 三个子会话使用相同的继承边界，复制过来的结束记录带着新时间戳。
  const childMeta = (id) => logLine('session_meta', { id, parent_thread_id: 'parent',
    source: { subagent: {} }, subagent_history_start_ordinal: 284 }, fresh, 0);
  const history = parentMeta
    + logLine('turn_context', { turn_id: 'parent-turn' }, fresh, 279)
    + logLine('event_msg', { type: 'task_started', turn_id: 'parent-turn' }, fresh, 280)
    + logLine('event_msg', { type: 'turn_aborted', turn_id: 'parent-turn' }, fresh, 281);
  const childDone = logLine('event_msg', { type: 'task_complete' }, fresh, 284);
  const parent = path.join(sessions, 'parent.jsonl');
  const appended = path.join(sessions, 'appended.jsonl'), resumed = path.join(sessions, 'resumed.jsonl');
  await fs.writeFile(parent, parentMeta + logLine('turn_context', { turn_id: 'parent-turn' }, fresh));
  await fs.writeFile(path.join(sessions, 'child.jsonl'), childMeta('child') + history + childDone);
  await fs.writeFile(appended, childMeta('appended'));
  await fs.writeFile(resumed, '\n' + childMeta('resumed') + history);
  await fs.utimes(resumed, old, old);

  monitor.instances = [{ id: 'home', name: '测试实例', home }];
  monitor.settings = normalizeSettings({ subagentNotifications: false, taskCheckSeconds: 60 });
  monitor.taskStartedAt = now - 1000;
  const notices = [];
  monitor.on('notice', (notice) => notices.push(notice.dialogueKind));
  monitor.startTaskWorker();
  // 每批都含有真实结果，用 Worker 回执确认扫描完成，避免因为检查过早而误判没有提醒。
  const nextTasks = async () => (await once(monitor.taskWorker, 'message', { signal: AbortSignal.timeout(5000) }))[0].tasks;
  const initial = await nextTasks();
  assert.deepEqual(initial.map(({ thread, turn, status, source }) => [thread, turn, status, source]),
    [['child', '', 'complete', '子代理']]);
  assert.deepEqual(notices, []);

  // 新增的子轮次可用自己的上下文；旧文件的无轮次结果不可借用回读到的父轮次。
  await fs.appendFile(appended, history + logLine('turn_context', { turn_id: 'child-turn' }, fresh, 284)
    + logLine('event_msg', { type: 'task_complete' }, fresh, 285));
  await fs.appendFile(resumed, childDone);
  await fs.appendFile(parent, finish('parent-turn', fresh)
    + logLine('event_msg', { type: 'turn_aborted', turn_id: 'another-parent-turn' }, fresh));
  const next = nextTasks();
  monitor.reconcileTaskLogs();
  const tasks = await next;
  assert.deepEqual(tasks.map(({ thread, turn, status, source }) => [thread, turn, status, source]).sort(), [
    ['appended', 'child-turn', 'complete', '子代理'], ['resumed', '', 'complete', '子代理'],
    ['parent', 'parent-turn', 'complete', '主任务'], ['parent', 'another-parent-turn', 'cancelled', '主任务'],
  ].sort());
  await until(() => notices.length === 2, '主任务真正完成和取消时均应提醒');
  assert.deepEqual(notices, ['complete', 'cancelled']);
});

// 侧边聊天补写父轮次结束记录时，父轮次仍可完成，侧边聊天自己的停止也要提醒。
test('打开侧边聊天不会把父轮次的中断边界当作任务停止', { timeout: 20000 }, async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-side-chat-notices-'));
  const sessions = path.join(home, 'sessions');
  const monitor = new Monitor(home, { testMode: true });
  t.after(async () => {
    await monitor.stop();
    await fs.rm(home, { recursive: true, force: true });
  });
  await fs.mkdir(sessions);
  const second = Math.floor(Date.now() / 1000) - 10;
  const parentStarted = new Date(second * 1000 + 100).toISOString();
  const sideCreated = new Date(second * 1000 + 300).toISOString();
  const forkInterrupted = new Date(second * 1000 + 500).toISOString();
  const sideStopped = new Date(second * 1000 + 800).toISOString();
  const resumedCreated = new Date((second - 3) * 1000 + 300).toISOString();
  const parent = path.join(sessions, 'parent.jsonl');
  const side = path.join(sessions, 'side.jsonl');
  const resumed = path.join(sessions, 'resumed-side.jsonl');
  // 父轮次和侧边聊天在同一秒启动，补写的边界带有父轮次的开始秒数。
  const copiedAbort = logLine('event_msg', { type: 'turn_aborted', turn_id: 'parent-turn',
    reason: 'interrupted', started_at: second }, forkInterrupted, 32);
  await fs.writeFile(parent, logLine('session_meta', { id: 'parent', source: 'vscode' }, parentStarted, 0)
    + logLine('event_msg', { type: 'task_started', turn_id: 'parent-turn', started_at: second }, parentStarted, 1)
    + finish('parent-turn', sideStopped));
  await fs.writeFile(side, logLine('session_meta', { id: 'side', source: 'vscode',
    attached_thread: true, forked_from_id: 'parent', timestamp: sideCreated }, sideCreated, 0) + copiedAbort);
  // 启动前已有的长日志从旧偏移继续读，回读窗口内没有轮次的开始记录。
  await fs.writeFile(resumed, logLine('session_meta', { id: 'resumed-side', source: 'vscode',
    attached_thread: true, forked_from_id: 'parent', timestamp: resumedCreated }, resumedCreated, 0)
    + logLine('response_item', { text: 'x'.repeat(132 * 1024) }, resumedCreated, 1));
  const old = new Date((second - 2) * 1000);
  await fs.utimes(resumed, old, old);

  monitor.instances = [{ id: 'home', name: '测试实例', home }];
  monitor.settings = normalizeSettings({ subagentNotifications: false, taskCheckSeconds: 60 });
  monitor.taskStartedAt = (second - 1) * 1000;
  const notices = [];
  monitor.on('notice', (notice) => notices.push(notice.dialogueKind));
  monitor.startTaskWorker();
  // 每批都用一个真实结果确认扫描已完成，精确断言 Worker 没有发出额外结果。
  const nextTasks = async () => (await once(monitor.taskWorker, 'message', { signal: AbortSignal.timeout(5000) }))[0].tasks;
  const initial = await nextTasks();
  assert.deepEqual(initial.map(({ thread, turn, status }) => [thread, turn, status]),
    [['parent', 'parent-turn', 'complete']]);

  // 恢复读取时仍要识别父轮次，并保留尾部回读范围之外已开始的真实轮次。
  const resumedCopiedAbort = logLine('event_msg', { type: 'turn_aborted', turn_id: 'old-parent-turn',
    reason: 'interrupted', started_at: second - 4 }, forkInterrupted, 32);
  const ownAbort = logLine('event_msg', { type: 'turn_aborted', turn_id: 'side-own-turn',
    reason: 'interrupted', started_at: second - 3, completed_at: second, duration_ms: 3300 }, sideStopped, 33);
  await fs.appendFile(resumed, resumedCopiedAbort + ownAbort);
  const next = nextTasks();
  monitor.reconcileTaskLogs();
  assert.deepEqual((await next).map(({ thread, turn, status }) => [thread, turn, status]),
    [['resumed-side', 'side-own-turn', 'cancelled']]);
  await until(() => notices.length >= 2, '缺少主对话完成或侧边聊天停止提醒');
  assert.deepEqual(notices, ['complete', 'cancelled']);
});

// 用真正的两个 Worker 验证初次短会话、恢复旧会话、重复日志和用量隔离。
test('独立监听跳过旧完成，及时发现短会话且不依赖账本进程', { timeout: 20000 }, async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-task-notices-'));
  const home = path.join(directory, 'codex-home');
  const sessions = path.join(home, 'sessions');
  const resumed = path.join(sessions, 'resumed.jsonl');
  const monitor = new Monitor(directory, { testMode: true });
  t.after(async () => {
    await monitor.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await fs.mkdir(sessions, { recursive: true });
  const old = new Date(Date.now() - 10000).toISOString();
  await fs.writeFile(resumed, logLine('session_meta', { id: 'resumed' }, old)
    + legacyUsage(usage(1000, 200, 500), old) + finish('history', old)
    + logLine('event_msg', { type: 'task_started', turn_id: 'resumed-turn' }, old));
  await monitor.settingsStore.save({ manualHomes: [home], notifications: false });
  const notices = [];
  monitor.on('notice', (notice) => notices.push(notice));
  await monitor.start();
  await monitor.request('scan');
  await monitor.summaryPromise;
  const scanTimer = monitor.scanTimer;
  clearInterval(scanTimer);
  const lastIndex = monitor.indexedAt;
  const detected = [];
  monitor.taskWorker.on('message', (message) => { if (message.type === 'tasks') detected.push(...message.tasks); });

  // 在同一次目录变更中完成新建会话和子代理。暂时停表，提醒先于用量入账。
  const recent = todayFolder(home);
  await fs.mkdir(recent, { recursive: true });
  const child = path.join(recent, 'child.jsonl');
  const short = path.join(recent, 'short.jsonl');
  await fs.writeFile(child, logLine('session_meta', { id: 'child', source: { subagent: {} } })
    + logLine('token_usage_record', { response_id: 'child-request', usage: { total_tokens: 42 } })
    + finish('child-turn'));
  const turnId = 'short-turn';
  await fs.writeFile(short, logLine('session_meta', { id: 'short' })
    + logLine('event_msg', { type: 'task_started', turn_id: turnId })
    + logLine('event_msg', { type: 'error', turn_id: turnId })
    + logLine('token_usage_record', { turn_id: turnId, response_id: 'first', usage: usage(8200, 400, 6378),
      turn_token_usage: usage(8200, 400, 6378) })
    + legacyUsage(usage(50000, 2000, 20000))
    + logLine('token_usage_record', { turn_id: turnId, response_id: 'second', usage: usage(10000, 1000, 8000),
      turn_token_usage: usage(18200, 1400, 14378) })
    // 迟到的另一轮快照不能把当前主任务的状态和统计切走。
    + logLine('token_usage_record', { turn_id: 'older-turn', response_id: 'replayed', usage: usage(700, 30, 200),
      turn_token_usage: usage(25000, 5000, 10000) })
    + finish(turnId));
  await until(() => detected.some((task) => task.thread === 'child') && notices.length, '新建即结束的主任务没有提醒');
  assert.deepEqual(notices.map((notice) => notice.dialogueKind), ['complete']);
  assert.deepEqual(notices[0].turnUsage, { input: 18200, output: 1400, cached: 14378 });
  assert.equal(completionBubble(notices[0].turnUsage).text, '任务完成啦！ 本轮 · 输入 18.2K · 输出 1.4K · 缓存命中 79%');
  assert.ok(detected.some((task) => task.thread === 'short'));
  assert.equal(monitor.indexedAt, lastIndex);

  // 开关关闭时也统计子代理用量，修改提醒选项不会重置账本计时器。
  await monitor.request('scan');
  await monitor.summaryPromise;
  const childUsage = await monitor.request('report', { filter: { source: '子代理' } });
  assert.equal(childUsage.total, 42);
  await monitor.saveSettings({ ...monitor.settings, taskCheckSeconds: 3, subagentNotifications: true });
  assert.equal(monitor.scanTimer, scanTimer);
  // 单独保存飘雪偏好只推送新设置，已有账本扫描继续沿用原来的计时器。
  await monitor.saveSettings({ ...monitor.settings, snowEnabled: false, snowSpeed: 'fast', snowStyle: 'crystals' });
  assert.equal(monitor.scanTimer, scanTimer);
  // 切换语言也无需重新扫描；后续的任务仍从原来的文件偏移继续读取。
  await monitor.saveSettings({ ...monitor.settings, locale: 'ja-JP' });
  assert.equal(monitor.scanTimer, scanTimer);
  await monitor.worker.terminate();
  assert.equal(monitor.workerUnavailable, true);

  // 重复一轮的事件和整个日志副本都只提醒一次。恢复旧会话仍读取新的轮次结束。
  await fs.appendFile(short, finish('short-turn'));
  await fs.copyFile(short, path.join(recent, 'short-copy.jsonl'));
  await fs.appendFile(child, finish('child-turn'));
  await fs.appendFile(resumed, legacyUsage(usage(1250, 240, 600)) + finish(undefined));
  await until(() => notices.length >= 2, '账本停止后没有收到恢复会话的提醒');
  assert.ok(detected.some((task) => task.thread === 'resumed' && task.turn === 'resumed-turn'));
  assert.ok(detected.filter((task) => task.thread === 'short').length >= 2);
  assert.ok(detected.every((task) => task.turn !== 'history'));
  assert.deepEqual(notices.map((notice) => notice.dialogueKind), ['complete', 'complete']);
  assert.deepEqual(notices[1].turnUsage, { input: 250, output: 40, cached: 100 });
  assert.equal(monitor.mainTaskNotices.length + monitor.subagentTaskNotices.length, 0);
});

// 模拟系统成功注册监听却静默丢掉事件，覆盖真实 macOS 上偶发的建档竞态。
test('目录监听静默漏事件时也能及时读到新建即完成的会话', { timeout: 12000 }, async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-watch-drop-'));
  const recent = todayFolder(home);
  const startedAt = Date.now() - 1000;
  let worker;
  t.after(async () => {
    await worker?.terminate();
    await fs.rm(home, { recursive: true, force: true });
  });
  await fs.mkdir(recent, { recursive: true });
  await fs.writeFile(path.join(recent, 'initial.jsonl'), logLine('session_meta', { id: 'initial' }) + finish('first'));
  const entry = new URL('../../src/workers/task-worker.js', import.meta.url).href;
  // 在独立线程替换监听接口，真实任务 Worker 的其余读写和调度均照常运行。
  worker = new Worker(`
    const fs = require('node:fs');
    const { EventEmitter } = require('node:events');
    fs.watch = () => Object.assign(new EventEmitter(), { close() {} });
    require('node:module').syncBuiltinESMExports();
    import(${JSON.stringify(entry)});
  `, { eval: true, workerData: { startedAt } });
  const initial = once(worker, 'message', { signal: AbortSignal.timeout(5000) });
  worker.postMessage({ type: 'configure', interval: 2000, instances: [{ id: 'test', home }] });
  assert.deepEqual((await initial)[0].tasks.map(({ thread }) => thread), ['initial']);

  // 首次扫描完成后才落盘，后续只能靠近期目录的常规检查发现新文件。
  const delivered = once(worker, 'message', { signal: AbortSignal.timeout(5000) });
  // 按响应编号去重；无效的轮次快照不能覆盖有效的独立请求计数。
  const firstRequest = logLine('token_usage_record', { turn_id: 'next', response_id: 'retry', usage: usage(200, 10, 100) });
  await fs.writeFile(path.join(recent, 'short.jsonl'), logLine('session_meta', { id: 'short' })
    + logLine('event_msg', { type: 'task_started', turn_id: 'next' })
    + firstRequest + firstRequest
    + logLine('token_usage_record', { turn_id: 'next', response_id: 'last', usage: usage(300, 20, 50),
      turn_token_usage: usage(400, 30, 450) })
    + finish('next'));
  assert.deepEqual((await delivered)[0].tasks.map(({ thread, turn, turnUsage }) => [thread, turn, turnUsage]),
    [['short', 'next', { input: 500, output: 30, cached: 150 }]]);
});
