import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { Monitor } from '../../src/main/monitor.js';
import { CLI_UNAVAILABLE, CLI_UNAVAILABLE_MESSAGE } from '../../src/core/rpc.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { supportsNativeDesktop } from '../../src/core/platform.js';

// 人工控制发现任务完成时机，验证保存后不会只得到旧目录。
test('添加目录撞上旧的实例发现时，保存完成前用最新配置再发现一次', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-discovery-'));
  const monitor = new Monitor(folder, { testMode: true });
  t.after(async () => {
    clearInterval(monitor.scanTimer);
    clearTimeout(monitor.publishTimer);
    await fs.rm(folder, { recursive: true, force: true });
  });
  monitor.settings = normalizeSettings();
  monitor.worker = { postMessage() {} };
  const calls = [];
  const gate = Promise.withResolvers();
  monitor.discoverInstances = async () => {
    calls.push(monitor.settings.manualHomes);
    await gate.promise;
  };
  const pending = monitor.discover();
  const saving = monitor.saveSettings({ ...monitor.settings, manualHomes: [folder] });
  await monitor.settingsStore.flush();
  gate.resolve();
  await Promise.all([pending, saving]);
  assert.deepEqual(calls, [[], [folder]]);
});

// 单独保存主题、桌宠开关和气泡只更新配置与快照，账本和实例发现继续按原来的调度运行。
test('保存主题、桌宠开关和气泡显示偏好不重扫账本或发现实例', async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-monitor-theme-'));
  const monitor = new Monitor(folder, { testMode: true });
  t.after(async () => {
    clearInterval(monitor.scanTimer);
    await fs.rm(folder, { recursive: true, force: true });
  });
  monitor.settings = normalizeSettings(undefined, monitor.capabilities);
  const publish = t.mock.method(monitor, 'publish', () => {});
  const discover = t.mock.method(monitor, 'discover', async () => {});
  monitor.worker = {
    // 一旦发出配置消息就明确失败，覆盖旧实现的重扫分支。
    postMessage() { assert.fail('保存显示偏好发送了账本重新配置'); },
  };

  const saved = await monitor.saveSettings({ ...monitor.settings, dashboardTheme: 'dark' });
  assert.equal(saved.dashboardTheme, 'dark');
  await monitor.saveSettings(saved);
  const resized = await monitor.saveSettings({ ...saved, showProFiveHourQuota: true, pinnedBubble: true,
    bubbleSeconds: 8, bubbleScale: '1.25' });
  assert.equal(resized.bubbleScale, 1.25);
  assert.equal(publish.mock.callCount(), 3);
  assert.equal(discover.mock.callCount(), 0);
});

// 可控的完成信号让并发测试无需依赖网络速度或固定等待时间。
function gate() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

// 让系统真实返回 ENOENT，覆盖没有 exit 事件的启动失败；旧桥的迟到快照不能恢复旧窗口。
test('窗口桥启动失败只失效一次并安排重连，迟到的快照不会复活宿主', { skip: !supportsNativeDesktop() }, async (t) => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-bridge-missing-'));
  t.after(() => fs.rm(folder, { recursive: true, force: true }));
  const monitor = new Monitor(folder, { testMode: true });
  monitor.publish = () => {};
  monitor.processes = [{ pid: 123, home: folder, frontmost: true, windows: [{ id: 7 }] }];
  let disconnected = 0;
  monitor.on('windows', () => { disconnected++; });
  const spawn = childProcess.spawn;
  // 只替换这一轮的启动路径，使用真实 ChildProcess 的 error/close 事件顺序。
  const mock = t.mock.method(childProcess, 'spawn', (_, args, options) => spawn(path.join(folder, 'missing-bridge'), args, options));
  syncBuiltinESMExports();
  let bridge;
  try {
    monitor.startNative();
    bridge = monitor.native;
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
  // events.once 对 error 有特殊处理，这里要等到随后发出的 close。
  await new Promise(resolve => bridge.once('close', resolve));
  t.after(() => clearTimeout(monitor.nativeRetry));
  assert.equal(disconnected, 1);
  assert.equal(monitor.native, null);
  assert.ok(monitor.nativeRetry);
  assert.deepEqual(monitor.processes[0].windows, []);
  assert.equal(monitor.processes[0].frontmost, false);
  await monitor.receiveNative({ processes: [], windowOrder: [7] }, bridge);
  assert.deepEqual(monitor.windowOrder, []);
});

