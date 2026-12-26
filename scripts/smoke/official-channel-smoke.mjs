import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { newGame, findMove, validGame } from '../../plugins/match3/shared/match3.js';
import { out } from '../release/plugin-dist.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-official-'));
const data = path.join(temp, 'user');
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE || process.env.DRAGONGIRL_TEST_BINARY;
const mirror = path.join(out, 'public');
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: path.join(temp, 'fake-home'),
  DG_PLUGIN_MIRROR: mirror, DG_PLUGIN_DEV_DIRECTORY: out };
delete env.ELECTRON_RUN_AS_NODE;
let application, page, pet;
const errors = [];

// 使用隔离用户数据启动正式安装包或源码，记录每个页面的运行错误。
async function launch() {
  application = await electron.launch({ ...(executablePath ? { executablePath, args: [] } : { args: [root] }), env, timeout: 30000 });
  application.process().stderr?.on('data', bytes => {
    if (/Error|failed|拒绝|异常|无法|错误/.test(String(bytes))) console.warn(String(bytes).slice(0, 500));
  });
  application.on('window', win => win.on('pageerror', error => errors.push(error.message)));
  for (let i = 0; i < 350; i++) {
    page = application.windows().find(win => win.url().endsWith('/dashboard.html'));
    pet = application.windows().find(win => win.url().endsWith('/character.html'));
    if (page && pet) break;
    await new Promise(resolve => setTimeout(resolve, 70));
  }
  assert.ok(page && pet, '管理页或桌宠未启动 ' + errors.join(' / '));
  page.setDefaultTimeout(15000);
  pet.setDefaultTimeout(15000);
  await page.locator('[data-tab="plugins"]').click();
  await page.locator('.plug-refresh').waitFor();
}

// 对比真实界面与主进程中的安装列表，确保没有预装或重复下载。
async function installed() {
  return application.evaluate(() => [...globalThis.__dragonGirlApp.dashboard.plugins.store.items.keys()].sort());
}

// 通过真实按钮触发完整下载、验签和安装。
async function install(id) {
  const card = page.locator('[data-plugin="official.' + id + '"]');
  await card.locator('.plug-install').click();
  try { await card.locator('.plug-enable').waitFor(); }
  catch (error) { console.error(await card.innerText()); throw error; }
  return card;
}

// 通过隔离页面自己的浏览上下文检测棋局，不借用管理页的接口。
async function gameState() {
  return application.evaluate(async () => {
    const host = globalThis.__dragonGirlApp.dashboard.moduleHost;
    if (!host.active) return null;
    return host.active.wc.executeJavaScript(`({
      tiles: document.querySelectorAll('#match3-board button').length,
      ready: document.querySelector('#match3-board')?.getAttribute('aria-busy') === 'false',
      isolated: !window.require && !window.dragonGirl && !window.process,
      status: document.querySelector('#match3-status')?.dataset.state
    })`);
  });
}

// 验收首次安装、旧档恢复、隔离页面、断网重启与主动卸载。
try {
  await fs.mkdir(data);
  await fs.mkdir(path.join(env.DRAGONGIRL_FIXTURE_HOME, '.codex/sessions'), { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ locale: 'zh-CN', mode: 'desktop' }));
  const original = newGame();
  original.score = 730;
  await fs.writeFile(path.join(data, 'match3.json'), JSON.stringify(original));
  await launch();
  assert.deepEqual(await installed(), []);
  assert.equal(await page.locator('#companion-chooser button').count(), 1);
  assert.equal(await page.locator('.plug-install').count(), 5);
  await install('water');
  for (const id of ['kanna', 'kokkoro', 'maro']) {
    const card = await install(id);
    await card.locator('.plug-use').click();
    await pet.locator('#portrait[data-asset*="/' + id + '/idle.png"]').waitFor({ state: 'attached' });
    if (id === 'maro') await pet.locator('.character-sprites').waitFor();
    await page.locator('[data-tab=dragon-config]').click();
    await page.locator('#dragon-config-portrait[data-asset*="/' + id + '/idle.png"]').waitFor();
    await page.locator('[data-tab=plugins]').click();
    console.log('切换与预览通过', id);
  }
  const game = await install('match3');
  await game.locator('.plug-play').click();
  let state;
  for (let i = 0; i < 125; i++) {
    state = await gameState();
    if (state?.ready) break;
    await new Promise(resolve => setTimeout(resolve, 90));
  }
  assert.deepEqual(state, { tiles: 64, ready: true, isolated: true, status: 'saved' });
  // 在签名页面完成一次有效交换，验证宿主持久化真实变化。
  const move = findMove(original.board);
  const before = await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.plugins.store.items.get('official.match3').state.save);
  assert.equal(before.score, 730);
  const pair = Array.isArray(move) ? move : [move.first, move.second];
  await application.evaluate(async (_, pair) => {
    await globalThis.__dragonGirlApp.dashboard.moduleHost.active.wc.executeJavaScript(
      `{const t=document.querySelectorAll('#match3-board button');t[${pair[0]}].click();t[${pair[1]}].click()}`);
  }, pair);
  let saved;
  for (let i = 0; i < 80; i++) {
    saved = await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.plugins.store.items.get('official.match3').state.save);
    if (saved.score > before.score) break;
    await new Promise(resolve => setTimeout(resolve, 80));
  }
  assert.ok(validGame(saved) && saved.score > before.score, '棋局未正确落盘');
  console.log('隔离界面、64 个棋格、旧档续玩、保存通过');
  await application.close();
  application = null;
  env.DG_PLUGIN_MIRROR = path.join(temp, 'offline');
  await launch();
  assert.equal((await installed()).length, 5);
  // 逐帧动画接管显示后原始底图会被隐藏，验证实际可见的动作画布。
  await pet.locator('#portrait[data-asset*="/maro/idle.png"]').waitFor({ state: 'attached' });
  await pet.locator('.character-sprites').waitFor();
  assert.deepEqual(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.plugins.store.items.get('official.match3').state.save), saved);
  await page.locator('[data-plugin="official.maro"] .plug-remove').click();
  await page.locator('.plug-keep-data').click();
  await pet.locator('#portrait[data-asset*="codex-dragon-girl"]').waitFor();
  assert.equal((await installed()).length, 4);
  assert.deepEqual(errors, []);
  console.log('离线启动、设置和棋局恢复、卸载及回退通过');
} finally {
  if (errors.length) console.warn(errors);
  await application?.close();
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
}
