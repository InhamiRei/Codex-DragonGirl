import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { ConversationUsage, findConversationLog, readDesktopThread, threadFromDesktopRoute } from '../../src/core/composer-usage.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { composerUsageText } from '../../src/shared/presentation.js';
import { composerPlacement, stabilizeComposerAnchor, COMPOSER_ANCHOR_GRACE, COMPOSER_LEFT_SHIFT, COMPOSER_UP_SHIFT } from '../../src/shared/composer-placement.js';
import { detectComposerAnchor } from '../../src/shared/composer-anchor.js';

const first = '01a2a111-1111-7111-8111-111111111111';
const second = '01a2a222-2222-7222-8222-222222222222';
const start = Date.parse('2026-12-23T04:00:00.000Z');

// 生成独立的 Codex 会话日志，测试数据不包含真实账户、对话或工具记录。
function event(type, payload, offset = 0) {
  return JSON.stringify({ type, timestamp: new Date(start + offset * 1000).toISOString(), payload }) + '\n';
}
// 用官方包含关系构造输入、输出及缓存计数。
function usage(input, output, cached) {
  return { input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output };
}
// 创建具有明确会话身份的空日志和只读查找所需的状态行。
async function logFile(home, id) {
  const folder = path.join(home, 'sessions', '2026', '12', '23');
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, `rollout-2026-12-23T04-00-00-${id}.jsonl`);
  await fs.writeFile(file, event('session_meta', { id, timestamp: new Date(start).toISOString(), source: 'cli' }));
  const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  db.exec('CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,rollout_path TEXT)');
  db.prepare('INSERT OR REPLACE INTO threads VALUES (?,?)').run(id, file);
  db.close();
  return file;
}
// 同一实例仿照真实客户端保存两个账户的路由，只允许当前渲染账户决定会话。
function routeStore(home, id) {
  const db = new DatabaseSync(path.join(home, '.codex-global-state.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; CREATE TABLE settings(scope TEXT,key TEXT,value TEXT, PRIMARY KEY(scope,key))');
  const set = db.prepare('INSERT OR REPLACE INTO settings VALUES (?,?,?)');
  set.run('global', 'electron-renderer-content-owner', JSON.stringify('active-owner'));
  set.run('electron-owner-atoms:old-owner', 'desktop-last-route-v1', JSON.stringify(`/local/${second}`));
  set.run('electron-owner-atoms:active-owner', 'desktop-last-route-v1', JSON.stringify({ route: `/local/${id}`, row: {} }));
  return { db, set, route: value => set.run('electron-owner-atoms:active-owner', 'desktop-last-route-v1', JSON.stringify(value)) };
}

test('当前对话路由按实例和当前渲染账户选择，兼容字符串、对象和旧状态文件', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-composer-route-'));
  const store = routeStore(home, first);
  try {
    assert.equal(readDesktopThread(home), first);
    store.route(`/local/${second}`);
    assert.equal(readDesktopThread(home), second);
    store.route('/');
    assert.equal(readDesktopThread(home), null);
    store.route(`/remote/${first}`);
    assert.equal(readDesktopThread(home), null);
    store.set.run('global', 'electron-renderer-content-owner', JSON.stringify('old-owner'));
    assert.equal(readDesktopThread(home), second);
    assert.equal(threadFromDesktopRoute({ route: `/local/${first}?view=chat` }), first);
    assert.equal(threadFromDesktopRoute('/local/not-a-thread'), null);
  } finally {
    store.db.close();
    await fs.rm(path.join(home, '.codex-global-state.sqlite'), { force: true });
    await fs.writeFile(path.join(home, '.codex-global-state.json'), JSON.stringify({
      'electron-renderer-content-owner': 'active-owner', 'electron-owner-atoms:active-owner': { 'desktop-last-route-v1': `/local/${first}` },
    }));
    assert.equal(readDesktopThread(home), first);
    await fs.rm(home, { recursive: true, force: true });
  }
});

