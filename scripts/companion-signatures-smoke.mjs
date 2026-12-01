import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron } from 'playwright';
import { characterById } from '../src/shared/characters.js';
import { COMPANION_GEAR } from '../src/shared/companion-gear.js';

const data = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-signatures-'));
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const spinLabel = '邦友的酒';
const signatureLabels = ['祈祷式编程', '和龙娘碰拳', '折纸出逃', '写小本本', spinLabel];
const errors = [];
let application, dashboard, pet;

async function windowFor(pageName) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const page = application.windows().find((window) => window.url().endsWith('/' + pageName));
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error('窗口未加载：' + pageName);
}

async function chooseCharacter(id, label) {
  const chooser = dashboard.getByRole('group', { name: '切换桌面角色' });
  await chooser.getByRole('button', { name: label, exact: true }).click();
  const ready = `[data-asset="dragon://app/${characterById(id).image}"]`;
  await pet.locator('#portrait' + ready).waitFor({ state: 'attached' });
  await dashboard.locator('#dragon-config-portrait' + ready).waitFor();
}

async function gearOptions(role, slotId) {
  const slot = dashboard.locator(`.dragon-slot[data-slot="${slotId}"]`);
  if (await slot.getAttribute('aria-expanded') !== 'true') await slot.click();
  const options = dashboard.locator('#dragon-gear-options');
  await options.waitFor();
  const names = COMPANION_GEAR.get(role).find(({ id }) => id === slotId).choices.map(({ name }) => name);
  assert.deepEqual(await options.getByRole('button').allTextContents(), names);
  assert.equal(await options.locator('button img').evaluateAll(async (images) => {
    await Promise.all(images.map((image) => image.decode()));
    return images.every((image) => image.naturalWidth >= 96 && image.naturalHeight >= 96);
  }), true, '衣柜缩略图未完整解码');
  return options;
}

async function setGear(role, slotId, label, outfit) {
  const options = await gearOptions(role, slotId);
  await options.getByRole('button', { name: label, exact: true }).click();
  if (outfit) {
    await pet.locator(`#portrait[data-outfit="${outfit}"]`).waitFor({ state: 'attached' });
    await dashboard.locator(`#dragon-config-portrait[data-outfit="${outfit}"]`).waitFor();
  }
}

async function menuLabels() {
  return application.evaluate((_, labels) => globalThis.__dragonGirlApp.companion.buildMenu().items
    .map(({ label }) => label).filter((label) => labels.includes(label)), signatureLabels);
}

async function clickMenu(label, submenu) {
  await application.evaluate((_, { label, submenu }) => {
    let { items } = globalThis.__dragonGirlApp.companion.buildMenu();
    if (submenu) items = items.find((item) => item.label === submenu).submenu.items;
    const item = items.find((item) => item.label === label);
    if (!item?.enabled) throw new Error('动作菜单项不可用：' + label);
    item.click();
  }, { label, submenu });
}

async function preview(label) {
  await dashboard.getByRole('button', { name: label, exact: true }).click();
  const canvas = dashboard.locator('canvas.signature-stage');
  await canvas.waitFor();
  await canvas.waitFor({ state: 'hidden' });
}

async function playScene(role, label, action) {
  await clickMenu(label);
  const expression = pet.locator(`#character[data-${role}-expression="${action}"]`);
  const wave = await windowFor('prayer-wave.html');
  wave.on('pageerror', (error) => errors.push(error.message));
  wave.on('console', (message) => {
    if (message.type() === 'warning') errors.push(message.text());
  });
  await expression.waitFor({ state: 'attached' });
  await wave.waitForFunction(() => {
    const sample = new OffscreenCanvas(64, 64).getContext('2d', { willReadFrequently: true });
    sample.drawImage(document.querySelector('canvas'), 0, 0, 64, 64);
    return sample.getImageData(0, 0, 64, 64).data.some((value, index) => index % 4 === 3 && value > 16);
  }, undefined, { polling: 160 });
  await expression.waitFor({ state: 'detached' });
}

