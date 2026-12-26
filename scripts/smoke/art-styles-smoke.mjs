import { installRoleFixtures } from './installed-roles.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { _electron as electron } from 'playwright';
import { CHARACTERS } from '../../src/shared/characters.js';
import { ART_STYLES, ART_STYLE_KEYS, artPreviewSheet } from '../../src/shared/art-styles.js';
import { DRAGON_HAIRSTYLES, DRAGON_OUTFITS } from '../../src/shared/dragon-gear.js';
import { MARO_OUTFITS } from '../../src/shared/maro-outfits.js';
import { KANNA_OUTFITS } from '../../src/shared/kanna-outfits.js';
import { t } from '../../src/shared/i18n.js';

// 从 smoke 子目录回到包含 Electron 入口的项目根目录。
const root = path.resolve(import.meta.dirname, '../..');
await fs.access(path.join(root, 'src/main/main.js'));
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const captures = process.env.DRAGONGIRL_ART_CAPTURE;
const writePreviews = process.argv.includes('--write-previews');
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-wardrobe-'));
const home = path.join(tmp, 'home'), data = path.join(tmp, 'data');
const outfits = { dragon: DRAGON_OUTFITS, maro: MARO_OUTFITS, kanna: KANNA_OUTFITS, kokkoro: [null] };
const failures = [], portraits = new Set();
let app, dashboard, pet;

// 使用独立目录和正式的入口。两个窗口都在软件画布中取像素，避免显卡舍入误差。
async function boot() {
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
    DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: home };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = ['--disable-accelerated-2d-canvas'];
  if (!executablePath) args.push(root);
  await installRoleFixtures(env);
  app = await electron.launch({ ...(executablePath ? { executablePath } : {}), args, env });
  // 兼容握手之前已创建和稍后创建的窗口。
  async function findPage(name) {
    const matches = page => page.url().endsWith('/' + name + '.html');
    const page = app.windows().find(matches) ?? await app.waitForEvent('window', { predicate: matches, timeout: 20000 });
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', message => {
      if (['error', 'warning'].includes(message.type()) && /素材|立绘|画稿|解码/.test(message.text()))
        failures.push(message.text());
    });
    return page;
  }
  [dashboard, pet] = await Promise.all(['dashboard', 'character'].map(findPage));
  // 配置页只显示静态立绘，换衣或调色时不应读取桌宠专用动作。
  dashboard.on('request', request => {
    const url = request.url();
    if (/\/white-art\/[^/]+\/(?:[^/]+-(?:blink|clean)|prayer-hands|plate|bottle)\.webp$/.test(url))
      failures.push('配置页加载了桌宠动作 ' + url);
  });
  await pet.emulateMedia({ reducedMotion: 'no-preference' });
  await dashboard.getByRole('button', { name: '陪伴配置', exact: true }).click();
}

// 逐次触发真实按钮并等待保存完成。立绘有独立的异步解码阶段。
async function select(id, name) {
  await dashboard.locator('#dragon-gear-options:not([aria-busy])').waitFor({ state: 'attached' });
  const slot = dashboard.locator('.dragon-slot[data-slot="' + id + '"]');
  if (await slot.getAttribute('aria-expanded') !== 'true') await slot.evaluate(button => button.click());
  const option = dashboard.locator('#dragon-gear-options').getByRole('button', { name, exact: true });
  await option.evaluate(button => button.click());
  await dashboard.locator('#dragon-gear-options:not([aria-busy]) button[aria-pressed="true"]')
    .filter({ hasText: name }).waitFor({ state: 'attached' });
}

// 切换角色后使用其自己的衣柜，画风卡仍在左侧第二位。
async function chooseCharacter({ id, name }) {
  await dashboard.locator('#companion-chooser').getByRole('button', { name, exact: true }).click();
  await dashboard.locator('#dragon-config[data-character="' + id + '"] #dragon-equipment-left button:nth-child(2)[data-slot="white-art"]').waitFor();
  await dashboard.locator('#dragon-gear-options:not([aria-busy])').waitFor({ state: 'attached' });
}

// 同时核对逻辑角色、发型、服装、画风和原生画幅。麻吕真正显示的画面是动作画布。
async function waitForLook({ id, image }, style, hair, outfit) {
  const asset = 'dragon://app/' + (hair?.image ?? image);
  const tags = '[data-asset="' + asset + '"][data-art-style="' + style + '"]';
  const clothes = outfit ? '[data-outfit="' + outfit.id + '"]' : '';
  const preview = dashboard.locator('#dragon-config-portrait' + tags + clothes);
  const isMaro = id === 'maro';
  // 麻吕切回原版时旧画布仍带相同的服装编号。必须在同一时刻匹配新画风、待机和可见动作画布。
  const desktop = pet.locator(isMaro
    ? '#character[data-sprite-state="idle"]' + clothes + ':has(#portrait' + tags + ') .character-sprites:not([hidden])'
    : '#portrait' + tags + clothes);
  await Promise.all([preview.waitFor(), desktop.waitFor()]);
  return { preview, desktop };
}

