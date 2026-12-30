import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { ApiUsageSources, usageTurnKey } from '../../src/core/api-usage-sources.js';
import { homeId } from '../../src/core/instances.js';
import { Monitor } from '../../src/main/monitor.js';
import { apiUsageBubbleText, apiUsageEstimateDisplay } from '../../src/shared/api-usage-display.js';

const one = 'a'.repeat(20), two = 'b'.repeat(20);
const site = 'https://fixture.example.test';
const credential = 'fixture-private-key';

// 用可控时间和真正的 HTTP Response 流测量查询、配置与磁盘边界，无需访问外部服务。
async function fixture(t, at = Date.UTC(2026, 11, 21, 7), timezone = 'Asia/Shanghai') {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-relay-turn-'));
  const services = [];
  const state = { at, requests: [], reply: null };
  const options = {
    seal: async (value) => Buffer.from(value).toString('base64'),
    unseal: async (value) => Buffer.from(value, 'base64').toString('utf8'),
    clock: () => state.at,
    timezone,
    fetch(url, request) {
      state.requests.push({ at: state.at, url, request });
      return state.reply(url, request);
    },
  };
  t.after(async () => {
    await Promise.all(services.map((api) => api.stop()));
    await fs.rm(directory, { force: true, recursive: true });
  });
  // 模拟重启时使用新的进程内缓存和任务集合，配置和已写入的观测仍从磁盘恢复。
  const restart = async () => {
    const api = new ApiUsageSources(directory, options);
    services.push(api);
    await api.load();
    return api;
  };
  return { state, directory, restart, api: await restart(),
    // 同时支持模拟短任务、长任务与时区午夜。
    advance(milliseconds = 1500) { return state.at += milliseconds; },
  };
}

// 构建真实主任务边界；多个会话或实例可用同一轮次编号验证去重范围。
function event(home, turn, time, status = 'complete', thread = 'thread') {
  return { home, thread, turn, time, status, terminal: true, source: '主任务' };
}

// 等待主进程内的通知句柄获得结果，覆盖费用晚于完成提醒的正常路径。
async function result(tickets, task) {
  const ticket = tickets.get(usageTurnKey(task));
  assert.ok(ticket, '已配置中转站的任务应有费用状态');
  if (ticket.view()?.relay.last.status !== 'loading') return ticket.view();
  const pending = Promise.withResolvers();
  ticket.onUpdate = pending.resolve;
  return pending.promise;
}

// 正常中转站账号用量包含独立的调用 Key 与账户钱包。
function newApiKey(total_used, user_quota) {
  return Response.json({ code: true, data: { object: 'token_usage', unlimited_quota: false,
    total_granted: 5000, total_used, total_available: 5000 - total_used, user_quota } });
}