test('对话账本准确累计、按最新轮显示零与进行中用量，重复快照和旧请求不重复入账', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-composer-usage-'));
  const file = await logFile(home, first);
  const reader = new ConversationUsage(home, first, file);
  try {
    assert.equal(await findConversationLog(home, first), await fs.realpath(file));
    const a = usage(100, 20, 80), b = usage(250, 20, 200), combined = usage(350, 40, 280);
    const begin = (id, offset) => event('event_msg', { type: 'task_started', turn_id: id }, offset);
    const record = (id, response, counts, total, offset) => event('token_usage_record', {
      thread_id: first, turn_id: id, response_id: response, usage: counts, turn_token_usage: counts, thread_token_usage: total,
    }, offset);
    const snapshot = (total, offset) => event('event_msg', { type: 'token_count', info: { total_token_usage: total } }, offset);
    assert.deepEqual(await reader.refresh(), { total: 0, latest: null, cacheHit: null });
    await fs.appendFile(file, begin('turn-a', 1) + record('turn-a', 'r-a', a, a, 2) + snapshot(a, 3));
    assert.deepEqual(await reader.refresh(), { total: 120, latest: 120, cacheHit: 0.8 });
    await fs.appendFile(file, begin('turn-b', 4));
    assert.deepEqual(await reader.refresh(), { total: 120, latest: 0, cacheHit: 0.8 });
    await fs.appendFile(file, record('turn-b', 'r-b', b, combined, 5) + snapshot(combined, 6) + record('turn-a', 'r-a', a, a, 7));
    assert.deepEqual(await reader.refresh(), { total: 390, latest: 270, cacheHit: 0.8 });
    assert.deepEqual(await reader.refresh(), { total: 390, latest: 270, cacheHit: 0.8 });
  } finally { reader.close(); await fs.rm(home, { recursive: true, force: true }); }
});

// 新一轮已经开始后，迟到的请求仍属于旧轮，不能改变下一条累计快照的归属。
test('跨轮迟到的请求明细不吞掉本轮累计增量', async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-composer-late-'));
  const file = await logFile(home, first);
  const reader = new ConversationUsage(home, first, file);
  t.after(async () => { reader.close(); await fs.rm(home, { recursive: true, force: true }); });
  const initial = usage(100, 20, 80);
  await fs.appendFile(file, event('event_msg', { type: 'task_started', turn_id: 'old' }, 1)
    + event('event_msg', { type: 'token_count', info: { total_token_usage: initial } }, 2)
    + event('event_msg', { type: 'task_started', turn_id: 'new' }, 3));
  assert.deepEqual(await reader.refresh(), { total: 120, latest: 0, cacheHit: 0.8 });
  await fs.appendFile(file, event('token_usage_record', {
    thread_id: first, turn_id: 'old', response_id: 'late', usage: initial, turn_token_usage: initial, thread_token_usage: initial,
  }, 4) + event('event_msg', { type: 'token_count', info: { total_token_usage: usage(150, 30, 90) } }, 5));
  assert.deepEqual(await reader.refresh(), { total: 180, latest: 60, cacheHit: 0.6 });
  assert.deepEqual(reader.ledger.rows().map(row => [row.turn, row.kind]), [['old', 'canonical'], ['new', 'delta']]);
});

test('旧累计日志通过轮次边界计算最新轮，日志路径不允许越过实例会话目录', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-composer-legacy-'));
  const file = await logFile(home, second);
  const reader = new ConversationUsage(home, second, file);
  try {
    const snapshot = (total, offset) => event('event_msg', { type: 'token_count', info: { total_token_usage: total } }, offset);
    await fs.appendFile(file, event('turn_context', { turn_id: 'old-a' }, 1) + snapshot(usage(200, 10, 50), 2)
      + event('event_msg', { type: 'task_started', turn_id: 'old-b' }, 3) + snapshot(usage(300, 30, 100), 4));
    assert.deepEqual(await reader.refresh(), { total: 330, latest: 120, cacheHit: 1 / 3 });
    const db = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    db.prepare('INSERT INTO threads VALUES (?,?)').run(first, '/tmp/' + first + '.jsonl'); db.close();
    assert.equal(await findConversationLog(home, first), null);
  } finally { reader.close(); await fs.rm(home, { recursive: true, force: true }); }
});

// 等待 Worker 的实际异步结果，切换路由无需等待历史账本下一次扫描。
async function waitMessage(messages, predicate, timeout = 4500) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const found = messages.find(predicate);
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw new Error('未收到输入栏会话用量');
}

