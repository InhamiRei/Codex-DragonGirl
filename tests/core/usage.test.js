import test from 'node:test';
import assert from 'node:assert/strict';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { Ledger } from '../../src/core/ledger.js';
import { parserState, parseUsageEvent, estimateCost } from '../../src/core/usage-parser.js';
import { normalizeQuota, AlertTracker } from '../../src/core/quota.js';
import { discoverHomes } from '../../src/core/instances.js';
import { normalizeSettings, isQuiet } from '../../src/core/settings.js';
import { dayKey, midnight, nextDay, quotaResetTime } from '../../src/shared/time.js';
import { quotaAvailableWindows, quotaDisplayWindows, tokenDisplayParts } from '../../src/shared/presentation.js';
import { readAccount } from '../../src/core/rpc.js';
import { readRecentQuota } from '../../src/core/log-snapshot.js';

// 测试事件保留真实协议关键字段，不依赖任何用户历史内容。
const event = (type, payload, sec = 1) => ({
  type,
  payload,
  timestamp: `2026-10-28T01:00:${String(sec).padStart(2, '0')}Z`,
});
// 构造旧格式累计快照，验证新旧事件混用时不会重复计算。
const count = (n, sec) =>
  event(
    'event_msg',
    {
      type: 'token_count',
      info: { total_token_usage: { input_tokens: n, output_tokens: 0, total_tokens: n } },
    },
    sec,
  );
// 每个数据库测试都隔离文件目录，并在结束后关闭 WAL。
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-test-'));
  const ledger = new Ledger(path.join(dir, 'usage.sqlite'));
  t.after(async () => {
    ledger.close();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { dir, ledger };
}

// 五个独立账号、任意附加目录和符号链接归一化，防止双开数量写死。
test('自动发现五个目录并按 realpath 去重', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-homes-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.mkdir(path.join(root, '.codex'), { recursive: true });
  for (let i = 0; i < 4; i++)
    await fs.mkdir(path.join(root, '.cockpit_tools/instances/codex', String(i)), { recursive: true });
  const link = path.join(root, 'alias');
  await fs.symlink(path.join(root, '.codex'), link, process.platform === 'win32' ? 'junction' : 'dir');
  const home = await fs.realpath(path.join(root, '.codex'));
  const running = [{ home, pid: 101 }, { home: link, pid: 102 }];
  const homes = await discoverHomes(normalizeSettings({ manualHomes: [link] }), running, root);
  assert.equal(homes.length, 5);
  assert.equal(new Set(homes.map((h) => h.id)).size, 5);
  assert.deepEqual(homes.find(h => h.home === home).processes.map(p => p.pid), [101, 102]);
  // 重选默认目录或选中它的链接，不应把默认实例改名为目录名或链接名。
  for (const manualHomes of [[link], [home]]) {
    const [first] = await discoverHomes(normalizeSettings({ manualHomes }), running, root);
    assert.deepEqual([first.name, first.origin], ['默认 Codex', '默认目录']);
  }
});

// 真正的服务端窗口必须保留；只有周窗口时不会补出伪造 5h。
test('多桶额度、空重置时间与明确的零值', () => {
  const q = normalizeQuota({
    rateLimits: {},
    rateLimitsByLimitId: {
      codex: { primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: null } },
      other: { primary: { usedPercent: 0, windowDurationMins: 300 } },
    },
    ordinaryUsageAllowed: false,
    rateLimitResetCredits: { availableCount: 2, credits: null },
  });
  assert.equal(q.buckets.length, 2);
  assert.equal(q.buckets[0].windows.length, 1);
  assert.equal(q.buckets[0].windows[0].remaining, 0);
  assert.equal(q.buckets[0].windows[0].resetsAt, null);
  assert.equal(q.buckets[1].windows[0].remaining, 100);
  assert.equal(q.allowed, false);
  assert.equal(q.resetCredits.details, null);
});

// 周额度限制只作用于同桶真实 5h 的展示，原始使用量、重置时间与其他窗口均不变。
test('周额度耗尽时 5h 可用量归零，恢复后重新使用真实读数', () => {
  const fiveHour = Object.freeze({ id: 'primary', minutes: 300, remaining: 100,
    usedPercent: 0, resetsAt: 1900000000000 });
  const weekly = Object.freeze({ id: 'secondary', minutes: 10080, remaining: 0 });
  const daily = Object.freeze({ id: 'daily', minutes: 1440, remaining: 85 });
  const windows = Object.freeze([weekly, daily, fiveHour]);
  const blocked = quotaAvailableWindows(windows);
  assert.equal(blocked[2].remaining, 0);
  assert.equal(blocked[2].isBlockedByWeeklyLimit, true);
  assert.equal(blocked[2].usedPercent, fiveHour.usedPercent);
  assert.equal(blocked[2].resetsAt, fiveHour.resetsAt);
  assert.equal(blocked[0], weekly);
  assert.equal(blocked[1], daily);
  assert.equal(fiveHour.remaining, 100);
  assert.equal(fiveHour.isBlockedByWeeklyLimit, undefined);
  const recovered = [fiveHour, { ...weekly, remaining: 25 }];
  assert.equal(quotaAvailableWindows(recovered), recovered);
  assert.equal(quotaAvailableWindows(recovered)[0].remaining, 100);
  const otherBucket = [fiveHour, { ...weekly, remaining: 75 }];
  assert.equal(quotaAvailableWindows(otherBucket), otherBucket);
});

// 不足 1% 仍明确显示为不足 1，缺失或未知的周额度也不能误触发耗尽联动。
test('5h 可用量不受其他桶、未知或仍有余额的周窗口影响', () => {
  const fiveHour = { minutes: 300, remaining: 61 };
  for (const remaining of [0.4, 1, 100, null, undefined, NaN]) {
    const windows = [fiveHour, { minutes: 10080, remaining }];
    assert.equal(quotaAvailableWindows(windows), windows);
  }
  for (const windows of [[], [fiveHour], [fiveHour, { minutes: 1440, remaining: 0 }]])
    assert.equal(quotaAvailableWindows(windows), windows);
});

// 各档 Pro 的补位电量精确跟随周额度，零额度也同步归零，原始窗口始终不被改写。
test('Pro 单周额度生成明确标注无限制的 5h 展示行', () => {
  for (const plan of ['pro', 'prolite', 'promax']) {
    for (const remaining of [62, 0.4, 0]) {
      const weekly = Object.freeze({ label: '周额度', minutes: 10080, remaining,
        low: remaining <= 20, resetsAt: 1900000000000 });
      const windows = Object.freeze([weekly]);
      assert.equal(quotaDisplayWindows(windows, plan), windows);
      const result = quotaDisplayWindows(windows, plan, true);
      assert.equal(result.length, 2);
      assert.equal(result[0].label, '5 小时');
      assert.equal(result[0].minutes, 300);
      assert.equal(result[0].isUnlimited, true);
      assert.equal(result[0].resetsAt, null);
      assert.equal(result[0].remaining, weekly.remaining);
      assert.equal(result[0].low, weekly.low);
      assert.equal(result[1], weekly);
      assert.equal(windows.length, 1);
      assert.equal(weekly.isUnlimited, undefined);
    }
  }
});

// 未知套餐、非 Pro、多桶或已有真实 5h 时保留实际窗口，缺失字段不能被推断为无限制。
test('5h 展示补位不覆盖真实限制，也不扩展未知额度', () => {
  const weekly = { label: '周额度', minutes: 10080, remaining: 62 };
  const windows = [weekly];
  for (const plan of ['plus', 'unknown', 'apiKey', 'business', 'codex_future', undefined])
    assert.equal(quotaDisplayWindows(windows, plan, true), windows);
  for (const rows of [[], [{ ...weekly, minutes: null }],
    [{ label: '5 小时', minutes: 300 }, weekly], [weekly, { ...weekly }]])
    assert.equal(quotaDisplayWindows(rows, 'prolite', true), rows);
});