// 先在开始前采样，长任务内的后台轮询不会移动起点；充值也不会抵消真实的累计消耗。
test('长任务优先用 Key 累计差值，账户钱包单独显示，历史随应用重启恢复', { timeout: 8000 }, async (t) => {
  const { api, restart, advance, state } = await fixture(t);
  assert.equal(api.snapshot(one), null);
  assert.equal(api.observeTasks([], [event(one, 'off', state.at)]).size, 0);
  let keyUsed = 1100, wallet = 40000, accountUsed = 5000;
  state.reply = () => newApiKey(keyUsed, { total_available: wallet, total_used: accountUsed });
  await api.save(one, { type: 'new-api-key', url: site, secret: credential });
  await api.refreshOne(one);
  assert.equal(api.snapshot(one).relay.today, null);
  api.observeTasks([event(one, 'long', advance(), 'start')], []);
  advance(190000);
  keyUsed += 150;
  await api.refreshOne(one);
  const completed = event(one, 'long', advance());
  keyUsed += 100;
  accountUsed += 3000;
  wallet += 6900;
  const reading = await result(api.observeTasks([], [completed]), completed);
  assert.equal(reading.relay.last.status, 'estimated');
  assert.deepEqual(reading.relay.last.amount, { kind: 'used', scope: 'key', unit: 'points', value: 250 });
  assert.equal(reading.relay.today.value, 250);
  assert.deepEqual(reading.relay.balance, { kind: 'balance', scope: 'account', unit: 'points', value: 46900 });
  assert.match(apiUsageBubbleText(reading), /上轮估算.*Key.*250 点.*今日已观测估算.*250 点.*账户.*46,900 点/);
  assert.equal(api.observeTasks([], [completed]).size, 0);
  assert.equal(state.requests.length, 3);
  await api.stop();

  const restored = await restart();
  assert.equal(restored.snapshot(one).reading, null);
  assert.equal(restored.snapshot(one).relay.today.value, 250);
  assert.equal(restored.snapshot(one).relay.last.amount.value, 250);
  assert.equal(restored.snapshot(one).relay.balance.value, 46900);
  assert.doesNotMatch(await fs.readFile(api.observationsFile, 'utf8'), /https:|example\.test|fixture-private-key|thread|long/);
  assert.doesNotMatch(JSON.stringify(restored.snapshot(one)), /example\.test|fixture-private-key/);
  const editor = await restored.editor(one);
  await restored.save(one, editor.config);
  assert.equal(restored.snapshot(one).relay.last.amount.value, 250, '未修改的配置不应清除已观测结果');
  await restored.save(one, { ...editor.config, divisor: 1000, unit: 'CNY' });
  assert.equal(restored.snapshot(one).relay.last, null);
  assert.equal(restored.snapshot(one).relay.today, null);
  await restored.refreshOne(one);
  assert.equal(restored.snapshot(one).relay.balance.value, 46.9);
  assert.equal(restored.snapshot(one).relay.balance.unit, 'CNY');
  await restored.remove(one);
  assert.equal(restored.snapshot(one), null);
  await restored.stop();
  assert.equal((await restart()).snapshot(one), null);
});

// 无累计字段时用可比较的余额下降。充值建立新基线，跨越充值的轮次无法归属。
test('余额下降可用于估算，充值、累计重置和单位变化不会造成负消费', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let balance = 100, unit = 'USD';
  state.reply = () => Response.json({ mode: 'unrestricted', balance, unit });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  api.observeTasks([event(one, 'wallet', advance())], []);
  balance = 96;
  const completed = event(one, 'wallet', advance());
  const first = await result(api.observeTasks([], [completed]), completed);
  assert.equal(first.relay.last.amount.value, 4);
  assert.equal(first.relay.today.value, 4);
  api.observeTasks([event(one, 'recharge', advance())], []);
  balance = 146;
  advance();
  await api.refreshOne(one, true);
  balance = 93;
  const recharge = event(one, 'recharge', advance());
  const after = await result(api.observeTasks([], [recharge]), recharge);
  assert.equal(after.relay.last.status, 'unknown');
  assert.equal(after.relay.today.value, 57);
  unit = 'CNY';
  balance = 90;
  advance();
  await api.refreshOne(one, true);
  assert.equal(api.snapshot(one).relay.today, null);
  assert.equal(api.snapshot(one).relay.balance.unit, 'CNY');

  // 账户后台如果不曾配置换算比例，保留站点的原始额度点数。
  let used = 1000;
  await api.save(two, { type: 'new-api', url: site, userId: '42', secret: 'fixture-dashboard' });
  state.reply = () => Response.json({ success: true, data: { quota: 700, used_quota: used } });
  await api.refreshOne(two, true);
  api.observeTasks([event(two, 'reset', advance())], []);
  used = 20;
  advance();
  await api.refreshOne(two, true);
  used = 1100;
  const reset = event(two, 'reset', advance());
  const last = await result(api.observeTasks([], [reset]), reset);
  assert.equal(last.relay.last.status, 'unknown');
  assert.deepEqual(last.relay.today, { kind: 'used', scope: 'account', unit: 'points', value: 1080 });
});

