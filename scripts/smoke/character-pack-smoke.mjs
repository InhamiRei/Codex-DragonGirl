import '../require-test-desktop.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginZip } from '../../tests/fixtures/plugin-zip.js';
import { verifyOptionPages } from './gear-pages.mjs';
import { pagedCharacter } from '../../tests/fixtures/character-pagination.js';
import { readPluginFolder } from '../../src/core/plugin-package.js';

// 只在临时数据目录运行独立的 Electron 测试实例，不访问实际账户或偏好。
// 去掉末尾反斜杠，避免 Windows 启动器把路径后的引号当作转义字符。
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-character-pack-'));
const data = path.join(temp, 'data');
const fixture = path.join(temp, 'home');
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: fixture };
delete env.ELECTRON_RUN_AS_NODE;
let application;
const errors = [];

// 等待真实管理窗口与桌宠窗口都已打开，避免窗口创建顺序影响用例。
async function launch() {
  const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
  application = await electron.launch({ ...(executablePath ? { executablePath, args: [] } : { args: [root], cwd: root }), env, timeout: 60000 });
  application.on('window', win => win.on('pageerror', error => errors.push(error.message)));
  for (let attempt = 0; attempt < 250; attempt++) {
    const page = application.windows().find(win => win.url().endsWith('/dashboard.html'));
    const pet = application.windows().find(win => win.url().endsWith('/character.html'));
    if (page && pet) {
      page.setDefaultTimeout(7000);
      pet.setDefaultTimeout(7000);
      return { page, pet };
    }
    await new Promise(resolve => setTimeout(resolve, 60));
  }
  throw Error('未找到管理页和桌宠窗口 ' + errors.join(' / '));
}

// 只替换系统文件选择器，验收真实 ZIP 的预览、安装、启停和资源加载。
async function install(page, files) {
  const archive = path.join(temp, 'portrait.zip');
  await fs.writeFile(archive, pluginZip(files));
  await application.evaluate(({ dialog }, filename) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
  }, archive);
  await page.locator('[data-tab=plugins]').click();
  await page.locator('#plugin-import').click();
  await page.locator('.plug-character-preview').waitFor();
  await page.locator('.plug-accept').click();
  await page.locator('.plug-preview').waitFor({ state: 'detached' });
}

// 通过真实导入入口验证通用卡片。浏览、键盘移动和提交分别核对。
async function verifyOptionPaging(page, sample) {
  await install(page, pagedCharacter(sample));
  await page.locator('[data-tab=dragon-config]').click();
  const chooser = page.getByRole('button', { name: '分页示例', exact: true });
  await chooser.click();
  await page.locator('.dragon-slot[data-slot="preset"]').click();
  const row = page.locator('#dragon-gear-options');
  const options = row.getByRole('button');
  const next = page.getByRole('button', { name: '下一页选项' });
  const win = await application.browserWindow(page);
  const names = Array.from({ length: 15 }, (_, index) => '选项 ' + (index + 1));
  const presets = names.slice(0, 7);
  // 窗口边框和滚动条在各平台占用的宽度不同，按实际内容区等待布局。
  await win.evaluate(window => {
    window.setSize(1160, 820);
    window.webContents.setZoomFactor(0.75);
  });
  await page.waitForFunction(() => innerWidth > 1400);
  await verifyOptionPages(row, presets, 7);
  await win.evaluate(window => {
    window.webContents.setZoomFactor(1);
    window.setSize(880, 660);
  });
  await page.waitForFunction(() => innerWidth < 900 && innerHeight < 680);
  await verifyOptionPages(row, presets, 4);
  await next.waitFor();
  assert.equal(await options.count(), 7);
  assert.ok(await page.getByRole('button', { name: '上一页选项' }).isDisabled());
  const original = await page.evaluate(async () => (await window.dragonGirl.command('snapshot')).settings.packGear);
  await next.click();
  assert.ok(await next.isDisabled());
  assert.equal(await options.first().getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(async () => (await window.dragonGirl.command('snapshot')).settings.packGear), original);
  await options.first().focus();
  await page.keyboard.press('End');
  assert.equal(await row.locator(':focus').textContent(), '选项 7');
  assert.ok(await row.evaluate(el => el.scrollLeft > 0 && el.scrollLeft + el.clientWidth >= el.scrollWidth - 1));
  await page.keyboard.press('Enter');
  await row.locator('[aria-pressed=true]').filter({ hasText: '选项 7' }).waitFor();
  assert.equal(await page.locator('.dragon-slot[data-slot="preset"]').getAttribute('aria-expanded'), 'true');
  assert.equal(await page.evaluate(async () =>
    (await window.dragonGirl.command('snapshot')).settings.packGear['example.paged'].preset), 'series6');
  await page.locator('.dragon-slot[data-slot="style"]').click();
  assert.deepEqual(await options.allTextContents(), ['原版']);
  assert.equal(await next.isVisible(), false);
  await page.locator('.dragon-slot[data-slot="preset"]').click();
  await options.first().click();
  await row.locator('[aria-pressed=true]').filter({ hasText: '选项 1' }).waitFor();
  await page.locator('.dragon-slot[data-slot="style"]').click();
  await verifyOptionPages(row, names, 4);
  assert.equal(await options.count(), 15);
  await next.click();
  assert.ok(await row.evaluate(el => el.scrollLeft > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth));
  await page.locator('.dragon-slot[data-slot="hair"]').click();
  assert.equal(await row.evaluate(el => el.scrollLeft), 0);
  await page.locator('#companion-chooser button').first().click();
  await page.locator('.dragon-gear-picker').waitFor({ state: 'hidden' });
}

