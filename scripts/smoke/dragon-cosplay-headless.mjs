import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { characterSize } from '../../src/shared/geometry.js';
import { dragonLook } from '../../src/shared/dragon-gear.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { verifyFemmeActions } from './femme-interaction.mjs';
import { verifyFemmeFrames } from './femme-frames.mjs';
import { verifyFemmeSettings } from './femme-settings.mjs';

// 静音无头专项。仅用内存中的设置和鼠标坐标，不创建 Electron 窗口或访问用户偏好。
if (process.env.PWDEBUG) throw Error('仅支持无头运行');
const root = fileURLToPath(new URL('../../', import.meta.url));
const origin = 'https://dragon.invalid';
const output = process.env.DG_COSPLAY_SHOTS;
if (output) await fs.mkdir(output, { recursive: true });
const settings = normalizeSettings({ characterId: 'dragon', dragonHairstyleId: 'ponytail',
  dragonOutfitId: 'midnight-duffle', motion: true, eyeTracking: true, blinkEnabled: false,
  idleFaceCycle: false, idleActionCycle: false, soundEnabled: false });
const asset = origin + '/' + dragonLook(settings).hairstyle.image;
const size = characterSize(.6, { width: 1440, height: 900 });
const model = { visible: true, asset, rect: { x: 32, y: 32, ...size }, appearance: { settings, status: 'idle' } };
const errors = [];
const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--disable-audio-output',
  '--disable-notifications', '--disable-accelerated-2d-canvas'] });
try {
  const context = await browser.newContext({ offline:true, viewport: { width: 880, height: 760 }, deviceScaleFactor: 2 });
  // 使用仅有的测试域，禁止访问外部服务和用户目录。
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    const filename = url.pathname.slice(1);
    if (url.origin !== origin || !/^(src|assets|locales|plugins\/match3\/(?:shared|renderer|assets\/images))\//.test(filename)) return route.abort();
    const file = path.join(root, filename);
    if (/\.js$/.test(file)) return route.fulfill({ contentType: 'text/javascript',
      body: (await fs.readFile(file, 'utf8')).replaceAll('dragon://app', origin) });
    if (filename === 'src/renderer/dashboard.html') return route.fulfill({ contentType:'text/html; charset=utf-8',
      body: (await fs.readFile(file, 'utf8')).replace('<script type="module" src="dashboard.js"></script>', '') });
    return route.fulfill({ path: file });
  });
  // 页面独立捕获解码错误及动作帧异常。
  context.on('page', page => {
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => {
      console.error(error.stack);
      errors.push(error.message);
    });
    page.on('console', event => {
      if (event.type() === 'error') {
        console.error(event.text(), event.location().url);
        errors.push(event.text());
      }
    });
  });
  if (process.argv.includes('--frames')) {
    await verifyFemmeFrames(context,origin,output);
    assert.deepEqual(errors,[]);
  } else {
    await exercise(context);
  }
} finally {
  await browser.close();
}

