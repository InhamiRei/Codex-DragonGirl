import '../require-test-desktop.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { prayerText } from '../../src/shared/dialogue.js';
import { verifyOmuriceRender } from './omurice-frames.mjs';
import { verifyFemmeCollar } from './femme-frames.mjs';
import { EYE_ARTWORK } from '../../src/shared/gaze.js';
import { normalizeSettings } from '../../src/core/settings.js';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-menu-'));
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const errors = [];
let application, page;
const menuProbe = path.join(temporary, 'menu-probe');

// 默认只取原生菜单。检查角色时显式传入该进程的窗口编号。
function nativeWindows(...ids) {
  const result = spawnSync(menuProbe, [String(application.process().pid), ...ids], { encoding: 'utf8', timeout: 5000 });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

// 用系统菜单窗口的真实尺寸验收完整展开，不能只凭 JavaScript 中存在菜单对象判断成功。
function nativeMenus() {
  return nativeWindows();
}

// AppKit 收起、再次显示和移动透明窗都是异步的，等待系统窗口列表与 Electron 的目标状态一致。
async function waitForNativeCharacter(visible) {
  if (process.platform !== 'darwin') return;
  const { id, bounds } = await application.evaluate(() => {
    const win = globalThis.__dragonGirlTest.windows.get('character');
    return { id: win.getMediaSourceId().split(':')[1], bounds: win.getBounds() };
  });
  assert.match(id, /^[1-9]\d*$/);
  await until(() => {
    const [window] = nativeWindows(id);
    if (!visible) return !window;
    return window && window.alpha >= 0.9 &&
      ['x', 'y', 'width', 'height'].every(key => Math.abs(window[key] - bounds[key]) <= 1);
  }, visible ? '系统尚未在目标位置显示角色' : '系统尚未收起角色');
}

// 依据正式 IPC、窗口与绘制状态等待，未打开的菜单或未播放的动画不能误判为已经恢复。
async function until(check, message, timeout = 12000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
  throw new Error(message);
}

// 同时观察实际窗口和屏幕上的角色位置，菜单展开不能移动角色或改写持久化状态。
async function snapshot() {
  return application.evaluate(() => {
    const c = globalThis.__dragonGirlTest;
    const bounds = c.windows.get('character').getBounds();
    const model = c.characterModel();
    return { menuOpen: !!c.contextMenu, interactive: c.interactive.get('character'), visible: c.visible,
      bounds, area: c.display.workArea, screen: c.display.bounds, state: c.state, character: c.character,
      position: { x: bounds.x + model.rect.x, y: bounds.y + model.rect.y },
      labels: c.contextMenu?.items.map((item) => item.label),
      actions: c.contextMenu?.items.find((item) => item.label === '动作')?.submenu.items.map((item) => item.label),
      expressions: c.contextMenu?.items.find((item) => item.label === '表情')?.submenu.items.map((item) => item.label) };
  });
}

// 从真实脸颊发出右键事件，覆盖渲染器、预加载和所属角色的主进程入口。
async function openMenu() {
  // 等待原生菜单关闭、窗口坐标同步和翻转结束，防止点在角色暂时穿透的中间帧。
  if (process.platform === 'darwin') await until(() => nativeMenus().length === 0, '上一轮原生菜单尚未关闭');
  const bounds = await application.evaluate(() => globalThis.__dragonGirlTest.windows.get('character').getContentBounds());
  await until(() => page.evaluate((bounds) => innerWidth === bounds.width && innerHeight === bounds.height
    && Math.abs(screenX - bounds.x) <= 1 && Math.abs(screenY - bounds.y) <= 1
    && document.getElementById('character').dataset.flipping === 'false', bounds), '网页尚未同步人物窗口坐标或完成翻转');
  const point = await page.evaluate(async () => {
    const { rect } = await window.dragonGirl.bootstrap();
    return { x: rect.x + rect.width * 0.48, y: rect.y + rect.height * 0.72 };
  });
  // Playwright 点击只移动页面内的指针。把同一个坐标送给 macOS 的命中轮询，避免系统指针仍在别处时窗口保持穿透。
  if (process.platform === 'darwin') {
    await application.evaluate(({ screen }, position) => {
      globalThis.__menuCursor = screen.getCursorScreenPoint;
      screen.getCursorScreenPoint = () => position;
      globalThis.__dragonGirlTest.pollCursor(true);
    }, { x: Math.round(bounds.x + point.x), y: Math.round(bounds.y + point.y) });
  }
  try {
    if (process.platform === 'darwin') {
      await page.mouse.move(point.x, point.y);
      await until(async () => (await snapshot()).interactive, '右击前脸颊没有恢复原生鼠标输入');
    }
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await until(async () => (await snapshot()).menuOpen, '右键没有打开原生菜单');
  } finally {
    // 菜单出现后立即恢复真实轮询，让关闭后的穿透、焦点和位置断言仍覆盖系统行为。
    if (process.platform === 'darwin') await application.evaluate(({ screen }) => {
      screen.getCursorScreenPoint = globalThis.__menuCursor;
      delete globalThis.__menuCursor;
    });
  }
}

// 菜单交给系统避让屏幕边缘，直接验证真正菜单窗口的完整尺寸与屏幕边界。
async function verifyNativeMenu(reference) {
  if (process.platform !== 'darwin') return;
  const area = reference.screen;
  let menus;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      let dismissed;
      await until(async () => {
        dismissed = !(await snapshot()).menuOpen;
        if (dismissed) return true;
        menus = nativeMenus();
        return menus.some((menu) => menu.alpha >= 0.9 && menu.height > reference.bounds.height + 24
          && menu.x >= area.x - 8 && menu.y >= area.y - 8
          && menu.x + menu.width <= area.x + area.width + 8
          && menu.y + menu.height <= area.y + area.height + 8);
      }, '原生菜单没有完整展开在屏幕内');
      if (!dismissed) return;
      // 焦点切换可能关闭系统菜单，只在确实关闭后重新打开一次采样。
      if (attempt < 2) await openMenu();
    }
    throw new Error('采样完成前系统连续关闭了原生菜单');
  } catch (error) { throw new Error(`${error.message}\n${JSON.stringify({ reference, menus, current: await snapshot() })}`); }
}