// 新版与旧版设置都默认隐藏补位行，只接受明确的布尔值。
test('Pro 的 5 小时展示偏好默认关闭', () => {
  assert.equal(normalizeSettings({ version: 1 }).showProFiveHourQuota, false);
  assert.equal(normalizeSettings({ showProFiveHourQuota: 'true' }).showProFiveHourQuota, false);
  assert.equal(normalizeSettings({ showProFiveHourQuota: true }).showProFiveHourQuota, true);
});

// 缺少偏好时采用标准速度的圆点，旧版雪量迁移到对应速度；新选择优先。
test('飘雪偏好兼容旧版本并校验导入值', () => {
  for (const input of [{}, { snowEnabled: 'false', snowSpeed: 'storm', snowStyle: 'invalid' }]) {
    const settings = normalizeSettings(input);
    assert.deepEqual([settings.snowEnabled, settings.snowSpeed, settings.snowStyle], [true, 'normal', 'dots']);
  }
  for (const [snowSize, speed] of [['small', 'slow'], ['medium', 'normal'], ['large', 'fast']]) {
    const migrated = normalizeSettings({ snowSize });
    assert.equal(migrated.snowSpeed, speed);
    assert.ok(!Object.hasOwn(migrated, 'snowSize'));
  }
  const saved = normalizeSettings({ snowEnabled: false, snowSpeed: 'slow', snowSize: 'large', snowStyle: 'crystals' });
  assert.deepEqual([saved.snowEnabled, saved.snowSpeed, saved.snowStyle], [false, 'slow', 'crystals']);
});

// 数量单位仅改变排版，普通数值、万、亿、万亿及未知文案都不能丢失或被重新计量。
test('气泡用量数字与数量单位分开显示', () => {
  for (const [text, number, unit] of [
    ['2715万', '2715', '万'], ['123.4万', '123.4', '万'], ['2.7亿', '2.7', '亿'],
    ['1.234万亿', '1.234', '万亿'], ['12,345万', '12,345', '万'],
    ['0', '0', ''], ['123456789', '123456789', ''], ['暂未统计', '暂未统计', ''],
  ]) assert.deepEqual(tokenDisplayParts(text), { number, unit });
});

// 紧凑重置时间遵循统计时区，跨日显示完整时分，缺失与到期不能被误报为新周期。
test('气泡重置时间区分当天、跨日、未知和等待刷新', () => {
  const now = Date.parse('2026-11-05T10:00:00+08:00');
  assert.equal(quotaResetTime(Date.parse('2026-11-05T13:27:00+08:00'), 'Asia/Shanghai', now).text, '13:27 重置');
  const weekly = quotaResetTime(Date.parse('2026-11-09T13:33:00+08:00'), 'Asia/Shanghai', now);
  assert.equal(weekly.text, '11.09 13:33 重置');
  assert.match(weekly.title, /2026-11-09 13:33.*Asia\/Shanghai/);
  assert.equal(quotaResetTime(Date.parse('2026-11-05T10:00:00Z'), 'America/Los_Angeles', now).text, '11.05 02:00 重置');
  assert.equal(quotaResetTime(Date.parse('2026-11-05T16:05:00Z'), 'Asia/Shanghai', now).text, '11.06 00:05 重置');
  for (const value of [undefined, null, NaN, Infinity, 0])
    assert.equal(quotaResetTime(value, 'Asia/Shanghai', now).text, '重置时间未知');
  assert.equal(quotaResetTime(now, 'Asia/Shanghai', now).text, '重置待刷新');
});

// 相同账户在多个实例出现，只触发一次额度提醒；旧数据不触发。
test('提醒按账户窗口去重且拒绝过期快照', () => {
  const q = normalizeQuota({
    rateLimits: { primary: { usedPercent: 90, windowDurationMins: 300, resetsAt: 1900000000 } },
  });
  const alerts = new AlertTracker();
  assert.equal(alerts.evaluate('a', q, 20).length, 1);
  assert.equal(alerts.evaluate('a', q, 20).length, 0);
  assert.equal(alerts.evaluate('b', q, 20).length, 1);
  assert.equal(alerts.evaluate('c', { ...q, capturedAt: 0 }, 20).length, 0);
});

// 增量、部分行、重复扫描和不同账号隔离采用真实文件写入验证。
test('增量账本处理半行和重复扫描，不串账号', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'one.jsonl');
  const rows = [
    event('session_meta', { id: 'one', creator_account_id: 'account-a' }, 0),
    event('event_msg', { type: 'task_started', turn_id: 't' }),
    count(100, 2),
    count(100, 3),
  ];
  await fs.writeFile(file, rows.map(JSON.stringify).join('\n') + '\n');
  await ledger.scanFile(file, 'a');
  assert.equal(ledger.report().total, 100);
  await ledger.scanFile(file, 'a');
  assert.equal(ledger.report().total, 100);
  const tail = JSON.stringify(count(170, 4));
  await fs.appendFile(file, tail.slice(0, 40));
  await ledger.scanFile(file, 'a');
  assert.equal(ledger.report().total, 100);
  await fs.appendFile(file, tail.slice(40) + '\n');
  await ledger.scanFile(file, 'a');
  assert.equal(ledger.report().total, 170);
  const second = path.join(dir, 'two.jsonl');
  await fs.writeFile(
    second,
    [event('session_meta', { id: 'two', creator_account_id: 'account-b' }, 0), count(250, 2)]
      .map(JSON.stringify)
      .join('\n') + '\n',
  );
  await ledger.scanFile(second, 'b');
  assert.equal(ledger.report({ home: 'a' }).total, 170);
  assert.equal(ledger.report({ home: 'b' }).total, 250);
  assert.equal(ledger.report().total, 420);
});

// 用一份真实 JSONL 依次写入请求明细和同请求的累计快照，跨日归组后仍按请求累计一次。
test('本机全历史累计在不同时区随新增请求增长，重复快照不改变总量', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'global-usage.jsonl');
  const thread = 'global-usage';
  const timestamps = ['2026-03-08T09:59:59Z', '2026-03-08T10:00:00Z',
    '2026-11-01T08:59:59Z', '2026-11-01T09:00:00Z', '2026-12-31T15:59:59Z', '2026-12-31T16:00:00Z'];
  const zones = ['America/Los_Angeles', 'Europe/Berlin', 'Asia/Shanghai', 'Asia/Kathmandu',
    'Australia/Lord_Howe', 'Pacific/Kiritimati', 'Pacific/Pago_Pago', 'UTC'];
  await fs.writeFile(file, JSON.stringify(event('session_meta', { id: thread, creator_account_id: 'fixture' })) + '\n');
  let total = 0;
  const recorded = [];

  // 分别核对每个时区的日分组与全部记录合计，避免日期边界吞掉或重复纳入日志。
  function verifyTotals() {
    for (const timezone of zones) {
      const expectedDays = {};
      for (const { timestamp, tokens } of recorded) {
        const day = dayKey(Date.parse(timestamp), timezone);
        expectedDays[day] = (expectedDays[day] || 0) + tokens;
      }
      const report = ledger.report({}, { timezone });
      assert.equal(report.total, total, timezone);
      assert.deepEqual(report.daily, expectedDays, timezone);
    }
  }

  for (const [index, timestamp] of timestamps.entries()) {
    const turn = 'turn-' + index;
    const tokens = (index + 1) * 100;
    const usage = { input_tokens: tokens, output_tokens: 0, total_tokens: tokens };
    recorded.push({ timestamp, tokens });
    total += tokens;
    const threadUsage = { input_tokens: total, output_tokens: 0, total_tokens: total };
    const record = { type: 'token_usage_record', timestamp, payload: {
      thread_id: thread, turn_id: turn, response_id: turn, usage, turn_token_usage: usage, thread_token_usage: threadUsage,
    } };
    await fs.appendFile(file, JSON.stringify(record) + '\n');
    await ledger.scanFile(file, 'home');
    verifyTotals();

    // 现代日志仍会追加兼容旧版本的快照，重扫和默认保留设置都不能把它当成额外用量。
    const snapshot = count(total, 0);
    snapshot.timestamp = new Date(Date.parse(timestamp) + 1).toISOString();
    await fs.appendFile(file, JSON.stringify(snapshot) + '\n');
    await ledger.scanFile(file, 'home');
    await ledger.scanFile(file, 'home');
    ledger.prune(normalizeSettings().retentionDays);
    verifyTotals();
  }
});

