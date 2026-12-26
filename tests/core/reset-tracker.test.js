import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ResetTracker } from '../../src/core/reset-tracker.js';
import { resetPostUrl } from '../../src/shared/reset-history.js';

const latestId = '2128395632465576043';
const previousId = '2127987172976529572';

// 模拟来源站公布的公告字段，社区观察记录号与所引用的 X 帖可以不同。
function event(id, at, { type = 'regular', url = `https://x.com/thsottiaux/status/${id}`, source = 'webhook' } = {}) {
  return { tweet_id: id, announced_at: at, reset_type: type, tweet_url: url, source,
    text: 'The reset is complete.', display_text: '重置已经完成。' };
}

// JSON 代表站点给出的完整公告，统计显示值只出现在 Markdown。
function feed(events, scheduled = null) {
  return Response.json({ events, scheduled, stats: { total: events.length, last_reset_at: events[0]?.announced_at } });
}

// 相对时间、平均和最长等待刻意与样本间隔不同，验证应用逐字使用站点原值。
function summary(at, count, age = '6天前') {
  return new Response(`# Codex Resets\n\n## 最近重置\n\n**${age}** · \`${at}\` · 常规重置\n\n## 当前状态\n\n- **重置次数:** ${count}\n- **平均重置间隔:** 5.9天\n- **距上次重置:** 5.8天\n- **最长等待:** 67.7天\n\n## Codex 重置公告\n`);
}

