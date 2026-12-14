import test from 'node:test';
import assert from 'node:assert/strict';
import { Ledger } from '../src/core/ledger.js';
import { compactTokens } from '../src/shared/presentation.js';
import { defaultCatalog, useLanguage } from '../src/shared/i18n.js';
import { activityAccounts, activityCalendar, activityLevel, localActivityOnly, mergeActivity } from '../src/shared/activity.js';

// 同一登录的多个目录只取一份，API Key、网关和无法确认身份的目录不参与合计。
test('全部账户按身份分组，优先从正常实例读取', () => {
  const groups = activityAccounts([
    { id: 'a', identity: 'a1', error: 'offline' }, { id: 'b', identity: 'a1' },
    { id: 'c', identity: 'a2' }, { id: 'd', account: { type: 'apiKey' }, identity: 'key' },
    { id: 'unknown' }, { id: 'gateway', identity: 'gateway', quota: { gatewayUsage: {} } },
  ]);
  assert.deepEqual(groups.map(group => group.item.id), ['b', 'c']);
  assert.deepEqual(groups[0].ids, ['a', 'b']);
});

// 模拟多个目录、缺报、旧日志和独立 API 目录；所有记录使用相同的账本时区。
function localReport() {
  const rows = [
    ['a', 'home1', 1, 100], ['a', 'home2', 1, 17], ['a', 'home1', 2, 81],
    ['b', 'home3', 1, 30], ['b', 'home3', 2, 35], ['b', 'home3', 3, 31],
    ['', 'home1', 1, 140], ['', 'home1', 3, 14], ['', 'api', 1, 9],
  ].map(([account, home, day, total_tokens]) => ({
    account, home, total_tokens, time: Date.UTC(2026, 10, 30 + day - 1, 18),
    input_tokens: total_tokens, output_tokens: 0, cached_input_tokens: 0, cache_write_input_tokens: 0,
    reasoning_output_tokens: 0, model: 'unknown', thread: 'thread',
  }));
  return Ledger.prototype.report.call({ rows: () => rows }, {}, { timezone: 'Asia/Shanghai' }, true);
}

// 同一账户有多个实例只查一次，真实零值覆盖对应本机用量，其他账户仍按自己的记录补缺。
test('合计逐账户逐日使用官方值，API 目录独立，无法归属的旧记录不重复加入', () => {
  const report = localReport();
  const copy = JSON.stringify(report);
  assert.equal(report.activity.accounts.a['2026-12-01'], 117);
  const accounts = [
    { identity: 'a', daily: { '2026-12-01': 110, '2026-12-02': 0 } },
    { identity: 'a', daily: { '2026-12-01': 110, '2026-12-02': 0 } },
    { identity: 'b', daily: { '2026-12-02': 10, '2026-12-04': 15 } },
  ];
  const api = new Set(['api']);
  const merged = mergeActivity(accounts, report, {}, api);
  assert.deepEqual(merged.daily, { '2026-12-01': 149, '2026-12-02': 10, '2026-12-03': 45, '2026-12-04': 15 });
  assert.equal(merged.total, 219);
  assert.equal(merged.latest, '2026-12-04');
  const range = { fromDay: '2026-12-01', toDay: '2026-12-01' };
  assert.equal(mergeActivity(accounts, report, range, api).total, 149);
  accounts[2].daily['2026-12-01'] = 20;
  assert.equal(mergeActivity(accounts, report, range, api).total, 139);
  assert.equal(JSON.stringify(report), copy);
});

// 不支持或离线时保留全部本机日记录，成功过的同账户在短时故障期间仍可使用缓存。
test('本机回退、缓存、无记录和计数溢出都单独处理', () => {
  const report = localReport();
  for (const accounts of [[], [{ identity: 'a', daily: {} }], [{ identity: 'b', error: 'offline' }]]) {
    assert.deepEqual(mergeActivity(accounts, report).daily, report.daily);
    assert.equal(mergeActivity(accounts, report).total, report.total);
  }
  const cached = [{ identity: 'a', error: 'offline', daily: { '2026-12-02': 0 } }];
  assert.equal(mergeActivity(cached, report).cached, true);
  assert.equal(mergeActivity(cached, report).daily['2026-12-02'], 35);
  assert.equal(mergeActivity(cached, null).total, 0);
  assert.equal(mergeActivity([], null).total, null);
  assert.ok(mergeActivity([{ identity: 'a', daily: { a: Number.MAX_SAFE_INTEGER } },
    { identity: 'b', daily: { a: 1 } }], null).error);
});