// 账本续读只忽略分支补写的中断，保留工作状态、用量和真正的停止结果。
test('分支补写的中断不会覆盖账本中侧边聊天的实际任务状态', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'side.jsonl');
  const meta = event('session_meta', { id: 'side', source: 'vscode', attached_thread: true, forked_from_id: 'parent' }, 1);
  const startedAt = Date.parse(meta.timestamp) / 1000;
  const ownStart = event('event_msg', { type: 'task_started', turn_id: 'own', started_at: startedAt }, 1);
  await fs.writeFile(file, [meta, ownStart, count(100, 1)].map(JSON.stringify).join('\n') + '\n');
  const working = await ledger.scanFile(file, 'home');
  assert.equal(working.status, 'working');

  const interrupted = { type: 'turn_aborted', reason: 'interrupted', started_at: startedAt };
  const inherited = event('event_msg', { ...interrupted, turn_id: 'parent-turn' }, 2);
  await fs.appendFile(file, JSON.stringify(inherited) + '\n');
  assert.deepEqual(await ledger.scanFile(file, 'home'), working);

  // 真正的同秒停止会写入 completed_at，即使耗时为零也仍是有效结果。
  const stopped = event('event_msg', { ...interrupted, turn_id: 'own', completed_at: startedAt, duration_ms: 0 }, 2);
  await fs.appendFile(file, JSON.stringify(stopped) + '\n');
  assert.equal((await ledger.scanFile(file, 'home')).status, 'cancelled');
  assert.equal(ledger.report().total, 100);
});

// 普通分支也可能补写中断。时间或结束原因无法确认时沿用既有通知语义。
test('普通分支识别补写中断，旧格式和其他停止原因仍有效', () => {
  const state = parserState();
  const meta = event('session_meta', { id: 'fork', source: 'cli', forked_from_id: 'parent' }, 1);
  const startedAt = Date.parse(meta.timestamp) / 1000;
  parseUsageEvent(meta, state, 'home');
  const marker = { type: 'turn_aborted', reason: 'interrupted', turn_id: 'turn', started_at: startedAt };
  assert.deepEqual(parseUsageEvent(event('event_msg', marker, 2), state, 'home'), {});
  for (const fields of [{ started_at: null }, { started_at: startedAt + 1 }, { reason: 'replaced' }, { duration_ms: 0 }]) {
    const stop = event('event_msg', { ...marker, ...fields }, 2);
    assert.equal(parseUsageEvent(stop, state, 'home').task?.status, 'cancelled');
  }
});

// 旧式普通分支会复制父会话的首行和轮次，并给复制的内容重新打上写入时间。
test('旧式分支保留自己的身份，复制来的开始和完成不改变任务状态', () => {
  const state = parserState();
  const meta = event('session_meta', { id: 'fork', source: 'vscode', forked_from_id: 'parent' }, 3);
  const createdAt = Date.parse(meta.timestamp) / 1000;
  parseUsageEvent(meta, state, 'home');
  parseUsageEvent(event('session_meta', { id: 'parent', source: 'vscode' }, 4), state, 'home');
  assert.equal(state.thread, 'fork');
  assert.equal(state.parent, 'parent');

  const oldStart = { type: 'task_started', turn_id: 'old', started_at: createdAt - 2 };
  const oldComplete = { ...oldStart, type: 'task_complete', completed_at: createdAt - 1, duration_ms: 1000 };
  parseUsageEvent(event('event_msg', oldStart, 4), state, 'home');
  assert.equal(state.status, 'unknown');
  assert.deepEqual(parseUsageEvent(event('event_msg', oldComplete, 4), state, 'home'), {});

  // 父轮次与分支同秒启动时，补写中断能确认这个进行中轮次属于父会话。
  const sameSecond = { type: 'task_started', turn_id: 'parent-live', started_at: createdAt };
  parseUsageEvent(event('event_msg', sameSecond, 4), state, 'home');
  const copiedStop = { ...sameSecond, type: 'turn_aborted', reason: 'interrupted' };
  assert.deepEqual(parseUsageEvent(event('event_msg', copiedStop, 4), state, 'home'), {});
  assert.equal(state.status, 'unknown');

  // 分支真正完成的同秒轮次仍以分支身份发出结果。
  const own = { ...oldComplete, turn_id: 'own', started_at: createdAt, completed_at: createdAt, duration_ms: 0 };
  assert.equal(parseUsageEvent(event('event_msg', own, 4), state, 'home').task?.thread, 'fork');
  assert.equal(state.status, 'complete');
});

// 模拟跨重启的设备号变化，验证旧检查点迁移、偏移续读及同编号文件替换。
test('重启后复用未变日志的旧检查点，追加时只读取新增内容', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'reboot.jsonl');
  const meta = event('session_meta', { id: 'reboot' }, 0);
  await fs.writeFile(file, [meta, count(100, 2)].map(JSON.stringify).join('\n') + '\n');
  await ledger.scanFile(file, 'home');
  const saved = ledger.findFile.get(file);
  const original = await fs.stat(file);
  ledger.db.prepare('UPDATE files SET inode=? WHERE path=?').run(`${original.dev}:${original.ino}`, file);

  let device = original.dev + 1;
  let createdAt = original.birthtimeMs;
  const stat = fs.stat.bind(fs);
  // 两次设备号变化模拟重启，创建时间变化模拟同一个编号被新文件复用。
  t.mock.method(fs, 'stat', async (target, ...args) => {
    const info = await stat(target, ...args);
    if (target === file) Object.assign(info, { dev: device, ino: original.ino, birthtimeMs: createdAt });
    return info;
  });
  const read = t.mock.method(fsSync, 'createReadStream');
  await ledger.scanFile(file, 'home');
  assert.equal(read.mock.callCount(), 0, '旧检查点迁移时不应重新打开日志');
  assert.equal(ledger.report().total, 100);

  device++;
  await fs.appendFile(file, JSON.stringify(count(170, 3)) + '\n');
  await ledger.scanFile(file, 'home');
  assert.equal(read.mock.calls[0].arguments[1].start, saved.offset);
  assert.equal(ledger.report().total, 170);

  createdAt += 1000;
  await fs.writeFile(file, [meta, count(250, 2), count(250, 3), count(250, 4)].map(JSON.stringify).join('\n') + '\n');
  await ledger.scanFile(file, 'home');
  assert.equal(read.mock.calls[1].arguments[1].start, 0);
  assert.equal(ledger.report().total, 250);
});

// 明细记录与累计快照同存时只算一份；更早的旧格式用量必须保留。
test('请求记录去重，混合格式不丢旧用量', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'mixed.jsonl');
  const rows = [
    event('session_meta', { id: 'one', creator_account_id: 'a' }, 0),
    count(40, 1),
    event(
      'token_usage_record',
      { thread_id: 'one', response_id: 'r1', usage: { input_tokens: 100, total_tokens: 100 } },
      5,
    ),
    count(140, 5),
  ];
  await fs.writeFile(file, rows.map(JSON.stringify).join('\n') + '\n');
  await ledger.scanFile(file, 'a');
  assert.equal(ledger.report().total, 140);
  const copy = path.join(dir, 'archived.jsonl');
  await fs.copyFile(file, copy);
  await ledger.scanFile(copy, 'a');
  assert.equal(ledger.report().total, 140);
});