// Sub2API 实际累计与钱包余额分开，切换到 Key 限额累计时不能直接相减。
test('Sub2API 优先使用站点返回的 Key 实际累计，区别于 Key 限额或模型标价', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let actual = 3, todayActual = 0, limited = false;
  state.reply = () => Response.json(limited ? { mode: 'quota_limited', quota: { limit: 50, used: 7, remaining: 43 } }
    : { mode: 'unrestricted', balance: 100 + actual, unit: 'USD',
      usage: { today: { actual_cost: todayActual }, total: { actual_cost: actual, cost: 100 } } });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  assert.equal(apiUsageEstimateDisplay(api.snapshot(one)).providerToday, true);
  assert.match(apiUsageEstimateDisplay(api.snapshot(one)).rows[1].value, /0\.00/);
  api.observeTasks([event(one, 'wallet', advance())], []);
  actual = 5;
  todayActual = 4;
  const task = event(one, 'wallet', advance());
  const first = await result(api.observeTasks([], [task]), task);
  assert.deepEqual(first.relay.last.amount, { kind: 'used', scope: 'key', basis: 'actual-cost', unit: 'USD', value: 2 });
  assert.equal(first.relay.balance.value, 105);
  // 站方今日实扣和本机观测日期的差值分别保留，过期时使用本机今日估算。
  assert.equal(first.relay.today.value, 2);
  assert.match(apiUsageEstimateDisplay(first).rows[1].name, /站点今日实扣.*Key/);
  assert.match(apiUsageEstimateDisplay(first).rows[1].value, /4\.00/);
  assert.match(apiUsageEstimateDisplay({ ...first, stale: true }).rows[1].value, /2\.00/);
  api.observeTasks([event(one, 'key-mode', advance())], []);
  limited = true;
  const changed = event(one, 'key-mode', advance());
  const after = await result(api.observeTasks([], [changed]), changed);
  assert.equal(after.relay.last.status, 'unknown');
  assert.equal(after.relay.today, null);
  assert.equal(after.relay.balance.kind, 'remaining');
});

// Key 总额度、无上限占位、订阅窗口及未确认的自定义字段分开处理。
test('自定义来源向后兼容，通过明示口径启用估算，Tokens 与订阅窗口不当余额', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  const config = { type: 'custom', url: site + '/metrics', auth: 'none', balance: 'data.left', unit: 'JPY' };
  let left = 17;
  state.reply = () => Response.json({ data: { left } });
  await api.save(one, config);
  await api.refreshOne(one);
  assert.equal(api.snapshot(one).relay.enabled, false);
  assert.equal(api.snapshot(one).reading.metrics[0].value, 17);
  await api.save(one, { ...config, meter: 'balance', scope: 'key' });
  advance();
  await api.refreshOne(one, true);
  api.observeTasks([event(one, 'custom', advance())], []);
  left = 12;
  const task = event(one, 'custom', advance());
  const current = await result(api.observeTasks([], [task]), task);
  assert.deepEqual(current.relay.balance, { kind: 'remaining', value: 12, unit: 'JPY', scope: 'key' });
  assert.deepEqual(current.relay.last.amount, { kind: 'remaining', value: 5, unit: 'JPY', scope: 'key' });
  assert.match(apiUsageEstimateDisplay(current, true).rows[0].name, /本轮估算.*Key/);
  await assert.rejects(api.save(one, { ...config, meter: 'balance', tokens: config.balance }), { kind: 'settings' });
  await api.save(one, { ...config, meter: 'balance', unit: 'tokens' });
  await api.refreshOne(one, true);
  assert.equal(api.snapshot(one).relay.balance, null);

  await api.save(two, { type: 'sub2api', url: site, secret: credential });
  state.reply = () => Response.json({ mode: 'unrestricted', remaining: left,
    subscription: { daily_limit_usd: 20, daily_usage_usd: 20 - left }, usage: { today: { total_tokens: 100 } } });
  await api.refreshOne(two);
  assert.equal(api.snapshot(two).relay.balance, null);
  assert.ok(api.snapshot(two).reading.metrics.some(({ kind, window }) => kind === 'remaining' && window === 'subscription'));
  await api.save(two, { type: 'new-api-key', url: site, secret: credential });
  state.reply = () => Response.json({ code: true, data: { unlimited_quota: true, total_available: 0, total_granted: 0, total_used: 20 } });
  await api.refreshOne(two);
  assert.equal(api.snapshot(two).relay.balance, null);
  assert.equal(api.snapshot(two).reading.metrics[0].kind, 'unlimited');
});

