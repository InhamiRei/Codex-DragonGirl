import { _electron as electron } from 'playwright';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { languageFor } from '../../src/core/locales.js';

// 去除末尾反斜杠，避免 Windows 启动器把路径后的引号解释为转义字符。
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dragongirl-windows-'));
const env = {
  ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: path.join(temp, 'data'), DRAGONGIRL_FIXTURE_HOME: path.join(temp, 'user'),
};
delete env.ELECTRON_RUN_AS_NODE;
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
let application;
let child;
const errors = [];

// 等待真实应用状态，安装包必须脱离源码目录并完成统计与界面初始化。
async function until(check, message) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(message);
}

try {
  await fs.mkdir(path.join(env.DRAGONGIRL_FIXTURE_HOME, '.codex/sessions'), { recursive: true });
  application = await electron.launch({
    ...(executablePath ? { executablePath, args: [], cwd: temp } : { args: [root], cwd: root }), env, timeout: 60000,
  });
  // 提前保留实际子进程对象，正常退出后 Playwright 的应用连接会被释放。
  child = application.process();
  await until(() => application.windows().some((page) => page.url().endsWith('/dashboard.html')), '管理窗口未启动');
  const page = application.windows().find((page) => page.url().endsWith('/dashboard.html'));
  page.on('pageerror', (error) => errors.push(error.message));
  await until(async () => (await application.evaluate(() => globalThis.__dragonGirlApp?.monitor.snapshot().instances.length)) === 1, '默认目录未发现');
  // 源码启动和便携包的侧栏都显示应用版本。
  const version = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8')).version;
  await until(async () => await page.locator('.brand #app-version').textContent() === `v${version}`, '侧栏版本号未显示或与安装包不符');
  // 首次启动按 Windows 系统语言显示，用当前语言的完整标题验证管理窗口。
  const { catalog } = languageFor(await page.locator('html').getAttribute('lang'));
  assert.equal(await page.title(), catalog.messages['ui.gpt-dragongirl-usage-manager']);
  // 首次安装的设置与显示素材都必须默认龙娘，不能被新增角色改变。
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.monitor.settings.characterId), 'dragon');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.characterModel().asset),
    'dragon://app/assets/characters/codex-dragon-girl.png');
  const initial = await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    return { instances: monitor.instances.length, windows: companion.windows.size, tray: !companion.tray.isDestroyed(), error: monitor.indexError };
  });
  assert.equal(initial.windows, 2);
  assert.equal(initial.tray, true);
  // 切到独立桌面后验证透明角色、用量气泡与设置写入，不访问真实账户。
  await application.evaluate(async () => {
    const { dashboard, monitor } = globalThis.__dragonGirlApp;
    await dashboard.command('settings', { ...monitor.settings, mode: 'desktop', volume: 0.2, pinnedBubble: true });
    await dashboard.updatePets();
  });
  await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('character').isVisible()), '角色未显示');
  // 使用空用户目录验证成品内置原声，不能依赖源码电脑已经下载过的音效。
  const audioStatus = await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.command('audio-status'));
  assert.equal(audioStatus.complete, true);
  assert.equal(audioStatus.installed, 9);
  assert.equal(audioStatus.bundled, 9);
  assert.deepEqual(await fs.readdir(path.join(env.DRAGONGIRL_DATA_DIR, 'assets')).catch(() => []), []);
  const character = application.windows().find((window) => window.url().endsWith('/character.html'));
  await until(() => character.evaluate(() => window.__soundEngine.buffers.size === 9), '内置原声未完成解码');
  // 自动化光标与系统真实光标分离，暂停原生轮询避免穿透状态干扰实点验收。
  await application.evaluate(() => {
    const companion = globalThis.__dragonGirlApp.companion;
    clearTimeout(companion.cursorTimer);
    companion.pollCursor = () => {};
  });
  await character.bringToFront();
  await character.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const point = await character.evaluate(async () => {
    const { rect } = await window.dragonGirl.bootstrap();
    return { x: rect.x + rect.width * 0.5, y: rect.y + rect.height * 0.72 };
  });
  const played = await character.evaluate(() => window.__soundEngine.played);
  await character.mouse.click(point.x, point.y);
  await until(() => character.evaluate((previous) => window.__soundEngine.played >= previous + 2, played), '点击角色未触发按下和松开原声');
  // 模拟首次预热失败后的空缓存，经真实 IPC 修复后应立刻重新预热，无需重启或保存设置。
  await character.evaluate(() => {
    const sound = window.__soundEngine;
    sound.stop();
    sound.buffers.clear();
    sound.lastError = '模拟音频预热失败';
  });
  const repaired = await page.evaluate(() => window.dragonGirl.command('install-audio'));
  assert.equal(repaired.complete, true);
  await until(() => character.evaluate(() => window.__soundEngine.buffers.size === 9 && window.__soundEngine.lastError === null), '修复后角色未自动恢复原声');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.showBubble('Windows 桌面陪伴已就绪'));
  await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('bubble').isVisible()), '气泡未显示');
  // 插件气泡首次关闭后系统气泡仍在，恢复插件后再验证反向的关闭隔离。
  // 使用真实渲染窗口检查该路径，两个气泡共用同一个角色而各自持有计时器。
  async function showPlugin() {
    await application.evaluate(() => globalThis.__dragonGirlApp.companion.showPluginBubble({
      text: '插件窗口验收', plugin: { id: 'test.taskbar', token: 'windows', buttons: [] },
    }));
    await until(() => application.evaluate(() =>
      globalThis.__dragonGirlApp.companion.windows.get('plugin-bubble')?.isVisible()), '插件气泡未显示');
  }
  await showPlugin();
  const pluginClosed = await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    const plugin = pet.windows.get('plugin-bubble');
    plugin.close();
    return [!plugin.isDestroyed() && !plugin.isVisible(), pet.pluginBubbleVisible, pet.bubbleVisible, pet.visible];
  });
  assert.deepEqual(pluginClosed, [true, false, true, true]);
  await showPlugin();
  // 系统单独关闭悬浮窗时仍应能从托盘恢复，不能留下指向已销毁窗口的引用。
  for (const view of ['bubble', 'character']) {
    await application.evaluate((_, view) => globalThis.__dragonGirlApp.companion.windows.get(view).close(), view);
    await until(() => application.evaluate((_, view) => {
      const pet = globalThis.__dragonGirlApp.companion;
      const window = pet.windows.get(view);
      return window.isDestroyed() || !window.isVisible();
    }, view), `${view} 未响应关闭请求`);
    const retained = await application.evaluate((_, view) => {
      const pet = globalThis.__dragonGirlApp.companion;
      return {
        windowAlive: !pet.windows.get(view).isDestroyed(),
        trayAlive: !pet.tray.isDestroyed(),
        characterVisible: pet.visible,
        bubbleVisible: pet.bubbleVisible,
        pluginBubbleVisible: pet.pluginBubbleVisible,
      };
    }, view);
    assert.deepEqual(retained, {
      windowAlive: true, trayAlive: true, characterVisible: view === 'bubble', bubbleVisible: false, pluginBubbleVisible: view === 'bubble',
    }, `关闭 ${view} 后窗口或显隐状态异常`);
  }
  await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.toggleVisibility();
    pet.showBubble('恢复气泡', 'speech');
  });
  await until(() => application.evaluate(() =>
    ['character', 'bubble'].every(view => globalThis.__dragonGirlApp.companion.windows.get(view).isVisible())), '关闭后未恢复角色与气泡');
  // 附属角色没有托盘入口，单独关闭保留窗口；实例回收时全部销毁。
  const auxiliary = await application.evaluate(async (_, directory) => {
    const main = globalThis.__dragonGirlApp.companion;
    const helper = new main.constructor(directory, { secondary: true, appearance: main.appearance });
    try {
      await helper.start(main.state);
      const character = helper.windows.get('character');
      character.close();
      const retained = !character.isDestroyed() && helper.visible;
      await helper.stop();
      return [retained, [...helper.windows.values()].every((window) => window.isDestroyed())];
    } finally {
      if (!helper.stopping) await helper.stop();
    }
  }, path.join(env.DRAGONGIRL_DATA_DIR, 'auxiliary'));
  assert.deepEqual(auxiliary, [true, true]);
  const saved = JSON.parse(await fs.readFile(path.join(env.DRAGONGIRL_DATA_DIR, 'settings.json'), 'utf8'));
  assert.equal(saved.mode, 'desktop');
  assert.equal(saved.volume, 0.2);
  // 表单中已有未保存的别名时新增目录，只替换原生选择器，验证界面、主进程和持久化。
  const extra = path.join(temp, 'extra');
  await fs.mkdir(extra);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="instances"]').click();
  await page.locator('.instance-setting input').first().fill('fixture alias');
  await application.evaluate(({ dialog }, home) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [home] };
    };
  }, extra);
  await page.locator('#settings-add-home').click();
  await until(() => page.locator('.instance-setting').count().then(count => count === 2), '新目录未出现在表单中');
  assert.equal(await page.locator('#selected-home option').count(), 3);
  assert.equal(await page.locator('.instance-setting input').first().inputValue(), 'fixture alias');
  await page.locator('#save-settings').click();
  await until(() => page.locator('#dirty-hint').getAttribute('data-dirty').then(value => value === 'false'), '未保存目录别名');
  await until(() => page.locator('.instance-setting > div').first().evaluate(el => el.firstChild.textContent === 'fixture alias'),
    '保存别名后目录标题未更新');
  assert.equal(await page.locator('#selected-home option').nth(1).textContent(), 'fixture alias');
  const config = JSON.parse(await fs.readFile(path.join(env.DRAGONGIRL_DATA_DIR, 'settings.json'), 'utf8'));
  assert.deepEqual(config.manualHomes, [await fs.realpath(extra)]);
  assert.equal(config.aliases[await fs.realpath(path.join(env.DRAGONGIRL_FIXTURE_HOME, '.codex'))], 'fixture alias');
  assert.deepEqual(errors, []);
  // 直接发起正常退出，确认主窗口的关闭拦截不会让进程滞留。
  await application.evaluate(({ app }) => { setTimeout(() => app.quit(), 50); });
  await until(() => child.exitCode !== null || child.signalCode !== null, '应用正常退出被悬浮窗阻塞');
  assert.equal(child.exitCode, 0);
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  const report = { passed: true, packaged: !!executablePath, platform: process.platform, checks: ['界面启动', '目录发现', '统计进程', '系统托盘', '透明角色', '内置九段原声', '点击音效', '离线音效修复', '气泡', '设置保存', '添加目录后保存别名'], errors };
  report.checks.push('关闭悬浮窗后通过托盘共用的显隐逻辑恢复角色与气泡');
  report.checks.push('插件与系统气泡分别关闭、附属角色可回收、应用正常退出');
  await fs.writeFile(path.join(root, '.artifacts/windows-smoke.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  // 退出验收已结束进程时无需访问失效的 Playwright 连接；其他路径仍正常清理。
  if (application && (!child || (child.exitCode === null && child.signalCode === null))) await application.close().catch(() => {});
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
