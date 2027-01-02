import '../require-test-desktop.mjs';
import { installRoleFixtures } from './installed-roles.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dialogueLine } from '../../src/shared/dialogue.js';
import { dayKey, midnight } from '../../src/shared/time.js';
import { digest } from '../../src/core/usage-parser.js';
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url))),
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-app-')),
  user = path.join(temp, 'user'),
  data = path.join(temp, 'data');
// 主导航顺序是界面契约，插件入口位于重置检测和更新日志之间。
const dashboardTabs = ['overview', 'usage', 'account-tests', 'dragon-config', 'reset-tracker', 'plugins', 'changelog', 'settings'];
// 不预装用户音效，首次启动必须直接使用安装包中的九段原声。
await fs.mkdir(data, { recursive: true });
// 模拟旧版曾从右键关闭两项功能，验证升级后保留偏好并能在设置页重新开启。
await fs.writeFile(path.join(data, 'preferences.json'), JSON.stringify({
  version: 1, snapEnabled: false, speechEnabled: false,
}));
// 用旧版默认模板验证用量单位迁移，固定中文以核对中文界面内容。
await fs.writeFile(
  path.join(data, 'settings.json'),
  JSON.stringify({
    locale: 'zh-CN',
    // 重置日历基准按北京时间构造，测试机位于其它时区时也要核对同一个自然日。
    timezone: 'Asia/Shanghai',
    bubbleTemplate: '{实例} · {套餐}\n{额度}\n今日 {今日用量} 词元 · {任务状态}',
    // 加入隐藏目录和自定义价格，覆盖有数据时才显示的操作。
    hiddenHomes: [path.join(user, 'hidden-instance')],
    prices: { '对齐测试模型': { input: 1, cached: 0.1, output: 2 } },
  }),
);
const homes = [
  path.join(user, '.codex'),
  ...[0, 1, 2, 3].map((n) => path.join(user, '.cockpit_tools/instances/codex', String(n))),
];
// 五份假日志覆盖多于两个实例的隔离，所有会话内容均为测试生成。
for (const [index, home] of homes.entries()) {
  await fs.mkdir(path.join(home, 'sessions'), { recursive: true });
  const time = '2026-10-28T02:00:00Z',
    rows = [
      {
        type: 'session_meta',
        timestamp: time,
        payload: {
          id: `thread-${index}`,
          creator_account_id: `account-${index}`,
          cwd: `/example/project-${index}`,
        },
      },
      { type: 'turn_context', timestamp: time, payload: { model: 'gpt-6.1-sol' } },
      { type: 'event_msg', timestamp: time, payload: { type: 'task_started', turn_id: 't' } },
      {
        type: 'token_usage_record',
        timestamp: time,
        payload: {
          thread_id: `thread-${index}`,
          turn_id: 't',
          response_id: `response-${index}`,
          usage: {
            input_tokens: 900 * (index + 1),
            cached_input_tokens: 600 * (index + 1),
            output_tokens: 100 * (index + 1),
            total_tokens: 1000 * (index + 1),
          },
        },
      },
      { type: 'event_msg', timestamp: time, payload: { type: 'task_complete', turn_id: 't' } },
    ];
  await fs.writeFile(
    path.join(home, 'sessions', 'one.jsonl'),
    rows.map(JSON.stringify).join('\n') + '\n',
  );
}
const env = {
  ...process.env,
  DRAGONGIRL_TEST: '1',
  DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: data,
  DRAGONGIRL_FIXTURE_HOME: user,
};
delete env.ELECTRON_RUN_AS_NODE;
let application, page, apiFixtureServer;
let processExit = null, stderrTail = '';
const errors = [];
// 等待明确状态条件，失败时报告最接近用户观察的现象。
async function until(check, message, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(message);
}
// 通过自定义下拉菜单选择选项，同时验证菜单位于输入框正下方。
async function choose(selector, choice) {
  const select = page.locator(selector);
  const id = await select.getAttribute('id');
  const trigger = page.locator(`.select-trigger[data-select="${id}"]`);
  await trigger.click();
  const popup = page.locator(`#${id}-list`);
  await until(() => popup.isVisible(), '下拉菜单没有打开');
  const control = await trigger.boundingBox(),
    menu = await popup.boundingBox();
  assert.ok(Math.abs(menu.x - control.x) <= 1, '下拉菜单左边未对齐');
  assert.ok(Math.abs(menu.y - control.y - control.height - 6) <= 1, '下拉菜单没有出现在正下方');
  assert.ok(Math.abs(menu.width - control.width) <= 1, '下拉菜单宽度不一致');
  const index =
    typeof choice === 'object'
      ? choice.index
      : await select.evaluate((s, value) => [...s.options].findIndex((o) => o.value === value), choice);
  assert.ok(index >= 0, '目标选项不存在');
  await popup.locator('[role="option"]').nth(index).click();
  assert.equal(await popup.isVisible(), false);
}

// 验证旧配置、搜索键盘操作、空结果、切换设置、落盘以及按所选时区导出。
async function verifyTimeZone() {
  const trigger = page.locator('[data-select="timezone"]');
  const select = page.locator('#timezone');
  const search = page.locator('.select-search');
  assert.equal(await select.inputValue(), 'Asia/Shanghai');
  const zones = await select.locator('option').evaluateAll(items => items.map(item => item.value));
  assert.deepEqual(zones.slice(0, 6), ['system', 'Asia/Shanghai', 'UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Europe/London']);
  assert.equal(new Set(zones).size, zones.length);
  assert.ok(zones.length > 350);
  await trigger.click();
  await search.fill('no-such-zone');
  assert.ok(await page.locator('.select-empty').isVisible());
  await search.press('Enter');
  assert.equal(await select.inputValue(), 'Asia/Shanghai');
  await search.press('Escape');
  assert.ok(await search.isHidden());
  await trigger.click();
  await search.fill('new york');
  await search.press('Enter');
  assert.equal(await select.inputValue(), 'America/New_York');
  await page.locator('#cancel-settings').click();
  assert.equal(await select.inputValue(), 'Asia/Shanghai');
  await trigger.click();
  await search.fill('Pacific/Chatham');
  await page.locator('#timezone-list [data-value="Pacific/Chatham"]').click();
  await page.locator('[data-settings-tab="appearance"]').click();
  await choose('#dragon-frame-rate', 'eco');
  await page.locator('#save-settings').click();
  await until(async () => await page.locator('#dirty-hint').getAttribute('data-dirty') === 'false', '时区和动画偏好未保存');
  const settings = JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8'));
  assert.equal(settings.timezone, 'Pacific/Chatham');
  assert.equal(settings.dragonFrameRate, 'eco');
  await page.locator('[data-tab="usage"]').click();
  const file = path.join(temp, 'zone.json');
  // 保留真实导出逻辑，保存框只返回隔离目录内的路径。
  await application.evaluate(({ dialog }, filePath) => {
    const original = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => {
      dialog.showSaveDialog = original;
      return { canceled: false, filePath };
    };
  }, file);
  await page.locator('#export-json').click();
  await until(async () => (await fs.stat(file).catch(() => null))?.size > 0, '时区切换后的账本导出失败');
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).timezone, 'Pacific/Chatham');
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="statistics"]').click();
  await trigger.click();
  await page.locator('#timezone-list [data-value="system"]').click();
  await page.locator('#save-settings').click();
  await until(async () => await page.locator('#dirty-hint').getAttribute('data-dirty') === 'false', '自动时区未保存');
  assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).timezone, 'system');
  const zone = await application.evaluate(() => globalThis.__dragonGirlApp.monitor.timezone);
  assert.ok((await trigger.textContent()).includes(zone));
}

// 用「导出设置」实测的左边缘核对各分类按钮，双按钮行以整组首个按钮为准。
async function verifySettingsActionColumn(width) {
  await page.locator('[data-settings-tab="data"]').click();
  const actionLeft = (await page.locator('#export-settings').boundingBox()).x;
  for (const [tab, names] of Object.entries({
    data: ['备份账本', '备份并重建', '导出诊断'],
    sound: ['导入音效', '修复原声音效'],
    instances: ['添加目录', '恢复隐藏实例'],
    statistics: ['添加或更新价格', '移除'],
    appearance: ['导入图片', '检查窗口权限'],
  })) {
    await page.locator(`[data-settings-tab="${tab}"]`).click();
    const pane = page.locator(`[data-settings-pane="${tab}"]`);
    for (const name of names) {
      const button = await pane.getByRole('button', { name, exact: true }).boundingBox();
      assert.ok(button && Math.abs(button.x - actionLeft) < 1,
        `${width}px 窗口中「${name}」的左缘为 ${button?.x}，应与操作列的 ${actionLeft} 对齐`);
    }
    if (tab === 'instances') {
      const alias = await pane.locator('.instance-setting input').first().boundingBox();
      assert.ok(Math.abs(alias.x - actionLeft) < 1, '实例别名与隐藏按钮组成的操作组未对齐');
    }
  }
}

let layoutSession;

// 恢复真实视口，避免用例中的宽屏布局影响后续原生窗口交互。
async function restoreDashboardSize() {
  if (layoutSession) {
    await layoutSession.send('Emulation.clearDeviceMetricsOverride');
    await layoutSession.detach();
    layoutSession = null;
  }
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.setSize(1160, 820));
}

// setSize 调整的是含原生边框的外框，页面视口需与实际内容区比较。
async function resizeDashboard(size) {
  if (layoutSession) await restoreDashboardSize();
  const { outer, content, target } = await application.evaluate(({ screen }, size) => {
    const window = globalThis.__dragonGirlApp.dashboard.window;
    const { workArea } = screen.getDisplayMatching(window.getBounds());
    const target = [Math.min(size[0], workArea.width), Math.min(size[1], workArea.height)];
    window.setSize(...target);
    return { outer: window.getSize(), content: window.getContentSize(), target };
  }, size);
  assert.ok(outer.every((value, i) => Math.abs(value - target[i]) < 4), '管理窗口未调整到验收尺寸 ' + JSON.stringify({ size, outer, target }));
  await until(() => page.evaluate(([width, height]) => innerWidth === width && innerHeight === height, content),
    '管理页视口与原生窗口内容区不一致');
  // 小屏运行器先验证原生工作区上限，再按原定宽度验证超出物理桌面的网页布局，不能省略宽屏断言。
  if (target.some((n, i) => n !== size[i])) {
    const viewport = size.map((value, i) => value - (outer[i] - content[i]));
    layoutSession = await page.context().newCDPSession(page);
    await layoutSession.send('Emulation.setDeviceMetricsOverride', {
      width: viewport[0], height: viewport[1], deviceScaleFactor: 0, mobile: false,
    });
    await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, viewport, { timeout: 10000 });
    console.log('受屏幕限制的原生尺寸与补充网页视口', outer, viewport);
    return viewport;
  }
  return content;
}

// 在宽窄窗口中检查导航、设置行与弹层，覆盖用户反馈的对齐和定位问题。
async function verifyLayout() {
  await page.locator('.main-nav [data-tab="settings"]').click();
  for (const size of [
    [880, 660],
    [1160, 820],
    [1440, 900],
  ]) {
    await resizeDashboard(size);
    await verifySettingsActionColumn(size[0]);
    await page.locator('[data-settings-tab="appearance"]').click();
    // 展开待机子项后检查其默认值和控件对齐，随后撤回草稿。
    await page.locator('[data-settings-tab="actions"]').click();
    assert.equal(await page.locator('#statusCooldown').isChecked(),true);
    // 新增排序功能默认关闭，常用工作动作保留项目默认值。每次检查后恢复草稿。
    for (const [id, enabled] of Object.entries({statusSessionPriority:false, statusRead:true, statusWrite:true, statusCompact:false, statusPaint:true})) {
      const input = page.locator('#'+id);
      assert.equal(await input.isChecked(),enabled);
      await input.setChecked(!enabled);
      await input.setChecked(enabled);
    }
    assert.equal(await page.locator('#idle-face-cycle').isChecked(),false);
    await page.locator('#idle-face-cycle').check();
    assert.equal(await page.locator('#idle-face-frequency').inputValue(),'3');
    assert.equal(await page.locator('#idle-face-random').isChecked(),false);
    await page.locator('#idle-action-cycle').check();
    await page.locator('#idle-options').waitFor({state:'visible'});
    assert.equal(await page.locator('#idle-overrides-status').isChecked(), false);
    assert.equal(await page.locator('#status-overrides-idle').isChecked(), true);
    assert.equal(await page.locator('#idle-frequency').inputValue(), '3');
    await page.locator('[data-settings-tab="appearance"]').click();
    const geometry = await page.evaluate(() => {
      const nav = [...document.querySelectorAll('.main-nav button')].map((b) => ({
        tab: b.dataset.tab,
        height: b.getBoundingClientRect().height,
        textX: b.querySelector('span').getBoundingClientRect().x,
      }));
      const rows = [
        ...document.querySelectorAll('[data-settings-pane="appearance"] .setting-control'),
      ].map((e) => e.getBoundingClientRect().x);
      const scroll = document.getElementById('content-scroll');
      return { nav, rows, overflow: scroll.scrollWidth > scroll.clientWidth + 1 };
    });
    assert.deepEqual(geometry.nav.map(({ tab }) => tab), dashboardTabs);
    assert.ok(
      geometry.nav.every((r) => r.height === 44 && r.textX === geometry.nav[0].textX),
      '导航文字或高度没有对齐',
    );
    assert.ok(
      geometry.rows.every((x) => Math.abs(x - geometry.rows[0]) < 1),
      '设置控件列没有对齐',
    );
    assert.equal(geometry.overflow, false, '页面出现横向溢出');
    await page.locator('[data-settings-tab="actions"]').click();
    await page.locator('#idle-face-cycle').uncheck();
    await page.locator('#idle-action-cycle').uncheck();
    await page.locator('[data-settings-tab="appearance"]').click();
    await choose('select[name="mode"]', 'follow');
    const trigger = page.locator('[data-select="display-mode"]');
    const outer = await trigger.boundingBox(),
      arrow = await trigger.locator('.select-chevron').boundingBox();
    assert.ok(outer.x + outer.width - arrow.x - arrow.width >= 12, '下拉箭头贴近右边缘');
    await trigger.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('End');
    await page.keyboard.press('Escape');
    assert.equal(
      await page.locator('select[name="mode"]').inputValue(),
      'follow',
      '取消下拉时意外修改了设置',
    );
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('select[name="mode"]').inputValue(), 'desktop', '键盘选择没有生效');
    await page.locator('#cancel-settings').click();
  }
  await restoreDashboardSize();
  await page.locator('.main-nav [data-tab="overview"]').click();
}