// 提交前的网络读取即使在任务结束后返回，也不能充当结束读数。
test('完成刷新等待旧查询并取得请求发出时间晚于完成边界的读数', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let balance = 100;
  state.reply = () => Response.json({ balance });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  api.observeTasks([event(one, 'pending', advance())], []);
  const response = Promise.withResolvers(), requested = Promise.withResolvers();
  advance();
  state.reply = () => { requested.resolve(); return response.promise; };
  const old = api.refreshOne(one, true);
  await requested.promise;
  const task = event(one, 'pending', advance());
  const settled = result(api.observeTasks([], [task]), task);
  assert.equal(state.requests.length, 2);
  balance = 90;
  state.reply = () => Response.json({ balance });
  advance();
  response.resolve(Response.json({ balance: 98 }));
  await old;
  const reading = await settled;
  assert.equal(state.requests.length, 3);
  assert.ok(state.requests[2].at > task.time);
  assert.equal(reading.relay.last.amount.value, 10);
  assert.equal(reading.relay.today.value, 10);
});

// 快速连续结束和共享钱包并发只更新总计；没有单独读取边界时不会把同一差值归给两轮。
test('同批连续轮次合并刷新，同站点多实例重叠显示未知', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let balance = 20;
  state.reply = () => Response.json({ balance });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.save(two, { type: 'sub2api', url: site + '/another', secret: 'different-key' });
  await api.refresh([one, two]);
  const first = event(one, 'one', advance()), second = event(one, 'two', advance(), 'complete', 'other');
  // 整批晚到，两个短轮次在真实日志上先后完成，中间没有余额读数。
  balance = 16;
  const batch = api.observeTasks([
    { ...first, time: first.time - 100 }, { ...second, time: second.time - 100 },
  ], [second, first]);
  const readings = await Promise.all([result(batch, first), result(batch, second)]);
  assert.deepEqual(readings.map((reading) => reading.relay.last.status), ['unknown', 'unknown']);
  assert.equal(api.snapshot(one).relay.today.value, 4);
  assert.equal(state.requests.length, 3);

  api.observeTasks([event(one, 'overlap', advance())], []);
  api.observeTasks([event(two, 'overlap', advance())], []);
  balance = 10;
  const a = event(one, 'overlap', advance()), b = event(two, 'overlap', advance());
  const overlap = api.observeTasks([], [a, b]);
  assert.equal((await result(overlap, a)).relay.last.status, 'unknown');
  assert.equal((await result(overlap, b)).relay.last.status, 'unknown');
  assert.equal(api.snapshot(one).relay.today.value, 10);
  assert.equal(api.snapshot(two).relay.today.value, 10);
});

// 两轮之间确有读数时可分账；随后发现的重叠边界仍能撤回已推送的估算。
test('批量读取可按已有样本拆分连续轮次，迟到的重叠日志使最近估算失效', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let balance = 20;
  state.reply = () => Response.json({ balance });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  const startA = event(one, 'a', advance()), endA = { ...startA, time: advance() };
  advance();
  balance = 16;
  await api.refreshOne(one, true);
  const startB = event(one, 'b', advance()), endB = { ...startB, time: advance() };
  balance = 15;
  const tickets = api.observeTasks([startA, startB], [endA, endB]);
  const [first, second] = await Promise.all([result(tickets, endA), result(tickets, endB)]);
  assert.equal(first.relay.last.amount.value, 4);
  assert.equal(second.relay.last.amount.value, 1);
  const corrected = Promise.withResolvers();
  tickets.get(usageTurnKey(endB)).onUpdate = corrected.resolve;
  api.observeTasks([event(one, 'late', startB.time + 1, 'start', 'late-thread')], []);
  assert.equal((await corrected.promise).relay.last.status, 'unknown');
  assert.equal(api.snapshot(one).relay.today.value, 5);
});