// 时间索引两侧都使用开区间，恰好相隔一秒的独立请求不能被当作重复快照。
test('请求与快照仅在时间差小于一秒且计数相符时去重', async t => {
  const { ledger } = await fixture(t);
  for (const offset of [-1000, -999, 0, 999, 1000]) {
    const thread = 'time-' + offset;
    for (const [kind, time] of [['request', 5000 + offset], ['delta', 5000]]) {
      ledger.insert.run(thread + kind, 'home', 'account', thread, '', 'turn', time, 'model', 'default', '', '',
        kind, 100, 50, 0, 20, 0, 120);
    }
    assert.equal(ledger.rows({ thread }).length, Math.abs(offset) < 1000 ? 1 : 2);
  }
});

// 交叉验证普通请求与完整请求在有无账号标识时的去重范围。
test('无账号标识时请求只覆盖本目录的累计快照，同一已知账号仍跨目录去重', async (t) => {
  const { dir, ledger } = await fixture(t);
  const usage = { input_tokens: 50, total_tokens: 50 };
  for (const [i, account] of ['', 'known', '', 'known'].entries()) {
    const meta = event('session_meta', { id: 'thread-' + i, creator_account_id: account }, 0);
    const legacy = path.join(dir, 'legacy-' + i + '.jsonl');
    const native = path.join(dir, 'native-' + i + '.jsonl');
    await fs.writeFile(legacy, [meta, count(50, 2)].map(JSON.stringify).join('\n') + '\n');
    await ledger.scanFile(legacy, 'old-' + i);
    const request = event('token_usage_record', {
      response_id: 'response-' + i, usage,
      ...(i >= 2 ? { turn_token_usage: usage, thread_token_usage: usage } : {}),
    }, 2);
    await fs.writeFile(native, [meta, request].map(JSON.stringify).join('\n') + '\n');
    await ledger.scanFile(native, 'new-' + i);
    assert.equal(ledger.report({ home: 'old-' + i }).total, account ? 0 : 50);
    assert.equal(ledger.report({ home: 'new-' + i }).total, 50);
  }
});

// 文件被重写时从新内容重建，同一请求的归档副本不被误删。
test('截断重建保留其他副本的事件', async (t) => {
  const { dir, ledger } = await fixture(t);
  const a = path.join(dir, 'a.jsonl'),
    b = path.join(dir, 'b.jsonl');
  const text =
    [event('session_meta', { id: 'a' }, 0), count(100, 1)].map(JSON.stringify).join('\n') + '\n';
  await fs.writeFile(a, text);
  await fs.writeFile(b, text);
  await ledger.scanFile(a, 'home');
  await ledger.scanFile(b, 'home');
  await fs.writeFile(a, '');
  await ledger.scanFile(a, 'home');
  assert.equal(ledger.report().total, 100);
});

// 子代理继承的父任务历史不属于新消耗，累积基线仍需要更新。
test('子代理继承前缀只作基线，不重复计费', () => {
  const s = parserState();
  parseUsageEvent(
    event(
      'session_meta',
      {
        id: 'child',
        parent_thread_id: 'parent',
        timestamp: '2026-10-28T01:00:10Z',
        source: { subagent: {} },
      },
      10,
    ),
    s,
    'home',
  );
  assert.deepEqual(parseUsageEvent(count(1000, 5), s, 'home'), {});
  const r = parseUsageEvent(count(1150, 11), s, 'home');
  assert.equal(r.usage.total_tokens, 150);
  assert.equal(r.usage.source, '子代理');
});

// 缓存与推理属于已有输入/输出，单独展示不会二次加价。
test('费用包含长上下文和实际速度，未知模型保持未定价', () => {
  const row = {
    model: 'gpt-6.1-sol',
    time: Date.parse('2026-10-28T10:00:00Z'),
    tier: 'priority',
    input_tokens: 1000,
    cached_input_tokens: 800,
    cache_write_input_tokens: 0,
    output_tokens: 100,
  };
  assert.equal(estimateCost(row), (0.0004 + 0.00008 + 0.001) * 2);
  assert.equal(estimateCost({ ...row, model: 'unknown' }), null);
  assert.equal(estimateCost({ ...row, time: 0 }), null);
  const long = {
    ...row,
    input_tokens: 300000,
    cached_input_tokens: 0,
    output_tokens: 1000,
    tier: 'default',
  };
  assert.ok(Math.abs(estimateCost(long) - 1.215) < 1e-12);
});

// 调价前后使用当时的费率，促销结束或缺少档位价格的请求保留待估算。
test('历史费率按发生日期切换并保留未核实区间', () => {
  const row = {
    model: 'gpt-5.6-sol', tier: 'default', input_tokens: 100000,
    cached_input_tokens: 20000, cache_write_input_tokens: 10000, output_tokens: 10000,
  };
  const promotionStart = Date.parse('2026-08-21T00:00:00-07:00');
  const promotionEnd = Date.parse('2026-12-01T00:00:00-08:00');
  assert.equal(estimateCost({ ...row, time: promotionStart - 1 }), 0.7225);
  assert.equal(estimateCost({ ...row, time: promotionStart }), 0.538);
  assert.equal(estimateCost({ ...row, time: promotionEnd - 1 }), 0.538);
  assert.equal(estimateCost({ ...row, time: promotionEnd }), null);
  const fastStart = Date.parse('2026-07-30T00:00:00-07:00');
  assert.equal(estimateCost({ ...row, time: fastStart - 1, tier: 'priority' }), null);
  assert.equal(estimateCost({ ...row, time: fastStart, tier: 'priority' }), 1.445);
  const longFastStart = Date.parse('2026-08-05T00:00:00-07:00');
  const longFast = { ...row, tier: 'fast', input_tokens: 300000 };
  assert.equal(estimateCost({ ...longFast, time: longFastStart - 1 }), null);
  assert.equal(estimateCost({ ...longFast, time: longFastStart }), 6.59);
  const solRelease = Date.parse('2026-09-29T00:00:00-07:00');
  assert.equal(estimateCost({ ...row, model: 'gpt-6.1-sol', time: solRelease - 1 }), null);
  assert.equal(estimateCost({ ...row, model: 'gpt-6.1-sol', time: solRelease }), 0.267);
});

// 同一筛选中的未估算用量明细必须能与覆盖率和金额核对。
test('账本按实际筛选汇总缺价模型、日期和原因', async (t) => {
  const { ledger } = await fixture(t);
  for (const [index, model, date, tier, total] of [
    [0, 'codex-auto-review', '2026-11-28', 'default', 100],
    [1, 'codex-auto-review', '2026-11-29', 'default', 200],
    [2, 'gpt-6.1-sol', '2026-09-12', 'default', 90],
    [3, 'gpt-6-luna', '2026-11-29', 'ultrafast', 80],
    [4, 'gpt-reserve', '2026-11-29', 'default', 70],
    [5, 'gpt-6.1-sol', '2026-10-01', 'default', 60],
    [6, 'gpt-6.1-sol', '2026-10-01', 'unknown', 40],
    [7, 'gpt-6.1-sol', '2026-10-01', 'unsupported-tier', 25],
  ]) {
    ledger.insert.run(
      String(index), 'home', '', 'thread', '', '', Date.parse(date), model, tier, '', '',
      'request', total, 0, 0, 0, 0, total,
    );
  }
  const result = ledger.report();
  assert.equal(result.total, 665);
  assert.equal(result.pricedTokens, 100);
  assert.equal(result.coverage, 100 / 665);
  assert.equal(result.cost, 0.0002);
  assert.deepEqual(result.unpriced, [
    { model: 'codex-auto-review', reason: 'auto-review', tokens: 300,
      firstDay: '2026-11-28', lastDay: '2026-11-29' },
    { model: 'gpt-6.1-sol', reason: 'price-period', tokens: 90,
      firstDay: '2026-09-12', lastDay: '2026-09-12' },
    { model: 'gpt-6-luna', reason: 'tier-price', tokens: 80,
      firstDay: '2026-11-29', lastDay: '2026-11-29' },
    { model: 'gpt-reserve', reason: 'missing-price', tokens: 70,
      firstDay: '2026-11-29', lastDay: '2026-11-29' },
    { model: 'gpt-6.1-sol', reason: 'tier-price', tokens: 25,
      firstDay: '2026-10-01', lastDay: '2026-10-01' },
  ]);
  const filtered = ledger.report({ model: 'codex-auto-review', from: Date.parse('2026-11-29') });
  assert.equal(filtered.total, 200);
  assert.equal(filtered.cost, null);
  assert.deepEqual(filtered.unpriced, [
    { model: 'codex-auto-review', reason: 'auto-review', tokens: 200,
      firstDay: '2026-11-29', lastDay: '2026-11-29' },
  ]);
  const custom = ledger.report({ model: 'gpt-reserve' }, {
    prices: { 'gpt-reserve': { input: 0, cached: 0, output: 0 } },
  });
  assert.equal(custom.cost, 0);
  assert.equal(custom.coverage, 1);
  assert.deepEqual(custom.unpriced, []);
});

