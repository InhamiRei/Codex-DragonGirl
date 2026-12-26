import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginZip } from '../../tests/fixtures/plugin-zip.js';
import { readPluginFolder } from '../../src/core/plugin-package.js';

// 只在临时数据目录运行独立的 Electron 测试实例，不访问实际账户或偏好。
const root = fileURLToPath(new URL('../../', import.meta.url));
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
  application = await electron.launch({ ...(executablePath ? { executablePath, args: [] } : { args: [root] }), env, timeout: 25000 });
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
  const slots = ['preset', 'style', 'hair', 'clothes', 'eyes'];
  manifest.character.slots = Object.fromEntries(slots.map(slot => [slot,
    { label: slot, choices: [{ id: 'default', name: '原版' }, { id: 'other', name: '试穿', layer: idle }] }]));
  const files = new Map(example.files);
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  await install(second.page, files);
  await second.page.locator('[data-tab=dragon-config]').click();
  await second.page.locator('.dragon-slot[data-slot="clothes"]').waitFor();
  assert.equal(await second.page.locator('.dragon-slot').count(), 5);
  for (const [i, slot] of slots.entries()) {
    await second.page.locator('.dragon-slot[data-slot="' + slot + '"]').click();
    await second.page.locator('#dragon-gear-options button').filter({ hasText: '试穿' }).click();
    await second.pet.waitForFunction(async n =>
      (await window.dragonGirl.bootstrap()).appearance.pack?.layers.length === n, i + 1);
  }
  await application.close();
  application = undefined;
  const third = await launch();
  await third.pet.waitForFunction(async () => (await window.dragonGirl.bootstrap()).appearance.pack?.layers.length === 5);
  await third.page.locator('[data-tab=dragon-config]').click();
  await third.page.locator('.dragon-slot[data-slot="eyes"]').waitFor();
  await third.page.locator('.dragon-slot[data-slot="eyes"]').click();
  await third.page.locator('#dragon-gear-options [aria-pressed=true]').filter({ hasText: '试穿' }).waitFor();
  // 停用后角色列表、系统设置与当前画面同步回退。
  await application.evaluate(async () => globalThis.__dragonGirlApp.dashboard.plugins.command('toggle',
    { id: 'example.portrait', enabled: false }));
  await third.pet.locator('#portrait[data-asset*="codex-dragon-girl"]').waitFor();
  assert.equal(await third.page.locator('#character-id option[value="example.portrait"]').count(), 0);
  assert.deepEqual(errors, []);
  console.log('角色包单图导入、切换、更新、五组换装、重启恢复与停用通过');
} finally {
  if (errors.length) console.error(errors);
  await application?.close();
  await fs.rm(temp, { recursive: true, force: true });
}
