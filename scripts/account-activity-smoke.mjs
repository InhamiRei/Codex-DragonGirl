import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest } from '../src/core/usage-parser.js';
import { dayKey } from '../src/shared/time.js';

const root = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const directory = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'dg-activity-')));
const user = path.join(directory, 'user');
const data = path.join(directory, 'data');
const shots = process.env.DRAGONGIRL_SHOTS || path.join(root, '.artifacts/account-activity');
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE || process.env.DRAGONGIRL_TEST_BINARY;
const today = dayKey(Date.now(), 'Asia/Shanghai');
const account = 'sample-account', second = 'another-account';
const extra = ['office', 'duplicate', 'api'].map(name => path.join(user, name));
const local = {}, official = [], officeDays = new Set();
let application, page;
const errors = [];

// 使用固定的伪随机序列生成同一批每日数据，未返回、实际零值和仅一方有记录均可复现。
async function prepare() {
  const home = path.join(user, '.codex');
  await fs.mkdir(path.join(home, 'sessions'), { recursive: true });
  for (const home of extra) await fs.mkdir(home, { recursive: true });
  await fs.mkdir(data, { recursive: true });
  await fs.mkdir(shots, { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({
    manualHomes: extra, aliases: { [extra[0]]: '工作账户', [extra[1]]: '多开', [extra[2]]: 'API' },
    locale: 'zh-CN', timezone: 'Asia/Shanghai', mode: 'follow', soundEnabled: false, snowEnabled: false,
  }));
  const rows = [];
  for (let index = 0; index < 148; index++) {
    const timestamp = new Date(Date.parse(today + 'T04:00:00Z') - index * 86400000).toISOString();
    const day = timestamp.slice(0, 10);
    const seed = (index * 276179 + 387201) % 1392109;
    const value = (seed % 5 + 1) * seed;
    if (index > 0 && index % 12 !== 0) official.push({ startDate: day, tokens: index === 4 ? 0 : value + (index % 3) * 179032 });
    if (index === 2 || index % 9 === 5 || index % 7 === 6) continue;
    local[day] = value;
    if (index % 2) officeDays.add(day);
    const id = 'activity-' + index;
    rows.push(
      { type: 'session_meta', timestamp, payload: { id, creator_account_id: index % 2 ? second : account, cwd: '/projects/DragonGirl' } },
      { type: 'turn_context', timestamp, payload: { model: ['gpt-6.1-sol', 'gpt-6.2-sol', 'gpt-6.3-astra'][index % 3], turn_id: id } },
      { type: 'token_usage_record', timestamp, payload: { thread_id: id, response_id: id,
        usage: { input_tokens: value - 100, cached_input_tokens: Math.floor(value / 2), output_tokens: 100, total_tokens: value } } },
    );
  }
  await fs.writeFile(path.join(home, 'sessions/sample.jsonl'), rows.map(row => JSON.stringify(row)).join('\n') + '\n');
}

// 截取隔离应用的完整管理页，移开渲染页测试指针，不采集桌面或真实账户内容。
async function capture(name) {
  await page.mouse.move(1, 1);
  await page.locator('#toast').waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled', scale: 'css' });
}

// 由打包程序和源码运行同一流程，测试模式禁用实际目录发现和联网采集。
async function start() {
  await prepare();
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
    DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: user };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DRAGONGIRL_LIVE_VERIFY;
  application = await electron.launch({ ...(executablePath ? { executablePath } : {}), args: executablePath ? [] : [root], env });
  for (let i = 0; i < 300; i++) {
    page = application.windows().find(w => w.url().endsWith('/dashboard.html'));
    if (page && await application.evaluate(() => !!globalThis.__dragonGirlApp?.monitor?.summary?.total)) break;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(page);
  page.on('pageerror', error => errors.push(error.message));
  await application.evaluate((_, { buckets, login, other, identities }) => {
    const { dashboard, monitor } = globalThis.__dragonGirlApp;
    dashboard.window.setSize(1160, 840);
    const [first, office, duplicate, api] = monitor.instances;
    // 两个独立账户，一个共用目录和一个 Key，保留完整的发现、筛选与刷新路径。
    for (const item of [first, office, duplicate, api]) {
      monitor.readings.set(item.id, item === api ? { account: { type: 'apiKey' }, quotaUnavailable: true }
        : { identity: identities[Number(item === office)], account: { type: 'chatgpt', planType: item === office ? 'pro' : 'plus' } });
    }
    // 手动刷新只查询夹具，不调用测试机上真实的官方账户。
    monitor.accountReader = async home => home === api.home
      ? { account: { type: 'apiKey' }, quotaUnavailable: true, errors: {} }
      : { account: { type: 'chatgpt', planType: home === office.home ? 'pro' : 'plus' },
          quota: { accountId: home === office.home ? other : login, rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300 } } }, errors: {} };
    globalThis.usageCalls = [];
    // 两个账户合计与旧截图采用同一批数值，部分日期只有一个账户上报。
    monitor.activityReader = async home => {
      if (home === duplicate.home || home === api.home) throw new Error('不应读取重复账户或 API Key');
      const isOffice = home === office.home;
      globalThis.usageCalls.push(isOffice ? 'office' : 'primary');
      if (globalThis.fixtureMode === 'unsupported') throw new Error('method not found');
      if (globalThis.fixtureMode === 'empty') return { accountId: isOffice ? other : login, buckets: null };
      if (globalThis.fixtureMode === 'partial' && isOffice) throw new Error('connection timeout');
      if (globalThis.fixtureMode === 'delayed' && !isOffice)
        await new Promise(resolve => { globalThis.finishActivity = resolve; });
      const daily = buckets.flatMap(({ startDate, tokens }, index) => {
        const split = index % 7 === 1 ? 0 : Math.floor(tokens / 3);
        if (isOffice && index % 7 === 1) return [];
        return [{ startDate, tokens: isOffice ? split : tokens - split }];
      });
      return { accountId: isOffice ? other : login, buckets: daily };
    };
    monitor.emit('update', monitor.snapshot());
  }, { buckets: official, login: account, other: second, identities: [digest(account), digest(second)] });
  assert.deepEqual(await application.evaluate(() => globalThis.usageCalls), []);
  await page.locator('[data-tab="usage"]').click();
  // 年初用于周一对齐的空格不可见，等待实际有记录的日期。
  await page.waitForSelector('#usage-chart .activity-cell[data-tooltip*="Tokens"]');
}