// 只向当前可用管道发送有限窗口编号，失联、背压和停止期间等待后续恢复，不继续积压旧排序。
test('Windows 层级管道校验编号并在恢复后重新接受请求', () => {
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  const writes = [];
  const input = { writable: true, destroyed: false, writableLength: 0,
    // 记录完整行协议，原生端读取的数字不能混入任意命令。
    write(value) { writes.push(JSON.parse(value)); },
  };
  assert.equal(monitor.stackWindows(1, [2, 3], [2, 3]), false);
  monitor.native = { stdin: input };
  assert.equal(monitor.stackWindows(1, ['2', '3'], ['2', '3']), true);
  assert.deepEqual(writes, [{ host: 1, overlays: [2, 3], owned: [2, 3] }]);
  assert.equal(monitor.stackWindows(1, [NaN], []), false);
  input.writableLength = 20000;
  assert.equal(monitor.stackWindows(1, [2], [2]), false);
  input.writableLength = 0;
  input.destroyed = true;
  assert.equal(monitor.stackWindows(1, [2], [2]), false);
  input.destroyed = false;
  assert.equal(monitor.stackWindows(0, [2, 3], []), true);
  monitor.stopped = true;
  assert.equal(monitor.stackWindows(1, [2], [2]), false);
  assert.equal(writes.length, 2);
});

// 窗口移动和层级变化立即同步给桌宠，避免管理界面重复刷新账户数据。
test('原生几何和层级立即同步，实例与权限变化仍正常发布', async () => {
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  const bridge = monitor.native = {};
  let publications = 0;
  const orders = [];
  monitor.publish = () => publications++;
  monitor.on('windows', () => orders.push(monitor.windowOrder));
  const row = { pid: 123, home: os.tmpdir(), frontmost: false, windows: [{ id: 1, x: 100, y: 100, width: 800, height: 600 }] };
  await monitor.receiveNative({ processes: [row], screenPermission: true, windowOrder: [3, 2, 1] }, bridge);
  assert.equal(publications, 1);
  const moved = { ...row, windows: [{ ...row.windows[0], x: 200 }] };
  await monitor.receiveNative({ processes: [moved], screenPermission: true, windowOrder: [3, 1, 2] }, bridge);
  assert.deepEqual(orders, [[3, 2, 1], [3, 1, 2]]);
  assert.equal(monitor.processes[0].windows[0].x, 200);
  assert.equal(publications, 1);
  // Windows 静止心跳也要触发层级校正，但不能重新发布用量或重绘管理界面。
  await monitor.receiveNative({ processes: [moved], screenPermission: true, windowOrder: [3, 1, 2] }, bridge);
  assert.deepEqual(orders, [[3, 2, 1], [3, 1, 2], [3, 1, 2]]);
  assert.equal(publications, 1);
  await monitor.receiveNative({ processes: [{ ...row, frontmost: true }], screenPermission: true, windowOrder: [1, 3, 2] }, bridge);
  assert.equal(publications, 2);
  await monitor.receiveNative({ processes: [{ ...row, frontmost: true }], screenPermission: false, windowOrder: [1, 3, 2] }, bridge);
  assert.equal(publications, 3);
});