// 从原生透明画布取完整摘要。原版麻吕的逐帧绘制会过滤极低透明度的噪点。
async function fingerprint(locator, { originalMaro, eyes, capture }) {
  return locator.evaluate(async (image, { originalMaro, eyes, capture }) => {
    const width = image.naturalWidth || image.width, height = image.naturalHeight || image.height;
    const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
    ctx.drawImage(image, 0, 0);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    if (originalMaro) {
      for (let p = 3; p < rgba.length; p += 4) if (rgba[p] <= 24) rgba.fill(0, p - 3, p + 1);
    }
    // 两个窗口独立计算，比较时只传递摘要，不传输全尺寸原画。
    async function sha(pixels) {
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', pixels))).join('.');
    }
    const result = { width, height, hash: await sha(rgba) };
    if (eyes) result.eyes = await sha(ctx.getImageData(350, 638, 610, 201).data);
    if (capture) {
      const thumb = document.createElement('canvas');
      thumb.width = 420;
      thumb.height = Math.round(420 * height / width);
      const brush = thumb.getContext('2d');
      brush.imageSmoothingQuality = 'high';
      brush.drawImage(image, 0, 0, thumb.width, thumb.height);
      result.png = thumb.toDataURL('image/png').split(',')[1];
    }
    return result;
  }, { originalMaro, eyes, capture });
}

// 只在显式指定 --write-previews 时从已验收的画布生成图集。每格为界面显示尺寸的三倍。
async function exportSamples(preview, sheet, style) {
  const webp = await preview.evaluate((image, { sheet, index, count }) => {
    const sheets = window.__artSheets ??= new Map();
    const w = 180, h = 162;
    if (!sheets.has(sheet)) {
      const canvas = document.createElement('canvas');
      canvas.width = w * count;
      canvas.height = h;
      sheets.set(sheet, canvas);
    }
    const canvas = sheets.get(sheet);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    const scale = Math.min((w - 4) / image.width, (h - 4) / image.height);
    const width = image.width * scale, height = image.height * scale;
    ctx.drawImage(image, w * index + (w - width) / 2, (h - height) / 2, width, height);
    if (index !== count - 1) return null;
    sheets.delete(sheet);
    return canvas.toDataURL('image/webp', .94).split(',')[1];
  }, { sheet, index: ART_STYLES.indexOf(style), count: ART_STYLES.length });
  if (!webp) return;
  const target = path.join(root, sheet);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, Buffer.from(webp, 'base64'));
}

// 核对所有非默认穿搭的实际图集、裁切比例和顺序，防止换衣后小图仍显示白衣。
async function verifySamples(sheet) {
  await select('white-art', t('white-art.original'));
  const samples = await dashboard.locator('#dragon-gear-options button img').evaluateAll(async images =>
    Promise.all(images.map(async image => {
      await image.decode();
      const css = getComputedStyle(image);
      return [image.src, image.naturalWidth, image.naturalHeight, css.objectFit, css.objectPosition,
        image.clientWidth, image.clientHeight];
    })));
  assert.deepEqual(samples, ART_STYLES.map((_, index) => ['dragon://app/' + sheet, 180 * ART_STYLES.length, 162,
    'cover', 100 * index / (ART_STYLES.length - 1) + '% 50%', 60, 54]));
}

// 每个组合都要实际显示，确保换装没有静默退回白衣、原版或上一套素材。
async function verifyLook(actor, style, hair, outfit) {
  const label = [actor.id, style, hair?.id ?? 'fixed', outfit?.id ?? 'original'].join('_');
  const { preview, desktop } = await waitForLook(actor, style, hair, outfit);
  const options = { originalMaro: actor.id === 'maro' && style === 'original' };
  const [{ png, eyes, ...config }, rendered] = await Promise.all([
    fingerprint(preview, { ...options, eyes: hair && style !== 'original', capture: Boolean(captures) }),
    fingerprint(desktop, options),
  ]);
  assert.deepEqual(config, rendered, label + ' 配置页与桌宠像素不同');
  assert.ok(!portraits.has(config.hash), label + ' 重复使用了其他穿搭的画面');
  portraits.add(config.hash);
  const sheet = artPreviewSheet(actor.id, hair, outfit);
  if (sheet && writePreviews) await exportSamples(preview, sheet, style);
  else if (sheet && style === 'original') await verifySamples(sheet);
  if (captures) await fs.writeFile(path.join(captures, label + '.png'), Buffer.from(png, 'base64'));
  return eyes;
}