// 用页头真实下拉菜单选账户，核对所有视图复用的账户范围。
async function chooseAccount(index) {
  await page.locator('[data-select="activity-account"]').click();
  await page.locator('#activity-account-list [role="option"]').nth(index).click();
}

// 使用统一刷新入口，等待官方活动结束，不能把上一次成功响应当成这一次。
async function refresh(mode) {
  const previous = await application.evaluate((_, mode) => {
    globalThis.fixtureMode = mode;
    return globalThis.usageCalls.length;
  }, mode);
  await page.locator('#refresh').click();
  await page.waitForFunction(() => !document.querySelector('#refresh').disabled);
  for (let i = 0; i < 200; i++) {
    if (await application.evaluate((_, n) => globalThis.usageCalls.length >= n + 2, previous)) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  assert.fail('刷新后两份独立账户数据未全部重新读取');
}

// 按夹具中两个账户各自上报的日期计算期望值，独立于渲染器的汇总实现。
function expectedUsage() {
  const days = { ...local };
  for (const [index, { startDate, tokens }] of official.entries())
    days[startDate] = tokens + (index % 7 === 1 && officeDays.has(startDate) ? local[startDate] : 0);
  return days;
}

// 紧凑显示与账本整数分开核对，确保汇总后只舍入一次。
function compact(value) {
  return new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 2 }).format(value);
}