// 模拟慢目录和乱序返回，已完成的几何仍会连续发布，迟到快照不能把角色拉回去。
test('慢目录解析不会让连续原生快照饿死或让位置回退', async (t) => {
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  const bridge = monitor.native = {};
  const lookups = [gate(), gate(), gate(), gate()];
  const orders = [];
  monitor.publish = () => {};
  monitor.on('windows', ({ windowOrder }) => orders.push(...windowOrder));
  t.mock.method(fs, 'realpath', (home) => lookups[home - 1].promise);
  // 新快照进队后，让旧快照先结束，再模拟另一轮新快照反超旧快照。
  const send = (id) => monitor.receiveNative({ processes: [{ pid: id, home: String(id) }], windowOrder: [id] }, bridge);
  const first = send(1), second = send(2);
  lookups[0].resolve('/fixture');
  await first;
  assert.deepEqual(orders, [1]);
  lookups[1].resolve('/fixture');
  await second;
  const third = send(3), fourth = send(4);
  lookups[3].resolve('/fixture');
  await fourth;
  lookups[2].resolve('/fixture');
  await third;
  assert.deepEqual(orders, [1, 2, 4]);
  assert.equal(monitor.processes[0].pid, 4);
});

// 同一慢目录在多份心跳中只查询一次，目录从不可用恢复后仍按真实路径识别。
test('原生快照复用正在进行的目录查询，失败后允许重查', async (t) => {
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  const bridge = monitor.native = {};
  const home = path.join(os.tmpdir(), 'codex-link');
  const canonical = path.join(os.tmpdir(), 'codex-home');
  // 模拟第一次查询迟到并失败，下一次查询时目录已恢复。
  let fail;
  const slow = new Promise((_, reject) => { fail = reject; });
  const realpath = t.mock.method(fs, 'realpath', () => realpath.mock.callCount() === 0 ? slow : Promise.resolve(canonical));
  monitor.publish = () => {};
  const send = (x) => monitor.receiveNative({ processes: [{ pid: 1, home, windows: [{ x }] }] }, bridge);
  const pending = [send(100), send(200), send(300)];
  assert.equal(realpath.mock.callCount(), 1);
  fail(new Error('测试目录暂不可用'));
  await Promise.all(pending);
  assert.equal(monitor.processes[0].home, home);
  assert.equal(monitor.processes[0].windows[0].x, 300);
  await send(400);
  assert.equal(realpath.mock.callCount(), 2);
  assert.equal(monitor.processes[0].home, canonical);
});