// 在原画分辨率验收贴图，锁住左眼角、左右刘海、侧发和嘴部的透明像素。
async function verifyDragonEyeAtlas() {
  const regions = [[390, 614, 36, 30], [376, 706, 13, 40], [586, 617, 45, 113],
    [687, 620, 47, 122], [957, 751, 46, 87], [600, 847, 131, 106]];
  const result = await page.evaluate(async ({ artwork, regions }) => {
    const atlas = new Image();
    atlas.src = 'dragon://app/assets/characters/codex-dragon-girl-expressions.png';
    await atlas.decode();
    const [left, right] = artwork.eyes;
    const canvas = new OffscreenCanvas(artwork.width, artwork.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const clear = [];
    // 按正式切片坐标还原三种眼神，保护区内每一个像素的透明度都必须是零。
    for (let row = 0; row < 3; row += 1) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      const top = row * right.height;
      context.drawImage(atlas, 0, top, left.width, left.height, left.x, left.y, left.width, left.height);
      context.drawImage(atlas, left.width, top, right.width, right.height, right.x, right.y, right.width, right.height);
      clear.push(regions.every((region) => context.getImageData(...region).data
        .every((channel, index) => index % 4 !== 3 || channel === 0)));
    }
    return { height: atlas.naturalHeight, clear };
  }, { artwork: EYE_ARTWORK, regions });
  assert.equal(result.height, EYE_ARTWORK.eyes[1].height * 3, '贴图应当只有三种眼神');
  assert.deepEqual(result.clear, [true, true, true], '表情贴图覆盖了发丝、脸线或嘴部的原画像素');
}