// 只有原生事件使指针离开目标时才重新移入；指针仍在目标上但提示不出现会真实失败。
async function hoverHint(target, message) {
  await target.hover();
  await until(async () => {
    if (!(await target.evaluate((element) => element.matches(':hover')))) await target.hover();
    return (await target.getAttribute('aria-describedby')) === 'chart-tooltip' &&
      await page.locator('#chart-tooltip').isVisible();
  }, message);
}

// 验证卡片顶部信息与真实悬停交互，覆盖滚动、后台重绘和键盘访问。
async function verifyAccountHeader() {
  // 原生窗口先取得焦点并完成布局，再注入鼠标，避免桌面焦点切换带来迟到的离开事件。
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.focus());
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.locator('#title').hover();
  assert.deepEqual(await page.locator('.account .plan').allTextContents(), [
    'Pro 100', 'Plus', 'Pro 200', 'Pro 500', 'codex_future',
  ]);
  assert.equal(await page.locator('.account .activity-row').count(), 0);
  assert.equal(await page.locator('.account-head .reset-credits').count(), 4);
  for (const text of await page.locator('.account-meta .account-usage').allTextContents())
    assert.match(text, /今日消耗 [\d.万亿]+ Tokens/);
  const tooltip = page.locator('#chart-tooltip');
  const content = page.locator('#content-scroll');
  const first = page.locator('.account').first().locator('.reset-credits');
  await hoverHint(first, '重置卡悬停未显示详情');
  assert.match(await tooltip.textContent(), /可用重置卡 2 张\n第 1 张 · .+ 到期\n第 2 张 · 无到期限制/);
  // 轻微滚动后指针仍在徽标内，详情应跟随徽标，无需再次移动鼠标。
  const beforeScroll = await tooltip.boundingBox();
  await content.evaluate((scroll) => scroll.scrollBy(0, 4));
  await until(() => content.evaluate((scroll) => scroll.scrollTop >= 4), '账户列表未滚动');
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await first.evaluate((element) => element.matches(':hover')), true, '轻微滚动使指针离开了重置卡');
  const afterScroll = await tooltip.boundingBox();
  assert.ok(afterScroll && Math.abs(afterScroll.y - beforeScroll.y + 4) <= 1, '鼠标仍在重置卡上时，滚动打断了详情');
  // 键盘焦点移到下一项时，鼠标仍悬停在原处，详情应保持可见。
  await first.focus();
  await page.keyboard.press('Tab');
  assert.equal(await first.getAttribute('aria-describedby'), 'chart-tooltip', '键盘移焦打断了鼠标悬停');
  await first.evaluate((element) => { element.dataset.beforeRefresh = 'true'; });
  let keptHover = false;
  for (let count = 3; count <= 5 && !keptHover; count++) {
    await hoverHint(first, '重置卡悬停未显示详情');
    const before = await first.boundingBox();
    await application.evaluate((_, count) => {
      const monitor = globalThis.__dragonGirlApp.monitor;
      monitor.readings.get(monitor.instances[0].id).quota.resetCredits.count = count;
      monitor.emit('update', monitor.snapshot());
    }, count);
    await until(() => first.textContent().then((value) => value === `重置卡 ${count} 张`), '后台状态未推送到卡片');
    assert.equal(await first.getAttribute('data-before-refresh'), 'true', '额度更新替换了正在悬停的节点');
    // 刷新不能移动到原悬停点之外。只有系统确实移走指针时才重新采样。
    const after = await first.boundingBox();
    const x = before.x + before.width / 2, y = before.y + before.height / 2;
    assert.ok(after && after.x <= x && x <= after.x + after.width
      && after.y <= y && y <= after.y + after.height, '后台刷新移动了正在悬停的重置卡');
    keptHover = await first.evaluate((element) => element.matches(':hover'));
    if (keptHover) {
      assert.equal(await first.getAttribute('aria-describedby'), 'chart-tooltip', '后台重绘打断了重置卡提示');
      assert.equal(await tooltip.isVisible(), true);
      assert.ok((await tooltip.textContent()).startsWith(`可用重置卡 ${count} 张\n`), '悬停详情没有同步新的张数');
    }
  }
  assert.ok(keptHover, '刷新时未能保持受控指针悬停');
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  // 直接截取 Electron 已绘制的窗口，避免截图时调整页面导致受控指针离开徽标。
  const capture = await application.evaluate(async () =>
    (await globalThis.__dragonGirlApp.dashboard.window.capturePage()).toPNG().toString('base64'));
  await fs.writeFile(path.join(root, '.artifacts/accounts-reset-hover.png'), capture, 'base64');
  await page.locator('#title').hover();
  await until(() => tooltip.isHidden(), '移出重置卡后提示未关闭');
  // 缺少明细、没有可用卡与未知到期时间必须有各自的真实提示。
  const missing = page.locator('.account').nth(1).locator('.reset-credits');
  // 在同一轮界面事件中切回总览并聚焦，确保账本的异步回包晚于详情打开。
  await missing.evaluate((badge) => {
    document.querySelector('.main-nav [data-tab="usage"]').click();
    document.querySelector('.main-nav [data-tab="overview"]').click();
    badge.focus({ preventScroll: true });
  });
  await until(() => page.locator('#usage-chart').evaluate((chart) => chart.childElementCount > 0), '切页前的账本图表未加载');
  assert.equal(await tooltip.isVisible(), true, '后台账本重绘关闭了总览中的详情');
  await until(() => tooltip.textContent().then((text) => /服务未返回到期明细/.test(text)), '键盘聚焦未显示缺失明细提示');
  await missing.evaluate((element) => { element.dataset.beforeRefresh = 'true'; });
  await application.evaluate(() => {
    const m = globalThis.__dragonGirlApp.monitor;
    m.readings.get(m.instances[1].id).quota.resetCredits.count++;
    m.publish();
  });
  await until(() => missing.textContent().then((value) => value === '重置卡 3 张'), '后台状态未推送到卡片');
  assert.equal(await missing.getAttribute('data-before-refresh'), 'true', '额度更新替换了键盘聚焦节点');
  assert.equal(await missing.evaluate((element) => document.activeElement === element), true, '后台重绘丢失了重置卡焦点');
  // 已聚焦的重置卡完全滚出列表可视区后，详情也应消失。
  await content.evaluate((scroll) => { scroll.scrollTop = scroll.scrollHeight; });
  await until(() => tooltip.isHidden(), '重置卡滚出可视区后仍显示详情');
  await missing.evaluate((element) => element.blur());
  const empty = page.locator('.account').nth(2).locator('.reset-credits');
  await empty.hover();
  assert.match(await tooltip.textContent(), /可用重置卡 0 张\n当前没有可用重置卡/);
  await page.locator('.account').nth(3).locator('.reset-credits').focus();
  assert.match(await tooltip.textContent(), /到期时间未知/);
  await page.locator('.account').nth(3).locator('.reset-credits').evaluate((element) => element.blur());
}

// 完整管理页验收还覆盖三种窗口尺寸；同一套重置卡交互可单独在 Windows 成品上运行。
async function verifyAccountHeaderWidths() {
  const first = page.locator('.account').first().locator('.reset-credits'), tooltip = page.locator('#chart-tooltip');
  for (const size of [[880, 660], [1160, 820], [1440, 900]]) {
    const [width, height] = await resizeDashboard(size);
    await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.focus());
    await page.evaluate(() => { document.getElementById('content-scroll').scrollTop = 0; });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.account-head, .account-meta')].some((element) => element.scrollWidth > element.clientWidth + 1)), false, '账户卡片顶部信息出现横向溢出');
    await page.mouse.move(width - 20, 40);
    await hoverHint(first, '调整窗口后重置卡悬停未显示详情');
    const bounds = await tooltip.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= height, '重置卡提示超出窗口');
    if (size[0] === 880)
      await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/accounts-header-narrow.png') });
    await page.mouse.move(width - 20, 40);
  }
  await restoreDashboardSize();
}