// 6.2 参考费用按历史发生时间计价，分别覆盖缓存、长上下文和极速优惠切换。
test('6.2 Astra 和 Sol 使用官方标准价格与对应的速度倍率', () => {
  const usage = {
    time: Date.parse('2026-11-18T12:00:00+08:00'),
    tier: 'default',
    input_tokens: 100000,
    cached_input_tokens: 20000,
    cache_write_input_tokens: 10000,
    output_tokens: 10000,
  };
  for (const [model, standard, long] of [['gpt-6.2-astra', 1.068, 5.136], ['gpt-6.2-sol', 0.267, 1.284]]) {
    const row = { ...usage, model };
    assert.equal(estimateCost(row), standard);
    assert.equal(estimateCost({ ...row, input_tokens: 300000 }), long);
    assert.equal(estimateCost({ ...row, tier: 'fast' }), standard * 2);
    assert.equal(estimateCost({ ...row, tier: 'flex' }), standard / 2);
    assert.equal(estimateCost({ ...row, time: Date.parse('2026-11-16T23:59:59-08:00') }), null);
    assert.equal(estimateCost({ ...row, tier: 'ultrafast', time: Date.parse('2027-02-28T23:59:59-08:00') }), standard * 3);
    assert.equal(estimateCost({ ...row, tier: 'ultrafast', time: Date.parse('2027-03-01T00:00:00-08:00') }), standard * 6);
  }
});

// 6.3 Astra 只在发布后计价，超过输入门槛时整次请求按长上下文费率计算。
test('6.3 Astra 按发布日、上下文和实际档位计价', () => {
  const row = {
    model: 'gpt-6.3-astra',
    time: Date.parse('2026-12-11T00:00:00-08:00'),
    tier: 'default',
    input_tokens: 100000,
    cached_input_tokens: 20000,
    cache_write_input_tokens: 10000,
    output_tokens: 10000,
  };
  assert.equal(estimateCost({ ...row, time: row.time - 1 }), null);
  assert.equal(estimateCost(row), 1.068);
  assert.equal(estimateCost({ ...row, input_tokens: 272000 }), 2.444);
  assert.equal(estimateCost({ ...row, input_tokens: 272001 }), 4.688016);
  assert.equal(estimateCost({ ...row, tier: 'priority' }), 2.136);
  assert.equal(estimateCost({ ...row, tier: 'batch' }), 0.534);
  assert.equal(estimateCost({ ...row, tier: 'ultrafast' }), null);
  assert.equal(estimateCost({ ...row, tier: 'flex' }), null);
});

// 亚洲时区与夏令时切换日使用自然日跨度，避免漏记凌晨请求。
test('日期筛选与跨午夜免打扰', () => {
  assert.equal(dayKey(Date.parse('2026-10-27T16:00:00Z'), 'Asia/Shanghai'), '2026-10-28');
  assert.equal(midnight('2026-10-28', 'Asia/Shanghai'), Date.parse('2026-10-27T16:00:00Z'));
  assert.equal(
    midnight(nextDay('2026-11-01'), 'America/Los_Angeles') -
      midnight('2026-11-01', 'America/Los_Angeles'),
    25 * 3600000,
  );
  assert.equal(
    isQuiet(
      normalizeSettings({ timezone: 'Asia/Shanghai', quietStart: '23:00', quietEnd: '08:00' }),
      new Date('2026-10-28T17:00:00Z'),
    ),
    true,
  );
});

// 导入配置中的资源路径不能穿越到任意用户文件。
test('设置校验拒绝异常路径、错误价格和高频轮询', () => {
  const settings = normalizeSettings({
    refreshSeconds: 0,
    characterAsset: '../../secret.png',
    prices: {
      bad: { input: -1, cached: 1, output: 1 },
      invalidDate: { input: 1, cached: 1, output: 1, effective: '不是日期' },
      invalidType: { input: 1, cached: 1, output: 1, effective: { toString: '无效' } },
    },
  });
  assert.equal(settings.refreshSeconds, 30);
  assert.equal(settings.characterAsset, '');
  assert.deepEqual(settings.prices, {});
});

// 真实子进程只接受保留的两项账户查询，防止已移除的接口被悄悄恢复。
test('RPC 只使用指定 home，并且只查询账户和额度', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-rpc-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'fake-codex.cjs');
  await fs.writeFile(
    executable,
    `#!/usr/bin/env node\nconst readline=require('node:readline');const fs=require('node:fs');readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);if(!m.id)return;fs.appendFileSync(__filename+'.calls',m.method+'\\n');const result=m.id===1?{}:m.id===2?{account:{type:'chatgpt',planType:process.env.CODEX_HOME}}:m.id===3?{rateLimits:{primary:{usedPercent:25,windowDurationMins:300}}}:null;console.log(JSON.stringify(result?{id:m.id,result}:{id:m.id,error:{code:-32601,message:'method not found'}}));});\n`,
    { mode: 0o755 },
  );
  const result = await readAccount('/chosen/account', { executable: process.execPath, prefixArgs: [executable], timeout: 5000 });
  assert.equal(result.account.planType, '/chosen/account');
  assert.equal(result.quota.rateLimits.primary.usedPercent, 25);
  assert.deepEqual(result.errors, { quota: null });
  assert.deepEqual((await fs.readFile(executable + '.calls', 'utf8')).trim().split('\n'), [
    'initialize', 'account/read', 'account/rateLimits/read',
  ]);
});