// 「呆住」用独立画布逐像素比对，其他动态眼神用多帧验证眼纹确实在变化。
async function verifyDragonEyeRender(name) {
  if (name !== 'white-eyes') {
    // 越过淡入再对比，避免静止贴图只靠透明度变化通过验证。
    await page.waitForTimeout(300);
    if (name === 'heart') {
      const iris = await page.locator('#dragon-expression').evaluate((canvas, artwork) => {
        const context = new OffscreenCanvas(canvas.width, canvas.height).getContext('2d', { willReadFrequently: true });
        context.drawImage(canvas, 0, 0);
        // 取两边粉心外侧的虹膜，避开跳动的心形、眼线和高光。
        return [[430, 735], [902, 768]].map(([x, y]) => [...context.getImageData(
          Math.floor(x * canvas.width / artwork.width), Math.floor(y * canvas.height / artwork.height), 1, 1).data]);
      }, EYE_ARTWORK);
      assert.ok(iris.every(([r, g, b]) => r > 100 && b > r + 20 && r > g + 10),
        '爱心眼没有保留默认的紫色虹膜：' + JSON.stringify(iris));
    }
    const frame = () => page.locator('#dragon-expression').evaluate((canvas) => {
      const x = Math.round(canvas.width * .27);
      const y = Math.round(canvas.height * .55);
      const width = Math.round(canvas.width * .43);
      const pixels = canvas.getContext('2d').getImageData(x, y, width, Math.round(canvas.height * .17)).data;
      return Array.from(pixels.filter((_, index) => index % 16 < 3));
    });
    const first = await frame();
    await until(async () => (await frame()).some((value, index) => Math.abs(value - first[index]) > 18),
      `${name}停在同一帧`, 1700);
    return;
  }
  await until(() => page.evaluate(async ({ artwork, row }) => {
    const actual = document.getElementById('dragon-expression');
    if (actual.hidden) return false;
    const composite = new OffscreenCanvas(artwork.width, artwork.height);
    const context = composite.getContext('2d');
    const image = document.getElementById('portrait');
    context.drawImage(image, 0, 0);
    if (image.whiteBlinkShape && image.whiteBlinkClean) {
      // 用当前发型的素材生成原尺寸参照，不再用通用图集覆盖白衣眼眶。
      const { WhiteExpressionEyes } = await import('./white-expression-eyes.js');
      const layer = new OffscreenCanvas(artwork.width, artwork.height);
      new WhiteExpressionEyes(image).draw(layer.getContext('2d'), 'white-eyes', 1, 0, actual.clientWidth);
      context.drawImage(layer, 0, 0);
      // 独立验证两只白眼内部均无残留虹膜，避免相同绘制错误同时出现在参照和实际画面。
      const ctx = actual.getContext('2d');
      for (const [x, y] of [[465, 735], [509, 735], [811, 752], [855, 752]]) {
        const [r, g, b] = ctx.getImageData(Math.floor(x * actual.width / artwork.width),
          Math.floor(y * actual.height / artwork.height), 1, 1).data;
        if (Math.min(r, g, b) < 220 || Math.max(r, g, b) - Math.min(r, g, b) > 18) return false;
      }
    } else {
      const atlas = new Image();
      atlas.src = 'dragon://app/assets/characters/codex-dragon-girl-expressions.png';
      await atlas.decode();
      const [left, right] = artwork.eyes;
      const top = row * right.height;
      context.drawImage(atlas, 0, top, left.width, left.height, left.x, left.y, left.width, left.height);
      context.drawImage(atlas, left.width, top, right.width, right.height, right.x, right.y, right.width, right.height);
    }
    const { width, height } = actual;
    const expected = new OffscreenCanvas(width, height).getContext('2d');
    expected.imageSmoothingQuality = 'high';
    expected.drawImage(composite, 0, 0, width, height);
    // 只读眼区和发际线，透明外轮廓的预乘色值可能有一档舍入差异。
    const x = Math.floor(340 * width / artwork.width), y = Math.floor(615 * height / artwork.height);
    const region = [x, y, Math.ceil(670 * width / artwork.width), Math.ceil(245 * height / artwork.height)];
    const pixels = expected.getImageData(...region).data;
    const rendered = actual.getContext('2d').getImageData(...region).data;
    return pixels.every((value, index) => value === rendered[index]);
  }, { artwork: EYE_ARTWORK, row: 1 }), '小尺寸表情与原生合成后的缩放画面不一致', 1500);
}

// 仅独立桌面执行。检验同一位 60% 龙娘切换装扮后的原生菜单、托盘与轻戳事件。
async function verifyFemmeMenu() {
  const ordinary = await snapshot();
  const settings = normalizeSettings({ characterId:'dragon', dragonCosplayId:'femme-soule', motion:true,
    soundEnabled:false, eyeTracking:false, blinkEnabled:false, statusCompact:false, statusSummon:false,
    idleActionCycle:false, statusSweat:false });
  const attached = await application.evaluate((_,settings) => {
    const c = globalThis.__dragonGirlTest;
    // 捕获真实托盘收到的菜单。套装不改变立绘地址，不能靠强制清空菜单缓存刷新。
    const attach = c.tray.setContextMenu;
    let tray;
    c.tray.setContextMenu = menu => {
      tray = menu;
      return attach.call(c.tray,menu);
    };
    try {
      c.setAppearance({...c.appearance,settings});
      c.updateMenu();
    } finally {
      c.tray.setContextMenu = attach;
    }
    globalThis.__menuGeometryCalls = [];
    const faces = tray.items.find(item=>item.label === '表情').submenu.items;
    const actions = tray.items.find(item=>item.label === '动作').submenu.items;
    const dances = actions.find(item=>item.label === '酒馆舞步').submenu.items;
    // 留下托盘的真实手动入口，稍后确认关闭自动触发也能试演。
    globalThis.__tryFemmeDance = () => dances[2].click();
    return { faces:faces.map(item=>item.label), dances:dances.map(item=>item.label) };
  },settings);
  assert.equal(attached.faces[0],'微醺歪头');
  assert.deepEqual(attached.dances,['点头弹耳','单拳打拍','左右甩耳']);
  await page.locator('#portrait[data-outfit=femme-soule]').waitFor();
  const current = await snapshot();
  assert.deepEqual(current.position,ordinary.position);
  assert.deepEqual(current.bounds,ordinary.bounds);
  assert.equal(current.state.scale,.6);
  assert.deepEqual([current.character.width,current.character.height],[156,139]);
  await openMenu();
  const menu = await snapshot();
  assert.deepEqual(menu.expressions,attached.faces);
  assert.ok(['合掌许愿','笑眼握拳','垂耳冒汗','酒馆舞步'].every(name=>menu.actions.includes(name)));
  await verifyNativeMenu(menu);
  const contextDances = await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest, menu = c.contextMenu;
    const actions = menu.items.find(it=>it.label==='动作').submenu;
    const dances = actions.items.find(it=>it.label==='酒馆舞步').submenu.items;
    const tasks = actions.items.find(it=>it.label==='任务状态').submenu;
    tasks.items.find(it=>it.label==='双手摇壶').click();
    menu.closePopup(c.windows.get('character'));
    return dances.map(item=>item.label);
  });
  assert.deepEqual(contextDances,attached.dances);
  await until(async () => !(await snapshot()).menuOpen,'专属动作菜单没有关闭');
  if (process.platform === 'darwin') await until(() => nativeMenus().length === 0,'专属菜单仍在屏幕上');
  await page.locator('#character[data-femme-action=command] #femme-action').waitFor();
  const point = await page.evaluate(async () => {
    const {rect} = await window.dragonGirl.bootstrap();
    return { x:rect.x+rect.width*.5,y:rect.y+rect.height*.69 };
  });
  // 与原生右键用例一样，让轮询坐标与该隔离页面的指针保持一致。
  await application.evaluate(({screen},point) => {
    const c = globalThis.__dragonGirlTest, bounds = c.windows.get('character').getContentBounds();
    globalThis.__menuCursor = screen.getCursorScreenPoint;
    screen.getCursorScreenPoint = () => ({ x:Math.round(bounds.x+point.x),y:Math.round(bounds.y+point.y) });
    c.pollCursor(true);
  },point);
  try {
    await page.mouse.move(point.x,point.y);
    await until(async () => (await snapshot()).interactive,'切换装扮后无法点到脸颊');
    await page.mouse.down();
    assert.equal(await page.locator('#character').getAttribute('data-femme-action'),'command');
    await page.mouse.up();
    await page.locator('#character[data-femme-action=command][data-femme-tap]').waitFor();
    assert.equal(await page.locator('#character').getAttribute('data-expression'),null);
    await page.locator('#character[data-femme-action=command]:not([data-femme-tap])').waitFor();
  } finally {
    await application.evaluate(({screen}) => {
      screen.getCursorScreenPoint=globalThis.__menuCursor;
      delete globalThis.__menuCursor;
    });
  }
  // 不打开自动开关也能播放托盘里的左右甩耳，且不改变原生窗口或坐标。
  await application.evaluate(() => {
    globalThis.__tryFemmeDance();
    delete globalThis.__tryFemmeDance;
  });
  await page.locator('#character[data-femme-action=reel] #femme-action').waitFor();
  const restored = await snapshot();
  assert.deepEqual(restored.position,ordinary.position);
  assert.deepEqual(restored.bounds,ordinary.bounds);
  assert.deepEqual(await application.evaluate(()=>globalThis.__menuGeometryCalls),[]);
  console.log('专属菜单、托盘、轻戳保留摇壶、原生 60% 坐标通过',restored.position);
  await verifyFemmeCollar(page);
}