// 手动点击复用进行中的详细查询，只补读未覆盖的账号，并让账本独立推进。
test('手动刷新复用正在进行的账户查询，账本独立扫描并保留限流', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-refresh-'));
  const monitor = new Monitor(directory, { testMode: true });
  t.after(async () => {
    monitor.stopped = true;
    clearTimeout(monitor.publishTimer);
    await fs.rm(directory, { recursive: true, force: true });
  });
  monitor.settings = normalizeSettings();
  monitor.instances = [{ id: 'a' }, { id: 'b' }, { id: 'limited' }];
  monitor.readings.set('b', { attemptedAt: Date.now(), retryMs: 60000 });
  monitor.readings.set('limited', { error: '查询被限流，稍后自动重试', attemptedAt: Date.now(), retryMs: 60000 });
  const automatic = gate(), manual = gate(), started = gate(), scanning = gate(), scanned = gate(), summarized = gate();
  const calls = [];
  let finished = false;
  // 替换边界服务，验证调度顺序；实际 RPC 和 Worker 扫描由桌面集成测试覆盖。
  monitor.refreshOne = async (instance, details) => {
    assert.equal(details, true, '自动与手动刷新都应读取重置卡详情');
    calls.push(instance.id);
    const batch = instance.id === 'a' ? automatic : manual;
    if (instance.id === 'b') started.resolve();
    await batch.promise;
    return true;
  };
  monitor.discover = async () => {};
  monitor.request = () => { scanning.resolve(); return scanned.promise; };
  monitor.summaryPromise = summarized.promise;
  const background = monitor.refresh();
  const foreground = monitor.refreshAll();
  foreground.then(() => { finished = true; });
  assert.equal(monitor.refreshAll(), foreground);
  assert.equal(monitor.refresh(), foreground);
  assert.deepEqual(calls, ['a']);
  await scanning.promise;
  assert.equal(monitor.refreshState.accountsPending, true);
  assert.equal(monitor.refreshState.indexPending, true);
  automatic.resolve();
  await background;
  await started.promise;
  manual.resolve();
  scanned.resolve({ errors: 0 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(finished, false, '汇总未完成时不应报告刷新完成');
  summarized.resolve();
  const result = await foreground;
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(result.success, 2);
  assert.equal(result.failed, 0);
  assert.equal(result.skipped, 1);
  assert.equal(result.running, false);
  assert.equal(result.accountsPending, false);
  assert.equal(result.indexPending, false);
  assert.equal(result.indexError, null);
  assert.ok(result.finishedAt >= result.startedAt);
});

// 本机 CLI 缺失只短等，宿主路径回来后无需等定时窗口，远端限流仍保持原退避。
test('宿主恢复后立即重查找不到 CLI 的账号', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-cli-retry-'));
  const home = await fs.realpath(directory);
  const paths = [];
  const monitor = new Monitor(directory, { testMode: true, accountReader: async (_home, { appPath }) => {
    paths.push(appPath);
    if (!appPath) throw Object.assign(new Error('test'), { code: CLI_UNAVAILABLE });
    return { account: { type: 'chatgpt' }, quota: { rateLimits: { primary: { usedPercent: 25, windowDurationMins: 300 } } }, errors: {} };
  } });
  t.after(async () => { clearTimeout(monitor.publishTimer); await fs.rm(directory, { recursive: true, force: true }); });
  monitor.settings = normalizeSettings();
  monitor.instances = [{ id: 'test', home, processes: [] }, { id: 'limited', home: path.join(home, 'limited'), processes: [] }];
  monitor.readings.set('limited', { error: '查询被限流，稍后自动重试', attemptedAt: Date.now(), retryMs: 240000 });
  assert.equal((await monitor.refresh()).failed, 1);
  assert.equal(monitor.readings.get('test').error, CLI_UNAVAILABLE_MESSAGE);
  assert.equal(monitor.readings.get('test').retryMs, 5000);
  assert.equal((await monitor.refresh()).skipped, 2);
  const bridge = monitor.native = {};
  await monitor.receiveNative({ processes: [{ home, appPath: '/fixture/Codex.exe', pid: 10 }] }, bridge);
  assert.equal((await monitor.refresh()).success, 1);
  assert.deepEqual(paths, [undefined, '/fixture/Codex.exe']);
  assert.equal(monitor.readings.get('test').quota.source, '实时账户');
  assert.equal(monitor.readings.get('limited').retryMs, 240000);
});

// 切换登录方式后避免沿用之前的账户额度，恢复订阅登录时重新显示实时数据。
test('额度不可查询不算刷新失败，也不会显示旧账号的日志额度', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-monitor-quota-unavailable-'));
  const subscription = {
    account: { type: 'chatgpt', planType: 'plus' },
    quota: { accountId: 'subscription-account', rateLimits: { primary: { usedPercent: 25, windowDurationMins: 300 } } },
    errors: { quota: null },
  };
  let response = subscription;
  const monitor = new Monitor(directory, { testMode: true, accountReader: async () => response });
  t.after(async () => { clearTimeout(monitor.publishTimer); await fs.rm(directory, { recursive: true, force: true }); });
  monitor.settings = normalizeSettings();
  const instance = { id: 'test', home: directory, processes: [] };
  monitor.instances = [instance];

  assert.equal(await monitor.refreshOne(instance, false), true);
  const { quota, identity } = monitor.snapshot().instances[0];
  monitor.logs.set(instance.id, { quota, account: identity });

  response = { account: { type: 'apiKey' }, quota: null, quotaUnavailable: true, errors: { quota: null } };
  assert.equal(await monitor.refreshOne(instance, false), true);
  const unavailable = monitor.snapshot().instances[0];
  assert.equal(unavailable.account.type, 'apiKey');
  assert.equal(unavailable.quotaUnavailable, true);
  assert.equal(unavailable.error, null);
  assert.equal(unavailable.identity, null);
  assert.equal(unavailable.quota, null);

  response = subscription;
  assert.equal(await monitor.refreshOne(instance, false), true);
  const recovered = monitor.snapshot().instances[0];
  assert.equal(recovered.quotaUnavailable, false);
  assert.equal(recovered.identity, identity);
  assert.equal(recovered.quota.buckets[0].windows[0].remaining, 75);

  // 切换 Key 后服务商返回真正的认证错误时，也不能重新显示旧订阅或会话额度。
  response = { account: { type: 'apiKey' }, quota: null, errors: { quota: '登录状态失效，请在对应 Codex 实例重新登录' } };
  assert.equal(await monitor.refreshOne(instance, false), false);
  monitor.logs.set(instance.id, { quota, account: identity });
  const denied = monitor.snapshot().instances[0];
  assert.equal(denied.identity, null);
  assert.equal(denied.quota, null);
  assert.equal(denied.error, response.errors.quota);

  // 即使登录方式没变化，认证明确失败后也要撤掉上一份读数，不能把新日志当作登录恢复。
  response = subscription;
  await monitor.refreshOne(instance, false);
  response = { ...subscription, quota: null, errors: { quota: denied.error } };
  await monitor.refreshOne(instance, false);
  monitor.logs.set(instance.id, { quota, account: identity });
  assert.equal(monitor.snapshot().instances[0].quota, null);
  assert.equal(monitor.snapshot().instances[0].identity, null);
});