// 区分额度接口未开放与真正的认证失败，同时避免对明确不可用的接口重复请求。
test('API Key 和自定义供应商的额度未开放时保留账号信息，真实认证错误继续报告', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-rpc-quota-unavailable-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'fixture.cjs');
  const calls = path.join(dir, 'quota-calls');
  await fs.writeFile(script, `
const fs = require('node:fs');
const { error, account, accountFirst, loginFailure } = JSON.parse(process.argv[2]);
let accountId;
// 模拟两种响应顺序，自定义供应商的额度判定不能依赖哪条消息先到。
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { method, id } = JSON.parse(line);
  if (!id) return;
  if (method === 'account/read') {
    if (loginFailure) console.log(JSON.stringify({ id, error: { code: 401, message: 'private error detail' } }));
    else if (accountFirst) console.log(JSON.stringify({ id, result: account }));
    else accountId = id;
    return;
  }
  if (method === 'account/rateLimits/read') {
    fs.appendFileSync(process.argv[3], id + '\\n');
    console.log(JSON.stringify({ id, error }));
    if (accountId) {
      console.log(JSON.stringify({ id: accountId, result: account }));
      accountId = null;
    }
    return;
  }
  console.log(JSON.stringify({ id, result: {} }));
});`);

  // 两类目录都会返回 account: null，只有显式无需登录的供应商可以忽略额度认证前提。
  const needsAccount = { code: -32600, message: 'codex account authentication required to read rate limits' };
  const provider = { account: null, requiresOpenaiAuth: false };
  const apiKey = { account: { type: 'apiKey' } };
  for (const [error, unavailable, account = apiKey, accountFirst = false] of [
    [{ code: -32600, message: 'chatgpt authentication required to read rate limits' }, true],
    [{ code: -32600, message: 'gateway usage is unavailable', data: { reason: 'usageUnavailable' } }, true],
    [{ code: 401, message: 'unauthorized' }, false],
    [needsAccount, true, apiKey],
    [needsAccount, true, provider],
    [needsAccount, true, provider, true],
    [needsAccount, false, { account: null, requiresOpenaiAuth: true }],
    [needsAccount, false, { account: null }],
    [{ code: 401, message: 'unauthorized' }, false, provider],
    [{ code: -32600, message: 'chatgpt authentication required to read rate limits' }, false, { account: null, requiresOpenaiAuth: true }],
  ]) {
    await fs.writeFile(calls, '');
    const fixture = JSON.stringify({ error, account, accountFirst });
    const result = await readAccount(dir, { executable: process.execPath, prefixArgs: [script, fixture, calls] });
    assert.deepEqual(result.account, account.account);
    assert.equal(result.quota, null);
    assert.equal(result.quotaUnavailable, unavailable);
    assert.equal(result.errors.quota, unavailable ? null : '登录状态失效，请在对应 Codex 实例重新登录');
    assert.equal(await fs.readFile(calls, 'utf8'), '3\n');
  }
  // 账号查询明确失败时，即使网关也没有用量接口，真实的登录提示仍要保留。
  const loginFailure = JSON.stringify({ loginFailure: true, error: { code: -32600, data: { reason: 'usageUnavailable' } } });
  await assert.rejects(readAccount(dir, { executable: process.execPath, prefixArgs: [script, loginFailure, calls] }),
    { message: '登录状态失效，请在对应 Codex 实例重新登录' });
});

// 请求额度接口的普通网络错误不能因为包含 rate limits 被误判成限流。
test('网络错误与限流错误分别分类', async () => {
  const { rpcError } = await import('../../src/core/rpc.js');
  assert.match(
    rpcError({ message: 'failed to fetch codex rate limits: error sending request for url' }),
    /连接/,
  );
  assert.match(rpcError({ message: 'HTTP 429 too many requests' }), /限流/);
  assert.match(rpcError({ code: 429, message: 'authentication endpoint refused the request' }), /限流/);
});

// 旧服务拒绝带参数的额度查询，现代服务返回的限流也要经过初始化和 UI 两层诊断。
test('账户 RPC 兼容空参数的旧服务并保留初始化限流分类', async (t) => {
  const { rpcError } = await import('../../src/core/rpc.js');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-rpc-compat-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const script = path.join(dir, 'fixture.cjs');
  await fs.writeFile(script, `
const readline = require('node:readline');
const fs = require('node:fs');
const scenario = process.argv[2];
// 模拟真实子进程的初始化错误和两个版本的参数要求。
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  const { method, id, params } = JSON.parse(line);
  if (!id) return;
  if (method === 'initialize' && scenario === 'limited') {
    console.log(JSON.stringify({ id, error: { code: -32603, message: 'HTTP 429 fixture-private-detail' } }));
    return;
  }
  if (method === 'account/rateLimits/read') {
    fs.appendFileSync(__filename + '.calls', JSON.stringify({ id, params }) + '\\n');
    if (params !== null) console.log(JSON.stringify({ id, error: { code: -32602, message: 'Invalid params' } }));
    else console.log(JSON.stringify({ id, result: { rateLimits: { primary: { usedPercent: 25 } } } }));
    return;
  }
  console.log(JSON.stringify({ id, result: {} }));
});`);
  const legacy = await readAccount(dir, { executable: process.execPath, prefixArgs: [script, 'legacy'] });
  assert.equal(legacy.quota.rateLimits.primary.usedPercent, 25);
  assert.deepEqual((await fs.readFile(script + '.calls', 'utf8')).trim().split('\n').map(JSON.parse), [
    { id: 3, params: { excludeResetCreditDetails: true } }, { id: 4, params: null },
  ]);
  await assert.rejects(readAccount(dir, { executable: process.execPath, prefixArgs: [script, 'limited'] }), (error) => {
    assert.match(error.message, /限流/);
    assert.match(rpcError(error), /限流/);
    assert.doesNotMatch(error.message, /fixture-private-detail/);
    return true;
  });
});

// 压缩归档可独立读取，明文与压缩副本同时存在时只扫描明文。
test('压缩归档与重复副本的用量保持一致', async (t) => {
  const { dir, ledger } = await fixture(t);
  const { zstdCompressSync } = await import('node:zlib');
  const home = path.join(dir, 'home');
  await fs.mkdir(path.join(home, 'archived_sessions'), { recursive: true });
  const plain = path.join(home, 'archived_sessions/a.jsonl');
  const text =
    [event('session_meta', { id: 'compressed' }, 0), count(321, 1)].map(JSON.stringify).join('\n') +
    '\n';
  await fs.writeFile(plain + '.zst', zstdCompressSync(Buffer.from(text)));
  await ledger.scanFile(plain + '.zst', 'home');
  assert.equal(ledger.report().total, 321);
  await ledger.scanFile(plain + '.zst', 'home');
  assert.equal(ledger.report().total, 321);
  await fs.writeFile(plain, text);
  assert.deepEqual(await ledger.filesFor(home), [plain]);
  await ledger.scanFile(plain, 'home');
  assert.equal(ledger.report().total, 321);
});

// 让历史包含嵌套用量、中文和转义引号，同时验证外层元数据在 payload 前后的两种排列。
function compactedSample(headerFirst = false) {
  const history = [{ text: '龙' + 'x'.repeat(33 * 1024 * 1024) + '\\"}][{' }, count(999, 45)];
  const payload = { message: '', replacement_history: history };
  const header = { timestamp: '2026-10-28T01:00:50Z', type: 'compacted', ordinal: 9 };
  return JSON.stringify(headerFirst ? { ...header, payload } : { payload, ...header });
}

// 超长历史的外层状态和用量明细必须与完整 JSON 解析相同，明文、Zstandard 均应保存检查点。
test('超长 compacted 后的 14 Tokens 入账，重复扫描复用检查点', async (t) => {
  const { dir, ledger } = await fixture(t);
  const { zstdCompressSync } = await import('node:zlib');
  const usage = { ...event('token_usage_record', { response_id: 'after-history',
    usage: { input_tokens: 10, output_tokens: 4, total_tokens: 14 } }, 4), ordinal: 10 };
  const read = t.mock.method(fsSync, 'createReadStream');
  for (const extension of ['jsonl', 'jsonl.zst']) {
    const compressed = extension.endsWith('.zst');
    // 同一个序号在两条继承边界的两侧，漏掉时间或序号都会导致和完整解析的状态不同。
    const meta = event('session_meta', { id: 'large-archive', subagent_history_start_ordinal: compressed ? 10 : 8 }, 0);
    const compacted = compactedSample(compressed);
    const text = Buffer.from([JSON.stringify(meta), compacted, JSON.stringify(usage), ''].join('\r\n'));
    const file = path.join(dir, 'large.' + extension);
    const contents = compressed ? zstdCompressSync(text) : text;
    await fs.writeFile(file, contents);
    // 独立地完整解析原始超长 JSON，对照状态、导出明细和汇总的实际值。
    const expected = parserState();
    parseUsageEvent(meta, expected, extension);
    parseUsageEvent(JSON.parse(compacted), expected, extension);
    const row = parseUsageEvent(usage, expected, extension).usage;
    assert.deepEqual(await ledger.scanFile(file, extension), expected);
    assert.equal(ledger.findFile.get(file).offset, contents.length);
    assert.deepEqual(ledger.rows({ home: extension }).map((r) => ({ ...r })), [row]);
    assert.equal(ledger.report({ home: extension }).total, 14);
    const opens = read.mock.callCount();
    assert.deepEqual(await ledger.scanFile(file, extension), expected);
    assert.equal(read.mock.callCount(), opens);
    assert.equal(ledger.report({ home: extension }).requests, 1);
  }
});