// 羊毛毡和珐琅的暖色区域较大，旧的颜色遮罩可能把整只眼睛盖住。
// 在独立容器内用当前穿搭的真实像素驱动视线，两只眼睛都必须有明显变化。
async function verifyMaroGaze(style) {
  const changed = await pet.evaluate(async () => {
    const { createMaroEyes } = await import('dragon://app/src/renderer/maro-eyes.js');
    const model = await window.dragonGirl.bootstrap();
    model.appearance.settings = { eyeTracking: true, blinkEnabled: false };
    const tracker = createMaroEyes(document.createElement('div'), () => false);
    try {
      tracker.configure(document.querySelector('#portrait'), model, { scaleX: 1, scaleY: 1, angle: 0 }, false);
      tracker.current = { x: -1, y: 0 };
      tracker.paint();
      const left = tracker.patches.map(({ output }) => output.data.slice());
      tracker.current = { x: 1, y: 0 };
      tracker.paint();
      return tracker.patches.map(({ output }, i) =>
        output.data.reduce((count, value, j) => count + Number(Math.abs(value - left[i][j]) >= 3), 0));
    } finally {
      tracker.reset();
    }
  });
  assert.ok(changed.length === 2 && changed.every(count => count > 100), style + ' 左右眼变化量 ' + changed);
}

// 每种画风内循环切换衣服，验证切换前后发型和眼区保持不变。
async function wardrobe(actor) {
  const start = portraits.size;
  await chooseCharacter(actor);
  for (const style of ART_STYLES) {
    await select('white-art', t('white-art.' + style));
    for (const hair of actor.id === 'dragon' ? DRAGON_HAIRSTYLES : [null]) {
      if (hair) await select('hair', hair.name);
      let eyeReference;
      for (const outfit of outfits[actor.id]) {
        if (outfit) await select('clothes', outfit.name);
        const eyes = await verifyLook(actor, style, hair, outfit);
        eyeReference ??= eyes;
        assert.equal(eyes, eyeReference, [style, hair?.id, outfit?.id].join(' ') + ' 衣帽侵入眼区');
      }
    }
    if (actor.id === 'maro' && style !== 'original') await verifyMaroGaze(style);
    console.log(actor.name, t('white-art.' + style), portraits.size - start);
  }
}

// 隔离目录中只改变动画开关，不经过其他页面的旧设置草稿。
async function actionsEnabled(enabled) {
  await app.evaluate(async (_, active) => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    await monitor.saveSettings(current => ({ ...current, motion: active, blinkEnabled: active,
      expressionsEnabled: active, eyeTracking: active }), { refreshUsage: false });
    await dashboard.updatePets();
  }, enabled);
}

// 使用和菜单相同的预览入口。不同角色的动作画布不同，等画面实际提交后检查。
async function previewAction(id, name) {
  await app.evaluate((_, name) => globalThis.__dragonGirlTest.showExpression(name, { preview: true }), name);
  const field = id === 'maro' ? 'sprite-state' : id === 'dragon' ? 'expression' : id + '-frame';
  await pet.locator('#character[data-' + field + '="' + name + '"]').waitFor();
}

// 预览完成、失败与角色专属动作。换回待机时必须恢复同一套衣服、原生像素和材质。
async function verifyActions(actor, style, hair, outfit) {
  const { id } = actor;
  const { desktop, preview } = await waitForLook(actor, style, hair, outfit);
  const before = await fingerprint(desktop, {});
  // 动作前再核对配置页，避免把刚换下的画布当作后续动作恢复的基准。
  if (id === 'maro') assert.deepEqual(before, await fingerprint(preview, { originalMaro: style === 'original' }),
    actor.name + ' ' + style + ' 动作前画布与当前配置不符');
  await actionsEnabled(true);
  const eyeClass = id === 'dragon' ? '.eye-layer' : '.' + id + '-eye-layer';
  await pet.locator(eyeClass).nth(1).waitFor({ state: 'attached' });
  if (id === 'dragon') {
    await previewAction(id, 'prayer');
    await pet.locator('#prayer-portrait[data-composite]').waitFor();
    assert.match(await pet.locator('#prayer-hands img').getAttribute('src'), new RegExp('/' + style + '/prayer-hands.webp$'));
    // 动态眼神直接取样当前发型，蛋包饭另外依赖同一材质的道具。
    for (const name of ['heart', 'white-eyes', 'spiral-eyes', 'omurice']) {
      await previewAction(id, name);
      await pet.locator('#dragon-expression').waitFor();
    }
  }
  // 麻吕原位切换动作，另两名角色使用贴片，因此分别截取当前眼脸像素。
  const faces = new Set();
  for (const name of ['happy', 'sad']) {
    await previewAction(id, name);
    if (id !== 'dragon') {
      const layer = pet.locator(id === 'maro' ? '.character-sprites' : '.portrait-face');
      const { hash } = await fingerprint(layer, {});
      assert.notEqual(hash, before.hash);
      faces.add(hash);
    }
  }
  if (id !== 'dragon') assert.equal(faces.size, 2);
  if (id === 'maro') {
    await previewAction(id, 'hair');
    await pet.waitForFunction(() => Number(document.getElementById('character').dataset.spriteFrame) >= 7);
    assert.notEqual((await fingerprint(pet.locator('.character-sprites'), {})).hash, before.hash);
  }
  await actionsEnabled(false);
  const restored = await waitForLook(actor, style, hair, outfit);
  await pet.locator('.portrait-face:not([hidden]), #dragon-expression:not([hidden]), #prayer-portrait:not([hidden])')
    .first().waitFor({ state: 'hidden' });
  assert.deepEqual(await fingerprint(restored.desktop, {}), before, actor.name + ' 退出动作时未恢复穿搭');
}