// 完整专项涵盖换装、表单、人物交互和分镜。可选入口仅用于快速检查新画笔。
async function exercise(context) {
  const wardrobe = await context.newPage();
  await wardrobe.goto(origin + '/src/renderer/dashboard.html');
  // 管理页使用真实换装控件和立绘合成，保存回调仅更新内存。
  await wardrobe.evaluate(async initial => {
    const { CompanionConfigView } = await import('./companion-config.js');
    const root = document.querySelector('#dragon-config');
    root.hidden = false;
    document.documentElement.dataset.dashboardTheme = 'light';
    document.body.replaceChildren(root);
    document.body.style.display = 'block';
    window.view = new CompanionConfigView(root, {
      // 每次选择通过界面的保存队列，保持原来的发型和服饰。
      saveGear: choice => ({ ...initial, dragonCosplayId: choice.itemId }),
      toast: message => console.error(message),
    });
    window.view.open(initial);
  }, settings);
  // 使用控件的 DOM 事件，无系统鼠标、键盘或焦点切换。
  const select = selector => wardrobe.locator(selector).evaluate(button => button.click());
  const before = await wardrobe.locator('#dragon-config-portrait[data-outfit="midnight-duffle"]').boundingBox();
  await select('[data-slot="cosplay"]');
  await select('#dragon-gear-options button:last-child');
  const dressed = wardrobe.locator('#dragon-config-portrait[data-outfit="femme-soule"]');
  assert.deepEqual(await dressed.boundingBox(), before);
  const selected = await wardrobe.evaluate(async () => {
    await Promise.all([...document.querySelectorAll('#dragon-config img')].map(image => image.decode()));
    return window.view.settings;
  });
  assert.equal(selected.dragonCosplayId, 'femme-soule');
  assert.equal(await wardrobe.locator('#dragon-gear-options [aria-pressed=true]').textContent(), '酒鬼女神');
  assert.deepEqual(await wardrobe.locator('#dragon-equipment-right button').allTextContents(), ['发型', 'Cosplay', '服饰']);
  if (output) await wardrobe.locator('#dragon-config').screenshot({ path: path.join(output, 'wardrobe.png') });
  // 检查穿脱时真实预览、桌宠、动作设置使用同一份原生像素。
  const digest = locator => locator.evaluate(canvas => canvas.toDataURL());
  const expected = await digest(dressed);
  await select('#dragon-gear-options button:first-child');
  assert.deepEqual(await wardrobe.locator('#dragon-config-portrait[data-outfit="midnight-duffle"]').boundingBox(), before);
  await wardrobe.close();
  await verifyFemmeSettings(context, origin, model, output);
  const page = await context.newPage();
  // 只模拟渲染进程消息，使用正常的角色启动、透明命中、动作和换装逻辑。
  await page.addInitScript(initial => {
    window.model = initial;
    window.dragonGirl = new Proxy({
      bootstrap: async () => window.model, ready: () => { window.loaded = true; },
      onLayout: callback => { window.layout = callback; }, onCursor: callback => { window.point = callback; },
      onExpression: callback => { window.expression = callback; }, onPoke: callback => { window.poke = callback; },
      interactive: enabled => { window.hit = enabled; }, assetError: () => console.error('asset-error'),
    }, { get: (obj, key) => obj[key] ?? (() => {}) });
  }, model);
  await page.goto(origin + '/src/renderer/character.html');
  await page.waitForFunction(() => window.loaded);
  // 只修改服饰信息，原生窗口的矩形由共享的缩放函数给出。
  const change = next => page.evaluate(value => {
    window.model.appearance.settings = value;
    window.layout(window.model);
  }, next);
  const base = page.locator('#portrait[data-outfit="midnight-duffle"]');
  const rect = await base.boundingBox();
  const original = await digest(base);
  // 同一运行实例、同一矩形下保留切换前后的原画，便于复核脸宽与眼位。
  if (output) await page.locator('#character').screenshot({ path: path.join(output, 'original.png') });
  assert.deepEqual([rect.width, rect.height], [size.width, size.height]);
  await change(selected);
  const worn = page.locator('#portrait[data-outfit="femme-soule"]');
  assert.deepEqual(await worn.boundingBox(), rect);
  assert.ok(await digest(worn) === expected, '桌宠与配置页显示不一致');
  if (output) await page.locator('#character').screenshot({ path: path.join(output, 'worn.png') });
  // 在同一帧内确认耳边缺口穿透、耳尖接收点击，随后检查双眼实际位移。
  const hits = await page.evaluate(() => {
    const { x, y, width, height } = window.model.rect;
    return [[139,700],[84,832],[670,856],[660,62]].map(([u,v]) => {
      window.point({ x: x + u * width / 1330, y: y + v * height / 1182 });
      return window.hit;
    });
  });
  assert.deepEqual(hits, [false,true,true,false]);
  // 从眼区画布中的紫色像素测双眼重心，确认眼球和耳尖都真正随目标移动。
  async function track(x, y) {
    await page.evaluate(point => window.point(point), { x, y });
    await page.waitForFunction(() => document.querySelectorAll('.eye-layer:not([hidden])').length === 2);
    await page.waitForTimeout(540);
    return page.evaluate(() => {
      // 过滤透明层、白色螺旋和皮肤，取两只眼睛原画坐标内的质心。
      const positions = [...document.querySelectorAll('.eye-layer')].map(canvas => {
        const { width, height } = canvas;
        const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
        let sx=0, sy=0, n=0;
        for (let p = 0; p < data.length; p += 4) {
          if (data[p+3] < 128 || data[p+2] - data[p] < 30 || data[p] - data[p+1] < 6) continue;
          sx += p/4 % width;
          sy += Math.floor(p/4 / width);
          n++;
        }
        if (n < 100) throw Error('缺少可跟随的虹膜');
        return [sx/n, sy/n];
      });
      const motion = document.querySelector('#dragon-motion');
      const strip = motion.getContext('2d').getImageData(Math.round(motion.width*.048),0,1,motion.height).data;
      return { positions, ear: Math.floor(strip.findLastIndex((value,i)=>i%4===3 && value>128)/4) };
    });
  }
  const left = await track(-450,100), right = await track(650,100);
  const up = await track(110,-440), down = await track(110,670);
  for (let i=0; i<2; i++) {
    assert.ok(right.positions[i][0] > left.positions[i][0] + 4);
    assert.ok(down.positions[i][1] > up.positions[i][1] + 3);
  }
  assert.ok(right.ear > left.ear + 3);
  console.log('跟随与耳尖', JSON.stringify({ rect, hits, left, right, up, down }));
  // 收回模拟视线，等待身体回正。旋转后的包围盒不能用来对比切换前后的静止尺寸。
  await page.evaluate(() => {
    const { x, y, width, height } = window.model.rect;
    window.point({ x: x + width*662/1330, y: y + height*738/1182 });
  });
  await change({ ...selected, eyeTracking:false, motion:false });
  await page.waitForFunction(() => !document.querySelector('.eye-layer:not([hidden]),#dragon-motion:not([hidden])'));
  // 使用实际祈祷眼睑过渡，闭眼后原先两只螺旋虹膜均应完全隐藏。
  const result = await page.evaluate(async current => {
    const { previewArt } = await import('./dashboard/status-settings.js');
    const { createPrayerPortrait } = await import('./white-blink.js');
    const { EYE_ARTWORK } = await import('../shared/gaze.js');
    const { EyeTracker } = await import('./eyes.js');
    const art = await previewArt(current);
    const canvas = document.createElement('canvas');
    canvas.width=1330; canvas.height=1182;
    const paint = createPrayerPortrait(art.portrait,canvas,EYE_ARTWORK.eyes);
    const frames = [];
    for (const fraction of [0,.5,1]) {
      paint(fraction);
      const eyes = canvas.getContext('2d').getImageData(352,625,625,230).data;
      let purple=0;
      for(let i=0; i<eyes.length; i+=4) {
        if (eyes[i+2]-eyes[i]>34 && eyes[i]-eyes[i+1]>8 && eyes[i+2]>95) purple++;
      }
      frames.push(purple);
      if (fraction) document.body.appendChild(canvas.cloneNode()).getContext('2d').drawImage(canvas,0,0);
    }
    // 使用桌宠的实际眼层和 60% 采样率，检验自然眨眼合拢时两只眼都没有紫色残边。
    const host = document.createElement('div');
    const tracker = new EyeTracker(host);
    tracker.configure(art.portrait, { ...window.model, appearance:{settings:current} },
      { scaleX:1, scaleY:1, angle:0, translateX:0, translateY:0 }, false);
    const natural = [];
    for (const fraction of [.15,.5,1]) {
      tracker.blink = fraction;
      tracker.paint();
      natural.push(tracker.patches.map(({ canvas, source, width, height }) => {
        const rgba = canvas.getContext('2d').getImageData(0,0,width,height).data;
        let purple=0;
        for (let i=0; i<rgba.length; i+=4) {
          const values=rgba[i+3]>128 ? rgba : source;
          if (values[i+2]-values[i]>34 && values[i]-values[i+1]>8 && values[i+2]>95) purple++;
        }
        return purple;
      }));
    }
    tracker.reset();
    return { same: art.portrait.toDataURL() === document.querySelector('#portrait').toDataURL(), frames, natural };
  }, selected);
  assert.ok(result.same);
  console.log('祈祷和自然眨眼的虹膜面积',result.frames,result.natural);
  if (output) {
    const frames = await page.locator('body > canvas').evaluateAll(list => list.map(c => c.toDataURL()));
    for (const [i,frame] of frames.entries())
      await fs.writeFile(path.join(output,'blink-'+i+'.png'),Buffer.from(frame.split(',')[1],'base64'));
  }
  assert.ok(result.frames[0] > result.frames[1] && result.frames[1] > result.frames[2] && result.frames[2] < 35);
  for (const i of [0,1]) {
    assert.ok(result.natural[0][i] > result.natural[1][i] && result.natural[1][i] > result.natural[2][i]);
    assert.equal(result.natural[2][i], 0);
  }
  assert.deepEqual(await worn.boundingBox(), rect);
  // 旧插件的表情名仍可用，分别映射到专属神态。关闭动态时显示可辨识的静止关键帧。
  for (const [name, action] of [['sad','failure'],['heart','flushed'],['white-eyes','dazed']]) {
    await page.evaluate(name => window.expression({name, source:'preview'}), name);
    await page.waitForFunction(value => document.querySelector('#character').dataset.femmeAction === value, action);
    assert.ok(await page.locator('#dragon-expression').isHidden());
    await page.waitForTimeout(380);
    if (output) await page.locator('#character').screenshot({ path: path.join(output, name+'.png') });
  }
  await change({ ...selected, eyeTracking:false, motion:false, expressionsEnabled:false });
  assert.ok(await page.locator('#femme-action').isHidden());
  await page.waitForFunction(() => document.querySelector('#dragon-expression').hidden);
  await change(settings);
  await base.waitFor();
  assert.ok(await digest(base) === original, '恢复原搭配后像素发生改变');
  assert.deepEqual(await base.boundingBox(), rect);
  await verifyFemmeActions(context, origin, model, selected, output);
  await verifyFemmeFrames(context, origin, output);
  assert.deepEqual(errors, []);
  console.log('换装、60% 尺寸、透明命中、视线、耳朵、动作预览、眨眼和还原通过');
}