// 无法拆分的官方汇总不覆盖精细筛选，年月和账户仍然可以查询官方记录。
test('仅细分筛选使用本机报告，首页与账本不共享账户分组', () => {
  assert.equal(localActivityOnly({ account: 'a', fromDay: '2026-12-01', range: 'today', model: '' }), false);
  for (const key of ['home', 'model', 'project', 'tier', 'source', 'thread'])
    assert.equal(localActivityOnly({ [key]: 'selected' }), true);
  assert.equal(Object.hasOwn(Ledger.prototype.report.call({ rows: () => [] }), 'activity'), false);
});

// 示例大数与日历零值的显示独立于底层统计精度。
test('账本大数缩写为万、亿，缺报、筛选范围外和零值互不混淆', () => {
  assert.equal(compactTokens(38266371719), '382.66亿');
  assert.equal(compactTokens(1234567), '123.46万');
  assert.equal(compactTokens(0), '0');
  const days = activityCalendar({ '2026-01-01': 98, '2026-01-02': 0 }, 2026, '2026-01-05',
    { fromDay: '2026-01-02' }).flatMap(week => week.days);
  assert.equal(days.find(d => d.day === '2026-01-01').inRange, false);
  assert.equal(days.find(d => d.day === '2026-01-02').recorded, true);
  assert.equal(days.find(d => d.day === '2026-01-03').recorded, false);
});

// 连续切换六种语言再切回中文，避免地区默认单位或格式缓存改变界面约定。
test('六语用量缩写与各自界面一致，香港繁中使用萬和億', () => {
  try {
    for (const [locale, small, large] of [
      ['zh-CN', '1.05万', '382.66亿'], ['en-US', '10.5K', '38.27B'],
      ['zh-HK', '1.05萬', '382.66億'], ['zh-TW', '1.05萬', '382.66億'],
      ['ja-JP', '1.05万', '382.66億'], ['ko-KR', '1.05만', '382.66억'],
      ['zh-CN', '1.05万', '382.66亿'],
    ]) {
      useLanguage({ locale, catalog: defaultCatalog });
      assert.equal(compactTokens(10500), small);
      assert.equal(compactTokens(38266371719), large);
    }
  } finally {
    useLanguage();
  }
});

// 跨年周只纳入当前年，未来日期不冒充零用量，累计值不重复计算周内记录。
test('活动图日、周和累计采用一致的年度范围', () => {
  const weeks = activityCalendar({ '2025-12-31': 50, '2026-01-01': 10, '2026-01-04': 20, '2026-01-05': 30, '2026-12-31': 40 }, 2026, '2026-10-28');
  assert.equal(weeks[0].days[0].day, '2025-12-29');
  assert.equal(weeks[0].value, 30);
  assert.equal(weeks[1].value, 30);
  assert.equal(weeks[1].cumulative, 60);
  assert.equal(weeks.at(-1).cumulative, 60);
  assert.equal(weeks.flatMap((week) => week.days).filter((day) => day.available).length, 301);
  assert.equal(weeks.at(-1).days.find((day) => day.day === '2026-12-31').available, false);
});

// 闰年应有完整的 366 天，缺失记录补零但不改变已存在的数值。
test('活动图覆盖闰日和空年份', () => {
  const days = activityCalendar({ '2024-02-29': 8 }, 2024, '2026-10-28').flatMap((week) => week.days);
  assert.equal(days.filter((day) => day.available).length, 366);
  assert.equal(days.find((day) => day.day === '2024-02-29').value, 8);
  assert.equal(activityCalendar({}, 2026, '2026-10-28').at(-1).cumulative, 0);
  assert.equal(activityLevel(0, 10), 0);
  assert.equal(activityLevel(0.01, 10), 1);
  assert.equal(activityLevel(10, 10), 4);
});