// 用可控的只读 RPC 子进程和新增日志验证按钮真刷新，所有数据都在隔离目录。
async function verifyUsageRefresh({ quotaOnly = false } = {}) {
  const fixtureApp = path.join(temp, 'Fixture.app');
  const executable = path.join(fixtureApp, 'Contents/Resources/codex');
  await fs.mkdir(path.dirname(executable), { recursive: true });
  await fs.writeFile(executable, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const fixture = JSON.parse(fs.readFileSync(path.join(process.env.CODEX_HOME, 'fixture.json')));
// 只读夹具模拟服务延迟，未知方法不返回成功数据。
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (!m.id) return;
  fs.appendFileSync(path.join(process.env.CODEX_HOME, 'rpc-calls.log'), m.method + '\\n');
  if (m.method === 'account/rateLimits/read') fs.writeFileSync(path.join(process.env.CODEX_HOME, 'quota-params.json'), JSON.stringify(m.params));
  const account = fixture.apiKey ? { type: 'apiKey' } : { type: 'chatgpt', planType: fixture.planType };
  const result = m.method === 'initialize' ? {} : m.method === 'account/read' ? { account } : { rateLimits: { primary: { usedPercent: 25, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 3600 } }, rateLimitResetCredits: { availableCount: 2, credits: m.params?.excludeResetCreditDetails ? null : [{ status: 'available', expiresAt: 1900000000 }, { status: 'available', expiresAt: null }, { status: 'used', expiresAt: 1800000000 }] } };
  // 同时模拟 API Key 的订阅额度不可用与另一实例的真实连接超时。
  const error = fixture.apiKey ? { code: -32600, message: 'chatgpt authentication required to read rate limits' }
    : fixture.fail ? { message: 'connection timeout' } : null;
  setTimeout(() => console.log(JSON.stringify(m.method === 'account/rateLimits/read' && error ? { id: m.id, error } : { id: m.id, result })), m.id === 3 ? 450 : 0);
});
`, { mode: 0o755 });
  for (const [index, home] of homes.entries())
    await fs.writeFile(path.join(home, 'fixture.json'), JSON.stringify({ apiKey: index === 2, fail: index === 3,
      planType: index === 1 ? 'plus' : 'prolite' }));
  await application.evaluate((_, { appPath, node, executable }) => {
    const m = globalThis.__dragonGirlApp.monitor;
    clearInterval(m.scanTimer);
    // Windows 不执行脚本首行的解释器声明。显式运行临时脚本，避免回退到机器上的 CLI。
    if (node) {
      const read = m.accountReader;
      m.accountReader = (home, options) => read(home, { ...options, executable: node, prefixArgs: [executable] });
    }
    m.processes = m.instances.map((i) => ({ home: i.home, pid: 9000, appPath, windows: [] }));
    const limited = m.instances.at(-1);
    m.readings.set(limited.id, { ...m.readings.get(limited.id), error: '查询被限流，稍后自动重试', attemptedAt: Date.now(), retryMs: 300000 });
  }, { appPath: fixtureApp, node: process.platform === 'win32' ? process.execPath : null, executable });
  // 新增四十个会话，其中最后一个位于第三页，用于验证跨页搜索和尾页边界。
  for (let index = 0; !quotaOnly && index < 40; index++) {
    const timestamp = new Date(Date.UTC(2026, 0, 1 + index * 7, 2)).toISOString();
    const payload = { id: `paged-thread-${index}`, cwd: `/example/paged-project-${index}` };
    const rows = [
      { type: 'session_meta', timestamp, payload },
      { type: 'turn_context', timestamp, payload: { model: 'gpt-6.1-sol' } },
      { type: 'token_usage_record', timestamp, payload: { thread_id: payload.id, turn_id: 'paged', response_id: payload.id, usage: { input_tokens: 100 + index * 30, output_tokens: 0, total_tokens: 100 + index * 30 } } },
    ];
    await fs.writeFile(path.join(homes[0], 'sessions', `paged-${index}.jsonl`), rows.map(JSON.stringify).join('\n') + '\n');
  }
  await page.locator('#refresh').click();
  await until(() => page.locator('#refresh').isDisabled(), '刷新按钮没有进入等待状态');
  await until(() => page.locator('#refresh-status').textContent().then((text) => /3 个实例已更新，1 个失败，1 个限流/.test(text)), '刷新未呈现真实成功、失败和限流数量');
  await until(() => page.locator('#refresh').isEnabled(), '刷新完成后按钮未恢复');
  // API Key 实例可刷新账号信息，卡片和气泡只显示额度接口未提供数据的说明。
  await page.locator('.main-nav [data-tab="overview"]').click();
  const apiKeyCard = page.locator('.account').filter({ has: page.getByText('API Key', { exact: true }) });
  assert.match(await apiKeyCard.locator('.account-note').textContent(), /未提供订阅额度.*API 用量设置/);
  assert.equal(await apiKeyCard.locator('.error-note').count(), 0);
  assert.doesNotMatch(await apiKeyCard.locator('.account-footer').textContent(), /等待连接/);
  assert.equal(await apiKeyCard.locator('[data-account-action="focus"]').textContent(), '定位窗口');
  assert.equal(await apiKeyCard.locator('[data-account-action="api-usage"]').count(), 1);
  // ChatGPT 套餐额度刷新成功后，卡片仍通过定位按钮操作，无需展示 API 配置。
  for (const label of ['Pro 100', 'Plus']) {
    const card = page.locator('.account').filter({ has: page.getByText(label, { exact: true }) }).first();
    await card.locator('.quota-value').waitFor({ state: 'visible' });
    assert.equal(await card.locator('[data-account-action="api-usage"]').count(), 0);
    assert.equal(await card.locator('[data-account-action="focus"]').textContent(), '定位窗口');
  }
  await until(() => application.evaluate(() => {
    const dashboard = globalThis.__dragonGirlApp.dashboard;
    const instance = dashboard.latest.instances.find(({ account }) => account?.type === 'apiKey');
    return !!instance && dashboard.bubbleFor({ instanceId: instance.id }).text.includes('当前实例未提供账户额度');
  }), '气泡未收到 API Key 额度不可查状态');
  if (quotaOnly) {
    // 中转站自行完成认证时没有账户对象，也应看到配置入口，且不应要求重新登录。
    await application.evaluate(() => {
      const monitor = globalThis.__dragonGirlApp.monitor;
      const id = monitor.instances.find((instance) => monitor.readings.get(instance.id)?.account?.type === 'apiKey').id;
      monitor.readings.set(id, { ...monitor.readings.get(id), account: null });
      monitor.publish();
    });
    const provider = page.locator('.account').filter({ has: page.getByText('外部服务商', { exact: true }) });
    await provider.locator('[data-account-action="api-usage"]').waitFor();
    assert.equal(await provider.locator('.error-note').count(), 0);
    return;
  }
  await page.locator('.main-nav [data-tab="usage"]').click();
  await until(() => page.locator('#row-count').textContent().then((text) => text.includes('共 45 个会话')), '刷新没有索引新增会话');
  assert.equal(await page.locator('#thread-rows tr').count(), 20);
  const firstPage = await page.locator('#thread-rows .thread-sub').allTextContents();
  await page.locator('#threads-next').click();
  assert.equal(await page.locator('#thread-rows tr').count(), 20);
  const secondPage = await page.locator('#thread-rows .thread-sub').allTextContents();
  assert.equal(firstPage.some((id) => secondPage.includes(id)), false, '相邻页重复会话');
  await page.locator('#threads-next').click();
  assert.equal(await page.locator('#thread-rows tr').count(), 5);
  assert.equal(await page.locator('#threads-next').isDisabled(), true);
  await page.locator('#thread-search').fill('paged-project-39');
  assert.equal(await page.locator('#thread-rows tr').count(), 1);
  assert.match(await page.locator('#thread-page').textContent(), /1 \/ 1/);
  await page.locator('#thread-search').fill('不存在的会话');
  assert.match(await page.locator('#thread-rows').textContent(), /没有匹配/);
  await page.locator('#thread-search').fill('');
  assert.equal(await page.locator('#thread-rows tr').count(), 20);
  assert.match(await page.locator('#thread-page').textContent(), /1 \/ 3/);
  // 筛选草稿不会因后台索引推送而提前应用，日期错误保持当前有效结果。
  await page.locator('#filter-from').fill('2026-12-31');
  await page.locator('#filter-to').fill('2026-01-01');
  await page.locator('#apply-filter').click();
  assert.match(await page.locator('#toast').textContent(), /开始日期/);
  assert.match(await page.locator('#row-count').textContent(), /共 45/);
  await page.locator('#clear-filter').click();
  await until(() => page.locator('#apply-filter').isEnabled(), '清除筛选未完成');
  await page.locator('#toggle-filter').click();
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await page.locator('.activity-panel').scrollIntoViewIfNeeded();
  // 此处核对刚写入的本机 JSONL，官方汇总和账户去重由独立验收覆盖。
  const cell = page.locator('.activity-cell[data-day="2026-01-01"]');
  // 后台刷新可能替换节点，重新定位并实际悬停后验证当前提示。
  await until(async () => {
    await cell.hover();
    return page.locator('#chart-tooltip').isVisible();
  }, '热力图悬停未显示提示');
  assert.match(await page.locator('#chart-tooltip').textContent(), /2026-01-01\n100 Tokens/);
  await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/usage-heatmap.png') });
  const summary = await page.locator('#activity-summary').textContent();
  await page.locator('[data-activity-mode="line"]').click();
  await page.locator('.activity-line .activity-stroke').waitFor({ state: 'attached' });
  assert.equal(await page.locator('#activity-summary').textContent(), summary);
  await page.locator('[data-activity-mode="heatmap"]').click();
  for (const size of [[880, 660], [1160, 820], [1440, 900]]) {
    await resizeDashboard(size);
    assert.equal(await page.evaluate(() => {
      const el = document.getElementById('content-scroll');
      return el.scrollWidth > el.clientWidth + 1;
    }), false, '账本出现整页横向溢出');
    if (size[0] === 880) {
      await page.evaluate(() => { document.getElementById('content-scroll').scrollTop = 0; });
      await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/usage-narrow.png') });
    }
  }
  await restoreDashboardSize();
  await page.evaluate(() => {
    document.getElementById('content-scroll').scrollTop = 0;
    document.getElementById('toast').hidden = true;
  });
  await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/usage.png') });
  const calls = await fs.readFile(path.join(homes[0], 'rpc-calls.log'), 'utf8');
  assert.deepEqual(calls.trim().split('\n'), ['initialize', 'account/read', 'account/rateLimits/read']);
  assert.equal(JSON.parse(await fs.readFile(path.join(homes[0], 'quota-params.json'), 'utf8')).excludeResetCreditDetails, false);
  const credits = await application.evaluate(() => {
    const m = globalThis.__dragonGirlApp.monitor;
    return m.readings.get(m.instances[0].id).quota.resetCredits;
  });
  assert.deepEqual(credits, { count: 2, details: [
    { expiresAt: 1900000000000, expiryKnown: true },
    { expiresAt: null, expiryKnown: true },
  ] });
}

// 用五个实例走真实对话框和 IPC，外部接口与系统密钥库使用隔离的本地夹具。
async function verifyApiUsageSources() {
  await until(() => page.locator('.account').count().then((count) => count === homes.length), '实例卡片尚未完成渲染');
  assert.equal(await page.locator('.account [data-account-action="api-usage"]').count(), 0);
  // 通用 HTTP 查询通过实际 Electron 网络栈访问回环地址，连通性与响应流也一并验证。
  apiFixtureServer = createServer((request, response) => {
    if (request.url === '/metrics' && request.headers['x-key'] === 'fixture-custom') {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ billing: { current: 6.87, ceiling: 10 } }));
    } else if (request.url === '/site/api/usage/token/' && request.method === 'GET'
      && request.headers.authorization === 'Bearer sk-fixture-key' && !request.headers['new-api-user']) {
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify({ code: true, data: { object: 'token_usage', unlimited_quota: false,
        total_granted: 50000, total_used: 12500, total_available: 37500, user_quota: { total_available: 90000 } } }));
    } else response.writeHead(403).end();
  });
  await new Promise((resolve, reject) => {
    apiFixtureServer.once('error', reject);
    apiFixtureServer.listen(0, '127.0.0.1', resolve);
  });
  const customOrigin = `http://127.0.0.1:${apiFixtureServer.address().port}`;
  await application.evaluate(({ net }, localOrigin) => {
    const { apiUsage, instances, readings } = globalThis.__dragonGirlApp.monitor;
    const relay = globalThis.__apiUsageFixture = { balance: 12.25, hold: false };
    // 前四条模拟未识别登录方式，第五条模拟由 Codex 识别出的 API Key。
    readings.set(instances[4].id, { account: { type: 'apiKey' }, quotaUnavailable: true, quota: null });
    apiUsage.seal = async (value) => Buffer.from(value).toString('base64');
    apiUsage.unseal = async (value) => Buffer.from(value, 'base64').toString('utf8');
    // 断言授权只发往对应的模拟来源，测试不会查询生产账户。
    apiUsage.fetch = (value, request) => {
      const url = new URL(value);
      const auth = request.headers.Authorization;
      if (url.hostname === 'sub2.example.test' && url.pathname === '/v1/usage' && auth === 'Bearer fixture-relay') {
        // 完成时可暂扣响应，验证提示先显示及费用回来后的原位更新。
        const response = () => Response.json({ balance: relay.balance, unit: 'USD' });
        return relay.hold ? new Promise((resolve) => { relay.release = () => resolve(response()); }) : response();
      }
      if (url.hostname === 'api.openai.com' && auth === 'Bearer sk-admin-fixture' && url.searchParams.get('project_ids') === 'proj_fixture') {
        if (url.pathname === '/v1/organization/costs') return Response.json({ data: [{ results: [{ amount: { value: 2.35, currency: 'usd' } }] }] });
        if (url.pathname === '/v1/organization/usage/completions') return Response.json({ data: [{ results: [{ input_tokens: 1000, output_tokens: 200, num_model_requests: 5 }] }] });
      }
      if (url.hostname === 'new.example.test' && url.pathname === '/api/user/self' && auth === 'Bearer fixture-user' && request.headers['New-Api-User'] === '123')
        return Response.json({ success: true, data: { quota: 750000, used_quota: 100000 } });
      if (url.origin === localOrigin) return net.fetch(value, request);
      return new Response(null, { status: 403 });
    };
  }, customOrigin);
  const dialog = page.locator('#api-usage-dialog');
  const scenarios = [
    ['sub2api', { url: 'https://sub2.example.test/v1', secret: 'fixture-relay' }, /余额.*12\.25/s],
    ['openai', { projectId: 'proj_fixture', secret: 'sk-admin-fixture' }, /实际支出.*2\.35.*Tokens.*1200/s],
    ['new-api', { url: 'https://new.example.test', userId: '123', secret: 'fixture-user', divisor: '500000', unit: 'USD' }, /余额.*1\.50/s],
    ['custom', { url: `${customOrigin}/metrics`, auth: 'header', authName: 'X-Key', secret: 'fixture-custom',
      balance: 'billing.current', limit: 'billing.ceiling', unit: 'CNY', meter: 'balance', scope: 'account' }, /余额.*6\.87.*上限.*10\.00/s],
    ['new-api-key', { url: `${customOrigin}/site/v1/`, secret: 'sk-fixture-key' },
      /账户 · 余额.*90,000 点.*Key · 剩余额度.*37,500 点.*Key · 已用.*12,500 点.*Key · 上限.*50,000 点/s],
  ];
  for (const [index, [type, config, expected]] of scenarios.entries()) {
    const account = page.locator('.account').nth(index);
    // 登录方式尚未识别时，仍可从实例设置自愿接入查询来源。
    await page.locator('.main-nav [data-tab="settings"]').click();
    await page.locator('[data-settings-tab="instances"]').click();
    const configure = page.locator('#settings-api-configure');
    if (index === 0) assert.equal(await configure.isDisabled(), true);
    await choose('#settings-api-instance', { index: index + 1 });
    assert.equal(await page.locator('#dirty-hint').getAttribute('data-dirty'), 'false');
    await configure.click();
    await dialog.locator('#api-usage-save').waitFor({ state: 'visible' });
    await until(() => dialog.locator('#api-usage-save').isEnabled(), 'API 配置表单未开放');
    if (index === 0) {
      // 核对弹层在模态对话框之内，选中态、鼠标命中及 Escape 都沿用已有下拉框。
      assert.equal(await account.locator('[data-account-action="focus"]').textContent(), '查看账本');
      const trigger = dialog.locator('[data-select="api-usage-type"]');
      const list = dialog.locator('#api-usage-type-list');
      await trigger.click();
      await list.waitFor({ state: 'visible' });
      await list.locator('[role="option"][aria-selected="true"] .option-tick').waitFor({ state: 'visible' });
      const preview = process.env.DRAGONGIRL_API_SELECT_PREVIEW;
      if (preview) await dialog.screenshot({ path: preview, animations: 'disabled' });
      await trigger.press('Escape');
      assert.equal(await list.isVisible(), false);
      assert.equal(await dialog.isVisible(), true);
    }
    await choose('#api-usage-type', type);
    if (type === 'new-api-key') {
      // 只有调用 Key 的用户不需要账户令牌和用户 ID，首次权限不足时可以留在原地修正。
      assert.equal(await dialog.locator('[name="userId"]').isVisible(), false);
      await dialog.locator('[name="url"]').fill(config.url);
      await dialog.locator('#api-usage-save').click();
      await dialog.locator('#api-usage-message').filter({ hasText: '请填写当前来源的查询凭据' }).waitFor();
      assert.equal(await dialog.locator('#api-usage-message').textContent(), '请填写当前来源的查询凭据');
      await dialog.locator('[name="secret"]').fill('sk-invalid-fixture');
      await dialog.locator('#api-usage-save').click();
      await dialog.locator('#api-usage-message').filter({ hasText: /设置已保存.*权限不足/ }).waitFor();
      assert.equal(await dialog.locator('[name="secret"]').inputValue(), '');
      assert.equal(await dialog.locator('#api-usage-saved-credential').isVisible(), true);
    }
    if (type === 'custom') {
      await choose('#api-usage-method', 'POST');
      assert.equal(await dialog.locator('[name="body"]').isVisible(), true);
      await choose('#api-usage-method', 'GET');
      assert.equal(await dialog.locator('[name="body"]').isVisible(), false);
    }
    for (const [key, value] of Object.entries(config)) {
      const control = dialog.locator(`[name="${key}"]`);
      if (['auth', 'meter', 'scope'].includes(key)) await choose('#api-usage-' + key, value);
      else await control.fill(value);
    }
    await dialog.locator('#api-usage-save').click();
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.main-nav [data-tab="overview"]').click();
    await until(async () => expected.test(await account.locator('.account-api-summary').textContent()), `${type} 用量未出现在对应账号卡片`);
    assert.equal(await account.locator('[data-account-action="api-usage"]').count(), 1);
    assert.equal(await account.locator('.error-note').count(), 0, '独立 API 已读取时不能额外报告暂未连接');
    if (type === 'new-api-key' && process.env.DRAGONGIRL_API_PREVIEW)
      await account.screenshot({ path: process.env.DRAGONGIRL_API_PREVIEW, animations: 'disabled' });
  }

  // 确认气泡读取同一实例的 API 用量，重新编辑时只显示凭据已保存。
  await until(() => application.evaluate(() => {
    const { dashboard } = globalThis.__dragonGirlApp;
    const instance = dashboard.latest.instances.find(({ apiUsage }) => apiUsage?.type === 'sub2api');
    return !!instance && dashboard.bubbleFor({ instanceId: instance.id }).usage?.relay?.rows.some(({ value }) => value.includes('12.25'));
  }), '气泡未显示中转站余额');
  // 在隔离会话写入真实日志，验证余额结算的等待、完成气泡更新、点击用量和自定义模板。
  const timestamp = await application.evaluate(async () => {
    const { dashboard, monitor, companion } = globalThis.__dragonGirlApp;
    const relay = globalThis.__apiUsageFixture;
    const instance = dashboard.latest.instances.find(({ apiUsage }) => apiUsage?.type === 'sub2api');
    Object.assign(monitor.settings, { mode: 'desktop', selectedHome: instance.home, notifications: false, pinnedBubble: true, soundEnabled: false });
    await dashboard.updatePets();
    companion.state.speechEnabled = true;
    companion.show();
    relay.balance = 10.75;
    relay.hold = true;
    // 采集器只接受已发生的轮次。用执行校验的 Electron 时钟取样，避免跨进程时钟精度差将模拟事件判成未来。
    return new Date().toISOString();
  });
  const receipt = path.join(homes[0], 'sessions', 'relay-estimate.jsonl');
  // 一次交付完整的四行记录，文件监听和主动核对都不能先读到半个模拟轮次。
  await fs.writeFile(receipt + '.tmp', [
    ['session_meta', { id: 'relay-estimate' }],
    ['event_msg', { type: 'task_started', turn_id: 'turn' }],
    ['token_usage_record', { thread_id: 'relay-estimate', turn_id: 'turn', response_id: 'fixture-estimate',
      usage: { input_tokens: 300, output_tokens: 200, cached_input_tokens: 100 } }],
    ['event_msg', { type: 'task_complete', turn_id: 'turn' }],
  ].map(([type, payload]) => JSON.stringify({ type, payload, timestamp })).join('\n') + '\n');
  await fs.rename(receipt + '.tmp',receipt);
  await application.evaluate(() => globalThis.__dragonGirlApp.monitor.reconcileTaskLogs());
  const bubble = application.windows().find((window) => window.url().endsWith('/bubble.html'));
  try {
    await bubble.locator('.relay-metrics').filter({ hasText: /本轮估算.*正在查询/s }).waitFor();
  } catch (error) {
    // 保留原始超时和断言，仅报告测试任务是否到达和查询是否发出，不记录账号、目录或查询凭据。
    console.error('隔离结算状态',await application.evaluate(() => {
      const { monitor,companion } = globalThis.__dragonGirlApp;
      return { worker:!!monitor.taskWorker, seen:monitor.seenTaskTurns.size,
        waiting:!!globalThis.__apiUsageFixture.release, visible:companion.bubbleVisible, kind:companion.bubbleKind };
    }));
    throw error;
  }
  assert.match(await bubble.locator('.completion-details').textContent(), /输入300.*输出200/s);
  const showId = await bubble.evaluate(async () => (await window.dragonGirl.bootstrap()).showId);
  await until(() => application.evaluate(() => !!globalThis.__apiUsageFixture.release), '主任务结束未触发中转站自动查询');
  await application.evaluate(() => {
    const relay = globalThis.__apiUsageFixture;
    relay.hold = false;
    relay.release();
  });
  await bubble.locator('.relay-metrics').filter({ hasText: /本轮估算.*1\.50.*今日已观测估算.*1\.50.*10\.75/s }).waitFor();
  assert.equal(await bubble.evaluate(async () => (await window.dragonGirl.bootstrap()).showId), showId);
  await page.locator('.account-api-summary').filter({ hasText: /上轮估算.*1\.50.*今日已观测估算.*1\.50.*10\.75/s }).waitFor();
  await application.evaluate(() => {
    const { companion } = globalThis.__dragonGirlApp;
    companion.hideBubble();
    companion.toggleBubble();
  });
  await bubble.locator('.relay-metrics').filter({ hasText: /上轮估算.*1\.50/s }).waitFor();
  await application.evaluate(() => {
    const { companion, monitor } = globalThis.__dragonGirlApp;
    monitor.settings.bubbleTemplate = '账单 {quota}';
    companion.hideBubble();
    companion.toggleBubble();
  });
  await bubble.locator('#message').filter({ hasText: /账单.*上轮估算.*1\.50.*10\.75/s }).waitFor();
  // 重新编辑已保存的非默认来源时，下拉框应同步显示恢复的表单值。
  await page.locator('.account').nth(1).locator('[data-account-action="api-usage"]').click();
  await until(() => dialog.locator('[data-select="api-usage-type"] .select-value').textContent()
    .then((text) => text === 'OpenAI 官方 API'), '已保存的查询来源未同步到下拉框');
  await dialog.locator('#api-usage-close').click();
  await dialog.waitFor({ state: 'hidden' });
  const account = page.locator('.account').first();
  await account.locator('[data-account-action="api-usage"]').click();
  await until(() => dialog.locator('#api-usage-saved-credential').isVisible(), '重新打开时没有显示凭据保存状态');
  assert.equal(await dialog.locator('[name="secret"]').inputValue(), '');
  const encrypted = await fs.readFile(path.join(data, 'api-usage-sources.json'), 'utf8');
  assert.doesNotMatch(encrypted, /fixture-relay|sk-admin-fixture|fixture-user|fixture-custom|sk-fixture-key/);
  await dialog.locator('#api-usage-remove').click();
  await dialog.waitFor({ state: 'hidden' });
  await account.locator('.account-api-summary').waitFor({ state: 'detached' });
  assert.equal(await account.locator('[data-account-action="api-usage"]').count(), 0);
}