// 手动刷新不将账户查询成功当成外部报表成功，部分结果和失败都应提示用户。
test('手动刷新单独统计外部 API 来源的错误和部分数据', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-refresh-api-'));
  const monitor = new Monitor(directory, { testMode: true });
  t.after(async () => {
    clearTimeout(monitor.publishTimer);
    await fs.rm(directory, { recursive: true, force: true });
  });
  monitor.settings = normalizeSettings();
  monitor.instances = ['a', 'b', 'c'].map((id) => ({ id }));
  const started = gate(), finished = gate();
  monitor.apiUsage = {
    // 模拟报表慢于账号回复，验证手动刷新确实等待了两路查询。
    refresh: async (ids, force) => {
      started.resolve({ ids, force });
      await finished.promise;
    },
    snapshot: (id) => ({ a: { error: 'permissions' }, b: { reading: { partial: true } } })[id],
  };
  monitor.discover = async () => {};
  monitor.request = async () => ({ errors: 0 });
  monitor.refreshOne = async () => true;
  const result = monitor.refreshAll();
  assert.deepEqual(await started.promise, { ids: ['a', 'b', 'c'], force: true });
  assert.equal(monitor.refreshState.accountsPending, true);
  finished.resolve();
  const done = await result;
  assert.equal(done.success, 3);
  assert.equal(done.failed, 0);
  assert.equal(done.apiIssues, 2);
});

// 意外退出必须结束已发出的查询，并拒绝后续查询，刷新按钮不能永久挂起。
test('统计进程退出同时拒绝当前和后续请求', async (t) => {
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  t.after(() => { monitor.stopped = true; clearTimeout(monitor.publishTimer); });
  monitor.worker = { postMessage() {} };
  const pending = monitor.request('report');
  monitor.workerFailed();
  await assert.rejects(pending, /统计进程异常/);
  await assert.rejects(monitor.request('scan'), /统计进程异常/);
  assert.equal(monitor.pending.size, 0);
  assert.equal(monitor.scanning, false);
});

// 账户退避时连续执行自动检查，只在账户缓存或提醒去重记录变化时写盘。
test('空闲账户检查不重复写缓存和推送界面', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-idle-cache-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const monitor = new Monitor(directory, { testMode: true });
  monitor.settings = normalizeSettings();
  monitor.instances = [{ id: 'account' }];
  monitor.readings.set('account', { attemptedAt: Date.now(), retryMs: 60000 });
  let publications = 0;
  monitor.publish = () => publications++;
  const write = t.mock.method(fs, 'writeFile');
  for (let index = 0; index < 20; index++) {
    const result = await monitor.refresh();
    assert.equal(result.skipped, 1);
  }
  assert.equal(write.mock.callCount(), 1);
  assert.equal(publications, 0);
  monitor.alerts.seen.add('fixture-budget');
  await monitor.refresh();
  await monitor.refresh();
  assert.equal(write.mock.callCount(), 2);
  const stored = JSON.parse(await fs.readFile(path.join(directory, 'snapshots.json'), 'utf8'));
  assert.deepEqual(stored.alerts, ['fixture-budget']);
});

