import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeSettings, isQuiet, SettingsStore } from '../../src/core/settings.js';
import { Monitor } from '../../src/main/monitor.js';
import { dayKey, midnight, nextDay, quotaResetTime, resolveTimeZone, systemTimeZone } from '../../src/shared/time.js';

// 只在独立测试进程内模拟旅行，不能更改系统偏好。
function simulateZone(t, zone) {
  const previous = process.env.TZ;
  t.after(() => {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  });
  process.env.TZ = zone;
}

// 设置持久化不能把「自动」改成打开程序那一刻的时区，也不能覆盖旧版固定选项。
test('自动时区与旧版固定时区均能保存重启，损坏的导入值回退到自动', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-timezone-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  for (const timezone of [undefined, 'invalid/not-a-zone', ['UTC'], 42, null, {}, '']) {
    assert.equal(normalizeSettings({ timezone }).timezone, 'system');
  }
  for (const timezone of ['system', 'Asia/Shanghai', 'UTC', 'Asia/Tokyo', 'America/Los_Angeles',
    'Europe/London', 'Pacific/Chatham', 'US/Eastern', 'Asia/Kathmandu']) {
    await new SettingsStore(directory).save({ timezone });
    assert.equal((await new SettingsStore(directory).load()).timezone, timezone);
  }
});

// 观察实际格式器缓存、气泡跨日文本和安静时段，不能只更新时区选择框。
test('跟随系统时气泡和免打扰使用同一时区，运行中切换后旧格式器失效', t => {
  simulateZone(t, 'UTC');
  const settings = normalizeSettings({ quietStart: '23:30', quietEnd: '05:20' });
  const now = Date.parse('2026-06-01T18:00Z'), reset = Date.parse('2026-06-01T19:30Z');
  assert.equal(resolveTimeZone(settings.timezone), 'UTC');
  assert.equal(isQuiet(settings, new Date(now)), false);
  assert.equal(quotaResetTime(reset, settings.timezone, now).text, '19:30 重置');
  process.env.TZ = 'Asia/Kathmandu';
  assert.equal(isQuiet(settings, new Date(now)), true);
  assert.equal(quotaResetTime(reset, settings.timezone, now).text, '06.02 01:15 重置');
  assert.ok(quotaResetTime(reset, settings.timezone, now).title.includes(systemTimeZone()));
  assert.equal(resolveTimeZone('UTC'), 'UTC');
  assert.equal(dayKey(reset, 'UTC'), '2026-06-01');
  assert.equal(dayKey(reset), '2026-06-02');
});

// 零点不存在、重复、非整数小时偏移以及整天跳过均应使用有效自然日边界。
test('午夜切换夏令时、半小时夏令时和跨国际日期变更线的日期连续', () => {
  for (const [zone, day, iso, hours] of [
    ['America/Santiago', '2024-09-08', '2024-09-08T04:00Z', 23],
    ['America/Havana', '2025-11-02', '2025-11-02T04:00Z', 25],
    ['Australia/Lord_Howe', '2026-04-05', '2026-04-04T13:00Z', 24.5],
    ['Asia/Kathmandu', '2026-01-01', '2025-12-31T18:15Z', 24],
    ['Pacific/Apia', '2011-12-30', '2011-12-30T10:00Z', 0],
  ]) {
    const at = midnight(day, zone);
    assert.equal(at, Date.parse(iso), zone);
    assert.ok(dayKey(at - 1, zone) < day && dayKey(at, zone) >= day);
    assert.equal(midnight(nextDay(day), zone) - at, hours * 3600000);
  }
  assert.throws(() => midnight('2026-02-29', 'UTC'));
});

// 真实工作线程必须在同一自然日、没有新日志的情况下也能按新时区重建每日汇总。
test('系统时区改变时使账本缓存失效，手动选择保持固定且不重扫文件', async t => {
  simulateZone(t, 'UTC');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-zone-worker-'));
  const home = path.join(directory, 'home'), sessions = path.join(home, 'sessions');
  const monitor = new Monitor(directory, { testMode: true });
  t.after(async () => { await monitor.stop(); await fs.rm(directory, { recursive: true, force: true }); });
  await fs.mkdir(sessions, { recursive: true });
  await monitor.settingsStore.save({ manualHomes: [home], timezone: 'system' });
  const timestamp = '2026-04-10T20:30:00Z';
  await fs.writeFile(path.join(sessions, 'sample.jsonl'), [
    { type: 'session_meta', payload: { id: 'sample' } },
    { type: 'token_usage_record', payload: { response_id: 'one', usage: { input_tokens: 75 } } },
  ].map(event => JSON.stringify({ timestamp, ...event })).join('\n') + '\n');
  await monitor.start();
  clearInterval(monitor.discoveryTimer);
  clearInterval(monitor.scanTimer);
  await monitor.request('scan');
  await monitor.summaryPromise;
  assert.deepEqual(monitor.summary.daily, { '2026-04-10': 75 });
  const initial = monitor.dataRevision;
  const messages = t.mock.method(monitor.worker, 'postMessage');
  process.env.TZ = 'Asia/Tokyo';
  await monitor.discover();
  assert.equal(monitor.snapshot().settings.timezone, 'system');
  assert.equal(monitor.snapshot().systemZone, 'Asia/Tokyo');
  assert.deepEqual((await monitor.request('report')).daily, { '2026-04-11': 75 });
  await monitor.summaryPromise;
  assert.ok(monitor.dataRevision > initial);
  assert.deepEqual(monitor.summary.daily, { '2026-04-11': 75 });
  await monitor.saveSettings({ ...monitor.settings, timezone: 'America/New_York' });
  assert.deepEqual((await monitor.request('report')).daily, { '2026-04-10': 75 });
  await monitor.summaryPromise;
  const pinned = monitor.dataRevision;
  process.env.TZ = 'Pacific/Auckland';
  await monitor.discover();
  assert.equal(monitor.timezone, 'America/New_York');
  assert.equal(monitor.dataRevision, pinned);
  const types = messages.mock.calls.map(({ arguments: [message] }) => message.type);
  assert.deepEqual(types.filter(type => type !== 'report'), ['preferences', 'preferences']);
});