// 每个测试只使用隔离目录，重启时从同一目录读提醒去重状态。
async function fixture(t, fetch, now) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-resets-'));
  const tracker = new ResetTracker(directory, { fetch, now });
  const snapshots = [];
  tracker.on('change', (state) => snapshots.push(state));
  t.after(async () => {
    await tracker.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await tracker.start();
  tracker.setLocale('zh-CN');
  return { tracker, snapshots, directory };
}

// 社区观察也参与完整历史，跳转使用站点登记的 X 地址而不是拼接记录编号。
test('公告和展示统计直接使用站点公布的内容', async (t) => {
  const at = '2026-12-03T07:47:17.000Z';
  const x = 'https://x.com/thsottiaux/status/2092311059197808936';
  const observedId = 'observed-20260825T143200Z';
  const records = [event(latestId, at), event(observedId, '2026-08-25T14:32:00.000Z', { source: 'observed', url: x })];
  const { tracker, snapshots } = await fixture(t, async (url) => url.endsWith('.md') ? summary(at, 2) : feed(records));
  tracker.setVisible(true);
  await tracker.refresh();
  const snapshot = snapshots.at(-1);
  assert.deepEqual(snapshot.summary, { at: Date.parse(at), relative: '6天前', count: '2', average: '5.9天', longest: '67.7天' });
  assert.deepEqual(snapshot.records.map((row) => row.id), [latestId, observedId]);
  assert.equal(snapshot.records[0].translation, '重置已经完成。');
  assert.equal(snapshot.records[0].text, 'The reset is complete.');
  assert.equal(snapshot.records[1].observed, true);
  assert.equal(tracker.postUrl(observedId), x);
  assert.equal(tracker.postUrl('2092311059197808936'), null);
  assert.equal(resetPostUrl('https://x.com.example.com/thsottiaux/status/1'), null);
});

// 同一批记录重复同步时只更新统计显示，页面重新进入也沿用已经安排好的检查时间。
test('切页保留检查间隔，统计变化与公告重绘相互独立', async (t) => {
  const at = '2026-12-03T07:47:17.000Z';
  let age = '6天前', events = [event(latestId, at)];
  const { tracker, snapshots } = await fixture(t, async (url) => url.endsWith('.md') ? summary(at, events.length, age) : feed(events));
  tracker.setVisible(true);
  await tracker.refresh();
  const first = snapshots.at(-1), nextCheck = tracker.nextCheck;
  tracker.setVisible(false);
  tracker.setVisible(true);
  assert.equal(tracker.nextCheck, nextCheck);
  age = '7天前';
  await tracker.refresh();
  assert.equal(snapshots.at(-1).summary.relative, age);
  assert.equal(snapshots.at(-1).recordsRevision, first.recordsRevision);
  events = [{ ...events[0], display_text: '重置现已完成。' }];
  await tracker.refresh();
  assert.equal(snapshots.at(-1).recordsRevision, first.recordsRevision + 1);
});

// 来源按钮与数据使用相同语言，港繁和台繁共用站点的繁体内容。
test('来源链接与六套界面语言对应', async (t) => {
  const { tracker, snapshots } = await fixture(t, null);
  for (const [locale, source] of [['en-US', 'en'], ['zh-CN', 'zh-CN'], ['zh-HK', 'zh-TW'], ['zh-TW', 'zh-TW'], ['ja-JP', 'ja'], ['ko-KR', 'ko']]) {
    tracker.setLocale(locale);
    assert.equal(snapshots.at(-1).language, source);
    assert.equal(tracker.sourceUrl, 'https://codex-resets.com' + (source === 'en' ? '' : `/${source}`));
  }
});

// 有些时间点站点两个端点刚好不同步，不能沿用先前的值或自己补齐。
test('统计缺失或与记录批次不同就留空，请求失败后不展示旧公告', async (t) => {
  const at = '2026-12-03T07:47:17.000Z';
  const entry = { ...event(latestId, at), display_text: '' };
  let mode = 'ok';
  const { tracker, snapshots } = await fixture(t, async (url) => {
    if (url.endsWith('.md')) return summary(mode === 'drift' ? '2026-12-01T00:00:00Z' : at, 1);
    if (mode === 'offline') throw new Error('网络不可用');
    return feed([entry]);
  });
  tracker.setVisible(true);
  await tracker.refresh();
  assert.equal(snapshots.at(-1).summary.relative, '6天前');
  assert.equal(snapshots.at(-1).records[0].translation, '');
  mode = 'drift';
  await tracker.refresh();
  assert.equal(snapshots.at(-1).summary, null);
  assert.equal(snapshots.at(-1).error, 'summary');
  assert.equal(snapshots.at(-1).records.length, 1);
  mode = 'offline';
  await tracker.refresh();
  assert.equal(snapshots.at(-1).error, 'feed');
  assert.deepEqual(snapshots.at(-1).records, []);
  assert.equal(snapshots.at(-1).latest, null);
  assert.equal(snapshots.at(-1).summary, null);
});

// 手动刷新复用在途请求，限流有明确等待时间。
test('并发刷新共用请求且遵守站点 Retry-After', async (t) => {
  let now = Date.UTC(2026, 11, 9), calls = 0;
  const at = '2026-12-03T07:47:17.000Z';
  const { tracker, snapshots } = await fixture(t, async (url, options) => {
    calls++;
    assert.equal(options.credentials, 'omit');
    if (url.endsWith('.md')) return summary(at, 1);
    return calls <= 2 ? new Response(null, { status: 429, headers: { 'Retry-After': '180' } }) : feed([event(latestId, at)]);
  }, () => now);
  tracker.setVisible(true);
  const pending = tracker.refresh();
  assert.equal(tracker.refresh(), pending);
  await pending;
  assert.equal(snapshots.at(-1).retryAt, now + 180_000);
  await tracker.refresh();
  assert.equal(calls, 2);
  now += 180_001;
  await tracker.refresh();
  assert.equal(calls, 4);
  assert.equal(snapshots.at(-1).error, null);
  assert.equal(snapshots.at(-1).retryAt, null);
});

// 旧版和新版使用同一份提醒设置，已通知原帖跨重启不重复。
test('开启后只提醒新 Tibo 公告，社区观察不触发系统通知', async (t) => {
  const old = event(previousId, '2026-12-01T01:00:00Z');
  const upcoming = { ...event(latestId, '2026-12-03T00:00:00Z'), scheduled_for: null };
  const observed = event('observed-20261203T010000Z', '2026-12-03T01:00:00Z', {
    source: 'observed', url: 'https://x.com/thsottiaux/status/2129999999999999999',
  });
  let announcements = [old], scheduled = upcoming, now = Date.UTC(2026, 11, 2);
  const api = async () => feed(announcements, scheduled);
  const { tracker, directory } = await fixture(t, api, () => now);
  const notices = [];
  tracker.on('announcement', (record) => notices.push(record.id));
  await tracker.setReminders(true);
  now += 2 * 86_400_000;
  await tracker.refresh();
  await tracker.stop();
  scheduled = null;
  announcements = [observed, upcoming, old];
  const reopened = new ResetTracker(directory, { fetch: api, now: () => now });
  t.after(() => reopened.stop());
  reopened.on('announcement', (record) => notices.push(record.id));
  await reopened.start();
  await reopened.refresh();
  assert.deepEqual(notices, [latestId]);
});