// 账户额度可用时无需遍历历史，读数过期后仍进入日志兜底。
test('新鲜账户额度跳过日志兜底扫描', async (t) => {
  const monitor = new Monitor(os.tmpdir(), { testMode: true });
  monitor.instances = [{ id: 'account', home: os.tmpdir() }];
  const enumerate = t.mock.method(fs, 'readdir', async () => []);
  monitor.readings.set('account', { quota: { capturedAt: Date.now() } });
  await monitor.refreshLogs();
  assert.equal(enumerate.mock.callCount(), 0);
  monitor.readings.set('account', { quota: { capturedAt: Date.now() - 121000 } });
  await monitor.refreshLogs();
  assert.equal(enumerate.mock.callCount(), 1);
});

// 没有新增日志时复用汇总，价格与预算设置变化后仍能重新计算。
test('空闲扫描不重复汇总，新增日志和偏好变化会更新数据', { timeout: 15000 }, async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-index-cache-'));
  const home = path.join(directory, 'fixture-home');
  const folder = path.join(home, 'sessions');
  await fs.mkdir(folder, { recursive: true });
  const monitor = new Monitor(directory, { testMode: true });
  t.after(async () => { await monitor.stop(); await fs.rm(directory, { recursive: true, force: true }); });
  await monitor.settingsStore.save({ manualHomes: [home] });
  // 多份历史和一份近期日志用于核对通信数量与状态回收，不接触真实账号。
  const stamp = new Date().toISOString();
  const historical = new Date(Date.now() - 86400000).toISOString();
  for (let index = 0; index < 65; index++) {
    const timestamp = index === 64 ? stamp : historical;
    await fs.writeFile(path.join(folder, `${index}.jsonl`), [
      { type: 'session_meta', timestamp, payload: { id: `thread-${index}` } },
      { type: 'turn_context', timestamp, payload: { model: 'fixture-model' } },
      { type: 'event_msg', timestamp, payload: { type: 'task_started', turn_id: 'turn' } },
      { type: 'token_usage_record', timestamp, payload: { response_id: `response-${index}`, usage: { input_tokens: 100, total_tokens: 100 } } },
    ].map(JSON.stringify).join('\n') + '\n');
  }
  let reports = 0;
  const request = monitor.request.bind(monitor);
  monitor.request = (type, value) => { if (type === 'report') reports++; return request(type, value); };
  const messages = [];
  const workerMessage = monitor.workerMessage.bind(monitor);
  // 从配置开始记录真实 Worker 推送，区分首次建账与已有检查点的扫描。
  monitor.workerMessage = (message) => {
    messages.push(message);
    workerMessage(message);
  };
  await monitor.start();
  await monitor.request('scan');
  await monitor.summaryPromise;
  assert.equal(monitor.summary.total, 6500);
  assert.equal(monitor.activeTasks.size, 1);
  assert.ok(messages.some((m) => m.type === 'progress' && m.building && m.done === 8 && m.total === 65));
  const revision = monitor.dataRevision;
  const initialReports = reports;
  messages.length = 0;
  await monitor.request('scan');
  await monitor.summaryPromise;
  assert.equal(reports, initialReports, '空闲扫描仍然重复查询全部历史');
  assert.equal(monitor.dataRevision, revision);
  const progress = messages.filter((m) => m.type === 'progress');
  assert.equal(progress.length, 2, '已有账本只需要发布检查开始和结束');
  assert.ok(progress.every((m) => m.building === false && m.total === 65));
  assert.equal(messages.filter((m) => m.type === 'thread-states').length, 1);
  assert.equal(messages.filter((m) => m.type === 'thread-state').length, 0);
  // 任务状态随账本增量更新，单纯的任务记录不会触发全量用量汇总。
  await fs.appendFile(path.join(folder, '64.jsonl'), JSON.stringify({ type: 'event_msg', timestamp: stamp,
    payload: { type: 'task_complete', turn_id: 'turn' } }) + '\n');
  await monitor.request('scan');
  await monitor.summaryPromise;
  assert.equal(monitor.dataRevision, revision);
  assert.equal(reports, initialReports);
  assert.equal([...monitor.activeTasks.values()][0].status, 'complete');
  await fs.appendFile(path.join(folder, '64.jsonl'), JSON.stringify({ type: 'token_usage_record', timestamp: stamp,
    payload: { response_id: 'appended', usage: { input_tokens: 50, total_tokens: 50 } } }) + '\n');
  await monitor.request('scan');
  await monitor.summaryPromise;
  assert.equal(monitor.summary.total, 6550);
  assert.ok(monitor.dataRevision > revision);
  await monitor.saveSettings({ ...monitor.settings, prices: { 'fixture-model': { input: 1, cached: 0, output: 1 } } });
  await monitor.request('scan');
  await monitor.summaryPromise;
  assert.ok(Math.abs(monitor.summary.cost - 0.00655) < 1e-12);
  await fs.rm(path.join(folder, '64.jsonl'));
  await monitor.request('scan');
  assert.equal(monitor.activeTasks.size, 0, '已移除日志的任务状态没有释放');
});

