import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveDashboardTheme } from '../../src/shared/dashboard-theme.js';
import { readReleaseVersion } from '../release/release-payload.mjs';

// 规范入口路径，避免 Windows 命令行把末尾反斜杠与参数引号一起转义。
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const version = await readReleaseVersion(root);
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-theme-'));
const settings = path.join(directory, 'settings.json');
const screenshots = process.env.DRAGONGIRL_THEME_SCREENSHOTS;
const binary = process.env.DRAGONGIRL_TEST_EXECUTABLE || process.env.DRAGONGIRL_TEST_BINARY;
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: directory, DRAGONGIRL_FIXTURE_HOME: directory };
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
let application;

// 同一份隔离配置既用于测试旧版迁移，也用于验证真正的磁盘恢复。
async function launch() {
  application = await electron.launch({
    cwd: root, env, ...(binary ? { executablePath: binary, args: [] } : { args: [root] }),
  });
  const page = await windowFor('dashboard');
  page.on('pageerror', (error) => errors.push(error.message));
  await page.locator('#app-version').filter({ hasText: 'v' + version }).waitFor();
  return page;
}

// 多个窗口会并行加载，按页面用途等待对应窗口。
async function windowFor(name) {
  const matches = (page) => page.url().endsWith('/' + name + '.html');
  return application.windows().find(matches)
    ?? application.waitForEvent('window', { predicate: matches, timeout: 20000 });
}

// 从真实下拉选项选取偏好，触发和用户操作一致的输入事件。
async function choose(page, value) {
  await page.locator('[data-select="interface-theme"]').click();
  await page.locator('#interface-theme-list').getByRole('option')
    .and(page.locator('[data-value="' + value + '"]')).click();
}

// 核对系统按钮安全区、标题栏配色和内容在窗口内的垂直边界。
async function assertTitlebar(page) {
  const bar = page.locator('.dashboard-titlebar');
  if (process.platform !== 'darwin') {
    assert.equal(await bar.evaluate((element) => element.offsetHeight), 0);
    return;
  }
  await page.waitForFunction(() => navigator.windowControlsOverlay?.visible);
  const titlebar = await bar.evaluate((bar) => {
    const caption = bar.firstElementChild;
    const sidebar = document.querySelector('.sidebar');
    const workspace = document.querySelector('.workspace');
    const nativeArea = navigator.windowControlsOverlay.getTitlebarAreaRect();
    const captionBox = caption.getBoundingClientRect();
    return {
      title: caption.textContent, documentTitle: document.title,
      background: getComputedStyle(bar).backgroundColor,
      surface: getComputedStyle(sidebar).backgroundColor,
      drag: getComputedStyle(caption).getPropertyValue('app-region'),
      left: captionBox.left, safeLeft: nativeArea.x,
      right: captionBox.right, safeRight: nativeArea.right,
      bottom: bar.getBoundingClientRect().bottom,
      sidebarTop: sidebar.getBoundingClientRect().top, workspaceBottom: workspace.getBoundingClientRect().bottom,
      viewportWidth: innerWidth, viewportHeight: innerHeight,
    };
  });
  assert.ok(titlebar.title && titlebar.title === titlebar.documentTitle);
  assert.equal(titlebar.background, titlebar.surface);
  assert.equal(titlebar.drag, 'drag');
  assert.ok(titlebar.safeLeft > 0 || titlebar.safeRight < titlebar.viewportWidth);
  assert.equal(titlebar.left, titlebar.safeLeft);
  assert.equal(titlebar.right, titlebar.safeRight);
  assert.ok(titlebar.bottom > 0);
  assert.equal(titlebar.sidebarTop, titlebar.bottom);
  assert.equal(titlebar.workspaceBottom, titlebar.viewportHeight);
}

// 核对页面选择、内置控件配色和原生首帧共用的页面底色。
async function assertTheme(page, id) {
  await page.waitForFunction((expected) => document.documentElement.dataset.dashboardTheme === expected, id);
  const palette = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return { scheme: style.colorScheme, background: style.getPropertyValue('--window-background').trim() };
  });
  assert.deepEqual(palette, { scheme: id, background: resolveDashboardTheme(id).background });
  await assertTitlebar(page);
}