// 使用实际控件检查自动补缺、图表切换、日期与账户筛选，避免切换展示重复读取账户。
async function verifyActivity() {
  const first = page.locator('#usage-metrics .metric').first();
  const secondCard = page.locator('#usage-metrics .metric').nth(1);
  const summary = page.locator('#activity-summary');
  const heatmap = page.getByRole('button', { name: '热力图', exact: true });
  const line = page.getByRole('button', { name: '折线图', exact: true });
  const expected = expectedUsage();
  const year = today.slice(0, 4);
  const current = Object.entries(expected).filter(([day]) => day.startsWith(year));
  const total = compact(Object.values(expected).reduce((sum, n) => sum + n, 0));
  const yearTotal = compact(current.reduce((sum, [, n]) => sum + n, 0));
  const expectedText = year + ' 年 · ' + yearTotal + ' · ' + current.filter(([, n]) => n > 0).length + ' 个活跃日';
  // 官方日期下方不重复标明来源，卡片总量仍应包含缺报的本机记录。
  const latest = '官方至 ' + official[0].startDate.slice(5).replace('-', '/');
  const note = first.locator('.metric-note');
  await first.getByText(latest, { exact: true }).waitFor();
  await page.locator('#thread-rows tr').first().waitFor();
  assert.equal(await note.textContent(), latest);
  assert.equal(await page.locator('#activity-account').inputValue(), '');
  assert.equal(await page.locator('#activity-account option').count(), 3);
  assert.match(await page.locator('#activity-account option').nth(1).textContent(), /2 个实例/);
  assert.deepEqual(await page.locator('#usage-metrics .metric-label').allTextContents(),
    ['Tokens 总量', '输入 Tokens', '缓存命中', 'API 参考费用']);
  assert.deepEqual(await application.evaluate(() => globalThis.usageCalls.slice().sort()), ['office', 'primary']);
  assert.equal(await first.locator('.metric-value').textContent(), total);
  assert.equal(await summary.textContent(), expectedText);
  assert.equal(await page.locator('[data-activity-source], #activity-comparison').count(), 0);
  assert.equal(await page.locator('[data-activity-mode] svg').count(), 2);
  assert.equal(await heatmap.getAttribute('aria-pressed'), 'true');
  assert.equal(await line.getAttribute('aria-pressed'), 'false');
  const localText = await secondCard.innerText();
  // 核对每个有记录的日期，包括官方零值、另一账户的本地补充和今日仅本机用量。
  const expectedHints = current.map(([day, value]) => day + '\n' + compact(value) + ' Tokens').sort();
  assert.deepEqual(await page.locator('.activity-cell[data-level][data-tooltip*="Tokens"]')
    .evaluateAll(cells => cells.map(cell => cell.dataset.tooltip).sort()), expectedHints);
  await capture('02-heatmap');
  await page.locator('[data-select="activity-account"]').click();
  await page.locator('#activity-account-list').waitFor();
  await capture('03-accounts');
  await page.keyboard.press('Escape');
  await line.click();
  await page.waitForSelector('#usage-chart[data-mode="line"] .activity-line');
  assert.equal(await line.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.activity-legend').isVisible(), false);
  assert.equal(await summary.textContent(), expectedText);
  assert.deepEqual(await page.locator('.activity-point.recorded').evaluateAll(points =>
    points.map(point => point.dataset.tooltip).sort()), expectedHints);
  // 连线应只有一个起点，缺记录的日期保留悬停位置，不伪造数据点。
  const pathData = await page.locator('.activity-stroke').getAttribute('d');
  assert.equal(pathData.split('M').length - 1, 1);
  assert.equal(pathData.split('L').length, current.length);
  await capture('04-line');
  // 虚拟桌面的成品验收覆盖全部数据与切换路径，真实指针、缩放和主题在完整桌面套件中验收。
  if (!process.argv.includes('--ledger-only')) {
    const lastPoint = page.locator('.activity-point.recorded').last();
    assert.equal(await lastPoint.evaluate(el => getComputedStyle(el, '::after').width), '4px');
    await lastPoint.hover();
    assert.equal(await lastPoint.evaluate(el => getComputedStyle(el, '::after').width), '6px');
    assert.equal(await page.locator('#chart-tooltip').innerText(), today + '\n' + compact(local[today]) + ' Tokens');
    await captureTip('05-tooltip');
    await verifyScrolling();
    await checkLayout();
  }
  await heatmap.click();
  assert.equal(await summary.textContent(), expectedText);
  assert.equal(await page.locator('.activity-legend').isVisible(), true);
  // 切到工作账户后，本机和官方都应跟随，切回全部不会重复发起请求。
  await chooseAccount(2);
  await page.waitForFunction(before => {
    const value = document.querySelector('#usage-metrics .metric:nth-child(2)');
    return value.innerText !== before && value.querySelector('.metric-value').innerText !== '—';
  }, localText);
  assert.equal(await page.locator('.activity-cell[data-day="' + today + '"][data-tooltip*="Tokens"]').count(), 0);
  await capture('06-single');
  await chooseAccount(0);
  await page.waitForFunction(before => document.querySelector('#usage-metrics .metric:nth-child(2)').innerText === before, localText);
  assert.equal(await application.evaluate(() => globalThis.usageCalls.length), 2);
  await page.locator('#toggle-filter').click();
  await page.locator('[data-range="today"]').click();
  await page.locator('#apply-filter').click();
  await first.filter({ hasText: '本机记录' }).waitFor();
  assert.equal(await first.locator('.metric-value').textContent(), compact(local[today]));
  await line.click();
  assert.equal(await page.locator('.activity-point.recorded').count(), 1);
  await heatmap.click();
  await page.locator('#clear-filter').click();
  await page.locator('#toggle-filter').click();
  await first.getByText(latest, { exact: true }).waitFor();
  // 临时故障保留之前的读数，明确空结果和不支持直接显示本地记录。
  await refresh('partial');
  await first.filter({ hasText: '官方缓存' }).waitFor();
  assert.equal(await note.textContent(), '官方缓存');
  assert.equal(await first.locator('.metric-value').textContent(), total);
  await capture('07-cached');
  const localTotal = compact(Object.values(local).reduce((sum, n) => sum + n, 0));
  await refresh('empty');
  await first.filter({ hasText: '本机记录' }).waitFor();
  assert.equal(await first.locator('.metric-value').textContent(), localTotal);
  await capture('08-local');
  await refresh('unsupported');
  await first.filter({ hasText: '本机记录' }).waitFor();
  assert.match(await first.getAttribute('title'), /不支持/);
  assert.equal(await first.locator('.metric-value').textContent(), localTotal);
  // 先切到第二个账户，再释放首个响应，迟到数据不能覆盖选中的账户。
  await refresh('delayed');
  await chooseAccount(2);
  await first.filter({ hasText: '官方至' }).waitFor();
  await page.waitForFunction(() => document.querySelector('#usage-metrics .metric:nth-child(2) .metric-value').innerText !== '—');
  const single = await first.innerText();
  await application.evaluate(async () => {
    globalThis.finishActivity();
    await Promise.all(globalThis.__dragonGirlApp.monitor.activityRequests.values());
  });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await first.innerText(), single);
  await page.locator('[data-tab="changelog"]').click();
  await page.waitForSelector('.release-current');
  await capture('10-changelog');
}