test('同一宿主切换到另一个对话清除旧值，并在日志追加后增量更新', async () => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-composer-worker-'));
  const one = await logFile(home, first), two = await logFile(home, second);
  const store = routeStore(home, first);
  const worker = new Worker(new URL('../../src/workers/composer-worker.js', import.meta.url));
  const messages = [];
  worker.on('message', message => messages.push(message));
  try {
    await fs.appendFile(one, event('event_msg', { type: 'task_started', turn_id: 'one' }, 1)
      + event('event_msg', { type: 'token_count', info: { total_token_usage: usage(90, 10, 45) } }, 2));
    worker.postMessage({ generation: 1, home });
    await waitMessage(messages, message => message.thread === first && message.usage?.total === 100);
    // 路由数据库和正在写入的日志短时不可见时，原有统计不得被反复清空。
    messages.length = 0;
    // Windows 不能重命名已打开的 SQLite 文件，临时改表名让真实路由查询在两次轮询内不可用。
    store.db.exec('ALTER TABLE settings RENAME TO settings_unavailable');
    try {
      assert.equal(readDesktopThread(home), undefined);
      await new Promise(resolve => setTimeout(resolve, 1100));
    } finally { store.db.exec('ALTER TABLE settings_unavailable RENAME TO settings'); }
    assert.equal(readDesktopThread(home), first);
    assert.ok(messages.every(message => message.thread === first && message.usage), '短暂路由读取失败不隐藏同一对话');
    await fs.rename(one, one + '.unavailable');
    try { await new Promise(resolve => setTimeout(resolve, 850)); }
    finally { await fs.rename(one + '.unavailable', one); }
    assert.ok(messages.every(message => message.thread === first && message.usage), '短暂日志读取失败不隐藏同一对话');
    await fs.appendFile(one, event('event_msg', { type: 'token_count', info: { total_token_usage: usage(190, 10, 90) } }, 3));
    await waitMessage(messages, message => message.thread === first && message.usage?.total === 200);
    messages.length = 0;
    store.route(`/local/${second}`);
    await waitMessage(messages, message => message.thread === second && message.usage?.total === 0);
    assert.equal(messages[0].thread, second);
    assert.equal(messages[0].usage, null);
    assert.ok(messages.every(message => message.thread !== first));
    await fs.appendFile(two, event('event_msg', { type: 'task_started', turn_id: 'two' }, 3)
      + event('event_msg', { type: 'token_count', info: { total_token_usage: usage(450, 50, 300) } }, 4));
    await waitMessage(messages, message => message.thread === second && message.usage?.latest === 500);
    store.route('/home');
    await waitMessage(messages, message => message.thread === null && message.usage === null);
  } finally { await worker.terminate(); store.db.close(); await fs.rm(home, { recursive: true, force: true }); }
});

test('设置默认关闭，只格式化本轮和缓存并跟随不同 DPI 的实际锚点', () => {
  assert.equal(normalizeSettings().showComposerUsage, false);
  assert.equal(normalizeSettings({ showComposerUsage: true }).showComposerUsage, true);
  assert.equal(normalizeSettings({ showComposerUsage: true }, { nativeDesktop: false }).showComposerUsage, false);
  assert.equal(composerUsageText({ total: 128300, latest: 12300, cacheHit: 0.7374 }), '本轮 12.3K · 缓存 73.7%');
  const frame = { x: 100, y: 40, width: 1200, height: 800 };
  const anchor = { left: 0.4, right: 0.78, y: 0.95, width: 1200, height: 800, scale: 1 };
  const short = composerPlacement(frame, anchor);
  const long = composerPlacement(frame, { ...anchor, right: 0.7 });
  assert.equal(short.bounds.x + short.bounds.width, 1036 - COMPOSER_LEFT_SHIFT);
  assert.equal(long.bounds.x + long.bounds.width, 940 - COMPOSER_LEFT_SHIFT);
  assert.equal(short.bounds.y + short.bounds.height / 2 + short.centerOffset, 800 - COMPOSER_UP_SHIFT);
  const measured = composerPlacement(frame, anchor, undefined, 210);
  assert.equal(measured.bounds.width, 210);
  assert.equal(measured.bounds.x + measured.bounds.width, 1036 - COMPOSER_LEFT_SHIFT);
  const physical = { ...frame, physicalBounds: { x: 150, y: 60, width: 1800, height: 1200 } };
  const display = { screenToDipPoint: p => ({ x: p.x / 1.5, y: p.y / 1.5 }), getDisplayNearestPoint: () => ({ scaleFactor: 1.5 }) };
  assert.deepEqual(composerPlacement(physical, anchor, display), short);
  assert.equal(composerPlacement(frame, { ...anchor, width: 500 }), null);
});