// 已有检查点的会话可能分多次写入大行，分别覆盖历史正文中断及外层时间戳写到一半。
test('超过上限的半行只在补齐换行后推进偏移并恢复入账', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'partial-large.jsonl');
  const prefix = [event('session_meta', { id: 'partial-large' }, 0), count(7, 1)]
    .map(JSON.stringify).join('\n') + '\n';
  await fs.writeFile(file, prefix);
  await ledger.scanFile(file, 'live');
  const compacted = Buffer.from(compactedSample());
  const inBody = 32 * 1024 * 1024 + 100;
  const inTimestamp = compacted.indexOf('"timestamp":"2026-10-28T01:00:50Z"') + 18;
  assert.ok(inBody < inTimestamp);
  let from = 0;
  for (const to of [inBody, inTimestamp, compacted.length]) {
    await fs.appendFile(file, compacted.subarray(from, to));
    await ledger.scanFile(file, 'live');
    assert.equal(ledger.findFile.get(file).offset, Buffer.byteLength(prefix));
    assert.equal(ledger.report().total, 7);
    from = to;
  }
  const after = event('token_usage_record', { response_id: 'after-partial', usage: { total_tokens: 14 } }, 5);
  await fs.appendFile(file, '\r\n' + JSON.stringify(after) + '\n');
  await ledger.scanFile(file, 'live');
  assert.equal(ledger.findFile.get(file).offset, (await fs.stat(file)).size);
  assert.equal(ledger.report().total, 21);
  await ledger.scanFile(file, 'live');
  assert.equal(ledger.report().requests, 2);
});

// 以字节划定上限，即使换行正落在同一数据块，也不能被嵌套的 compacted 类型绕过。
test('刚好 32 MiB 的普通行能读取，多一个字节的未知行保留原检查点', async (t) => {
  const { dir, ledger } = await fixture(t);
  const base = { payload: { type: 'compacted', text: '' }, type: 'other' };
  const overhead = Buffer.byteLength(JSON.stringify(base));
  const meta = JSON.stringify(event('session_meta', { id: 'boundary' }, 0)) + '\n';
  // 让上限行末尾的 CR 成为 256 KiB 数据块的最后一个字节，LF 落在下一块。
  const alignment = '{}'.padEnd(256 * 1024 - 2) + '\n';
  for (const extra of [0, 1]) {
    const file = path.join(dir, 'boundary-' + extra + '.jsonl');
    await fs.writeFile(file, meta);
    await ledger.scanFile(file, 'boundary-' + extra);
    base.payload.text = 'x'.repeat(32 * 1024 * 1024 + extra - overhead);
    await fs.appendFile(file, alignment + JSON.stringify(base) + '\r\n' + JSON.stringify(count(14, 2)) + '\n');
    if (extra) {
      await assert.rejects(ledger.scanFile(file, 'boundary-1'), /32 MiB/);
      assert.equal(ledger.findFile.get(file).offset, Buffer.byteLength(meta));
      assert.equal(ledger.report({ home: 'boundary-1' }).total, 0);
    } else {
      await ledger.scanFile(file, 'boundary-0');
      assert.equal(ledger.report({ home: 'boundary-0' }).total, 14);
    }
  }
});

// 分块正好拆开字符串转义时，账本仍能取到外层标记，任务提醒仍能跳过整行并处理下一条。
test('跨块转义和 CRLF 不改变超长行的真实结束位置', async () => {
  const { readLogLines } = await import('../../src/core/log-lines.js');
  const body = Buffer.from(compactedSample(true));
  const split = body.indexOf(92) + 1;
  assert.ok(split > 32 * 1024 * 1024);
  const blocks = [body.subarray(0, split), body.subarray(split), Buffer.from('\r'), Buffer.from('\n{}\n')];
  for (const compactedMetadata of [true, false]) {
    const [first, second] = await Array.fromAsync(readLogLines(blocks, 0, { compactedMetadata }));
    assert.equal(first.line, undefined);
    assert.equal(first.compacted?.type, compactedMetadata ? 'compacted' : undefined);
    assert.equal(first.offset, body.length + 2);
    assert.equal(second.offset, body.length + 5);
    assert.equal(second.line.toString(), '{}');
  }
});

// 未知但合法的 JSON 空值不能中断有继承边界的子代理日志，空的 CRLF 行与空的 LF 行等价。
test('子代理日志在空行和 JSON null 后继续入账', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'nullable-subagent.jsonl');
  const meta = event('session_meta', { id: 'child', subagent_history_start_ordinal: 5 }, 0);
  const usage = { ...count(14, 2), ordinal: 6 };
  await fs.writeFile(file, [JSON.stringify(meta), '', 'null', JSON.stringify(usage), ''].join('\r\n'));
  const state = await ledger.scanFile(file, 'child');
  assert.equal(state.issues, 0);
  assert.equal(ledger.report().total, 14);
});

// 在 stat 与打开数据流之间追加真实记录，检查当前偏移和文件大小始终对应同一个快照。
test('扫描期间追加的用量留给下一轮恰好入账一次', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'growing.jsonl');
  const prefix = [event('session_meta', { id: 'growing' }, 0), count(7, 1)].map(JSON.stringify).join('\n') + '\n';
  await fs.writeFile(file, prefix);
  const open = fsSync.createReadStream;
  t.mock.method(fsSync, 'createReadStream', (...args) => {
    fsSync.appendFileSync(file, JSON.stringify(count(21, 2)) + '\n');
    return open(...args);
  }, { times: 1 });
  await ledger.scanFile(file, 'growing');
  assert.equal(ledger.report().total, 7);
  assert.equal(ledger.findFile.get(file).offset, Buffer.byteLength(prefix));
  assert.equal(ledger.findFile.get(file).size, Buffer.byteLength(prefix));
  await ledger.scanFile(file, 'growing');
  await ledger.scanFile(file, 'growing');
  assert.equal(ledger.report().total, 21);
  assert.equal(ledger.report().requests, 2);
});

// 还原旧版扫描时文件增长而持久化了越界偏移的情况，验证升级能自动重建该文件。
test('旧版越过文件末尾的检查点自动恢复', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'legacy-offset.jsonl');
  await fs.writeFile(file, [event('session_meta', { id: 'legacy-offset' }), count(14, 2)].map(JSON.stringify).join('\n') + '\n');
  await ledger.scanFile(file, 'legacy');
  ledger.db.prepare('UPDATE files SET offset=size+100 WHERE path=?').run(file);
  await ledger.scanFile(file, 'legacy');
  const checkpoint = ledger.findFile.get(file);
  assert.equal(checkpoint.offset, checkpoint.size);
  assert.equal(ledger.report().total, 14);
  assert.equal(ledger.report().requests, 1);
});