// 保存完成后直接核对落盘数据，避免把临时预览误当作持久化。
async function save(page, preference) {
  await page.locator('#save-settings').click();
  await page.waitForFunction(() => document.querySelector('#dirty-hint').dataset.dirty === 'false');
  assert.equal(JSON.parse(await fs.readFile(settings, 'utf8')).dashboardTheme, preference);
}

// 记录桌宠与用量气泡实际采用的原生控件色系及页面主题属性。
async function petSchemes() {
  return Promise.all(['character', 'bubble'].map(async (name) => {
    const pet = await windowFor(name);
    await pet.waitForLoadState('load');
    return pet.evaluate(() => ({
      theme: document.documentElement.getAttribute('data-dashboard-theme'),
      scheme: getComputedStyle(document.documentElement).colorScheme,
    }));
  }));
}

try {
  await fs.writeFile(settings, JSON.stringify({ mode: 'desktop', locale: 'zh-CN', notifications: false }));
  let page = await launch();
  await assertTheme(page, 'light');
  const petBefore = await petSchemes();
  assert.deepEqual(petBefore, [{ theme: null, scheme: 'light' }, { theme: null, scheme: 'light' }]);
  const systemBefore = await application.evaluate(({ nativeTheme }) => nativeTheme.themeSource);
  const previousDiskTheme = JSON.parse(await fs.readFile(settings, 'utf8')).dashboardTheme;
  await page.locator('[data-tab="settings"]').click();
  await choose(page, 'dark');
  await assertTheme(page, 'dark');
  assert.equal(JSON.parse(await fs.readFile(settings, 'utf8')).dashboardTheme, previousDiskTheme);
  assert.deepEqual(await petSchemes(), petBefore);
  assert.equal(await application.evaluate(({ nativeTheme }) => nativeTheme.themeSource), systemBefore);
  await page.locator('#cancel-settings').click();
  await assertTheme(page, 'light');

  // 模拟设置窗口打开后从原生菜单调整桌宠大小，保存主题不得写回表单里的旧值。
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.setScale(1.25));
  await choose(page, 'dark');
  await save(page, 'dark');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.state.scale), 1.25);
  if (screenshots) {
    await fs.mkdir(screenshots, { recursive: true });
    await page.locator('#toast').evaluate((toast) => { toast.hidden = true; });
    await page.screenshot({ path: path.join(screenshots, 'settings-dark.png'), animations: 'disabled' });
    await page.locator('[data-tab="overview"]').click();
    await page.screenshot({ path: path.join(screenshots, 'overview-dark.png'), animations: 'disabled' });
    await page.locator('[data-tab="changelog"]').click();
    await page.locator('.release-card').first().waitFor();
    await page.screenshot({ path: path.join(screenshots, 'changelog-dark.png'), animations: 'disabled' });
  }
  await application.close();
  page = await launch();
  await assertTheme(page, 'dark');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.getBackgroundColor().toLowerCase()),
    resolveDashboardTheme('dark').background);

  // 只覆盖测试实例的系统色系，验证手动主题优先和跟随系统的实时刷新。
  await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'light'; });
  await assertTheme(page, 'dark');
  await page.locator('[data-tab="settings"]').click();
  await choose(page, 'system');
  await assertTheme(page, 'light');
  await save(page, 'system');
  await application.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'dark'; });
  await assertTheme(page, 'dark');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.getBackgroundColor().toLowerCase()),
    resolveDashboardTheme('dark').background);
  assert.deepEqual(await petSchemes(), petBefore);
  assert.deepEqual(errors, []);
  console.log('管理窗口主题通过旧版默认、即时预览、取消、保存重启和实时跟随系统验收，标题栏与管理窗口同步配色。');
} finally {
  await application?.close().catch(() => {});
  await fs.rm(directory, { recursive: true, force: true });
}