// 合成独立的灰度工具栏图，麦克风是通用几何笔画，测试不使用用户截图或产品素材。
function toolbar(scale, modelWidth, dark = false, labelShift = 0, hover = false, options = {}) {
  const width = Math.round(1040 * scale), height = Math.round(125 * scale), bg = dark ? 32 : 255, fg = dark ? 230 : 25;
  const data = new Uint8ClampedArray(width * height * 4);
  const micX = 950, y = 87, ringX = micX - modelWidth - 43;
  // 使用四倍采样生成任意缩放下的抗锯齿胶囊、麦克风底座和空心圆环。
  function draw(left, right, top, bottom, ink, shape) {
    for (let py = Math.max(0, Math.floor(top * scale)); py < Math.min(height, Math.ceil(bottom * scale)); py++)
      for (let px = Math.max(0, Math.floor(left * scale)); px < Math.min(width, Math.ceil(right * scale)); px++) {
        let hits = 0;
        for (const a of [0.125, 0.375, 0.625, 0.875]) for (const b of [0.125, 0.375, 0.625, 0.875]) if (shape((px + a) / scale, (py + b) / scale)) hits++;
        if (!hits) continue;
        const at = (py * width + px) * 4, value = Math.round(data[at] + (ink - data[at]) * hits / 16);
        data[at] = data[at + 1] = data[at + 2] = value;
      }
  }
  for (let i = 0; i < data.length; i += 4) { data[i] = data[i + 1] = data[i + 2] = bg; data[i + 3] = 255; }
  draw(micX - 9, micX + 9, y - 9, y + 9, fg, (x, row) => {
    const dx = x - micX + 0.5, dy = row - y;
    const near = dy < -3.5 ? dy + 3.5 : dy > -0.5 ? dy + 0.5 : 0;
    const capsule = Math.abs(Math.hypot(dx, near) - 2.8) < 0.65;
    const support = dy >= 1.4 && Math.abs(Math.hypot(dx / 5.5, (dy - 1.4) / 4.2) - 1) < 0.13;
    return capsule || support || Math.abs(dx) < 0.55 && dy >= 5 && dy <= 7.5;
  });
  const outline = dark ? bg + 30 : bg - 22;
  if (!options.hideRing) draw(ringX - 7, ringX + 7, y - 7, y + 7, outline, (x, row) => Math.abs(Math.hypot(x - ringX, row - y) - 5.5) < 0.9);
  if (!options.hideAction) draw(micX + 21, micX + 51, y - 15, y + 15, dark ? 200 : 75, (x, row) => Math.hypot(x - micX - 36, row - y) < 14);
  // 模型名可以任意长度，圆环后留有真实字号量级的文字空隙。
  const textY = y + labelShift;
  for (let x = ringX + 21; x < micX - 18; x += 7) {
    draw(x, x + 4, textY - 5, textY + 5, fg, (px, py) => px < x + 1.2 || py > textY + 3.2 || py < textY - 3.2);
  }
  // 模拟问答卡片或侧栏的加载环：后面虽有短文字，和真正的模型选择区之间存在明显空白。
  if (options.sidebarRing) {
    const spinner = ringX - 250;
    draw(spinner - 7, spinner + 7, y - 7, y + 7, outline, (x, row) => Math.abs(Math.hypot(x - spinner, row - y) - 5.5) < .9);
    for (let x = spinner + 21; x < spinner + 64; x += 7)
      draw(x, x + 4, y - 5, y + 5, fg, (px, py) => px < x + 1.2 || py > y + 3.2 || py < y - 3.2);
  }
  // 模拟捕获鼠标指针进入统计文字区，空白扫描会遇到短暂的深色笔画。
  if (hover) draw(ringX - 40, ringX - 25, y - 6, y + 12, fg, (x, row) => x - (ringX - 40) < row - y + 7);
  return { width, height, data, ringX };
}

test('视觉定位跟随长短模型名、浅深色工具栏与缩放比例，空白画面不会产生锚点', () => {
  for (const scale of [0.8, 1, 1.5]) {
    for (const dark of [false, true]) {
      const short = toolbar(scale, 90, dark), long = toolbar(scale, 200, dark);
      const a = detectComposerAnchor(short), b = detectComposerAnchor(long, a);
      assert.ok(a && b, `缩放 ${scale}，深色 ${dark} 的工具栏未识别`);
      assert.equal(a.dark, dark);
      assert.equal(b.dark, dark);
      assert.ok(Math.abs(a.right - (short.ringX - 11) * scale) < 6 * scale);
      assert.ok(Math.abs((a.right - b.right) - 110 * scale) < 8 * scale);
    }
  }
  const blank = { width: 800, height: 120, data: new Uint8ClampedArray(800 * 120 * 4).fill(255) };
  assert.equal(detectComposerAnchor(blank), null);
});