try {
  if (process.platform === 'darwin') {
    const result = spawnSync('/usr/bin/xcrun', ['swiftc', '-module-cache-path', path.join(os.tmpdir(), 'dragongirl-swift-cache'), path.join(root, 'tests/fixtures/MenuProbe.swift'), '-o', menuProbe], {
      // 托管机的菜单探针沿用已选定的 Xcode。
      encoding: 'utf8', timeout: 30000, env: { ...process.env, DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Library/Developer/CommandLineTools' },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
  }
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_DATA_DIR: temporary };
  // 原生菜单及祷文断言使用中文。
  await fs.writeFile(path.join(temporary, 'settings.json'), JSON.stringify({ locale: 'zh-CN' }));
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.DRAGONGIRL_MONITOR_TEST;
  application = await electron.launch({ ...(executablePath ? { executablePath } : {}), args: executablePath ? [] : [root], env });
  await until(() => application.evaluate(() => globalThis.__dragonGirlTest?.started === true), '角色未完成启动');
  page = application.windows().find((page) => page.url().endsWith('/character.html'));
  page.on('pageerror', (error) => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await application.evaluate(({ screen }) => {
    const c = globalThis.__dragonGirlTest;
    // 固定本用例的工作区，菜单定位断言不混入系统菜单栏或程序坞的尺寸变动。
    screen.removeListener('display-metrics-changed', c.onDisplayChanged);
    // 保留真实一级菜单长度，使用空委托避免测试打开管理页或触发账户查询。
    c.delegate = { openDashboard: () => {}, refresh: () => {}, selectCharacter: async () => {} };
    c.setAppearance({ settings: { motion: false, eyeTracking: false, blinkEnabled: false, soundEnabled: false, expressionsEnabled: true } });
    c.character.x = c.display.workArea.x + 300;
    c.character.y = c.display.workArea.y + c.display.workArea.height - c.character.height - 20;
    // 通过缩放入口记录测试位置的锚点，工作区刷新时也使用这次摆放。
    c.setScale(0.6);
  });
  await verifyDragonEyeAtlas();
  const before = await snapshot();
  // 新建角色默认启用贴边吸附和点击气泡。
  assert.equal(before.state.snapEnabled, true);
  assert.equal(before.state.speechEnabled, true);
  await application.evaluate(() => {
    const window = globalThis.__dragonGirlTest.windows.get('character');
    globalThis.__menuGeometryCalls = [];
    // 菜单开关不能靠人物窗口的临时移动、缩放或隐藏完成。
    for (const name of ['setBounds', 'setPosition', 'setSize', 'hide']) {
      const original = window[name].bind(window);
      window[name] = (...args) => { globalThis.__menuGeometryCalls.push(name); return original(...args); };
    }
  });
  // 通过同一个原生动作菜单逐个播放，验证素材显示和自动恢复。
  const newEyes = [['爱心', 'heart'], ['呆住', 'white-eyes'], ['晕晕', 'spiral-eyes'], ['蛋包饭', 'omurice']];
  const expressions = [['发光', 'happy'], ['哭泣', 'sad'], ['祈祷', 'prayer'], ...newEyes];
  for (const [label, name] of expressions) {
    // 酱瓶轨迹只存在于动态模式。其余表情保留静态姿态基准，避免移动影响取样。
    if (name === 'omurice') await application.evaluate(() => {
      const c = globalThis.__dragonGirlTest;
      c.setAppearance({ ...c.appearance, settings: { ...c.appearance.settings, motion:true } });
    });
    await openMenu();
    const opened = await snapshot();
    // 右键菜单不再提供容易误触的持久化开关。
    assert.ok(!opened.labels.includes('靠近屏幕边缘时吸附'));
    assert.ok(!opened.labels.includes('点击时显示气泡'));
    assert.deepEqual(opened.expressions, expressions.filter(([,id]) => !['prayer','omurice'].includes(id)).map(([label]) => label));
    assert.deepEqual(opened.actions,['蛋包饭','魔法书','打瞌睡','祈祷','降智','托腮思考','敲键盘','举起信封','举手庆祝']);
    assert.deepEqual(opened.position, before.position, '菜单展开移动了屏幕上的角色');
    assert.deepEqual(opened.state, before.state, '菜单展开改写了偏好');
    assert.deepEqual(opened.bounds, before.bounds, '右键菜单改变了人物原生窗口，可能先显示一帧旧坐标');
    await verifyNativeMenu(opened);

    // 仅菜单最后一个动作按帧验证。菜单仍由操作系统弹出，后续文字播放和交互恢复真实时间。
    if (name === 'omurice') {
      const now = Date.now();
      await page.clock.install({ time: now });
      await page.clock.pauseAt(now + 2000);
    }
    // 在同一次主进程检查中观察展开状态和输入保护，避免菜单已被系统关闭后才读取输入。
    const expanded = await application.evaluate((_, label) => {
      const c = globalThis.__dragonGirlTest, menu = c.contextMenu;
      if (!menu) return null;
      c.setInteractive('character', false);
      c.pollCursor(true);
      c.followFrame({ ...c.display.workArea, x: c.display.workArea.x + 40 });
      c.setAppearance({ ...c.appearance, status: 'working' });
      const state = { interactive: c.interactive.get('character'), character: { ...c.character } };
      // 执行原生菜单自己的回调，继续验证关闭后的恢复和动画通道。
      menu.items.find((item) => item.label === (['蛋包饭','祈祷'].includes(label) ? '动作' : '表情')).submenu.items.find((item) => item.label === label).click();
      menu.closePopup(c.windows.get('character'));
      return state;
    }, label);
    assert.ok(expanded, '原生菜单在检查输入保护之前已关闭');
    assert.equal(expanded.interactive, true, '子菜单悬停期间窗口重新穿透');
    assert.deepEqual(expanded.character, before.character, '跟随更新移动了菜单所属角色');
    await until(async () => !(await snapshot()).menuOpen, '选择表情后菜单没有释放');
    // 蛋包饭开头的挤酱动作很短。先读取画布，再启动耗时的系统菜单探针，避免漏掉首段动画。
    if (process.platform === 'darwin' && name !== 'omurice') await until(() => nativeMenus().length === 0, '原生菜单关闭动画没有结束');
    assert.deepEqual((await snapshot()).bounds, before.bounds, '菜单关闭后没有恢复角色小窗口');
    await until(async () => {
      if (name === 'omurice') await page.clock.fastForward(25);
      return await page.locator('#character').getAttribute('data-expression') === name;
    }, `${label}没有播放`);
    if (newEyes.some(([, id]) => id === name)) {
      const face = page.locator('#dragon-expression');
      assert.equal(await face.isVisible(), true, `${label}没有显示合成画面`);
      assert.equal(await page.locator('.eye-layer:not([hidden])').count(), 0, `${label}仍叠加视线画布`);
      if (name === 'omurice') {
        try { await verifyOmuriceRender(page); }
        finally { await page.clock.resume(); }
        if (process.platform === 'darwin') await until(() => nativeMenus().length === 0, '原生菜单关闭动画没有结束');
      } else await verifyDragonEyeRender(name);
    }
    if (name === 'prayer') {
      // 白衣合成整张立绘，其余服装只叠加眼睑。两种模式都只显示一层脸。
      await page.locator('#prayer-portrait').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#prayer-hands').isVisible(), true);
      const prayer = await page.locator('#prayer-portrait').evaluate((canvas) => {
        const base = document.getElementById('portrait');
        const alpha = canvas.getContext('2d').getImageData(canvas.width * .5, canvas.height * .7, 1, 1).data[3];
        return { fitted: !!base.whiteBlink, opacity: getComputedStyle(base).opacity, alpha,
          width: canvas.width, displayWidth: Math.round(canvas.clientWidth * devicePixelRatio) };
      });
      assert.equal(prayer.opacity, prayer.fitted ? '0' : '1');
      assert.ok(prayer.fitted ? prayer.alpha >= 250 : prayer.alpha === 0, '合掌画布没有正确覆盖脸颊');
      if (prayer.fitted) assert.ok(Math.abs(prayer.width - prayer.displayWidth) <= 1, '合掌画布与显示分辨率不符');
      assert.equal(await page.locator('.eye-layer:not([hidden])').count(), 0, '祈祷期间仍在绘制眼区');
      await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
      await page.screenshot({ path: path.join(root, '.artifacts/prayer-menu.png'), omitBackground: true });
    }
    await until(() => page.locator('#character').getAttribute('data-expression').then((value) => value === null), `${label}没有自动恢复`);
    assert.equal(await page.locator('#portrait').isVisible(), true, `${label}结束后没有恢复原画`);
    await page.evaluate(() => window.dragonGirl.interactive(false));
    await until(async () => !(await snapshot()).interactive, '菜单关闭后透明区域没有恢复穿透');
  }
  assert.deepEqual(await application.evaluate(() => globalThis.__menuGeometryCalls), [], '菜单开关仍修改了人物原生窗口');

  // 从真实右键菜单触发祈祷；设为一秒收起，验证长祷文不受普通气泡计时干扰。
  const bubble = application.windows().find((window) => window.url().endsWith('/bubble.html'));
  bubble.on('pageerror', (error) => errors.push(error.message));
  await bubble.emulateMedia({ reducedMotion: 'no-preference' });
  const beforePrayerSettings = await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest;
    const settings = c.appearance.settings;
    c.setAppearance({ ...c.appearance, settings: { ...settings, motion: true, bubbleSeconds: 1 } });
    return settings;
  });
  await openMenu();
  // 从真实打字开始到最后一个字结束计时，排除跨进程调用及截图传输的等待时间。
  await bubble.evaluate(() => {
    const timing = window.prayerTiming = {};
    const observer = new MutationObserver(() => {
      if (document.body.dataset.typing) timing.start ??= performance.now();
      else if (timing.start !== undefined) {
        timing.duration = performance.now() - timing.start;
        observer.disconnect();
      }
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['data-typing'] });
  });
  await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest, menu = c.contextMenu;
    const index = menu.items.findIndex((item) => item.label === '切换角色');
    const item = menu.items[index + 1];
    if (index < 0 || item?.label !== '祈祷式编程' || !item.enabled) throw new Error('切换角色下方缺少可用的祈祷式编程');
    item.click();
    menu.closePopup(c.windows.get('character'));
  });
  const character = page.locator('#character');
  const message = bubble.locator('#message');
  await until(async () => {
    const partial = await message.textContent();
    return partial.length >= 4 && partial.length < prayerText().length && prayerText().startsWith(partial);
  }, '气泡没有从开头逐字打出祷文');
  // 实际采样两个同时渐显的字和遮罩中间状态，防止文字退回到逐字跳显。
  await until(() => message.evaluate((node) => {
    const reveals = node.getAnimations({ subtree: true }).filter((animation) => animation.animationName === 'prayer-letter-reveal');
    return reveals.length >= 2 && reveals.some((animation) => {
      const style = getComputedStyle(animation.effect.target);
      return style.maskImage !== 'none' && Number(style.opacity) > 0.1 && Number(style.opacity) < 0.8;
    });
  }), '祷文相邻字没有连续渐显');
  // 直接检查手部图层到位和闭眼显示，动作无需为验收维护独立标记。
  await until(() => character.evaluate((node) => node.dataset.expression === 'prayer'
    && !node.querySelector('#prayer-portrait').hidden
    && node.querySelector('#prayer-hands').style.getPropertyValue('--prayer-hands-offset') === '0%'), '龙娘没有抬手合掌');

  // 在实际渲染的光束上采样，核对动画向手心推进，而非仅检查图层出现。
  const energy = page.locator('.prayer-energy');
  assert.equal(await energy.isVisible(), true, '合掌时没有光效');
  const inward = await energy.evaluate((svg) => {
    const streams = Array.from(svg.querySelectorAll('.prayer-streams path'));
    const palm = svg.querySelector('.prayer-glow ellipse');
    const [stream] = streams;
    const [animation] = stream?.getAnimations() || [];
    if (!animation || svg.querySelector('.prayer-ring')) return false;
    const savedTime = animation.currentTime;
    animation.currentTime = 500;
    const nearStart = Number.parseFloat(getComputedStyle(stream).strokeDashoffset);
    animation.currentTime = 1800;
    const nearPalm = Number.parseFloat(getComputedStyle(stream).strokeDashoffset);
    animation.currentTime = savedTime;
    return nearPalm < nearStart - 35 && streams.every((stream) => {
      const end = stream.getPointAtLength(stream.getTotalLength());
      return Math.hypot(end.x - palm.cx.baseVal.value, end.y - palm.cy.baseVal.value) < 0.1;
    });
  });
  assert.ok(inward, '光束没有向合掌处汇聚');

  // 文本超过一屏时自动跟着末尾滚动；背景任务不会打断合掌，滚回上方也不会被拉回去。
  await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest;
    c.notify('complete', '测试：后台任务已完成');
    c.showExpression('happy');
  });
  await until(() => bubble.evaluate(() => {
    const pane = document.querySelector('#bubble-content');
    return pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop <= 2;
  }), '长祷文没有自动滚动到最新文字');
  assert.equal(await character.getAttribute('data-expression'), 'prayer', '祷文还没打完就结束了合掌');
  assert.equal(await page.locator('#prayer-portrait').isVisible(), true, '祈祷式编程没有显示合掌姿势');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlTest.windows.get('bubble').isVisible()), true);
  await page.screenshot({ path: path.join(root, '.artifacts/prayer-energy.png'), omitBackground: true });
  const beforeReview = await bubble.evaluate(() => {
    document.querySelector('#bubble-content').scrollTop = 0;
    return document.querySelector('#message').textContent.length;
  });
  await until(() => message.textContent().then((value) => value.length > beforeReview + 5), '回看上文时停止了打字');
  assert.equal(await bubble.locator('#bubble-content').evaluate((pane) => pane.scrollTop), 0, '打字改变了回看位置');
  await bubble.screenshot({ path: path.join(root, '.artifacts/prayer-typing.png'), omitBackground: true });

  // 让真实计时走到最后一个字；没有 Codex 宿主时仍完整打完并自动收势、关气泡。
  await until(() => message.textContent().then((value) => value === prayerText()), '祷文没有完整打完', 45000);
  await until(() => bubble.locator('body').getAttribute('data-typing').then((value) => value === null), '最后一个字渐显后没有结束打字');
  const prayerTypingMs = await bubble.evaluate(() => window.prayerTiming.duration);
  assert.ok(prayerTypingMs >= 19500 && prayerTypingMs <= 22000, `默认祷文播放耗时 ${prayerTypingMs} ms，超出二十秒的验收范围`);
  await until(() => character.getAttribute('data-expression').then((value) => value === null), '祷文打完后没有恢复原画');
  assert.equal(await energy.isVisible(), false, '收势后光效仍在播放');
  await until(() => application.evaluate(() => !globalThis.__dragonGirlTest.bubbleVisible), '祷文结束后没有自动收起气泡');

  // 再次点击从第一字开始；中途收起会取消计时，旧文字和动作不会残留。
  await application.evaluate(() => {
    globalThis.__dragonGirlTest.buildMenu().items.find((item) => item.label === '祈祷式编程').click();
  });
  await until(() => message.textContent().then((value) => value.length > 0 && value.length < 30 && prayerText().startsWith(value)), '再次祈祷没有从头打字');
  // 系统关闭动画时光束继续飞行，关闭应用内动画反馈才只保留静态光晕。
  await until(() => energy.isVisible(), '再次祈祷没有亮起光效');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await until(() => energy.evaluate((svg) => svg.getAnimations({ subtree: true })
    .some(animation => animation.animationName === 'prayer-inward' && animation.playState === 'running')), '系统关闭动画后祈祷光束没有继续飞行');
  await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest;
    c.setAppearance({ ...c.appearance, settings: { ...c.appearance.settings, motion: false } });
  });
  await until(async () => await energy.isVisible() && await energy.evaluate((svg) => svg.getAnimations({ subtree: true }).length === 0), '关闭动画反馈后光束仍在飞行');
  await bubble.locator('#bubble').click();
  await until(() => bubble.locator('body').getAttribute('data-typing').then((value) => value === null), '收起后仍在打字');
  await until(() => character.getAttribute('data-expression').then((value) => value === null), '收起后仍保持合掌');
  assert.equal(await energy.isVisible(), false, '收起气泡后仍有光效');
  assert.equal(await application.evaluate(() => Boolean(globalThis.__dragonGirlTest.prayerWave)), false, '手动取消触发了震荡波');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // 还原祈祷用例的设置，后续四角菜单保持原先固定姿势的测试条件。
  await application.evaluate((_, settings) => {
    const c = globalThis.__dragonGirlTest;
    c.setAppearance({ ...c.appearance, settings });
  }, beforePrayerSettings);

  // 用户主动选择大小时应正常调整原生窗口，不能因移除菜单扩窗而只放大网页中的图片。
  await openMenu();
  await verifyNativeMenu(await snapshot());
  await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest, menu = c.contextMenu;
    menu.items.find((item) => item.label === '大小').submenu.items.find((item) => item.label === '标准 · 100%').click();
    menu.closePopup(c.windows.get('character'));
  });
  await until(async () => !(await snapshot()).menuOpen && (await snapshot()).bounds.width > before.bounds.width, '选择大小后人物原生窗口没有随之调整');
  if (process.platform === 'darwin') await until(() => nativeMenus().length === 0, '大小菜单尚未关闭');
  await application.evaluate((_, character) => {
    const c = globalThis.__dragonGirlTest;
    c.setScale(0.6);
    c.character = character;
    c.applyCharacter();
  }, before.character);

  // 主动收起必须关闭菜单并释放输入，重新叫出时不重放旧表情。
  await openMenu();
  const beforeHide = await snapshot();
  // AppKit 弹出层异步创建，先验证已实际展开，再触发收起动作。
  await verifyNativeMenu(beforeHide);
  await application.evaluate(() => globalThis.__dragonGirlTest.hide());
  await until(async () => !(await snapshot()).menuOpen, '收起角色没有关闭菜单');
  if (process.platform === 'darwin') await until(() => nativeMenus().length === 0, '收起角色后原生菜单仍在屏幕上');
  await waitForNativeCharacter(false);
  const hidden = await snapshot();
  assert.equal(hidden.visible, false);
  assert.equal(hidden.interactive, false);
  assert.deepEqual(hidden.bounds, beforeHide.bounds);
  // 触发实际交给托盘的菜单回调，收起的龙娘也能出现并播放祈祷。
  await application.evaluate(() => {
    const c = globalThis.__dragonGirlTest;
    const setContextMenu = c.tray.setContextMenu;
    let trayMenu;
    c.tray.setContextMenu = (menu) => {
      trayMenu = menu;
      return setContextMenu.call(c.tray, menu);
    };
    try {
      c.menuKey = null;
      c.updateMenu();
    } finally {
      c.tray.setContextMenu = setContextMenu;
    }
    trayMenu.items.find((item) => item.label === '动作').submenu.items.find((item) => item.label === '祈祷').click();
  });
  await until(async () => (await snapshot()).visible && await page.locator('#prayer-portrait').isVisible(), '收起后从托盘选择祈祷没有显示');
  await waitForNativeCharacter(true);
  await application.evaluate(() => globalThis.__dragonGirlTest.hide());
  await until(() => page.locator('#character').getAttribute('data-expression').then((value) => value === null), '收起后没有结束祈祷');
  await waitForNativeCharacter(false);
  await application.evaluate(() => globalThis.__dragonGirlTest.show());
  assert.equal(await page.locator('#character').getAttribute('data-expression'), null);
  // 等待原生窗口和渲染器都已恢复可见，不能把仍处于隐藏状态的窗口当成一次有效右击。
  await page.waitForFunction(() => document.visibilityState === 'visible', null, { timeout: 10000 });
  await waitForNativeCharacter(true);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // 重新连接已经显示的角色页，避免调试会话仍指向从托盘恢复前的隐藏页。
  if (process.platform === 'darwin') await page.bringToFront();
  // 四角连续开关必须保持人物窗口与屏幕位置不变，尤其覆盖靠右时菜单向左展开的情况。
  for (const corner of [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]) {
    await application.evaluate((_, corner) => {
      const c = globalThis.__dragonGirlTest, area = c.display.workArea;
      c.character.x = area.x + 20 + (area.width - c.character.width - 40) * corner.x;
      c.character.y = area.y + 20 + (area.height - c.character.height - 40) * corner.y;
      c.applyCharacter();
      globalThis.__menuGeometryCalls = [];
    }, corner);
    const positioned = await snapshot();
    await waitForNativeCharacter(true);
    console.log('从屏幕角落验收原生菜单', corner, positioned.bounds);
    await openMenu();
    await verifyNativeMenu(await snapshot());
    assert.deepEqual((await snapshot()).bounds, positioned.bounds, '角落菜单移动或缩放了人物窗口');
    assert.deepEqual((await snapshot()).position, positioned.position, '角落菜单造成了人物瞬移');
    await application.evaluate(() => {
      const c = globalThis.__dragonGirlTest;
      c.contextMenu?.closePopup(c.windows.get('character'));
    });
    await until(async () => !(await snapshot()).menuOpen, '角落菜单未关闭');
    if (process.platform === 'darwin') await until(() => nativeMenus().length === 0, '角落菜单的原生窗口尚未关闭');
    assert.deepEqual((await snapshot()).bounds, positioned.bounds);
    assert.deepEqual(await application.evaluate(() => globalThis.__menuGeometryCalls), [], '角落菜单仍修改了人物原生窗口');
  }
  await verifyFemmeMenu();
  assert.deepEqual(errors, []);
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  await fs.writeFile(path.join(root, '.artifacts/menu-report.json'), JSON.stringify({ passed: true, platform: process.platform, before, prayerTypingMs, errors }, null, 2));
  console.log('原生菜单验证通过：四角展开、二级动作、主动缩放、跟随暂停、祈祷合掌、逐字播放全文与回看、表情与穿透恢复、收起关闭。');
} finally {
  await application?.close().catch(() => {});
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