// 只改变动画档位不重扫账本，新增目录和更改费率同次保存只发出一份最终目录配置。
test('绘制偏好不重扫，批量保存目录和费率只扫描新集合一次', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-ledger-settings-'));
  const monitor = new Monitor(folder, { testMode: true });
  const messages = [];
  t.after(async () => {
    clearInterval(monitor.scanTimer);
    clearTimeout(monitor.publishTimer);
    await fs.rm(folder, { recursive: true, force: true });
  });
  monitor.worker = { postMessage: message => messages.push(message) };
  monitor.settings = normalizeSettings();
  monitor.configured = true;
  t.mock.method(monitor, 'startTaskWorker', () => {});
  for (const dragonFrameRate of ['native', 'eco', 'auto']) {
    const saved = await monitor.saveSettings({ ...monitor.settings, dragonFrameRate });
    assert.equal(saved.dragonFrameRate, dragonFrameRate);
  }
  assert.equal(normalizeSettings({ dragonFrameRate: 'unsupported' }).dragonFrameRate, 'auto');
  assert.equal(messages.length, 0);
  const base = await fs.realpath(folder);
  await monitor.saveSettings({ ...monitor.settings, manualHomes: [base], timezone: 'Pacific/Chatham',
    prices: { test: { input: 2, cached: 0, output: 3 } } });
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'configure');
  assert.deepEqual(messages[0].instances.map(item => item.home), [base]);
  assert.deepEqual(Object.keys(messages[0].settings).sort(), ['prices', 'retentionDays', 'timezone']);
  assert.equal(messages[0].settings.timezone, 'Pacific/Chatham');
  assert.equal(messages[0].settings.prices.test.input, 2);
  await monitor.saveSettings({ ...monitor.settings, aliases: { [base]: '测试实例' } });
  assert.equal(monitor.instances[0].name, '测试实例');
  assert.equal(messages.length, 1);
});

// 模拟最慢扫描周期内跨过当地午夜，不扫描磁盘也要更新今日汇总。
test('切换自然日后实例发现心跳只重算一次今日统计', async t => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-midnight-'));
  const monitor = new Monitor(folder, { testMode: true });
  t.after(async () => {
    clearTimeout(monitor.publishTimer);
    await fs.rm(folder, { recursive: true, force: true });
  });
  monitor.settings = normalizeSettings({ timezone: 'UTC', scanSeconds: 300 });
  monitor.configured = true;
  monitor.dataRevision = monitor.summaryRevision = 12;
  monitor.summaryDay = '2001-01-01';
  const refresh = t.mock.method(monitor, 'updateSummary', async () => {});
  await monitor.discover();
  await monitor.discover();
  await monitor.summaryPromise;
  assert.equal(refresh.mock.callCount(), 1);
  assert.equal(monitor.summaryDay, new Date().toISOString().slice(0, 10));
});