test('按模型字形中心定位，吸收细小抖动和短暂漏帧，持续丢失锚点后收起', () => {
  const plain = detectComposerAnchor(toolbar(1, 90));
  const shifted = detectComposerAnchor(toolbar(1, 90, false, 2));
  assert.ok(plain && shifted);
  assert.ok(Math.abs(shifted.y - plain.y - 2) <= 1, '文字应跟随模型字形中心而不是固定圆环中心');
  const hovered = detectComposerAnchor(toolbar(1, 90, false, 0, true), plain);
  assert.ok(hovered);
  assert.ok(hovered.right - hovered.left < 65, '模拟光标应使原始空白宽度收窄');
  // 和实际渲染器跨进程回传保持同样的归一化坐标。
  const normalize = anchor => ({ ...anchor, left: anchor.left / 1040, right: anchor.right / 1040, y: anchor.y / 125, width: 1040, height: 125 });
  const original = normalize(plain), pointer = normalize(hovered);
  assert.equal(stabilizeComposerAnchor(original, pointer, true, 1000, 1400).left, original.left);
  assert.equal(stabilizeComposerAnchor(original, pointer, false, 1000, 1400).left, pointer.left);
  assert.equal(stabilizeComposerAnchor(original, null, false, 1000, 1600), original);
  assert.equal(stabilizeComposerAnchor(original, null, true, 1000, 1001 + COMPOSER_ANCHOR_GRACE), null);
  assert.equal(stabilizeComposerAnchor(original, { ...original, obscured: true }, true, 1000, 5000), original);
  assert.equal(stabilizeComposerAnchor(original, { ...original, obscured: true }, false, 1000, 1600), original);
  const jitter = { ...original, right: original.right + 1 / original.width, y: original.y + 1 / original.height };
  assert.equal(stabilizeComposerAnchor(original, jitter, false, 1000, 1500).right, original.right);
  assert.equal(stabilizeComposerAnchor(original, jitter, false, 1000, 1500).y, original.y);
  const moved = detectComposerAnchor(toolbar(1, 200, false, 0, true));
  assert.ok(moved);
  const next = normalize(moved);
  assert.equal(stabilizeComposerAnchor(original, next, true, 1000, 1600), next);
});

test('问答面板的加载环无法抢占模型锚点，捕获自己的悬浮文字时仍识别真实留白', () => {
  const source = toolbar(1, 90);
  const anchor = detectComposerAnchor(source);
  assert.ok(anchor);
  const question = detectComposerAnchor(toolbar(1, 90, false, 0, false, { hideRing: true, sidebarRing: true }), anchor);
  assert.ok(!question || question.obscured, '侧栏圆环和分离的文字不能被接受为输入栏');
  assert.equal(detectComposerAnchor(toolbar(1, 90, false, 0, false, { hideAction: true })), null);
  const overlay = { width: 128, height: 22, x: Math.round(anchor.right - COMPOSER_LEFT_SHIFT - 128),
    y: Math.round(anchor.y - COMPOSER_UP_SHIFT - 11), data: new Uint8ClampedArray(128 * 22 * 4) };
  // 将独立字形遮罩绘制到合成捕获帧，模拟 window capture 包含自己的 Tokens 标签。
  for (let y = 6; y < 17; y++) for (let x = 4; x < 124; x++) {
    if (x % 9 >= 5 || (y < 9 && x % 9 > 1)) continue;
    overlay.data[(y * overlay.width + x) * 4 + 3] = 255;
    const at = ((overlay.y + y) * source.width + overlay.x + x) * 4;
    source.data[at] = source.data[at + 1] = source.data[at + 2] = 104;
  }
  const occluded = detectComposerAnchor(source, anchor);
  assert.ok(occluded && occluded.right - occluded.left < 65);
  const restored = detectComposerAnchor(source, anchor, overlay);
  assert.ok(restored && Math.abs(restored.right - anchor.right) <= 2 && Math.abs(restored.left - anchor.left) <= 2, JSON.stringify(restored));
});
