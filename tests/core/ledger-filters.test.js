import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Ledger } from '../../src/core/ledger.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { priceUsage } from '../../src/core/usage-parser.js';
import { ledgerQuery, projectName, projectOptions, rangeDays } from '../../src/shared/ledger-filter.js';

const example = {
  time: Date.parse('2026-12-12T12:00:00Z'), model: 'gpt-6.3-astra', tier: 'default',
  input_tokens: 1000, cached_input_tokens: 0, cache_write_input_tokens: 0, output_tokens: 0,
};

// 快捷范围在查询时计算，手选日期在切换时区后重新换算。
test('相对日期随自然日滚动，手选日期按新的时区换算，结束日包含夏令时的整天', () => {
  const rolling = { range: 'today', fromDay: '2026-12-31', toDay: '2026-12-31', home: 'a' };
  assert.deepEqual(ledgerQuery(rolling, 'UTC', '2027-01-01'), {
    home: 'a', from: Date.parse('2027-01-01T00:00Z'), to: Date.parse('2027-01-02T00:00Z'),
  });
  assert.deepEqual(rangeDays('7', '2027-01-01'), { fromDay: '2026-12-26', toDay: '2027-01-01' });
  assert.deepEqual(rangeDays('30', '2026-03-01'), { fromDay: '2026-01-31', toDay: '2026-03-01' });
  assert.deepEqual(rangeDays('month', '2028-02-29'), { fromDay: '2028-02-01', toDay: '2028-02-29' });
  assert.deepEqual(ledgerQuery({ range: 'all' }, 'UTC', '2027-01-01'), {});
  const fixed = { fromDay: '2026-03-08', toDay: '2026-03-08' };
  assert.deepEqual(ledgerQuery(fixed, 'Asia/Shanghai'), {
    from: Date.parse('2026-03-07T16:00Z'), to: Date.parse('2026-03-08T16:00Z'),
  });
  const spring = ledgerQuery(fixed, 'America/Los_Angeles');
  assert.equal(spring.to - spring.from, 23 * 3600000);
  const fall = ledgerQuery({ fromDay: '2026-11-01', toDay: '2026-11-01' }, 'America/Los_Angeles');
  assert.equal(fall.to - fall.from, 25 * 3600000);
});

// 模拟跨平台混合账本。
test('项目名兼容两种路径分隔符，同名目录保留完整路径以供区分', () => {
  const projects = ['C:\\work\\demo\\', '/example/demo', 'D:\\test\\单独项目'];
  assert.deepEqual(projects.map(projectName), ['demo', 'demo', '单独项目']);
  assert.deepEqual(projectOptions(projects), [
    [projects[0], projects[0]], [projects[1], projects[1]], [projects[2], '单独项目'],
  ]);
  assert.equal(projectName('/'), '/');
  assert.equal(projectName('D:\\'), 'D:\\');
  assert.deepEqual(projectOptions(['']), []);
  assert.equal(projectName(''), '');
});

// 自定义费率不能让更早的请求丢失原本有效的估算。
test('自定义费率仅覆盖生效后的请求，之前的记录继续匹配当时的内置费率', () => {
  const effective = '2026-12-13T00:00:00Z';
  const { prices } = normalizeSettings({ prices: {
    [example.model]: { input: 7, cached: 1, output: 3, effective },
  } });
  for (const tier of ['default', 'priority', 'batch', 'flex']) {
    const earlier = { ...example, tier, time: Date.parse(effective) - 1 };
    assert.deepEqual(priceUsage(earlier, prices), priceUsage(earlier));
  }
  assert.deepEqual(priceUsage({ ...example, time: Date.parse(effective) }, prices), { amount: 0.007, reason: null });
  const unknown = { ...example, model: 'custom' };
  assert.equal(priceUsage(unknown, { custom: prices[example.model] }).reason, 'price-period');
});

// 有效的零费率和未配置费率必须区分。
test('缓存写入显式设为零时保留零价，未提供时才按输入价估算', () => {
  const request = { ...example, model: 'custom', cache_write_input_tokens: 1000 };
  const rate = { input: 8, cached: 1, output: 3 };
  for (const [fields, amount] of [[{ cacheWrite: 0 }, 0], [{}, 0.008], [{ cacheWrite: 10 }, 0.01]]) {
    const { prices } = normalizeSettings({ prices: { custom: { ...rate, ...fields } } });
    assert.deepEqual(priceUsage(request, prices), { amount, reason: null });
  }
});

// 通过真实日志解析、SQLite 筛选和汇总检查各种速度名称。
test('按速度筛选时汇总和导出覆盖同一档的不同日志名称，原始字段保持原值', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-ledger-tier-'));
  const ledger = new Ledger(path.join(dir, 'ledger.sqlite'));
  t.after(async () => {
    ledger.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  const tiers = ['default', 'auto', 'standard', 'fast', 'priority', 'ultrafast', 'flex', 'batch', 'unknown'];
  const log = path.join(dir, 'test.jsonl');
  const events = [{ type: 'session_meta', payload: { id: 'thread' } }];
  for (const tier of tiers) {
    events.push({ type: 'turn_context', payload: { model: example.model, turn_id: tier, service_tier: tier } },
      { type: 'token_usage_record', payload: { response_id: tier, usage: { input_tokens: 1000 } } });
  }
  await fs.writeFile(log, events.map((event, i) =>
    JSON.stringify({ timestamp: new Date(example.time + i).toISOString(), ...event }) + '\n').join(''));
  await ledger.scanFile(log, 'home');
  assert.equal(ledger.report().total, 9000);
  for (const [tier, expected] of [
    ['priority', ['fast', 'priority']], ['fast', ['fast', 'priority']],
    ['default', ['default', 'auto', 'standard']], ['standard', ['default', 'auto', 'standard']],
    ['auto', ['default', 'auto', 'standard']],
    ['unknown', ['unknown']], ['batch', ['batch']], ['ultrafast', ['ultrafast']], ['flex', ['flex']],
  ]) {
    const filter = { home: 'home', tier, from: example.time, to: example.time + 1000 };
    assert.deepEqual(ledger.rows(filter).map(row => row.tier), expected);
    assert.equal(ledger.report(filter).total, expected.length * 1000);
    assert.equal(ledger.report({ ...filter, home: 'other' }).total, 0);
  }
});

// 快速与弹性填零是有效设置，既不能回退到标准倍率，也不能把 Flex 套到 Batch。
test('快速和弹性显式零倍率保留，批处理沿用独立价格', () => {
  const { prices } = normalizeSettings({ prices: {
    [example.model]: { input: 8, cached: 1, output: 3, fast: 0, flex: 0 },
  } });
  for (const tier of ['fast', 'priority', 'flex'])
    assert.deepEqual(priceUsage({ ...example, tier }, prices), { amount: 0, reason: null });
  assert.deepEqual(priceUsage({ ...example, tier: 'batch' }, prices), { amount: 0.004, reason: null });
  assert.deepEqual(priceUsage({ ...example, tier: 'typo' }, prices), { amount: null, reason: 'tier-price' });
});