// 原生菜单的回调会异步保存设置。明确等待主进程和桌宠两端都返回已应用的状态，再核对菜单。
async function waitForOutfit(pet, id, expectedLayers, style) {
  const deadline = Date.now() + 15000;
  // 只比较公开的角色编号、部件数和画风，不直接改写应用状态。
  function matches({ pack, settings }) {
    if (pack?.id !== id) return false;
    if (expectedLayers !== undefined && pack.layers.length !== expectedLayers) return false;
    return !style || (settings.packGear?.[id]?.style === style && !pack.portrait.motions);
  }
  while (Date.now() < deadline) {
    const primary = await application.evaluate(() => globalThis.__dragonGirlApp.companion.appearance);
    if (matches(primary) && matches(await pet.evaluate(async () => (await window.dragonGirl.bootstrap()).appearance))) return;
    await new Promise(resolve => setTimeout(resolve, 35));
  }
  throw Error('换装没有同步到原生菜单与桌宠窗口 ' + id + ' ' + (style ?? expectedLayers));
}

// 仅提供待机图时不应出现龙娘专属的装备按钮。
async function verifyRole(page, pet) {
  await page.locator('[data-tab=dragon-config]').click();
  await page.locator('#companion-chooser button[aria-pressed=true]').filter({ hasText: '小龙示例' }).waitFor();
  await pet.locator('#portrait[data-asset*="plugin-assets/"]').waitFor();
  await page.locator('#dragon-config-portrait[data-asset*="plugin-assets/"]').waitFor();
  assert.equal(await page.locator('.dragon-slot').count(), 0);
  assert.equal(await page.locator('#character-id option[value="example.portrait"]').count(), 1);
}