// 结束失败不会写入虚假的零。限流退避期间的新任务依然得到可解释的费用状态。
test('首轮缺少基线与结算未变化显示未知，失败和限流有独立状态', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let blocked = false;
  state.reply = () => blocked ? new Response(null, { status: 429 }) : Response.json({ balance: 30 });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  const first = event(one, 'no-start', advance());
  assert.equal((await result(api.observeTasks([], [first]), first)).relay.last.status, 'unknown');
  api.observeTasks([event(one, 'unposted', advance())], []);
  const delayed = event(one, 'unposted', advance());
  const unchanged = await result(api.observeTasks([], [delayed]), delayed);
  assert.equal(unchanged.relay.last.status, 'unknown');
  assert.equal(unchanged.relay.today.value, 0);
  blocked = true;
  const failed = event(one, 'retry', advance());
  const failure = await result(api.observeTasks([], [failed]), failed);
  assert.equal(failure.relay.last.status, 'unavailable');
  assert.equal(failure.error, 'rate-limit');
  const again = event(one, 'backoff', advance());
  assert.equal((await result(api.observeTasks([], [again]), again)).relay.last.status, 'unavailable');
  assert.equal(state.requests.length, 3);
  assert.equal(api.snapshot(one).relay.today.value, 0);
});

// 取消及明确失败仍刷新总计，余额变化不归入这轮完成费用。
test('取消和明确失败均更新读数但保持本轮估算未知', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t);
  let balance = 100;
  state.reply = () => Response.json({ balance });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  for (const status of ['cancelled', 'error']) {
    api.observeTasks([event(one, status, advance())], []);
    balance -= 5;
    const task = event(one, status, advance(), status);
    assert.equal((await result(api.observeTasks([], [task]), task)).relay.last.status, 'unknown');
  }
  assert.equal(api.snapshot(one).relay.today.value, 10);
  assert.equal(state.requests.length, 3);
});

// 自然日只合并两次同日读取，换时区和休眠后不能直接沿用旧基线。
test('今日消费按账本时区切日，切换时区及休眠期间保留未知边界', { timeout: 8000 }, async (t) => {
  const { api, advance, state } = await fixture(t, Date.UTC(2026, 11, 21, 15, 58));
  let balance = 100;
  state.reply = () => Response.json({ balance });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  balance = 98;
  advance(60000);
  await api.refreshOne(one, true);
  assert.equal(api.snapshot(one).relay.today.value, 2);
  api.observeTasks([event(one, 'sleeping', advance())], []);
  advance(60000);
  api.resume();
  assert.equal(api.snapshot(one).relay.today, null);
  balance = 92;
  const task = event(one, 'sleeping', advance());
  const after = await result(api.observeTasks([], [task]), task);
  assert.equal(after.relay.last.status, 'unknown');
  assert.equal(after.relay.today, null);
  advance();
  balance = 91;
  await api.refreshOne(one, true);
  assert.equal(api.snapshot(one).relay.today.value, 1);
  api.setTimezone('UTC');
  assert.equal(api.snapshot(one).relay.today, null);
  advance();
  balance = 88;
  await api.refreshOne(one, true);
  assert.equal(api.snapshot(one).relay.today, null);
});