try {
  await installRoleFixtures(env);
  application = await electron.launch({
    ...(process.env.DRAGONGIRL_TEST_EXECUTABLE
      ? { executablePath: process.env.DRAGONGIRL_TEST_EXECUTABLE, args: [] }
      : { args: [root] }),
    env,
    timeout: 30000,
  });
  application.on('window', (p) => p.on('pageerror', (e) => errors.push(e.message)));
  // 保留测试进程退出原因，区分页面关闭、运行时崩溃与普通断言失败。
  application.process().once('exit', (code, signal) => { processExit = { code, signal }; });
  application.process().stderr?.on('data', (data) => { stderrTail = (stderrTail + data).slice(-5000); });
  await until(
    () => application.evaluate(() => !!globalThis.__dragonGirlApp?.dashboard.window),
    '总览未启动',
  );
} catch (e) {
  if (!application) throw e;
}
// 按标注验收三处位置，标准宽度和窄窗口共用同一组几何断言。
async function assertResetPlacement() {
  assert.ok(await page.evaluate(() => {
    const card = document.querySelector('.reset-latest');
    const cardRect = card.getBoundingClientRect();
    const cardStyle = getComputedStyle(card);
    const contentBottom = cardRect.bottom - parseFloat(cardStyle.borderBottomWidth) - parseFloat(cardStyle.paddingBottom);
    const contentRight = cardRect.right - parseFloat(cardStyle.borderRightWidth) - parseFloat(cardStyle.paddingRight);
    const heading = card.querySelector('h2').getBoundingClientRect();
    const badge = document.querySelector('#reset-last-kind').getBoundingClientRect();
    const date = document.querySelector('#reset-last-time').getBoundingClientRect();
    const original = document.querySelector('#reset-last-link').getBoundingClientRect();
    const sync = document.querySelector('.page-header #reset-sync').getBoundingClientRect();
    const refresh = document.querySelector('#reset-refresh').getBoundingClientRect();
    const middle = (rect) => rect.top + rect.height / 2;
    return heading.right < badge.left && Math.abs(middle(heading) - middle(badge)) < 2
      && date.top >= original.bottom && Math.abs(date.right - original.right) < 2
      && Math.abs(date.bottom - contentBottom) < 1 && Math.abs(date.right - contentRight) < 1
      && sync.right < refresh.left && Math.abs(middle(sync) - middle(refresh)) < 2;
  }), '重置类型应在标题旁，具体时间应贴齐卡片右下角，同步状态应在刷新左侧');
}

// 验收日期格的最小边长、正方形比例及七个星期标签对齐。
async function assertResetCalendarLayout() {
  assert.deepEqual(await page.locator('#reset-weekdays > span').allTextContents(),
    ['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
  const layout = await page.locator('#reset-calendar-scroll').evaluate((scroll) => {
    const labels = Array.from(document.querySelector('#reset-weekdays').children);
    const cells = scroll.querySelector('.reset-week').children;
    const aligned = labels.every((label, index) => {
      const text = label.getBoundingClientRect(), cell = cells[index].getBoundingClientRect();
      return Math.abs(text.top + text.height / 2 - cell.top - cell.height / 2) < 1;
    });
    const readableSquares = Array.from(scroll.querySelectorAll('.reset-day')).every((cell) => {
      const { width, height } = cell.getBoundingClientRect();
      return width >= 11 && Math.abs(width - height) < 0.1;
    });
    const scrollbarHeight = parseFloat(getComputedStyle(scroll, '::-webkit-scrollbar').height);
    return { aligned, readableSquares, scrollbarHeight, overflowX: getComputedStyle(scroll).overflowX };
  });
  assert.ok(layout.aligned, '七个星期标签应与日历行垂直居中');
  assert.ok(layout.readableSquares, '所有日期格都应为边长至少 11 像素的正方形');
  assert.equal(layout.overflowX, 'auto', '日历应在内容放不下时启用内部横向滚动');
  assert.ok(layout.scrollbarHeight <= 6, '日历应使用细滚动条');
}

// 只检查管理页本身的横向溢出，日历内部仍可独立滚动。
async function assertResetPageFits(position) {
  const overflow = await page.locator('#content-scroll').evaluate((scroll) => scroll.scrollWidth - scroll.clientWidth);
  assert.ok(overflow <= 1, `${position}时整页横向溢出 ${overflow} 像素`);
}

// 使用本地的公开公告样本验证打包窗口内的导航、日历、手动刷新和失败状态。
async function verifyResetTracker() {
  const zone = 'Asia/Shanghai', today = dayKey(Date.now(), zone);
  const newestAt = midnight(today, zone), initialCount = 76;
  await application.evaluate(({ shell }, { at, initialCount }) => {
    const tracker = globalThis.__dragonGirlApp.dashboard.resets;
    const entry = (id, at, kind) => ({ tweet_id: id, announced_at: new Date(at).toISOString(), reset_type: kind,
      text: 'Reset confirmed.', display_text: '已确认重置完成。', source: 'webhook', tweet_url: `https://x.com/thsottiaux/status/${id}` });
    // 覆盖多屏公告与跨年日历，让缩窗时同时存在已渲染和屏幕外的卡片。
    const offsets = [0, 2, 6, 21, 49, 126, ...Array.from({ length: initialCount - 7 }, (_, index) => 132 + index * 4), 440];
    const archive = offsets.map((days, index) =>
      entry(String(2128395632465576049n - BigInt(index)), at - days * 86_400_000, index % 2 ? 'banked' : 'regular'));
    archive[3].tweet_id = 'observed-test-date';
    archive[3].source = 'observed';
    const newEntry = entry('2128888888888888888', at + 60000, 'banked');
    const fixture = globalThis.__resetFixture = { calls: 0, updated: false, offline: false, links: [], openExternal: shell.openExternal };
    shell.openExternal = async (url) => { fixture.links.push(url); };
    tracker.fetch = async (url) => {
      fixture.calls++;
      if (fixture.offline) throw new Error('模拟离线');
      const records = fixture.updated ? [newEntry, ...archive] : archive;
      const newest = records[0].announced_at;
      if (url.endsWith('.md')) return new Response([
        '# Codex Resets', '', '## 最近一次 Codex 额度重置', '', `**6天前** · \`${newest}\` · 常规重置`, '',
        '## 当前状态', '', `- **重置次数:** ${records.length}`, '- **平均重置间隔:** 5.9天', '- **最长等待:** 67.7天',
      ].join('\n'));
      return Response.json({ events: records, scheduled: null, stats: { last_reset_at: newest, total: records.length } });
    };
  }, { at: newestAt, initialCount });
  const nav = page.locator('.main-nav button');
  assert.deepEqual(await nav.evaluateAll((buttons) => buttons.map((button) => button.dataset.tab)), dashboardTabs);
  await page.locator('[data-tab="reset-tracker"]').click();
  await page.getByRole('heading', { name: '重置检测', exact: true }).waitFor();
  await until(async () => await page.locator('#reset-count').textContent() === String(initialCount), '重置记录未加载');
  assert.equal(await page.locator('#reset-last-relative').textContent(), '6天前');
  assert.equal(await page.locator('#reset-average').textContent(), '5.9天');
  assert.equal(await page.locator('#reset-longest').textContent(), '67.7天');
  assert.equal(await page.locator('.page-header').getByRole('button', { name: '刷新', exact: true }).count(), 1);
  await assertResetPlacement();
  await assertResetCalendarLayout();
  await assertResetPageFits('标准窗口');
  assert.ok(await page.locator('.reset-metrics .metric').evaluateAll((cards) => cards.every((card) => {
    const style = getComputedStyle(card), neutral = getComputedStyle(document.querySelector('.reset-calendar')).backgroundColor;
    return style.backgroundColor === neutral && style.backgroundImage === 'none';
  })), '统计卡应使用中性底色');
  const calendar = await page.locator('.reset-calendar').boundingBox();
  const announcements = await page.locator('.reset-announcements').boundingBox();
  assert.ok(calendar.y + calendar.height <= announcements.y && Math.abs(calendar.width - announcements.width) < 1);
  await page.locator(`[data-reset-day="${today}"]`).click();
  await until(() => application.evaluate(() => globalThis.__resetFixture.links[0]?.endsWith('/2128395632465576049')), '日历未打开 X 原帖');
  assert.equal(await page.locator('.reset-record').count(), initialCount);
  const first = page.locator('.reset-record').first();
  await first.scrollIntoViewIfNeeded();
  assert.equal(await first.locator('.reset-message').textContent(), '已确认重置完成。');
  const english = first.locator('.reset-original-text');
  assert.equal(await english.innerText(), 'Reset confirmed.');
  assert.ok(await english.isVisible() && (await english.boundingBox()).y > (await first.locator('.reset-message').boundingBox()).y);
  assert.equal(await first.locator('.reset-record-head').getByRole('button', { name: '在 X 查看' }).count(), 1);
  // 站点返回同一批数据时，现有公告卡和阅读位置应继续复用。
  const retainedCard = await first.elementHandle();
  await page.locator('#reset-refresh').click();
  await until(() => application.evaluate(() => globalThis.__resetFixture.calls === 4 && !globalThis.__dragonGirlApp.dashboard.resets.pending), '相同数据未刷新完成');
  assert.ok(await retainedCard.evaluate((card) => card === document.querySelector('.reset-record')));
  await retainedCard.dispose();
  // 手动刷新重新查询来源，失败时明确标出缺失并清空失效的屏幕数据。
  await application.evaluate(() => { globalThis.__resetFixture.updated = true; });
  await page.locator('#reset-refresh').click();
  await until(async () => await page.locator('#reset-count').textContent() === String(initialCount + 1), '手动刷新未同步新公告');
  assert.equal(await application.evaluate(() => globalThis.__resetFixture.calls), 6);
  // 同日两条不同类型的记录分别可达，点日历不会先打开浏览器或改动公告列表。
  const mixed = page.locator(`[data-reset-day="${today}"][data-kind="both"]`);
  assert.ok(await mixed.evaluate((cell) => getComputedStyle(cell).backgroundImage.includes('linear-gradient')));
  await mixed.click();
  const picker = page.locator('#reset-day-picker');
  await picker.waitFor({ state: 'visible' });
  assert.equal(await application.evaluate(() => globalThis.__resetFixture.links.length), 1);
  await picker.getByRole('button', { name: /常规重置/ }).click();
  await until(() => application.evaluate(() => globalThis.__resetFixture.links[1]?.endsWith('/2128395632465576049')), '双色格未打开常规重置原帖');
  await mixed.click();
  await picker.getByRole('button', { name: /备用重置/ }).click();
  await until(() => application.evaluate(() => globalThis.__resetFixture.links[2]?.endsWith('/2128888888888888888')), '双色格未打开备用重置原帖');
  assert.equal(await page.locator('.reset-record').count(), initialCount + 1);
  await application.evaluate(() => { globalThis.__resetFixture.offline = true; });
  await page.locator('#reset-refresh').click();
  await until(async () => /暂时无法/.test(await page.locator('#reset-sync').textContent()), '离线刷新未标出来源异常');
  assert.equal(await page.locator('#reset-count').textContent(), '—');
  assert.equal(await page.locator('.reset-record').count(), 0);
  await application.evaluate(() => { globalThis.__resetFixture.offline = false; });
  await page.locator('#reset-refresh').click();
  await until(async () => /上次同步/.test(await page.locator('#reset-sync').textContent()), '重连未恢复公告同步');
  assert.equal(await page.getByRole('switch', { name: 'Tibo 重置公告通知' }).count(), 0);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="sound"]').click();
  const reminders = page.getByRole('switch', { name: 'Tibo 重置公告通知' });
  const cache = path.join(data, 'reset-tracker.json');
  await reminders.check();
  await until(async () => Number.isFinite(JSON.parse(await fs.readFile(cache, 'utf8')).remindersSince), '提醒未按开关写入磁盘');
  await reminders.uncheck();
  await until(async () => JSON.parse(await fs.readFile(cache, 'utf8')).remindersSince === null, '关闭提醒未保存');
  await page.locator('[data-settings-tab="appearance"]').click();

  // 可选截图使用实际主题与原生窗口尺寸，交互测试不依赖截图目录。
  const screenshots = process.env.DRAGONGIRL_RESET_SCREENSHOTS;
  if (process.argv.includes('--reset-tracker-only')) {
    await page.locator('[data-tab="reset-tracker"]').click();
    await page.locator('.reset-record').first().waitFor();
    if (screenshots) {
      await fs.mkdir(screenshots, { recursive: true });
      await page.screenshot({ path: path.join(screenshots, 'reset-light.png'), animations: 'disabled' });
    }
    await page.locator('[data-tab="settings"]').click();
    await page.locator('[data-settings-tab="appearance"]').click();
    await choose('#interface-theme', 'dark');
    await page.locator('#save-settings').click();
    await page.waitForFunction(() => document.documentElement.dataset.dashboardTheme === 'dark');
    await page.locator('[data-tab="reset-tracker"]').click();
    const contentScroll = page.locator('#content-scroll');
    const lastAnnouncement = page.locator('.reset-record').last();
    // 先在宽窗显示底部公告，再让它滚出视区，覆盖浏览器保留的卡片尺寸。
    await lastAnnouncement.scrollIntoViewIfNeeded();
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await contentScroll.evaluate((scroll) => { scroll.scrollTop = 0; });
    await until(() => lastAnnouncement.locator('.reset-message').evaluate((message) => !message.checkVisibility({ contentVisibilityAuto: true })),
      '底部公告未滚出渲染范围');
    for (const width of [1020, 900]) {
      // 按原生内容宽度验收，Windows 和 Linux 的边框占用可能不同。
      const contentWidth = await application.evaluate((_, width) => {
        const window = globalThis.__dragonGirlApp.dashboard.window;
        window.setSize(width, 730);
        return window.getContentSize()[0];
      }, width);
      await page.waitForFunction((expected) => innerWidth === expected, contentWidth);
      await assertResetCalendarLayout();
      await assertResetPageFits(`窗口缩到 ${width} 像素`);
    }
    await assertResetPlacement();
    assert.ok(await page.locator(`[data-reset-day="${today}"]`).evaluate((button) => {
      const cell = button.getBoundingClientRect(), container = document.querySelector('#reset-calendar-scroll').getBoundingClientRect();
      return cell.left >= container.left && cell.right <= container.right;
    }), '窄窗口应默认显示日历最新一端');
    assert.ok(await page.locator('#reset-calendar-scroll').evaluate((scroll) => {
      const latestEnd = scroll.scrollLeft;
      scroll.scrollLeft = -scroll.scrollWidth;
      const earlierEnd = scroll.scrollLeft;
      scroll.scrollLeft = latestEnd;
      return earlierEnd < latestEnd;
    }), '窄窗口应能滚动查看早期记录');
    await assertResetPageFits('日历横向滚动');
    await page.locator('#toast').evaluate((toast) => { toast.hidden = true; });
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'reset-dark-narrow.png'), animations: 'disabled' });
    await mixed.click();
    await picker.waitFor({ state: 'visible' });
    if (screenshots) await page.screenshot({ path: path.join(screenshots, 'reset-mixed-narrow.png'), animations: 'disabled' });
    await page.keyboard.press('Escape');
    await picker.waitFor({ state: 'hidden' });
    assert.equal(await mixed.getAttribute('aria-expanded'), 'false');
    await lastAnnouncement.scrollIntoViewIfNeeded();
    await assertResetPageFits('滚到较早公告');
    await contentScroll.evaluate((scroll) => { scroll.scrollTop = 0; });
    await assertResetPageFits('向上返回日历');
  }
  await page.locator('[data-tab="overview"]').click();
  await until(() => application.evaluate(() => !globalThis.__dragonGirlApp.dashboard.resets.visible), '关闭重置页后还在轮询');
  await application.evaluate(({ shell }) => { shell.openExternal = globalThis.__resetFixture.openExternal; });
}