try {
  await fs.mkdir(data);
  await fs.mkdir(path.join(fixture, '.codex', 'sessions'), { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ locale: 'zh-CN', mode: 'desktop' }));
  const example = await readPluginFolder(path.join(root, 'examples/plugins/character'));
  const first = await launch();
  await install(first.page, example.files);
  await first.page.locator('[data-tab=dragon-config]').click();
  await first.page.getByRole('button', { name: '小龙示例', exact: true }).click();
  await verifyRole(first.page, first.pet);
  await application.close();
  application = undefined;
  const second = await launch();
  await verifyRole(second.page, second.pet);
  // 用同一编号更新到带五种部件的角色，实际点击衣柜并确认桌宠收到了图层而非只改变预览。
  const manifest = structuredClone(example.manifest);
  manifest.version = '1.1.0';
  const idle = manifest.character.portrait.idle;
  // 单图角色没有瞳孔层，光标离开窗口后仍应驱动整张立绘。
  manifest.character.portrait.bodyMotion = { x: Math.floor(example.size.width / 2), y: Math.floor(example.size.height / 2) };
  const slots = ['preset', 'style', 'hair', 'clothes', 'eyes'];
  manifest.character.slots = Object.fromEntries(slots.map(slot => [slot,
    { label: slot, choices: [{ id: 'default', name: '原版' }, { id: 'other', name: '试穿', layer: idle }] }]));
  const files = new Map(example.files);
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  await install(second.page, files);
  await second.page.locator('[data-tab=dragon-config]').click();
  await second.page.locator('.dragon-slot[data-slot="clothes"]').waitFor();
  await waitForOutfit(second.pet, 'example.portrait', 0);
  await second.pet.locator('#portrait[data-asset*="plugin-assets/"]').waitFor();
  // 使用主进程的窗口外坐标消息，检查实际绘制的平移和侧倾。
  for (const direction of [1, -1]) {
    await application.evaluate((_, direction) => {
      const window = globalThis.__dragonGirlApp.companion.windows.get('character');
      window.webContents.send('dg:cursor', { x: direction * 10000, y: 100 });
    }, direction);
    await second.pet.waitForFunction(direction => {
      const character = document.getElementById('character');
      const pose = new DOMMatrixReadOnly(getComputedStyle(character).transform);
      return direction * pose.e / character.offsetWidth > 0.003 && direction * pose.c < -0.01;
    }, direction);
  }
  assert.equal(await second.page.locator('.dragon-slot').count(), 5);
  for (const [i, slot] of slots.entries()) {
    const category = second.page.locator('.dragon-slot[data-slot="' + slot + '"]');
    await category.click();
    const choice = second.page.locator('#dragon-gear-options button').filter({ hasText: '试穿' });
    const button = await choice.elementHandle();
    await choice.focus();
    await second.page.keyboard.press('Enter');
    await waitForOutfit(second.pet, 'example.portrait', i + 1);
    await second.page.locator('#dragon-gear-options[aria-busy=true]').waitFor({ state: 'hidden' });
    assert.equal(await category.getAttribute('aria-expanded'), 'true', slot + ' 试穿后应保持展开');
    assert.equal(await second.page.locator('#dragon-gear-options [aria-pressed=true]').innerText(), '试穿');
    assert.ok(await button.evaluate(tile => tile.isConnected && tile === document.activeElement),
      slot + ' 试穿后应保留原按钮和键盘焦点');
    await category.click();
    assert.equal(await second.page.locator('.dragon-gear-picker').isVisible(), false, '手动收起后仍显示选项');
  }
  await application.close();
  application = undefined;
  const third = await launch();
  await waitForOutfit(third.pet, 'example.portrait', 5);
  await third.page.locator('[data-tab=dragon-config]').click();
  await third.page.locator('.dragon-slot[data-slot="eyes"]').waitFor();
  await third.page.locator('.dragon-slot[data-slot="eyes"]').click();
  await third.page.locator('#dragon-gear-options [aria-pressed=true]').filter({ hasText: '试穿' }).waitFor();
  // 停用后角色列表、系统设置与当前画面同步回退。
  await application.evaluate(async () => globalThis.__dragonGirlApp.dashboard.plugins.command('toggle',
    { id: 'example.portrait', enabled: false }));
  await third.pet.locator('#portrait[data-asset*="codex-dragon-girl"]').waitFor();
  assert.equal(await third.page.locator('#character-id option[value="example.portrait"]').count(), 0);
  // 导入完整示例，通过真实菜单选择，核对四类台词、眨眼视线和换装后的动作变更。
  const full = await readPluginFolder(path.join(root, 'examples/plugins/character-full'));
  await install(third.page, full.files);
  await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.characterMenuItems().find(item => item.label === '像素小助手').click();
  });
  await waitForOutfit(third.pet, 'example.pixel-bot', 0);
  const cues = await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    const actions = pet.buildMenu().items.flatMap(item => item.submenu?.items.map(entry => entry.label) ?? []);
    const cue = pet.appearance.pack.portrait;
    return { wave: actions.includes('挥手'), eyes: !!(cue.blink && cue.gaze),
      text: ['chat', 'complete', 'cancelled', 'error'].map(kind => pet.nextDialogue(kind)) };
  });
  assert.deepEqual(cues, { wave: true, eyes: true, text: ['今天想写点什么？', '搞定啦！', '先休息一下。', '再试一次吧。'] });
  await third.page.locator('[data-tab=dragon-config]').click();
  await third.page.locator('.dragon-slot[data-slot="style"]').click();
  await third.page.locator('#dragon-gear-options button').filter({ hasText: '丁香紫' }).click();
  await waitForOutfit(third.pet, 'example.pixel-bot', 0, 'lavender');
  await third.page.locator('#dragon-gear-options[aria-busy=true]').waitFor({ state: 'hidden' });
  const changed = await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    const actions = pet.buildMenu().items.flatMap(item => item.submenu?.items.map(entry => entry.label) ?? []);
    return { style: pet.appearance.settings.packGear?.['example.pixel-bot']?.style, wave: actions.includes('挥手') };
  });
  assert.deepEqual(changed, { style: 'lavender', wave: false });
  assert.equal(await third.page.locator('.dragon-slot[data-slot="style"]').getAttribute('aria-expanded'), 'true');
  assert.equal(await third.page.locator('#dragon-gear-options [aria-pressed=true]').innerText(), '丁香紫');
  await third.page.locator('.dragon-slot[data-slot="hair"]').click();
  await third.page.locator('#dragon-gear-options button').filter({ hasText: '星星' }).waitFor();
  await third.page.locator('#dragon-gear-options button').filter({ hasText: '星星' }).click();
  await waitForOutfit(third.pet, 'example.pixel-bot', 1, 'lavender');
  await third.page.locator('#dragon-gear-options[aria-busy=true]').waitFor({ state: 'hidden' });
  assert.equal(await third.page.locator('.dragon-slot[data-slot="hair"]').getAttribute('aria-expanded'), 'true');
  await third.page.locator('[data-tab=plugins]').click();
  await third.page.locator('[data-tab=dragon-config]').click();
  assert.equal(await third.page.locator('.dragon-gear-picker').isVisible(), false, '重开配置页应收起分类');
  await third.page.locator('.dragon-slot[data-slot="hair"]').click();
  await third.page.locator('#companion-chooser button').first().click();
  await third.page.locator('#companion-chooser button[aria-pressed=true]').first().waitFor();
  assert.equal(await third.page.locator('.dragon-gear-picker').isVisible(), false, '切换角色应收起上一角色的选项');
  await verifyOptionPaging(third.page, example);
  assert.deepEqual(errors, []);
  console.log('角色包单图导入、身体跟随、切换、更新、五组换装、重启恢复与停用通过');
} finally {
  if (errors.length) console.error(errors);
  await application?.close();
  await fs.rm(temp, { recursive: true, force: true });
}