// 观测文件无法写入时，余额与已用额度仍走正常查询和界面状态。
test('观测缓存保存失败不会影响 API 用量', async (t) => {
  const { api, state } = await fixture(t);
  await fs.mkdir(api.observationsFile);
  state.reply = () => Response.json({ balance: 13 });
  await api.save(one, { type: 'sub2api', url: site, secret: credential });
  await api.refreshOne(one);
  await api.observationsSaved;
  assert.equal(api.snapshot(one).error, null);
  assert.equal(api.snapshot(one).relay.balance.value, 13);
  await assert.rejects(fs.stat(api.observationsFile + '.tmp'), { code: 'ENOENT' });
});

// 真实日志经过独立任务 Worker 到 Monitor，测试不手动调用计费入口。
test('真实任务日志在免打扰期间触发刷新，通用错误与子代理不会抢占结束边界', { timeout: 10000 }, async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-relay-log-'));
  const home = path.join(await fs.realpath(directory), 'fixture');
  const sessions = path.join(home, 'sessions');
  await fs.mkdir(sessions, { recursive: true });
  let balance = 30, reads = 0;
  const api = new ApiUsageSources(directory, {
    seal: async (value) => Buffer.from(value).toString('base64'),
    unseal: async (value) => Buffer.from(value, 'base64').toString('utf8'),
    fetch: () => { reads++; return Response.json({ balance }); },
  });
  const monitor = new Monitor(directory, { testMode: true, apiUsage: api });
  t.after(async () => {
    await monitor.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  // 每次等待批次处理完才追加下一个边界，独立验证开始与完成消息。
  const readBatch = async () => (await once(monitor.taskWorker, 'message', { signal: AbortSignal.timeout(5000) }))[0];
  // 所有日志文件与设置只使用刚建立的临时实例目录。
  const line = (type, payload) => JSON.stringify({ type, payload, timestamp: new Date().toISOString() }) + '\n';
  const id = homeId(home);
  await api.save(id, { type: 'sub2api', url: site, secret: credential });
  // 免打扰区间包住当前时间，两种提醒都不触发；测试仍要求实际请求。
  const hour = new Date().getUTCHours();
  await monitor.settingsStore.save({ manualHomes: [home], notifications: false, subagentNotifications: true,
    timezone: 'UTC', quietStart: String(hour).padStart(2, '0') + ':00',
    quietEnd: String((hour + 2) % 24).padStart(2, '0') + ':00' });
  const notices = [];
  monitor.on('notice', (notice) => notices.push(notice));
  await monitor.start();
  await api.refreshOne(id);
  await delay(20);
  const file = path.join(sessions, 'main.jsonl');
  const started = readBatch();
  await fs.writeFile(file, line('session_meta', { id: 'main' }) + line('event_msg', { type: 'task_started', turn_id: 'turn' }));
  monitor.reconcileTaskLogs();
  assert.equal((await started).type, 'task-starts');
  assert.deepEqual(monitor.workingHomes(), [id]);
  assert.equal(reads, 1);
  const child = readBatch();
  await fs.appendFile(file, line('event_msg', { type: 'error', turn_id: 'turn' }));
  await fs.writeFile(path.join(sessions, 'child.jsonl'), line('session_meta', { id: 'child', source: { subagent: {} } })
    + line('event_msg', { type: 'task_complete', turn_id: 'child' }));
  monitor.reconcileTaskLogs();
  await child;
  assert.deepEqual(monitor.workingHomes(), [id]);
  assert.equal(reads, 1);
  balance = 26;
  const completed = readBatch();
  await fs.appendFile(file, line('event_msg', { type: 'task_complete', turn_id: 'turn' }));
  monitor.reconcileTaskLogs();
  await completed;
  assert.deepEqual(monitor.workingHomes(), []);
  const deadline = Date.now() + 5000;
  while (!api.snapshot(id).relay.last?.amount && Date.now() < deadline) await delay(20);
  assert.equal(api.snapshot(id).relay.last?.amount?.value, 4);
  assert.equal(reads, 2);
  assert.deepEqual(notices, []);
});