// 从真实管理窗口进入共用的五实例数据场景，定向验收结束后同样走统一清理流程。
async function verifyDashboard() {
  await until(
    () => Promise.resolve(application.windows().some((p) => p.url().endsWith('/dashboard.html'))),
    '总览页面未加载',
  );
  page = application.windows().find((p) => p.url().endsWith('/dashboard.html'));
  page.on('pageerror', (e) => errors.push(e.message));
  // 侧栏必须显示运行包的版本，源码运行与解压后的发行包都走真实 IPC 验收。
  const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
  await until(async () => await page.locator('.brand #app-version').textContent() === `v${version}`, '侧栏版本号未显示或与安装包不符');
  if (process.argv.includes('--api-sources-only')) {
    await verifyApiUsageSources();
    assert.deepEqual(errors, []);
    console.log('API 用量来源验收通过：查询、凭据保护、真实任务结算、账户总览及两种用量气泡。');
    return;
  }
  // 定向验收使用同一份刷新夹具，只需打开本次改动涉及的总览和账本。
  if (process.argv.includes('--api-quota-only')) {
    await until(() => page.locator('.account').count().then((count) => count === homes.length), '实例卡片尚未完成渲染');
    await page.locator('.main-nav [data-tab="usage"]').click();
    await verifyUsageRefresh({ quotaOnly: true });
    assert.deepEqual(errors, []);
    console.log('API Key 额度验收通过：账号刷新、总览提示与气泡用量。');
    return;
  }
  if (!process.argv.includes('--reset-tooltip-only')) await verifyResetTracker();
  if (process.argv.includes('--reset-tracker-only')) {
    assert.deepEqual(errors, []);
    console.log('重置检测验收通过：来源原值、通栏日历、X 跳转、双语公告、手动刷新、异常状态和提醒设置。');
    return;
  }
  // 旧配置没有角色字段时，完整应用与实际窗口仍必须默认使用龙娘。
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.monitor.settings.characterId), 'dragon');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.characterModel().asset),
    'dragon://app/assets/characters/codex-dragon-girl.png');
  // 完全空的音效目录也应报告就绪，避免开发缓存掩盖新用户默认无声的问题。
  const audioStatus = await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.command('audio-status'));
  assert.equal(audioStatus.complete, true);
  assert.equal(audioStatus.installed, 9);
  assert.equal(audioStatus.bundled, 9);
  assert.deepEqual(await fs.readdir(path.join(data, 'assets')).catch(() => []), []);
  await until(
    () => application.evaluate(() => globalThis.__dragonGirlApp.monitor.summary?.total === 15000),
    '五实例账本合计不正确',
  );
  // 后台索引完成后，界面仍需完成首次消息渲染，安装包冷启动也等待实际卡片就绪。
  await until(
    () =>
      page
        .locator('.account')
        .count()
        .then((count) => count === 5),
    '实例卡片尚未完成渲染',
  );
  assert.equal(await page.locator('.account').count(), 5);
  // 假官方读数仅用于 UI 验证，生产采集器仍走真实只读 RPC。
  await application.evaluate((_, identities) => {
    const m = globalThis.__dragonGirlApp.monitor;
    const plans = ['prolite', 'plus', 'pro', 'promax', 'codex_future'];
    // 用与五个日志目录一致的账户标识模拟官方日统计，绝不查询本机真实 CLI。
    m.activityReader = async home => ({
      accountId: 'account-' + m.instances.findIndex(item => item.home === home),
      buckets: [{ startDate: '2026-10-28', tokens: 1500 }],
    });
    for (const [n, i] of m.instances.entries())
      m.readings.set(i.id, {
        account: { type: 'chatgpt', planType: plans[n] },
        identity: identities[n],
        quota: {
          capturedAt: Date.now(),
          source: '验收夹具',
          allowed: true,
          buckets: [
            {
              id: 'codex',
              plan: plans[n],
              windows: [
                {
                  id: 'week',
                  label: '周额度',
                  minutes: 10080,
                  usedPercent: 10 + n * 17,
                  remaining: 90 - n * 17,
                  resetsAt: Date.now() + 86400000 * 3,
                },
              ],
            },
          ],
          resetCredits: [
            { count: 2, details: [{ expiresAt: Date.now() + 86400000 * 3, expiryKnown: true }, { expiresAt: null, expiryKnown: true }] },
            { count: 2, details: null },
            { count: 0, details: [] },
            { count: 1, details: [{ expiresAt: null, expiryKnown: false }] },
            null,
          ][n],
        },
      });
    m.publish();
  }, homes.map((_, index) => digest('account-' + index)));
  await until(
    () =>
      page
        .locator('.account .plan')
        .first()
        .textContent()
        .then((text) => text === 'Pro 100'),
    '账户套餐名称未显示为 Pro 100',
  );
  await verifyAccountHeader();
  if (process.argv.includes('--reset-tooltip-only')) {
    assert.deepEqual(errors, []);
    console.log('重置卡验收通过：轻微滚动跟随、后台刷新、键盘移焦、迟到账本更新与滚出视口。');
    return;
  }
  await verifyAccountHeaderWidths();
  await verifyLayout();
  await page.locator('button[data-tab="usage"]').click();
  await until(
    () =>
      page
        .locator('#thread-rows tr')
        .count()
        .then((n) => n === 5),
    '账本明细不是五个会话',
  );
  assert.equal(await page.locator('#filter-panel').isVisible(), false, '首次进入账本应默认隐藏筛选');
  await page.locator('#toggle-filter').click();
  await choose('#filter-home', { index: 2 });
  assert.equal(await page.locator('#thread-rows tr').count(), 5, '修改筛选草稿时不应提前查询');
  await page.locator('#apply-filter').click();
  await until(
    () =>
      page
        .locator('#thread-rows tr')
        .count()
        .then((n) => n === 1),
    '筛选单实例未隔离',
  );
  // 导出走真实主进程命令，只把保存对话框的目标限定到测试目录。
  const exportFile = path.join(temp, 'filtered.csv');
  await application.evaluate(({ dialog }, file) => {
    globalThis.__originalSaveDialog = dialog.showSaveDialog;
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, exportFile);
  await page.locator('#export-csv').click();
  await until(async () => !!(await fs.stat(exportFile).catch(() => null)), '筛选 CSV 导出失败');
  const csv = await fs.readFile(exportFile, 'utf8');
  assert.equal(csv.trim().split('\n').length, 2);
  await application.evaluate(({ dialog }) => {
    dialog.showSaveDialog = globalThis.__originalSaveDialog;
  });
  // 解码全部原文件并离线比对输出，确认没有额外包络、变调或合成音。
  const originalAudio = await page.evaluate(async () => {
    const { SoundEngine } = await import('./audio.js');
    const { AUDIO_FILES } = await import('../shared/audio-library.js');
    const context = new OfflineAudioContext(2, 44100 * 4, 44100);
    const engine = new SoundEngine({ createContext: () => context });
    await engine.configure({
      soundEnabled: true,
      volume: 0.5,
      eventVolumes: { complete: 1 },
      soundTheme: 'duck',
    });
    const files = [];
    for (const file of AUDIO_FILES) {
      const source = engine.buffers.get(file.id);
      const outputContext = new OfflineAudioContext(2, source.length + 512, 44100);
      const playback = new SoundEngine({ createContext: () => outputContext });
      playback.settings = {
        soundEnabled: true,
        volume: 0.5,
        eventVolumes: { complete: 1 },
        soundTheme: 'duck',
        eventSounds: { complete: file.id },
      };
      playback.buffers = new Map(engine.buffers);
      await playback.play('complete', true);
      const output = await outputContext.startRendering();
      let maxDifference = 0,
        peak = 0;
      for (let channel = 0; channel < 2; channel++) {
        const original = source.getChannelData(Math.min(channel, source.numberOfChannels - 1));
        const rendered = output.getChannelData(channel);
        for (let i = 0; i < source.length; i++) {
          maxDifference = Math.max(maxDifference, Math.abs(rendered[i] - original[i] * 0.5));
          peak = Math.max(peak, Math.abs(rendered[i]));
        }
      }
      files.push({ id: file.id, seconds: source.duration, maxDifference, peak });
    }
    return {
      count: engine.buffers.size,
      expected: AUDIO_FILES.length,
      maxDifference: Math.max(...files.map((f) => f.maxDifference)),
      peak: Math.max(...files.map((f) => f.peak)),
      files,
    };
  });
  assert.equal(originalAudio.count, 9);
  assert.ok(originalAudio.files.every((file) => file.peak > 0.001));
  assert.ok(originalAudio.maxDifference < 0.00001, '原声音频被额外改变');
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  await fs.writeFile(
    path.join(root, '.artifacts/original-audio-report.json'),
    JSON.stringify(originalAudio, null, 2),
  );
  await page.locator('button[data-tab="settings"]').click();
  await choose('select[name="mode"]', 'desktop');
  await page.locator('input[name="multiplePets"]').check();
  await page.locator('[data-settings-tab="sound"]').click();
  await until(async () => /应用已内置原声音效/.test(await page.locator('#audio-library-status').textContent()), '新安装未显示内置音效已就绪');
  await choose('#event-audio-press', 'd1');
  await choose('#event-audio-release', 'ya2');
  await page.locator('#save-settings').click();
  await until(
    () => application.evaluate(() => globalThis.__dragonGirlApp.monitor.settings.eventSounds.press === 'd1'),
    '设置保存失败',
  );
  assert.equal(await page.locator('#event-audio-release').inputValue(), 'ya2');
  assert.equal(await page.locator('#sound-rows select').count(), 7);
  assert.equal(await page.locator('#event-audio-complete option').count(), 9);
  await choose('#event-audio-complete', 'exp_orb');
  const picker = page.locator('[data-select="event-audio-complete"]');
  const pickerWidth = await picker.boundingBox();
  const cellWidth = await picker.locator('..').boundingBox();
  assert.ok(Math.abs(pickerWidth.width - cellWidth.width) < 1, '原声音效选择框未铺满控件列');
  await page.locator('#save-settings').click();
  await until(
    () =>
      application.evaluate(
        () => globalThis.__dragonGirlApp.monitor.settings.eventSounds.complete === 'exp_orb',
      ),
    '原声音效选择未保存',
  );
  assert.equal(
    await page.locator('#event-audio-complete-list').count(),
    1,
    '重建设置后存在重复下拉菜单',
  );

  await page.locator('#sound-rows').getByRole('button', { name: '试听' }).first().click();
  await choose('#event-audio-press', 'ya1');
  await page.locator('#cancel-settings').click();
  assert.equal(await page.locator('#event-audio-press').inputValue(), 'd1');
  // 保存其他设置不能改写旧开关，恢复默认也要等用户保存才生效。
  const snap = page.locator('#snap-enabled');
  const speechSwitch = page.locator('#speech-enabled');
  await page.locator('[data-settings-tab="bubble"]').click();
  // 旧配置默认跟随，固定档位沿用草稿流程。还原设置和取消都不能改动已保存的比例。
  const bubbleScale = page.locator('#bubble-scale');
  assert.equal(await bubbleScale.inputValue(), 'auto');
  await choose('#bubble-scale', '1.5');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.appearance.settings.bubbleScale), 'auto');
  await page.locator('#save-settings').click();
  await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.appearance.settings.bubbleScale === 1.5),
    '保存后角色没有加载气泡大小');
  assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).bubbleScale, 1.5);
  assert.equal(await speechSwitch.isChecked(), false);
  assert.equal(await snap.isChecked(), false);
  await page.locator('#reset-settings').click();
  await until(async () => await speechSwitch.isChecked() && await snap.isChecked(), '默认草稿未开启点击气泡与吸附');
  assert.equal(await bubbleScale.inputValue(), 'auto');
  await page.locator('#cancel-settings').click();
  assert.equal(await bubbleScale.inputValue(), '1.5');
  await choose('#bubble-scale', 'auto');
  assert.equal(await speechSwitch.isChecked(), false);
  assert.equal(await snap.isChecked(), false);
  assert.equal(await application.evaluate(() => {
    const { companion } = globalThis.__dragonGirlApp;
    companion.toggleBubble();
    return companion.bubbleVisible;
  }), false, '未保存时点击角色意外打开气泡');
  // 通过两个分组的真实控件恢复功能，确认使用原有偏好文件。
  await speechSwitch.check();
  await page.locator('[data-settings-tab="appearance"]').click();
  await snap.check();
  await page.locator('#save-settings').click();
  await until(() => application.evaluate(() => {
    const { state } = globalThis.__dragonGirlApp.companion;
    return state.speechEnabled && state.snapEnabled;
  }), '保存后未重新启用点击气泡与吸附');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.store.flush());
  const preferences = JSON.parse(await fs.readFile(path.join(data, 'preferences.json'), 'utf8'));
  assert.equal(preferences.snapEnabled, true);
  assert.equal(preferences.speechEnabled, true);
  assert.deepEqual(preferences.sharedSwitches, ['snapEnabled', 'speechEnabled']);
  // 从真实设置控件保存自动朝向、视线、眨眼与表情，确认草稿、磁盘和角色保持一致。
  assert.equal(await page.locator('#eye-tracking').isChecked(), true);
  assert.equal(await page.locator('#natural-blink').isChecked(), true);
  assert.equal(await page.locator('#dynamic-expressions').isChecked(), true);
  assert.equal(await page.locator('#character-auto-flip').isChecked(), true);
  for (const enabled of [false, true]) {
    await page.locator('#character-auto-flip').setChecked(enabled);
    await page.locator('#eye-tracking').setChecked(enabled);
    await page.locator('#natural-blink').setChecked(enabled);
    await page.locator('[data-settings-tab="actions"]').click();
    await page.locator('#dynamic-expressions').setChecked(enabled);
    await page.locator('[data-settings-tab="appearance"]').click();
    await page.locator('#save-settings').click();
    await until(() => application.evaluate((_, expected) => {
      const { monitor, companion } = globalThis.__dragonGirlApp;
      return monitor.settings.autoFlip === expected && companion.appearance.settings.autoFlip === expected
        && monitor.settings.eyeTracking === expected && companion.appearance.settings.eyeTracking === expected
        && monitor.settings.blinkEnabled === expected && companion.appearance.settings.blinkEnabled === expected
        && monitor.settings.expressionsEnabled === expected && companion.appearance.settings.expressionsEnabled === expected;
    }, enabled), '自动朝向、视线、眨眼与表情开关没有同步到角色');
    assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).autoFlip, enabled);
    assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).eyeTracking, enabled);
    assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).blinkEnabled, enabled);
    assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).expressionsEnabled, enabled);
  }
  // 用五个不同 PID 和窗口几何验证多个角色的窗口绑定与随动。
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    a.monitor.processes = a.monitor.instances.map((i, n) => ({
      pid: 9000 + n,
      home: i.home,
      frontmost: n === 0,
      windows: [{ x: 50 + n * 50, y: 100, width: 700, height: 650 }],
    }));
    a.monitor.settings.mode = 'follow';
    a.monitor.settings.multiplePets = true;
    a.monitor.settings.bubbleScale = 1.25;
    a.monitor.publish();
  });
  await until(
    () =>
      application.evaluate(
        () =>
          globalThis.__dragonGirlApp.dashboard.pets.size === 4 &&
          !globalThis.__dragonGirlApp.dashboard.petUpdate &&
          [...globalThis.__dragonGirlApp.dashboard.pets.values()].every((p) => p.ready.size === 2),
      ),
    '未创建五个实例的独立角色',
  );
  // 同一条设置指令必须更新已运行的五个实例，收起用量气泡且不打断手动祈祷。
  const switched = await application.evaluate(async () => {
    const { companion, dashboard } = globalThis.__dragonGirlApp;
    const pets = [companion, ...dashboard.pets.values()];
    companion.prayForCode();
    for (const pet of dashboard.pets.values()) pet.toggleBubble();
    const opened = pets.every(pet => pet.bubbleVisible);
    // 新创建的附属角色与已有主角色必须共享保存的气泡倍率。
    const scales = pets.map(pet => pet.bubbleModel.scale);
    await dashboard.command('appearance', { speechEnabled: false });
    const synced = pets.every(pet => !pet.state.speechEnabled && pet.state.snapEnabled);
    const visible = pets.map(pet => pet.bubbleVisible);
    companion.hideBubble();
    await dashboard.command('appearance', { speechEnabled: true });
    return { opened, scales, synced, visible, restored: pets.every(pet => pet.state.speechEnabled) };
  });
  assert.deepEqual(switched, { opened: true, scales: Array(5).fill(1.25), synced: true,
    visible: [true, false, false, false, false], restored: true });
  const before = await application.evaluate(() => ({
    ...globalThis.__dragonGirlApp.companion.character,
  }));
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    a.monitor.processes[0].windows[0].x += 80;
    a.monitor.emit('windows', {});
  });
  const after = await application.evaluate(() => ({
    ...globalThis.__dragonGirlApp.companion.character,
  }));
  assert.equal(after.x - before.x, 80);
  // 文件夹面板必须同时收起角色和气泡，释放输入，并且不影响其他实例的角色。
  const modalState = await application.evaluate(() => {
    const { monitor, companion, dashboard } = globalThis.__dragonGirlApp;
    const runtime = monitor.processes[0];
    // 此处只模拟几何与模态状态，不提供真实系统窗口编号；相对层级由 follow-smoke 验证。
    globalThis.__followMain = { ...runtime.windows[0] };
    companion.showBubble('文件夹选择前的气泡', 'speech');
    companion.gesture.begin({ x: companion.character.x + 10, y: companion.character.y + 10 }, companion.character);
    companion.setInteractive('character', true);
    runtime.platform = 'darwin';
    runtime.modalOpen = true;
    runtime.windows = [{ id: 101, x: 160, y: 180, width: 640, height: 448 }, globalThis.__followMain];
    monitor.emit('windows', {});
    companion.notify('complete', '选择框打开时的新通知');
    return {
      character: companion.windows.get('character').isVisible(),
      bubble: companion.windows.get('bubble').isVisible(),
      active: !!companion.gesture.active,
      interactive: companion.interactive.get('character'),
      visible: companion.visible,
      others: [...dashboard.pets.values()].every((pet) => pet.windows.get('character').isVisible()),
    };
  });
  assert.deepEqual(modalState, { character: false, bubble: false, active: false, interactive: false, visible: true, others: true });
  const restored = await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    monitor.processes[0].windows = [globalThis.__followMain];
    monitor.processes[0].modalOpen = false;
    monitor.emit('windows', {});
    return { visible: companion.windows.get('character').isVisible(), character: { ...companion.character } };
  });
  assert.equal(restored.visible, true);
  assert.deepEqual(restored.character, after, '关闭选择框后改变了原来的跟随位置');
  // 用户主动隐藏的角色不能因关闭系统面板重新弹出。
  const staysHidden = await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    companion.hide();
    monitor.processes[0].modalOpen = true;
    monitor.emit('windows', {});
    monitor.processes[0].modalOpen = false;
    monitor.emit('windows', {});
    const hidden = !companion.visible && !companion.windows.get('character').isVisible();
    companion.show();
    delete globalThis.__followMain;
    return hidden;
  });
  assert.equal(staysHidden, true);
  // 五只角色分开显示待办。不同实例故意复用请求编号和对话名，不能合并计数。
  const inboxes = await application.evaluate(() => {
    const { monitor, companion, dashboard } = globalThis.__dragonGirlApp;
    const [a, , c] = monitor.instances;
    // 建立两组待办，保留没有任何提醒的 B 作为切换目标。
    const card = (home, index) => ({ home, name: '多实例检查', event: 'question', thread: 'mail-test',
      turn: 'turn', request: 'call_' + index, time: Date.now() });
    monitor.receiveTaskEvents([], [], [card(a.id, 1), card(a.id, 2), card(a.id, 3), card(c.id, 1)]);
    const groups = [companion, ...dashboard.pets.values()].map(pet => ({
      count: pet.waits.length, label: pet.instanceName, named: pet.waits.some(wait => wait.instanceName),
    }));
    monitor.settings.multiplePets = false;
    monitor.publish();
    return groups;
  });
  assert.deepEqual(inboxes.map(box => box.count), [3, 0, 1, 0, 0]);
  assert.ok(inboxes.every(box => !box.named));
  await until(() => application.evaluate(() => {
    const { dashboard, companion } = globalThis.__dragonGirlApp;
    return !dashboard.petUpdate && !dashboard.pets.size && !companion.suppressedByFollow;
  }), '单角色跟随模式未就绪');
  const hostPage = application.windows().find(win => win.url().endsWith('/character.html'));
  const badge = hostPage.locator('#wait-badge');
  // 单只角色显示全部四条。只移除 C 的同名请求，A 的三条仍须保留。
  await hostPage.waitForFunction(() => document.querySelector('#wait-badge span').textContent === '4');
  // 悬停、按下和展开时，信封与数字都要保持原来的位置和尺寸。
  const badgeLayout = () => badge.evaluate(button => [button, button.querySelector('svg'), button.querySelector('span')].map(node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return [x, y, width, height, getComputedStyle(node).transform];
  }));
  await hostPage.mouse.move(1, 1);
  const resting = await badgeLayout();
  await badge.hover();
  assert.deepEqual(await badgeLayout(), resting, '悬停时信封移动');
  const openingInbox = application.waitForEvent('window', { timeout: 8000 });
  await hostPage.mouse.down();
  assert.deepEqual(await badgeLayout(), resting, '按下时信封缩放或移动');
  await hostPage.mouse.up();
  const inboxPage = await openingInbox;
  await inboxPage.waitForFunction(() => document.querySelectorAll('li .instance:not([hidden])').length === 4);
  assert.deepEqual(await badgeLayout(), resting, '展开列表时信封移动');
  // 以窗口内容区和实际按钮位置核对外伸量，确保换装后的测量结果已送到主进程。
  const spacing = await application.evaluate(() => {
    const { companion: pet } = globalThis.__dragonGirlApp;
    return { role: pet.character, frame: pet.windows.get('character').getContentBounds(), overhang: pet.waitBadgeOverhang };
  });
  const [buttonX, , buttonWidth] = resting[0];
  const relativeX = spacing.frame.x + buttonX - spacing.role.x;
  assert.equal(spacing.overhang, Math.max(0, -relativeX, relativeX + buttonWidth - spacing.role.width));
  // 对齐的是文字起点，带内边距的标签即使外框对齐也不能通过。
  assert.ok(await inboxPage.locator('li').evaluateAll(rows => rows.every(row => {
    const label = row.querySelector('.instance'), state = row.querySelector('.meta span');
    const style = getComputedStyle(label);
    const text = document.createRange();
    text.selectNodeContents(label);
    return style.padding === '0px' && style.backgroundColor === 'rgba(0, 0, 0, 0)' &&
      Math.abs(text.getBoundingClientRect().left - state.getBoundingClientRect().left) < .5;
  })), '实例名应为无底色无内边距的文字，左边缘与等待状态对齐');
  // 首行实例名与对话标题只用颜色区分，字体大小、字重和行高保持一致。
  assert.ok(await inboxPage.locator('.subject').evaluateAll(rows => rows.every(row => {
    const label = getComputedStyle(row.querySelector('.instance'));
    const title = getComputedStyle(row.querySelector('strong'));
    return label.fontSize === '14px' && label.fontSize === title.fontSize &&
      label.fontWeight === title.fontWeight && label.lineHeight === title.lineHeight && label.color !== title.color;
  })), '实例名和对话标题应同字号、同字重、同行高');
  const origins = await inboxPage.locator('li .instance').allTextContents();
  assert.deepEqual(origins, [inboxes[2].label, ...Array(3).fill(inboxes[0].label)]);
  await inboxPage.locator('li .dismiss').first().click();
  await inboxPage.waitForFunction(() => document.querySelectorAll('li').length === 3);
  // 在没有待办的 B 和已有待办的 A 之间来回切换，打开的列表始终保留总数与来源。
  for (const index of [1, 0]) {
    await application.evaluate((_, target) => {
      const { monitor } = globalThis.__dragonGirlApp;
      monitor.processes.forEach((process, i) => { process.frontmost = i === target; });
      monitor.publish();
    }, index);
    await until(() => application.evaluate((_, target) => {
      const { monitor, dashboard, companion } = globalThis.__dragonGirlApp;
      return !dashboard.petUpdate && companion.instanceId === monitor.instances[target].id &&
        companion.followPID === monitor.processes[target].pid;
    }, index), '角色未跟到测试实例 ' + index);
    await hostPage.waitForFunction(() => {
      const node = document.querySelector('#wait-badge');
      return !node.hidden && node.textContent.trim() === '3' && node.getAttribute('aria-expanded') === 'true';
    }, null, { timeout: 5000 });
    assert.deepEqual(await inboxPage.locator('li .instance').allTextContents(), Array(3).fill(inboxes[0].label));
  }
  // 清除验收样例，后续用量和表情检查继续使用原有实例。
  await application.evaluate(() => {
    const { monitor } = globalThis.__dragonGirlApp;
    for (const id of monitor.pendingWaits.keys()) monitor.dismissWait(id);
  });
  await badge.waitFor({ state: 'hidden' });
  console.log('多实例信封通过：五角色分别为 3/0/1/0/0，单角色汇总四条，移除 C 后跟随 B、A 均保留 A 的三条及来源');
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    a.monitor.processes[0].windows = [];
    a.monitor.emit('windows', {});
  });
  assert.equal(
    await application.evaluate(() =>
      globalThis.__dragonGirlApp.companion.windows.get('character').isVisible(),
    ),
    false,
  );
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    a.monitor.settings.multiplePets = false;
    a.monitor.settings.mode = 'desktop';
    a.monitor.settings.bubbleScale = 'auto';
    a.monitor.publish();
  });
  await until(
    () => application.evaluate(() => {
      const { dashboard, companion } = globalThis.__dragonGirlApp;
      return !dashboard.petUpdate && !dashboard.pets.size && !companion.suppressedByFollow && !companion.followMode;
    }),
    '附属角色退出后未清理',
  );
  // 检查真实气泡页面，确保旧设置迁移后的套餐和单位均显示正确。
  await application.evaluate(() => {
    const companion = globalThis.__dragonGirlApp.companion;
    companion.hideBubble();
    companion.toggleBubble();
  });
  const bubble = application.windows().find((window) => window.url().endsWith('/bubble.html'));
  await until(
    () =>
      bubble
        .locator('#bubble')
        .textContent()
        .then((text) => /Pro 100/.test(text) && /Tokens/.test(text)),
    '气泡套餐或 Tokens 单位未更新',
  );
  assert.doesNotMatch(await bubble.locator('#message').textContent(), /轻量|词元|默认实例/);
  await bubble.emulateMedia({ reducedMotion: 'reduce' });
  await until(() => bubble.evaluate(async () => {
    const model = await window.dragonGirl.bootstrap();
    return model.measuredRevision === model.revision && document.body.dataset.ready === 'true';
  }), '用量卡片没有完成测量');
  assert.equal(await bubble.locator('#plan').textContent(), 'Pro 100');
  assert.deepEqual(await bubble.locator('.quota-label').allTextContents(), ['周额度']);
  // 通过外观表单保存开关，正在显示的气泡应更新，磁盘也应记录本次偏好。
  await page.locator('button[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="appearance"]').click();
  const proFiveHourSwitch = page.getByRole('switch', { name: '显示 Pro 的 5 小时额度' });
  assert.equal(await proFiveHourSwitch.isChecked(), false);
  await proFiveHourSwitch.check();
  await page.locator('#save-settings').click();
  await until(() => bubble.locator('.quota').count().then((count) => count === 2), '保存后气泡未显示 5 小时进度');
  assert.equal(JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8')).showProFiveHourQuota, true);
  assert.deepEqual(await bubble.locator('.quota-label').allTextContents(), ['5 小时', '周额度']);
  assert.equal(await bubble.locator('.quota-reset').first().textContent(), '无限制');
  assert.match(await bubble.locator('.quota').first().getAttribute('title'), /电量条和百分比参考周额度/);
  const proProgress = await bubble.locator('.quota-battery').evaluateAll((meters) =>
    meters.map((meter) => ({ remaining: meter.getAttribute('aria-valuenow'),
      fills: [...meter.children].map((cell) => cell.style.getPropertyValue('--fill')) })));
  assert.deepEqual(proProgress[0], proProgress[1], '5h 展示电量没有跟随周额度');
  assert.equal(await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    return a.dashboard.latest.instances.find((instance) => instance.id === a.companion.instanceId)
      .quota.buckets.flatMap((bucket) => bucket.windows).length;
  }), 1, '展示补位污染了真实计量窗口');
  assert.equal(await bubble.locator('.metric-label').textContent(), '今日');
  assert.equal(await bubble.locator('.metric-unit').textContent(), 'Tokens');
  assert.doesNotMatch(await bubble.locator('#bubble').innerText(), /工作中|任务完成|任务异常|状态待更新/, '默认用量气泡仍显示任务状态');
  await bubble.screenshot({
    animations: 'disabled', omitBackground: true,
    path: path.join(root, '.artifacts/bubble-plan-tokens.png'),
  });
  await proFiveHourSwitch.uncheck();
  await page.locator('#save-settings').click();
  await until(() => bubble.locator('.quota').count().then((count) => count === 1), '关闭开关后气泡未恢复单行');
  await page.locator('button[data-tab="overview"]').click();
  // 真实用量卡片切到语录后，后台额度更新不得覆盖短句；再次点击关闭，重开回到用量。
  const quoteIndex = await application.evaluate(() => globalThis.__dragonGirlApp.companion.dialogueCounts.get('dragon:chat') ?? 0);
  await bubble.locator('#message').click();
  await until(() => bubble.locator('#message').textContent().then((text) => text === dialogueLine('chat', quoteIndex).slice(0, -1)), '点击用量气泡未显示语录');
  const afterQuotaUpdate = await application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    c.setAppearance({ ...c.appearance, status: 'working' });
    return { visible: c.bubbleVisible, kind: c.bubbleKind, usage: c.bubbleModel.usage, text: c.bubbleModel.text };
  });
  assert.deepEqual(afterQuotaUpdate, { visible: true, kind: 'speech', usage: null, text: dialogueLine('chat', quoteIndex) });
  assert.equal(await bubble.locator('.quota').count(), 0, '切到语录后残留额度内容');
  await bubble.locator('#bubble').click();
  await until(() => application.evaluate(() => !globalThis.__dragonGirlApp.companion.bubbleVisible), '再次点击语录没有关闭气泡');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.toggleBubble());
  await until(() => bubble.locator('.quota').count().then((count) => count > 0), '重新打开气泡未回到用量');
  // 自定义模板保持逐字纯文本；过期额度只显示待刷新，不伪造成零值或进度条。
  const customText = await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    const previous = a.monitor.settings.bubbleTemplate;
    a.monitor.settings.bubbleTemplate = '<img src=x onerror=alert(1)>\n今日 {今日用量} Tokens。';
    const content = a.dashboard.bubbleFor(a.companion);
    a.monitor.settings.bubbleTemplate = previous;
    a.companion.showBubble(content, 'usage');
    return content.text;
  });
  await until(() => bubble.locator('#message').textContent().then((text) => text === customText), '自定义模板未保留');
  assert.equal(await bubble.locator('#message img').count(), 0, '自定义模板被当成 HTML');
  assert.equal(await bubble.locator('.quota').count(), 0);
  assert.equal(await bubble.locator('body').getAttribute('data-layout'), 'text');
  // 自定义用量模板虽然没有结构化额度，也必须支持“语录 → 收起”的相同交互。
  const customQuoteIndex = await application.evaluate(() => globalThis.__dragonGirlApp.companion.dialogueCounts.get('dragon:chat') ?? 0);
  await bubble.locator('#message').click();
  await until(() => bubble.locator('#message').textContent().then((text) => text === dialogueLine('chat', customQuoteIndex).slice(0, -1)), '自定义用量模板未切换语录');
  await bubble.locator('#bubble').click();
  await until(() => application.evaluate(() => !globalThis.__dragonGirlApp.companion.bubbleVisible), '自定义模板切换后的语录无法关闭');
  // 各桶单独应用周限制：耗尽桶的 5h 归零，其他桶仍保留不足 1% 与真实余额。
  const multiBucket = await application.evaluate(async () => {
    const a = globalThis.__dragonGirlApp;
    // 将读数保持到全部断言结束，后台刷新仍然走真实快照与气泡联动。
    const id = a.companion.instanceId;
    const previous = a.monitor.readings.get(id);
    globalThis.__weeklyQuotaFixture = { id, previous };
    const quota = {
      ...previous.quota, capturedAt: Date.now(),
      buckets: [
        { name: 'Codex', windows: [{ label: '5 小时', minutes: 300, remaining: 100, resetsAt: Date.now() + 3600000 }, { label: '周额度', minutes: 10080, remaining: 0 }] },
        { name: '研究', windows: [{ label: '5 小时', minutes: 300, remaining: 0.4 }, { label: '周额度', minutes: 10080, remaining: 100 }] },
      ],
    };
    const original = JSON.stringify(quota);
    a.monitor.readings.set(id, { ...previous, quota });
    // 发布会合并 250ms 内的刷新，收到真实事件之后再读取面板。
    const refreshed = new Promise(resolve => a.monitor.once('update', resolve));
    a.monitor.publish();
    await refreshed;
    const content = a.dashboard.bubbleFor(a.companion);
    const rawPreserved = original === JSON.stringify(a.monitor.readings.get(id).quota);
    a.companion.showBubble(content, 'usage');
    return { rawPreserved, text: content.text };
  });
  assert.equal(multiBucket.rawPreserved, true, '展示联动改写了真实额度');
  assert.match(multiBucket.text, /Codex · 5 小时 0%/);
  await until(() => bubble.locator('.quota').count().then((count) => count === 4), '多桶额度未完整显示');
  assert.deepEqual(await bubble.locator('.quota-value').allTextContents(), ['0%', '0%', '<1%', '100%']);
  assert.deepEqual(await bubble.locator('.quota-label').allTextContents(), ['Codex · 5 小时', 'Codex · 周额度', '研究 · 5 小时', '研究 · 周额度']);
  assert.match(await bubble.locator('.quota').first().getAttribute('title'), /周额度已耗尽/);
  assert.match(await bubble.locator('.quota-battery').first().getAttribute('aria-valuetext'), /5 小时额度暂不可用/);
  assert.match(await bubble.locator('.quota-reset').first().textContent(), /\d{2}:\d{2} 重置/);
  assert.match(await bubble.locator('.quota-reset').first().getAttribute('title'), /Asia\/Shanghai/);
  assert.equal(await bubble.locator('.quota-reset').nth(1).textContent(), '重置时间未知');
  assert.equal(await bubble.locator('.battery-segment').count(), 40);
  assert.equal(await bubble.locator('.quota[data-low="true"]').count(), 3);
  // 用同一份真实发布快照验证总览和气泡双零、清空电量条，以及周额度恢复后的自动回升。
  const quotaCardIndex = await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    // 接续多桶场景，最终恢复进入两组用例前的同一条真实读数。
    const { id, previous } = globalThis.__weeklyQuotaFixture;
    a.monitor.readings.set(id, { ...previous, account: { ...previous.account, planType: 'plus' }, quota: {
      ...previous.quota, capturedAt: Date.now(), buckets: [{ id: 'codex', name: 'Codex', windows: [
        { id: 'primary', label: '5 小时', minutes: 300, usedPercent: 0, remaining: 100, resetsAt: Date.now() + 3600000 },
        { id: 'secondary', label: '周额度', minutes: 10080, usedPercent: 100, remaining: 0 },
      ] }],
    } });
    a.monitor.publish();
    return a.monitor.instances.findIndex((instance) => instance.id === id);
  });
  const quotaCard = page.locator('.account').nth(quotaCardIndex);
  await until(async () => JSON.stringify(await quotaCard.locator('.quota-value').allTextContents()) ===
    JSON.stringify(['0% 剩余', '0% 剩余']), '总览未同步周额度耗尽时的双零');
  await until(async () => JSON.stringify(await bubble.locator('.quota-value').allTextContents()) ===
    JSON.stringify(['0%', '0%']), '气泡未同步周额度耗尽时的双零');
  assert.match(await quotaCard.locator('.quota-row').first().getAttribute('title'), /周额度已耗尽/);
  assert.equal(await quotaCard.locator('.fill').first().evaluate((element) => element.style.width), '0%');
  assert.match(await quotaCard.locator('.quota-reset').first().textContent(), /\d{2}\.\d{2} \d{2}:\d{2}/);
  assert.ok(await bubble.locator('.quota-battery').evaluateAll((meters) =>
    meters.every((meter) => [...meter.children].every((segment) => segment.style.getPropertyValue('--fill') === '0%'))));
  await bubble.screenshot({ path: path.join(root, '.artifacts/bubble-weekly-zero.png'), omitBackground: true });
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    const { id } = globalThis.__weeklyQuotaFixture;
    const reading = a.monitor.readings.get(id);
    if (reading.quota.buckets[0].windows[0].remaining !== 100) throw new Error('真实 5h 原值丢失');
    reading.quota.buckets[0].windows[1].remaining = 25;
    reading.quota.buckets[0].windows[1].usedPercent = 75;
    a.monitor.publish();
  });
  await until(async () => (await quotaCard.locator('.quota-value').first().textContent()) === '100% 剩余',
    '周额度恢复后总览 5h 没有恢复真实读数');
  await until(async () => JSON.stringify(await bubble.locator('.quota-value').allTextContents()) ===
    JSON.stringify(['100%', '25%']), '周额度恢复后气泡 5h 没有恢复真实读数');
  assert.equal(await quotaCard.locator('.quota-row').first().getAttribute('title'), null);
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    const { id, previous } = globalThis.__weeklyQuotaFixture;
    a.monitor.readings.set(id, previous);
    delete globalThis.__weeklyQuotaFixture;
    a.monitor.publish();
  });
  await application.evaluate(() => {
    const a = globalThis.__dragonGirlApp;
    const instance = a.dashboard.latest.instances.find((i) => i.id === a.companion.instanceId);
    const stale = instance.stale;
    instance.stale = true;
    const content = a.dashboard.bubbleFor(a.companion);
    instance.stale = stale;
    a.companion.showBubble(content, 'usage');
  });
  await until(() => bubble.locator('.quota-note').textContent().then((text) => text === '额度待刷新'), '过期额度没有显示待刷新');
  assert.equal(await bubble.locator('.quota').count(), 0, '过期额度仍显示有效进度条');
  // 菜单互动直接执行真实菜单回调，并验证后台外观更新不会吞掉短句或完成提示。
  const character = application.windows().find((window) => window.url().endsWith('/character.html'));
  await character.emulateMedia({ reducedMotion: 'no-preference' });
  await character.evaluate(() => {
    window.__completionExpressions = [];
    window.dragonGirl.onExpression((name) => window.__completionExpressions.push(name));
  });
  const speech = await application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    c.state.speechEnabled = false;
    const say = () => c.buildMenu().items.find((item) => item.label === '说句话').click();
    say();
    const first = c.bubbleModel.text;
    const visible = c.windows.get('bubble').isVisible();
    say();
    const second = c.bubbleModel.text;
    c.setAppearance({ ...c.appearance, status: 'working' });
    const afterUpdate = c.bubbleModel.text;
    c.state.speechEnabled = true;
    const m = globalThis.__dragonGirlApp.monitor;
    const completeIndex = c.dialogueCounts.get('dragon:complete') ?? 0;
    m.receiveTaskEvents([{ home: c.instanceId, thread: 'smoke-dragon', turn: 'complete', source: '主任务', status: 'complete' }]);
    const complete = c.bubbleModel.text;
    c.setAppearance({ ...c.appearance, status: 'complete' });
    return { first, second, visible, afterUpdate, completeIndex, complete, afterComplete: c.bubbleModel.text };
  });
  assert.equal(speech.visible, true, '主动对话未显示气泡');
  assert.notEqual(speech.first, speech.second, '连续对话没有轮换');
  assert.equal(speech.afterUpdate, speech.second, '对话被后台状态覆盖');
  assert.equal(speech.complete, dialogueLine('complete', speech.completeIndex), '主任务完成未显示对应的完成语录');
  assert.equal(speech.afterComplete, speech.complete, '完成提示被后台状态覆盖');
  await until(() => character.locator('#character').getAttribute('data-expression').then((value) => value === 'happy'), '主任务完成没有通过监控器触发开心');
  assert.deepEqual(await character.evaluate(() => window.__completionExpressions), ['happy']);
  // 新增失败日志必须经独立 Worker、实例路由和表情订阅完整到达角色。
  const monitoredHome = await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    return monitor.instances.find(({ id }) => id === companion.instanceId).home;
  });
  await fs.appendFile(path.join(monitoredHome, 'sessions', 'one.jsonl'), JSON.stringify({
    type: 'event_msg', timestamp: new Date().toISOString(), payload: { type: 'task_failed', turn_id: 'smoke-failure' },
  }) + '\n');
  await until(() => character.locator('#character').getAttribute('data-expression').then((value) => value === 'sad'), '主任务失败没有通过监控器触发伤心');
  assert.deepEqual(await character.evaluate(() => window.__completionExpressions), ['happy', 'sad']);
  await bubble.screenshot({
    animations: 'disabled',
    omitBackground: true,
    path: path.join(root, '.artifacts/bubble-notice.png'),
  });
  // 切换时旧任务气泡要收起；用量气泡和菜单随后从麻吕自己的日常语录开始轮换。
  const dragonQuoteAfterSwitch = await application.evaluate(async () => {
    const { companion, dashboard } = globalThis.__dragonGirlApp;
    const next = companion.dialogueCounts.get('dragon:chat') ?? 0;
    await dashboard.selectCharacter('maro');
    return { next, visible: companion.bubbleVisible };
  });
  assert.equal(dragonQuoteAfterSwitch.visible, false, '切换成麻吕后还显示龙娘的任务气泡');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.toggleBubble());
  await until(() => bubble.locator('body').getAttribute('data-kind').then((kind) => kind === 'usage'), '麻吕未打开用量气泡');
  await bubble.locator('#message').click();
  await until(() => bubble.locator('#message').textContent().then((text) => text === dialogueLine('chat', 0, 'maro').slice(0, -1)), '用量气泡未切换成麻吕的语录');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.buildMenu().items.find((item) => item.label === '说句话').click());
  await until(() => bubble.locator('#message').textContent().then((text) => text === dialogueLine('chat', 1, 'maro').slice(0, -1)), '菜单没有接着播放麻吕的下一句语录');
  // 复现两次完成后再取消和失败的场景，确认任务提示也按角色和结果独立轮换。
  for (const [status, index] of [['complete', 0], ['complete', 1], ['cancelled', 0], ['error', 0]]) {
    const expected = dialogueLine(status, index, 'maro');
    assert.notEqual(expected, dialogueLine(status, index), `麻吕的 ${status} 仍在复用龙娘的台词`);
    await application.evaluate((_, { status, index }) => {
      const { monitor, companion } = globalThis.__dragonGirlApp;
      monitor.receiveTaskEvents([{ home: companion.instanceId, thread: 'smoke-maro', turn: `${status}-${index}`, source: '主任务', status }]);
    }, { status, index });
    await until(() => bubble.locator('#message').textContent().then((text) => text === expected.slice(0, -1)), `麻吕未显示 ${status} 的第 ${index + 1} 句台词`);
  }
  await application.evaluate(async () => {
    const { companion, dashboard } = globalThis.__dragonGirlApp;
    await dashboard.selectCharacter('dragon');
    companion.buildMenu().items.find((item) => item.label === '说句话').click();
  });
  await until(() => bubble.locator('#message').textContent().then((text) => text === dialogueLine('chat', dragonQuoteAfterSwitch.next).slice(0, -1)), '切回龙娘后未续上原来的语录顺序');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hideBubble());
  await page.locator('button[data-tab="overview"]').click();
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  await page.evaluate(() => {
    document.getElementById('content-scroll').scrollTop = 0;
    document.getElementById('toast').hidden = true;
  });
  await page.mouse.move(1100, 40);
  await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/dashboard.png') });
  await page.locator('button[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="appearance"]').click();
  await page.evaluate(() => {
    document.getElementById('content-scroll').scrollTop = 0;
  });
  await page.mouse.move(1100, 40);
  await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/settings.png') });
  await page.locator('[data-select="display-mode"]').click();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(root, '.artifacts/settings-dropdown.png'),
  });
  await page.keyboard.press('Escape');
  await page.locator('[data-settings-tab="sound"]').click();
  // 旧版配置读取新默认值，保存后通过真实 IPC 更新独立检查间隔和子代理开关。
  const reminderInterval = page.locator('#task-check-seconds');
  const subagentSwitch = page.locator('#subagent-notifications');
  // 旧设置升级后等待提醒默认静音，开启其中一种不会连带开启另一种。
  assert.equal(await page.locator('#question-sound').isChecked(), false);
  assert.equal(await page.locator('#approval-sound').isChecked(), false);
  await page.locator('#approval-sound').check();
  assert.equal(await reminderInterval.inputValue(), '2');
  assert.equal(await subagentSwitch.isChecked(), false);
  await reminderInterval.fill('6');
  await subagentSwitch.check();
  await page.locator('#save-settings').click();
  await until(() => application.evaluate(() => {
    const { taskCheckSeconds, subagentNotifications, questionSound, approvalSound } = globalThis.__dragonGirlApp.monitor.settings;
    return taskCheckSeconds === 6 && subagentNotifications && !questionSound && approvalSound;
  }), '任务提醒设置未保存');
  await page.screenshot({
    animations: 'disabled',
    path: path.join(root, '.artifacts/settings-sound.png'),
  });
  for (const tab of ['actions', 'bubble', 'behavior', 'statistics', 'instances', 'data']) {
    await page.locator(`[data-settings-tab="${tab}"]`).click();
    assert.equal(
      await page.evaluate(() => {
        const el = document.getElementById('content-scroll');
        return el.scrollWidth > el.clientWidth + 1;
      }),
      false,
      `${tab} 页面横向溢出`,
    );
    await page.screenshot({
      animations: 'disabled',
      path: path.join(root, `.artifacts/settings-${tab}.png`),
    });
  }
  await page.locator('.main-nav [data-tab="usage"]').click();
  await choose('#filter-home', { index: 0 });
  await page.locator('#apply-filter').click();
  await until(
    () =>
      page
        .locator('#thread-rows tr')
        .count()
        .then((n) => n === 5),
    '全部会话筛选未恢复',
  );
  await resizeDashboard([880, 660]);
  assert.equal(
    await page.evaluate(() =>
      [...document.querySelectorAll('#usage-metrics .metric-value')].some(
        (el) => el.scrollWidth > el.clientWidth + 1,
      ),
    ),
    false,
    '窄窗口中的指标文字溢出',
  );
  await resizeDashboard([1160, 820]);
  await page.screenshot({ animations: 'disabled', path: path.join(root, '.artifacts/usage.png') });
  if (layoutSession) await restoreDashboardSize();
  await verifyUsageRefresh();
  await page.locator('.main-nav [data-tab="settings"]').click();
  await page.locator('[data-settings-tab="sound"]').click();
  await page.locator('#sound-rows').scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(root, '.artifacts/sound-events.png'),
  });
  await page.locator('[data-settings-tab="statistics"]').click();
  await page.locator('.price-editor').scrollIntoViewIfNeeded();
  await page.screenshot({
    animations: 'disabled',
    path: path.join(root, '.artifacts/model-prices.png'),
  });
  await verifyTimeZone();
  assert.equal(await page.locator('.main-nav button').count(), dashboardTabs.length);
  assert.doesNotMatch(
    await page.locator('body').innerText(),
    /YOUR CODEX|CODEX COMPANION|Standard|Ultrafast|PROLITE|tokens|USD|词元/,
  );
  assert.deepEqual(errors, []);
  // 在交互验收结束后再截取侧栏版本，避免截图干扰前面的悬停与刷新测试。
  await page.locator('.brand').screenshot({ path: path.join(root, '.artifacts/app-version-sidebar.png') });
  await fs.writeFile(
    path.join(
      root,
      process.env.DRAGONGIRL_TEST_EXECUTABLE
        ? '.artifacts/package-app-report.json'
        : '.artifacts/app-report.json',
    ),
    JSON.stringify(
      {
        passed: true,
        instances: 5,
        initialLedgerTotal: 15000,
        refreshedLedgerTotal: 42400,
        pagedThreads: 45,
        checks: [
          '侧栏显示实际应用版本号',
          '保留原时区、全球时区搜索和取消、自动时区、账本导出与动画帧率保存',
          '通栏日历与 X 跳转、来源统计原值、双语公告、刷新和缺失状态、桌面提醒设置',
          'Plus、Pro 100、Pro 200、Pro 500 原名与未知套餐保留',
          '重置卡悬停与键盘明细、轻微滚动和后台刷新保持、滚出视区收起',
          '真实 RPC 读取重置卡详情并排除已使用卡',
          '今日消耗置于运行信息旁与三种窗口宽度适配',
          '旧版默认气泡自动迁移',
          '默认用量卡片层次、多桶与真实零值、自定义模板纯文本和过期额度提示',
          '周额度耗尽时气泡与总览的 5h 同步归零、按桶隔离、保留原值并在恢复后回升',
          '用量与自定义模板点击显示语录、再次收起、后台刷新保留语录和重开恢复用量',
          '目录发现',
          '独立筛选',
          '设置保存取消',
          '保留旧版吸附和气泡开关、取消默认草稿、从系统设置重新开启',
          '视线、眨眼与动态表情开关保存并同步到角色',
          '真实主任务完成事件触发开心表情',
          '九段原声解码与线性波形一致',
          '筛选 CSV 导出',
          '五角色隔离',
          '窗口随动',
          '系统面板隐藏角色和气泡、释放输入并恢复原位置',
          '关闭面板保留用户主动隐藏与其他实例显示状态',
          '隐藏恢复',
          '资源释放',
          '三个主要页面',
          '下拉菜单位置与键盘交互',
          '三种窗口尺寸的控件对齐',
          '中文界面文案',
          '刷新成功、失败和限流反馈与真实增量扫描',
          '筛选默认收起且草稿不提前生效',
          '45 个会话分页与跨页搜索',
          'Token 热力图日期悬停与折线图切换',
          '主动对话轮换与完成提示保持',
        ],
        errors,
      },
      null,
      2,
    ),
  );
  console.log('应用集成检查通过：五实例隔离、账本、设置、音效、窗口跟随、对齐与中文界面。');
}
try {
  await verifyDashboard();
} catch (error) {
  // 集成失败保留实际页面与无障碍状态，后续定位无需反复猜测窗口时序。
  await page?.screenshot({ path: path.join(root, '.artifacts/app-failure.png') }).catch(() => {});
  const details = await page?.evaluate(() => ({
    focused: document.hasFocus(), width: innerWidth, height: innerHeight,
    tooltipHidden: document.getElementById('chart-tooltip')?.hidden,
    badges: [...document.querySelectorAll('.reset-credits')].map((element) => ({
      text: element.textContent, hover: element.matches(':hover'),
      description: element.getAttribute('aria-describedby'),
    })),
  })).catch(() => null);
  const lifecycle = await application?.evaluate(() => ({
    managed: globalThis.__dragonGirlApp?.startup.managed,
    hostExit: globalThis.__dragonGirlApp?.startup.hostExit,
    dashboardDestroyed: globalThis.__dragonGirlApp?.dashboard.window?.isDestroyed(),
  })).catch(() => null);
  await fs.writeFile(path.join(root, '.artifacts/app-failure.json'), JSON.stringify({ error: error.message, details, lifecycle, processExit, stderrTail }, null, 2));
  throw error;
} finally {
  await application?.close().catch(() => {});
  if (apiFixtureServer?.listening) await new Promise((resolve) => apiFixtureServer.close(resolve));
  await fs.rm(temp, { recursive: true, force: true });
}
