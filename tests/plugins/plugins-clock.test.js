import test from 'node:test';
import assert from 'node:assert/strict';
import { PluginClock, activeWindow, calendar } from '../../src/core/plugin-clock.js';
import { WATER_ID, readPluginFolder } from '../../src/core/plugin-package.js';

// 隔离时区与系统时间，验证真实喝水规则避免等待 45 分钟。
test('间隔从生效、唤醒及免打扰结束重新计时，停用不再安排任务', async () => {
  const pkg = await readPluginFolder('plugins/water/package', WATER_ID);
  const item = { pkg, state: { enabled: true, settings: pkg.defaults, id: pkg.manifest.id } };
  const events = [],
    prefs = { timezone: 'UTC', quietStart: '10:00', quietEnd: '11:00' };
  const clock = new PluginClock(
    () => [item],
    () => prefs,
    (_, r) => events.push(r.id)
  );
  const at = (time) => Date.parse('2026-02-02T' + time + ':00Z');
  for (const time of ['08:59', '09:00', '09:44', '09:45', '10:00', '10:30', '11:00', '11:44']) clock.tick(at(time));
  assert.deepEqual(events, ['break']);
  clock.pause();
  clock.suspended = false;
  clock.tick(at('11:25'));
  clock.tick(at('12:09'));
  assert.equal(events.length, 1);
  clock.tick(at('12:10'));
  assert.equal(events.length, 2);
  item.state.enabled = false;
  assert.equal(clock.tick(at('12:55')), Infinity);
  assert.equal(events.length, 2);
});

// 跨午夜的后半段仍属于前一晚的运行窗口。
test('跨夜时段、日界与固定钟点去重', () => {
  const hours = { start: '23:00', end: '03:00', days: [1] };
  const now = Date.parse('2026-02-03T01:15:00Z');
  assert.ok(activeWindow(hours, {}, calendar(now, 'UTC')));
  assert.ok(!activeWindow(hours, {}, calendar(now + 2 * 3600000, 'UTC')));
  let count = 0;
  const item = { pkg: { spec: { rules: [{ on: 'clock', at: '01:15' }] } }, state: { enabled: true, settings: {} } };
  const clock = new PluginClock(
    () => [item],
    () => ({ timezone: 'UTC' }),
    () => count++
  );
  clock.tick(now);
  clock.tick(now + 30000);
  assert.equal(count, 1);
});
