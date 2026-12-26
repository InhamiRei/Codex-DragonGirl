import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { normalizeDailyActivity } from '../../src/core/account-activity.js';
import { readAccountActivity } from '../../src/core/rpc.js';
import { digest } from '../../src/core/usage-parser.js';
import { defaultText } from '../../src/shared/i18n.js';
import { Monitor } from '../../src/main/monitor.js';

const buckets = [{ startDate: '2026-01-01', tokens: 0 }, { startDate: '2024-02-29', tokens: 72491 }];

// 日期按原文使用，零与缺失分开。同一日期的相同副本不能翻倍。
test('官方每日用量保留闰日与零值，缺失日期不补零', () => {
  assert.deepEqual(normalizeDailyActivity(null), {});
  assert.deepEqual(normalizeDailyActivity([]), {});
  assert.deepEqual(normalizeDailyActivity([...buckets, ...buckets]), { '2024-02-29': 72491, '2026-01-01': 0 });
});

// 日期冲突、错误类型和越界数值都不能静默进入年度统计。
test('拒绝冲突、无效日期以及不安全的计数', () => {
  for (const startDate of ['2026-02-29', '2026-1-02', '2026-01-01T00:00Z', '__proto__', null])
    assert.throws(() => normalizeDailyActivity([{ startDate, tokens: 1 }]));
  for (const tokens of [1, -1, 1.5, '3', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => normalizeDailyActivity([...buckets, { startDate: '2026-01-01', tokens }]));
  assert.throws(() => normalizeDailyActivity([...buckets, { startDate: '2026-04-01', tokens: Number.MAX_SAFE_INTEGER }]));
  assert.throws(() => normalizeDailyActivity({}));
});

// 走真实子进程测试乱序消息、老版本的空参数重试、网络超时和错误脱敏。
test('官方活动独立查询并核对同一会话账户，旧 CLI、超时与退出均可恢复', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-daily-rpc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'fixture.cjs');
  await fs.writeFile(script, `
const fs = require('node:fs');
const mode = process.argv[2];
let activity;
// 先返回额度，再发送每日记录，模拟两个应答到达顺序变化。
require('node:readline').createInterface({input:process.stdin}).on('line', line => {
  const {id, method, params} = JSON.parse(line);
  if (!id) return;
  fs.appendFileSync(__filename+'.calls', method+'\\n');
  const send = msg => console.log(JSON.stringify(msg));
  if (method === 'initialize') return send({id, result:{}});
  if (method === 'account/usage/read') { activity=id; return; }
  if (method !== 'account/rateLimits/read') process.exit(2);
  if (params !== null) return send({id,error:{code:-32602}});
  send({id,result:{accountId:process.env.CODEX_HOME}});
  if (mode === 'wait') return;
  if (mode === 'old') return send({id:activity,error:{code:-32601,message:'sensitive'}});
  send({id:activity,result:{summary:{private:'not-for-display'},dailyUsageBuckets:${JSON.stringify(buckets)}}});
});`);
  // 传入指定的测试目录，不启动机器上已登录的 Codex。
  const query = (mode, options = {}) => readAccountActivity(dir, {
    executable: process.execPath, prefixArgs: [script, mode], timeout: 5000, ...options,
  });
  assert.deepEqual(await query('ok'), { accountId: dir, buckets });
  assert.deepEqual((await fs.readFile(script + '.calls', 'utf8')).trim().split('\n'),
    ['initialize', 'account/usage/read', 'account/rateLimits/read', 'account/rateLimits/read']);
  await assert.rejects(query('old'), { message: defaultText('diagnostic.unsupported') });
  await assert.rejects(query('wait', { timeout: 250 }), /timeout/);
  const controller = new AbortController();
  const pending = query('wait', { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, /已取消/);
});

// 两个真实目录共享账户摘要，读数按账户合并，原始账户名称不返回界面。
function fixture(reader) {
  const monitor = new Monitor(os.tmpdir(), { testMode: true, activityReader: reader });
  monitor.instances = ['a', 'b'].map(id => ({ id, home: id, processes: [] }));
  for (const { id } of monitor.instances)
    monitor.readings.set(id, { account: { type: 'chatgpt' }, identity: digest('sample') });
  return monitor;
}

// 同一账户并发查询期间不能重复启动 CLI 或写入本地账户、预算与额度状态。
test('共享账户仅发起一次官方查询，活动不写入额度缓存', async () => {
  let calls = 0;
  const monitor = fixture(async home => {
    calls++;
    assert.equal(home, 'a');
    return { accountId: 'sample', buckets };
  });
  const before = structuredClone(monitor.readings);
  const [a, b] = await Promise.all(monitor.instances.map(({ id }) =>
    monitor.readDailyActivity({ id, identity: digest('sample') })));
  assert.equal(calls, 1);
  assert.deepEqual(a, b);
  assert.deepEqual(a.daily, normalizeDailyActivity(buckets));
  assert.deepEqual(Object.keys(a).sort(), ['daily', 'fetchedAt']);
  assert.deepEqual(monitor.readings, before);
  assert.equal(monitor.activityRequests.size + monitor.controllers.size, 0);
});

// 对已切换、未知和 API Key 实例禁止使用旧登录结果。
test('拒绝目录移除、用户切换、接口身份不符与未注册目录', async () => {
  const query = { id: 'a', identity: digest('sample') };
  const monitor = fixture(async () => ({ accountId: 'wrong', buckets }));
  assert.deepEqual(await monitor.readDailyActivity(query), { error: 'activity.changed' });
  monitor.activityReader = async () => ({ accountId: 'sample', buckets });
  const pending = monitor.readDailyActivity(query);
  monitor.readings.get('a').identity = digest('other');
  assert.deepEqual(await pending, { error: 'activity.changed' });
  monitor.readings.get('a').identity = query.identity;
  const removed = monitor.readDailyActivity(query);
  monitor.instances = monitor.instances.slice(1);
  assert.deepEqual(await removed, { error: 'activity.changed' });
  assert.deepEqual(await monitor.readDailyActivity(query), { error: 'activity.changed' });
  monitor.readings.get('b').account.type = 'apiKey';
  assert.deepEqual(await monitor.readDailyActivity({ ...query, id: 'b' }), { error: 'activity.unavailable' });
});

// 初始化、未登录和接口不可用时，不能用两个空身份通过校验。
test('未确认登录或无法查询订阅用量时不启动日用量请求', async () => {
  let calls = 0;
  const monitor = fixture(async () => { calls++; return { accountId: 'sample', buckets }; });
  monitor.readings.get('a').identity = null;
  assert.deepEqual(await monitor.readDailyActivity({ id: 'a', identity: null }), { error: 'activity.changed' });
  monitor.readings.get('b').quotaUnavailable = true;
  assert.deepEqual(await monitor.readDailyActivity({ id: 'b', identity: digest('sample') }), { error: 'activity.unavailable' });
  assert.equal(calls, 0);
});

// 服务错误只返回固定文案，重试成功后不能残留上次的失败。
test('限流与错误不泄露报文，之后可以重新读取', async () => {
  const query = { id: 'b', identity: digest('sample') };
  const monitor = fixture(async () => { throw new Error('429 private'); });
  assert.deepEqual(await monitor.readDailyActivity(query), { error: 'activity.rate-limit' });
  monitor.activityReader = async () => { throw new Error('service private'); };
  assert.deepEqual(await monitor.readDailyActivity(query), { error: defaultText('diagnostic.query') });
  monitor.activityReader = async () => ({ accountId: 'sample', buckets: null });
  assert.deepEqual((await monitor.readDailyActivity(query)).daily, {});
});