// 原版白衣和节日服饰使用不同的眼神绘制方式，预览中换装也应保持同一个动作。
async function verifyMidActionOutfit(actor, hair) {
  const [white, seasonal] = DRAGON_OUTFITS;
  await select('white-art', t('white-art.original'));
  await select('clothes', white.name);
  await waitForLook(actor, 'original', hair, white);
  await actionsEnabled(true);
  await previewAction('dragon', 'heart');
  const face = pet.locator('#dragon-expression');
  await face.waitFor();
  const before = await fingerprint(face, {});
  await select('clothes', seasonal.name);
  await waitForLook(actor, 'original', hair, seasonal);
  assert.equal(await pet.locator('#character').getAttribute('data-expression'), 'heart');
  assert.notEqual((await fingerprint(face, {})).hash, before.hash);
  await actionsEnabled(false);
  await face.waitFor({ state: 'hidden' });
}

try {
  await fs.mkdir(path.join(home, '.codex'), { recursive: true });
  await fs.mkdir(data);
  if (captures) await fs.mkdir(captures, { recursive: true });
  // 先关闭随机动作，确保对照图均取自待机状态。
  const settingsFile = path.join(data, 'settings.json');
  await fs.writeFile(settingsFile, JSON.stringify({ locale: 'zh-CN', mode: 'desktop', soundEnabled: false,
    motion: false, blinkEnabled: false, eyeTracking: false, expressionsEnabled: true }));
  await boot();
  // 原版麻吕待机换衣只需要常用衣料，首次捋发前不应读取其余 28 张。
  const grooming = new Set();
  pet.on('request', request => {
    if (/\/maro\/outfits\/[^/]+\/frame-\d+\.webp$/.test(request.url())) grooming.add(request.url());
  });
  const saved = {};
  for (const [index, actor] of CHARACTERS.entries()) {
    await wardrobe(actor);
    const style = ART_STYLES[index + 1];
    await select('white-art', t('white-art.' + style));
    saved[ART_STYLE_KEYS[actor.id]] = style;
  }
  const count = ART_STYLES.length * (DRAGON_HAIRSTYLES.length * DRAGON_OUTFITS.length
    + MARO_OUTFITS.length + KANNA_OUTFITS.length + 1);
  assert.equal(portraits.size, count);
  assert.equal(grooming.size, 0, '待机换衣提前加载了捋发帧');
  const settings = JSON.parse(await fs.readFile(settingsFile, 'utf8'));
  for (const [key, value] of Object.entries(saved)) assert.equal(settings[key], value, key);

  // 重启后逐一切回，核对四个不同的选择和各自的最后一套衣服。
  await app.close();
  await boot();
  for (const actor of CHARACTERS) {
    await chooseCharacter(actor);
    const style = saved[ART_STYLE_KEYS[actor.id]];
    const hair = actor.id === 'dragon' ? DRAGON_HAIRSTYLES.at(-1) : null;
    await waitForLook(actor, style, hair, outfits[actor.id].at(-1));
    assert.equal(await dashboard.locator('[data-slot="white-art"]').getAttribute('title'), t('white-art.' + style));
    // 重启后的选择先验收，再轮换剩余画风，覆盖不同材质的眼睑和动作。原版麻吕另验收按需加载。
    const styles = new Set([style, ...ART_STYLES.slice(1)]);
    if (actor.id === 'maro') styles.add('original');
    for (const selected of styles) {
      if (selected !== style) await select('white-art', t('white-art.' + selected));
      await verifyActions(actor, selected, hair, outfits[actor.id].at(-1));
    }
    if (actor.id === 'dragon') await verifyMidActionOutfit(actor, hair);
  }
  assert.deepEqual(failures, []);
  console.log('四角色画风验收通过，共 ' + count + ' 个独立画面，配置页与桌宠一致，重启保留各自选择。');
} finally {
  await app?.close();
  await fs.rm(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 160 });
}