// 等待鼠标提示完成绘制，截取的内容只来自隔离页面。
async function captureTip(name) {
  await page.locator('#chart-tooltip').waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.screenshot({ path: path.join(shots, name + '.png'), animations: 'disabled', scale: 'css' });
}

// 同时验收触控板横向滚动、鼠标按住拖动、默认最近三十天，以及缺报日期的提示。
async function verifyScrolling() {
  const viewport = page.locator('.activity-timeline');
  const scrollable = await viewport.evaluate(el => el.scrollWidth > el.clientWidth + 1);
  if (!scrollable) return;
  const area = await viewport.boundingBox();
  const perDay = area.width / 30;
  const point = await page.locator('.activity-point').last().boundingBox();
  assert.ok(Math.abs(point.width - perDay) < 1);
  assert.ok(Math.abs(area.x + area.width - point.x - point.width) < 1);
  const axis = await page.locator('.activity-axis').boundingBox();
  const summary = await page.locator('#activity-summary').innerText();
  const x = area.x + area.width / 3, y = area.y + 65;
  await page.mouse.move(x, y);
  await page.mouse.wheel(-Math.round(8 * perDay), 0);
  await page.waitForFunction(() => document.querySelector('.activity-timeline').scrollLeft < -1);
  const before = await viewport.evaluate(el => el.scrollLeft);
  const remaining = await viewport.evaluate(el => el.scrollWidth - el.clientWidth + el.scrollLeft);
  // 拖动后释放鼠标，松开后继续移动不能带动图表。
  if (remaining > 2 * perDay) {
    await page.mouse.down();
    await page.mouse.move(x + 10 * perDay, y, { steps: 12 });
    await page.mouse.up();
    const moved = await viewport.evaluate(el => el.scrollLeft);
    assert.ok(moved < before - perDay);
    await page.mouse.move(x, y);
    assert.equal(await viewport.evaluate(el => el.scrollLeft), moved);
  }
  const missing = page.locator('.activity-point:not(.recorded)').last();
  if (await missing.count()) {
    await missing.evaluate(el => el.scrollIntoView({ block: 'nearest', inline: 'center' }));
    await missing.hover();
    assert.match(await page.locator('#chart-tooltip').innerText(), /暂无记录/);
    await captureTip('05-bridge');
  }
  assert.deepEqual(await page.locator('.activity-axis').boundingBox(), axis);
  assert.equal(await page.locator('#activity-summary').innerText(), summary);
  await capture('05-history');
  // macOS 会合并短时间内的滚动事件，按视口宽度连续滑动，允许亚像素取整。
  await viewport.hover({ position: { x: 120, y: 60 } });
  for (let i = 0; i < 16 && await viewport.evaluate(el => el.scrollLeft < -1); i++) {
    await page.mouse.wheel(Math.round(area.width * 0.8), 0);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  assert.ok(Math.abs(await viewport.evaluate(el => el.scrollLeft)) <= 1);
}

// 暗色主题与最窄尺寸下也不能裁切按钮或出现整页横向滚动。
async function checkLayout() {
  // 通过同一个主题控件进行预览，测试结束还原为浅色。
  async function theme(value) {
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-select="interface-theme"]').click();
    await page.locator('#interface-theme-list [data-value="' + value + '"]').click();
    await page.locator('[data-tab="usage"]').click();
    await page.locator('.activity-line').waitFor();
  }
  await theme('dark');
  await capture('11-dark');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.setSize(880, 660));
  await page.waitForFunction(() => window.innerWidth <= 880);
  assert.ok(await page.evaluate(() => ['#content-scroll', '.activity-scroll', '.chart-modes'].every(selector => {
    const area = document.querySelector(selector);
    return area.scrollWidth <= area.clientWidth + 1;
  })));
  await capture('12-narrow');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.setSize(1160, 840));
  await theme('light');
}

try {
  await start();
  await verifyActivity();
  assert.deepEqual(errors, []);
} finally {
  await application?.close();
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 120 });
}