async function spinMenu() {
  return application.evaluate((_, label) => {
    const { type, checked } = globalThis.__dragonGirlApp.companion.buildMenu().items.find((item) => item.label === label);
    return { type, checked };
  }, spinLabel);
}

async function taskNotice(role, event, expression) {
  await application.evaluate((_, notice) => {
    globalThis.__dragonGirlApp.monitor.emit('notice', notice);
  }, { event, expression });
  const action = pet.locator(`#character[data-${role}-expression="${expression}"]`);
  await action.waitFor({ state: 'attached' });
  await pet.locator(`#stage[data-cue="${event}"]`).waitFor({ state: 'attached', timeout: 1500 });
  return action;
}

async function playDesktopSpin(role, event, task) {
  const expression = pet.locator(`#character[data-${role}-expression="wine-spin"]`);
  await pet.bringToFront();
  await pet.waitForFunction(() => !document.hidden);
  assert.deepEqual(await spinMenu(), { type: 'checkbox', checked: false });
  await clickMenu(spinLabel);
  await expression.waitFor({ state: 'attached' });
  assert.deepEqual(await spinMenu(), { type: 'checkbox', checked: true });
  if (role === 'gemini') {
    // 仍有实际回弹帧，且超过旧版的四秒动作长度。
    await new Promise((resolve) => setTimeout(resolve, 4500));
    assert.equal(await expression.count(), 1, '桌宠提前停止转身');
    await pet.waitForFunction(() => {
      const pose = new DOMMatrixReadOnly(getComputedStyle(document.getElementById('character')).transform);
      return Math.abs(Math.hypot(pose.a, pose.b) - 1) > 0.04;
    });
  }
  await taskNotice(role, event, task);
  assert.equal(await expression.count(), 0);
  assert.equal((await spinMenu()).checked, true);
  await expression.waitFor({ state: 'attached' });

  // Gemini 在任务表情播到一半时取消；Claude 在当前一圈转完后停止。
  const interrupt = role === 'gemini' ? await taskNotice(role, event, task) : null;
  await clickMenu(spinLabel);
  assert.deepEqual(await spinMenu(), { type: 'checkbox', checked: false });
  if (interrupt) await interrupt.waitFor({ state: 'detached' });
  await expression.waitFor({ state: 'detached', timeout: 2000 });
}

async function playPreviewSpin(role, otherAction) {
  const expression = dashboard.locator(`.dragon-preview[data-${role}-expression="wine-spin"]`);
  const checkbox = dashboard.getByRole('checkbox', { name: spinLabel, exact: true });
  await dashboard.bringToFront();
  await checkbox.check();
  await expression.waitFor({ state: 'attached' });
  await preview(otherAction);
  assert.equal(await checkbox.isChecked(), true);
  await expression.waitFor({ state: 'attached' });
  await checkbox.uncheck();
  await expression.waitFor({ state: 'detached', timeout: 2000 });
}

async function taskPreview(role, label, expression, cue) {
  await clickMenu(label, '动作');
  await pet.locator(`#character[data-${role}-expression="${expression}"]`).waitFor({ state: 'attached' });
  await pet.locator(`#stage[data-cue="${cue}"]`).waitFor({ state: 'attached', timeout: 1500 });
}

async function pressPortrait(role) {
  await pet.bringToFront();
  const box = await pet.locator('#character').boundingBox();
  await pet.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.66);
  await pet.mouse.down();
  const face = pet.locator(`#character[data-${role}-frame="pet"] .portrait-face:not([hidden])`);
  try {
    await face.waitFor({ state: 'attached' });
    await pet.waitForFunction(() => {
      const character = document.getElementById('character');
      const pose = new DOMMatrixReadOnly(getComputedStyle(character).transform);
      return Math.abs(Math.hypot(pose.c, pose.d) - 1) > 0.04;
    });
  } finally {
    await pet.mouse.up();
  }
  await face.waitFor({ state: 'detached' });
}