// 归档替换在批量提交边界后失败，也应能恢复旧检查点、明细及汇总，下一次可安全重试。
test('替换归档中途失败仍保留旧账，修复归档后一次替换成功', async (t) => {
  const { dir, ledger } = await fixture(t);
  const { zstdCompressSync } = await import('node:zlib');
  const file = path.join(dir, 'replacement.jsonl.zst');
  const meta = JSON.stringify(event('session_meta', { id: 'replaced' }));
  const old = [meta, JSON.stringify(count(7, 2)), ''].join('\n');
  await fs.writeFile(file, zstdCompressSync(Buffer.from(old)));
  await ledger.scanFile(file, 'archive');
  const previous = ledger.findFile.get(file);
  const previousChanges = ledger.usageChanges;
  const replacement = [meta, JSON.stringify(count(21, 3)), ''].join('\n');
  const unknown = JSON.stringify({ type: 'other', payload: { data: 'x'.repeat(33 * 1024 * 1024) } });
  await fs.writeFile(file, zstdCompressSync(Buffer.from(replacement + '{}\n'.repeat(1500) + unknown + '\n')));
  await assert.rejects(ledger.scanFile(file, 'archive'), /32 MiB/);
  assert.deepEqual(ledger.findFile.get(file), previous);
  assert.equal(ledger.usageChanges, previousChanges);
  assert.equal(ledger.report().total, 7);
  await fs.writeFile(file, zstdCompressSync(Buffer.from(replacement)));
  await ledger.scanFile(file, 'archive');
  await ledger.scanFile(file, 'archive');
  assert.equal(ledger.report().requests, 1);
  assert.equal(ledger.report().total, 21);
});

// 新格式请求明细有轮次和线程总量时具有权威性，累计快照分项不同也不再重复计数。
test('原生请求覆盖同轮不一致的累计快照，其他旧轮次仍计数', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'canonical.jsonl');
  const usage = { input_tokens: 100, cached_input_tokens: 30, output_tokens: 20, total_tokens: 120 };
  const rows = [
    event('session_meta', { id: 'one', creator_account_id: 'a' }, 0),
    event('event_msg', { type: 'task_started', turn_id: 'old' }, 1),
    count(50, 2),
    event('event_msg', { type: 'task_started', turn_id: 'new' }, 3),
    event(
      'token_usage_record',
      {
        thread_id: 'one',
        turn_id: 'new',
        response_id: 'native',
        usage,
        turn_token_usage: usage,
        thread_token_usage: usage,
      },
      4,
    ),
    count(900, 6),
  ];
  await fs.writeFile(file, rows.map(JSON.stringify).join('\n') + '\n');
  await ledger.scanFile(file, 'a');
  assert.equal(ledger.report().total, 170);
  assert.equal(ledger.report().requests, 2);
});

// 升级只替换旧默认气泡，不覆盖用户自行填写的内容。
test('默认气泡移除实例名与状态行、升级 Tokens 单位并保留自定义模板', () => {
  for (const old of [
    '{name} · {plan}\n{quota}\n今日 {tokens} tokens · {status}',
    '{实例} · {套餐}\n{额度}\n今日 {今日用量} 词元 · {任务状态}',
    '{实例} · {套餐}\n{额度}\n今日 {今日用量} Tokens · {任务状态}',
    '{套餐}\n{额度}\n今日 {今日用量} Tokens · {任务状态}',
  ])
    assert.equal(
      normalizeSettings({ bubbleTemplate: old }).bubbleTemplate,
      '{套餐}\n{额度}\n今日 {今日用量} Tokens',
    );
  const custom = '正在观察 {name}，已用 {tokens} 词元，还有 {quota}';
  assert.equal(normalizeSettings({ bubbleTemplate: custom }).bubbleTemplate, custom);
  const customStatus = '自定义状态：{任务状态}';
  assert.equal(normalizeSettings({ bubbleTemplate: customStatus }).bubbleTemplate, customStatus);
});

// 未知模型名即使与对象原型重名，也只能显示未定价，不能污染金额和模型分布。
test('原型同名模型保持未定价并正常汇总', async (t) => {
  const { dir, ledger } = await fixture(t);
  for (const [index, model] of ['constructor', '__proto__', 'toString'].entries()) {
    const row = { type: 'token_usage_record', timestamp: '2026-10-30T01:00:00Z',
      payload: { response_id: `prototype-${index}`, usage: { input_tokens: 10, total_tokens: 10 } } };
    const file = path.join(dir, `${index}.jsonl`);
    await fs.writeFile(file, [event('session_meta', { id: `prototype-${index}` }),
      event('turn_context', { model }), row].map(JSON.stringify).join('\n') + '\n');
    await ledger.scanFile(file, 'fixture');
    assert.equal(estimateCost({ model, time: Date.now() }), null);
  }
  const report = ledger.report();
  assert.equal(report.total, 30);
  assert.equal(report.cost, null);
  for (const model of ['constructor', '__proto__', 'toString']) assert.equal(report.models[model], 10);
});

// 账户协议与生成协议一样需要跨块解码；取消发生在启动之前时不得创建子进程。
test('账户 RPC 保留跨块中文并在启动前响应取消', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-rpc-utf8-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'fixture.cjs');
  await fs.writeFile(executable, `const readline = require('node:readline');
let queue = Promise.resolve();
// 将中文字符的 UTF-8 字节拆开，模拟真实管道的任意边界。
readline.createInterface({ input: process.stdin }).on('line', line => { queue = queue.then(() => new Promise(resolve => {
  const m = JSON.parse(line); if (!m.id) { resolve(); return; }
  const result = m.id === 1 ? {} : m.id === 2 ? { account: { planType: '测试中文套餐' } } : { rateLimits: {} };
  const bytes = Buffer.from(JSON.stringify({ id: m.id, result }) + String.fromCharCode(10));
  const index = bytes.indexOf(Buffer.from('中'));
  if (index < 0) { process.stdout.write(bytes); resolve(); }
  else { process.stdout.write(bytes.subarray(0, index + 1)); setTimeout(() => { process.stdout.write(bytes.subarray(index + 1)); resolve(); }, 20); }
})); });`);
  const result = await readAccount(dir, { executable: process.execPath, prefixArgs: [executable] });
  assert.equal(result.account.planType, '测试中文套餐');
  await assert.rejects(readAccount(dir, { executable: path.join(dir, 'must-not-start'),
    signal: AbortSignal.abort() }), /查询已取消/);
});

// 文件轮转可能发生在枚举与打开之间，仍要继续读取其他有效日志。
test('近期额度跳过已被归档的文件并保留其他新鲜读数', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-recent-quota-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const folder = path.join(directory, 'sessions');
  await fs.mkdir(folder);
  const timestamp = new Date().toISOString();
  const lines = [
    { type: 'session_meta', timestamp, payload: { creator_account_id: 'fixture' } },
    { type: 'event_msg', timestamp, payload: { type: 'token_count', rate_limits: {
      primary: { used_percent: 30, window_minutes: 300 } } } },
  ].map(JSON.stringify).join('\n') + '\n';
  const missing = path.join(folder, 'rotated.jsonl');
  const valid = path.join(folder, 'valid.jsonl');
  await fs.writeFile(valid, lines);
  await fs.writeFile(missing, lines);
  await fs.utimes(missing, new Date(), new Date(Date.now() + 1000));
  const open = fs.open.bind(fs);
  t.mock.method(fs, 'open', async (file, ...args) => {
    if (file === missing) throw Object.assign(new Error('已轮转'), { code: 'ENOENT' });
    return open(file, ...args);
  });
  const result = await readRecentQuota(directory);
  assert.equal(result.quota.buckets[0].windows[0].remaining, 70);
  assert.equal(result.quota.source, '会话快照');
});

// 退出中断读取时回滚当前事务，之后仍能重新扫描同一份文件。
test('中断日志读取会关闭流并允许后续重新扫描', async (t) => {
  const { dir, ledger } = await fixture(t);
  const file = path.join(dir, 'aborted.jsonl');
  await fs.writeFile(file, [event('session_meta', { id: 'abort' }), count(100, 2)].map(JSON.stringify).join('\n') + '\n');
  await assert.rejects(ledger.scanFile(file, 'fixture', AbortSignal.abort()), /aborted/i);
  assert.equal(ledger.report().total, 0);
  await ledger.scanFile(file, 'fixture');
  assert.equal(ledger.report().total, 100);
});