try {
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({
    mode: 'desktop', soundEnabled: false, autoFlip: false, eyeTracking: true, blinkEnabled: false,
  }));
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1', DRAGONGIRL_DATA_DIR: data };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ ...(executablePath ? { executablePath } : {}),
    args: executablePath ? [] : [process.cwd()], env, timeout: 30000 });
  [dashboard, pet] = await Promise.all(['dashboard.html', 'character.html'].map(windowFor));
  for (const page of [dashboard, pet]) {
    page.setDefaultTimeout(12000);
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'warning' && message.text().includes('暂不可用')) errors.push(message.text());
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
  }
  await dashboard.locator('#companion-chooser button').first().waitFor({ state: 'attached' });
  await dashboard.getByRole('button', { name: '陪伴配置', exact: true }).click();
  assert.deepEqual(await menuLabels(), ['祈祷式编程']);

  await chooseCharacter('gemini', 'Gemini');
  assert.deepEqual(await menuLabels(), ['和龙娘碰拳', spinLabel]);
  await pressPortrait('gemini');
  await setGear('gemini', 'goggles', '像素墨镜', 'pixel');
  await playDesktopSpin('gemini', 'complete', 'happy');
  await playPreviewSpin('gemini', '和龙娘碰拳');
  await setGear('gemini', 'goggles', '卡米纳·红翼墨镜', 'red-points');
  assert.deepEqual(await menuLabels(), ['和龙娘碰拳']);
  await dashboard.getByRole('checkbox', { name: spinLabel, exact: true }).waitFor({ state: 'hidden' });
  await clickMenu('扫描', '动作');
  const scan = pet.locator('#character[data-gemini-expression="scan"] .portrait-face[data-full-portrait]:not([hidden])');
  await scan.waitFor({ state: 'attached' });
  assert.equal(await scan.evaluate((canvas) => canvas.width), 1254);
  await scan.waitFor({ state: 'detached' });
  await taskPreview('gemini', '完成', 'happy', 'complete');
  await preview('和龙娘碰拳');
  await playScene('gemini', '和龙娘碰拳', 'bump');

  await chooseCharacter('claude', 'Claude');
  assert.deepEqual(await menuLabels(), ['折纸出逃', spinLabel]);
  await pressPortrait('claude');
  await setGear('claude', 'paper', '深海蓝鲸');
  await preview('折纸出逃');
  await setGear('claude', 'book', '《妖怪们的妖怪书》', 'monster-book');
  await playScene('claude', '折纸出逃', 'paper');
  await setGear('claude', 'book', '《死亡笔记》', 'death-note');
  await dashboard.getByRole('button', { name: '写小本本', exact: true }).waitFor();
  assert.deepEqual(await menuLabels(), ['折纸出逃', '写小本本', spinLabel]);
  await playDesktopSpin('claude', 'error', 'sad');
  await playPreviewSpin('claude', '写小本本');
  await playScene('claude', '写小本本', 'write-note');
  await taskPreview('claude', '失败', 'sad', 'error');
  await setGear('claude', 'book', '菊花手帐', 'original');
  await dashboard.getByRole('button', { name: '写小本本', exact: true }).waitFor({ state: 'hidden' });
  assert.deepEqual(await menuLabels(), ['折纸出逃', spinLabel]);

  await chooseCharacter('gemini', 'Gemini');
  await pet.locator('#portrait[data-outfit="red-points"]').waitFor({ state: 'attached' });
  const { geminiGogglesId, claudeBookId, claudePaperId } = JSON.parse(await fs.readFile(path.join(data, 'settings.json'), 'utf8'));
  assert.deepEqual([geminiGogglesId, claudeBookId, claudePaperId], ['red-points', 'original', 'whale']);
  for (const [id, name] of [['maro', '麻吕'], ['kokkoro', '可可萝'], ['kanna', '康娜']]) {
    await chooseCharacter(id, name);
    assert.deepEqual(await menuLabels(), []);
  }
  await chooseCharacter('dragon', '龙娘');
  assert.deepEqual(await menuLabels(), ['祈祷式编程']);
  assert.deepEqual(errors, []);
  console.log('Gemini、Claude 的衣柜、任务表情、专属动作与转身勾选通过，六位角色均可切换。');
} finally {
  await application?.close();
  await fs.rm(data, { recursive: true, force: true });
}
