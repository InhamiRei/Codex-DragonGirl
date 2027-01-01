import assert from 'node:assert/strict';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';
import { person } from '../../plugins/room/view/life/movement.js';
import { hero, neighbors } from '../../plugins/room/view/life/roster.js';
import { defaults, STORE_VERSION } from '../../plugins/room/view/layout.js';

// 页面用真正的画布事件，角色与镜头均在签名包内。只给测试页的两个单调时间源加相同的偏移。
export async function checkInteraction({ page, ready, project, saved, view, suite }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const request = window.requestAnimationFrame.bind(window);
    const now = performance.now.bind(performance);
    window.elapsed = 0;
    window.requestAnimationFrame = (callback) => request((at) => callback(at + window.elapsed));
    performance.now = () => now() + window.elapsed;
  });
  const layout = defaults(), now = new Date(2026, 5, 1, 12, 1).getTime();
  const sim = simulation(layout, null, { now, seed: 42, excursions });
  const guest = person(neighbors[0], { x: -1.91, y: 0, z: 1.65, level: 1 });
  sim.state.party.push(guest);
  for (const p of sim.state.party) p.until = 600;
  await page.evaluate((snapshot) => {
    window.setState({ visible: false, dark: false, volume: 0 });
    sessionStorage.setItem('fixedTime', String(snapshot.life.updated));
    sessionStorage.setItem('save', JSON.stringify(snapshot));
  }, { version: STORE_VERSION, layout, clock: { mode: 'custom', period: 'day' }, life: sim.snapshot() });
  const canvas = page.locator('#apartment');
  // 读取页面当前的跟随开关，区分手动退镜和闲置回归。
  const follow = () => page.getAttribute('#locate', 'aria-pressed');
  // 读取当前近景中的角色标识。
  const close = () => canvas.getAttribute('data-closeup');
  // 让模拟时钟前进，并等候连续两帧完成布局和绘制。
  async function jump(ms) {
    await page.evaluate(async (ms) => {
      window.elapsed += ms;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, ms);
  }
  // 切换俯视镜头并等候投影稳定。
  async function top() {
    await page.click('#top');
    await jump(0);
  }
  // 先结束上一串滚动，再对指定角色进行入镜验证。
  async function wheelIn(point, id) {
    await jump(180);
    await page.mouse.move(...point);
    await page.mouse.wheel(0, -100);
    await page.waitForSelector('#apartment[data-closeup="' + id + '"]', { timeout: 5000 });
    await jump(0);
    assert.equal(await follow(), 'false');
    assert.equal(await close(), id);
  }

  // 单跑布局时还原前一组的偏好与同一份生活快照，首次重载仍验证四项开关。
  if (suite === 'interaction-locales') {
    await page.evaluate(() => sessionStorage.setItem('settings', JSON.stringify({
      interactionSound: false, interactionEnabled: true, interactionCloseup: false,
    })));
    return checkInteractionLocales({ page, ready, canvas, close, jump });
  }
  await page.reload();
  await ready();
  await top();
  const [host, visitor] = await Promise.all(sim.state.party.map((p) => project(1, p.x, p.z, 1.03)));
  await page.mouse.move(...host);
  await page.mouse.down();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await jump(0);
  assert.equal(await close(), null);
  assert.equal(await canvas.getAttribute('data-reaction'), null, '按住时 Esc 只取消候选');
  assert.equal(await page.evaluate(() => window.closedByUser), undefined);
  // 鼠标长按不进近景，松手仍可点击。触屏保持原来的长按入口。
  await page.mouse.down();
  await jump(700);
  assert.equal(await close(), null);
  await page.mouse.up();
  await jump(0);
  assert.equal(await canvas.getAttribute('data-reaction'), hero);
  const touch = await page.context().newCDPSession(page);
  try {
    await touch.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [{ x: visitor[0], y: visitor[1], id: 1 }],
    });
    await jump(550);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.equal(await close(), guest.id);
    await page.keyboard.press('Escape');
    await jump(0);
  } finally {
    await touch.detach();
  }
  await top();
  await page.mouse.dblclick(...visitor);
  await jump(0);
  assert.equal(await canvas.getAttribute('data-reaction'), guest.id, '访客双击应命中模型');
  assert.equal(await close(), null);
  assert.equal(await canvas.getAttribute('data-destination'), null);
  await wheelIn(visitor, guest.id);
  await jump(5200);
  assert.equal(await canvas.getAttribute('data-reaction'), null);
  assert.equal(await close(), guest.id, '回应结束后保留近景');
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.39);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 55, box.y + box.height * 0.37, { steps: 3 });
  await jump(0);
  assert.equal(await canvas.getAttribute('data-reaction'), guest.id, '近景从头部开始拖动应有回应');
  await jump(31000);
  assert.equal(await close(), guest.id, '持续按住不触发闲置回归');
  await page.mouse.up();
  await page.keyboard.press('Escape');
  assert.equal(await close(), null);
  assert.equal(await follow(), 'false');
  assert.equal(await page.evaluate(() => window.closedByUser), undefined);
  await jump(0);
  console.log('点击、触屏长按、抚摸、松手与退出近景通过');
  // 退出后画面中心仍是这位访客，可以直接再次入镜。
  const center = [box.x + box.width / 2, box.y + box.height / 2];
  await wheelIn(center, guest.id);
  assert.equal(await canvas.getAttribute('data-reaction'), null, '滚轮不派发互动');
  for (const button of ['right', 'left']) {
    // 右键从人物正面起拖，左键从背景短拖，都只能调镜头。
    const x = box.x + box.width * (button === 'right' ? 0.50 : 0.13);
    const y = box.y + box.height * 0.44;
    await page.mouse.move(x, y);
    await page.mouse.down({ button });
    if (button === 'right') {
      await page.mouse.wheel(0, 160);
      await page.mouse.wheel(0, 160);
      await jump(0);
      assert.equal(await close(), guest.id, '右键拖动期间忽略滚轮');
    }
    await page.mouse.move(x + 16, y + 5, { steps: 3 });
    await page.mouse.up({ button });
    await jump(0);
    assert.equal(await close(), guest.id, button + ' 拖镜头不退出近景');
    assert.equal(await canvas.getAttribute('data-reaction'), null, '拖动不触发新回应');
    assert.equal(await canvas.getAttribute('data-activity'), 'idle');
  }
  await page.mouse.click(400, 330, { button: 'right' });
  assert.equal(await close(), null);
  assert.equal(await canvas.getAttribute('data-activity'), 'idle');
  await top();
  await wheelIn(visitor, guest.id);
  await jump(180);
  await page.mouse.wheel(0, 100);
  await jump(0);
  assert.equal(await close(), guest.id, '向外一格只缩小');
  await page.mouse.wheel(0, 100);
  await page.waitForSelector('#apartment:not([data-closeup])');
  assert.equal(await follow(), 'false');
  await wheelIn(center, guest.id);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await jump(31000);
  assert.equal(await close(), guest.id, '失焦期间不能自动切换人物');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await jump(0);
  await page.evaluate(() => window.setState({ visible: false, dark: false, volume: 0 }));
  await jump(31000);
  await page.evaluate(() => window.setState({ visible: true, dark: false, volume: 0 }));
  await ready();
  await jump(0);
  assert.equal(await close(), guest.id, '宿主隐藏时间不能计入闲置');
  await page.click('#prefs');
  await jump(31000);
  await page.keyboard.press('Escape');
  await ready();
  await jump(0);
  assert.equal(await close(), guest.id, '设置页优先响应退出');
  await page.mouse.wheel(0, -100);
  await page.keyboard.down('q');
  await jump(31000);
  await page.keyboard.up('q');
  assert.equal(await close(), guest.id, '持续调镜头不触发闲置回归');
  await jump(26000);
  await page.mouse.move(330, 335);
  await jump(5100);
  assert.equal(await close(), guest.id);
  await jump(26000);
  assert.equal(await close(), null);
  assert.equal(await follow(), 'true', '闲置回到龙娘');
  await top();
  await wheelIn(host, hero);
  await jump(31000);
  assert.equal(await close(), null);
  assert.equal(await follow(), 'true', '龙娘特写同样回到常规跟随');
  await wheelIn([box.x + box.width / 2, box.y + box.height / 2], hero);
  await page.keyboard.press('Escape');
  assert.equal(await follow(), 'false', '主动退镜后保留自由观察');
  await page.click('#locate');
  await jump(0);
  assert.equal(await follow(), 'true', '定位键可以立即恢复跟随');
  await jump(180);
  await page.mouse.move(box.x + box.width * 0.12, box.y + box.height * 0.62);
  await page.mouse.wheel(0, -100);
  await page.waitForSelector('#locate[aria-pressed="false"]');
  assert.equal(await close(), null, '空白滚动接管镜头，不能进入近景');

  console.log('镜头手势、失焦、隐藏、按住与闲置回归通过');
  await page.click('#prefs');
  assert.equal(await page.getAttribute('#interactionEnabled', 'aria-checked'), 'true');
  await page.click('#interactionSound');
  await page.click('#interactionEnabled');
  assert.equal(await page.isDisabled('#interactionEmotion'), true);
  await page.reload();
  await ready();
  await page.click('#prefs');
  assert.equal(await page.getAttribute('#interactionEnabled', 'aria-checked'), 'false');
  await page.click('#interactionEnabled');
  assert.equal(await page.getAttribute('#interactionSound', 'aria-checked'), 'false');
  await page.evaluate(() => { window.rejectPreference = true; });
  await page.click('#interactionEmotion');
  assert.equal(await page.getAttribute('#interactionEmotion', 'aria-checked'), 'true');
  assert.equal(await page.isVisible('#status[data-error="true"]'), true);
  await page.evaluate(() => { window.rejectPreference = false; });
  await page.click('#interactionCloseup');
  await page.click('#close-settings');
  await ready();
  await top();
  await page.mouse.move(...host);
  await page.mouse.wheel(0, -100);
  await jump(0);
  assert.equal(await close(), null, '关闭近景时保留普通缩放');
  await top();
  await page.mouse.move(...host);
  await page.mouse.down();
  await jump(700);
  await page.mouse.up();
  await jump(0);
  assert.equal(await close(), null);
  assert.equal(await canvas.getAttribute('data-reaction'), hero);
  assert.deepEqual((await saved()).life.party, JSON.parse(JSON.stringify(sim.state.party)));
  // 关闭近景开关后的普通回应不能改写住宅根页原有的退出键。桥只记录关闭请求。
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(() => window.closedByUser), true);
  // 静音期间不请求音频。另行检查签名包内音效确实能解码，不向设备播放。
  assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
    .some((r) => r.name.includes('/interaction/audio/'))), false);
  const clips = [...view.keys()].filter((file) => file.startsWith('interaction/audio/') && /\.(wav|mp3)$/.test(file));
  assert.ok(clips.length > 0);
  await page.evaluate(async (clips) => {
    const decoder = new OfflineAudioContext(1, 1, 44100);
    for (const file of clips) {
      const audio = await decoder.decodeAudioData(await (await fetch(file)).arrayBuffer());
      if (!(audio.duration > 0)) throw Error('无效音效 ' + file);
    }
  }, clips);

  console.log('偏好持久化、写入失败回退、静音和离线解码通过');
  if (suite === 'interaction') await checkInteractionLocales({ page, ready, canvas, close, jump });
}

// 单独计时六次重载和大地图操作，保留完整入口下同一页面的连续操作。
async function checkInteractionLocales({ page, ready, canvas, close, jump }) {
  // 在同一窄窗口逐个滚动到控件，核实命中的是原控件而非页头或相邻按钮。
  await page.setViewportSize({ width: 406, height: 524 });
  for (const locale of ['zh-CN', 'zh-TW', 'zh-HK', 'en-US', 'ja-JP', 'ko-KR']) {
    await page.evaluate((locale) => sessionStorage.setItem('locale', locale), locale);
    await page.reload();
    await ready();
    await page.click('#prefs');
    for (const [key, value] of Object.entries({ Enabled: true, Emotion: true, Sound: false, Closeup: false }))
      assert.equal(await page.getAttribute('#interaction' + key, 'aria-checked'), String(value), locale + ' ' + key);
    await page.click('[data-clock="custom"]');
    assert.equal(await page.locator('#decorate').count(), 0);
    assert.equal(await page.isEnabled('#ambient'), true);
    const hidden = await page.locator('#settings').evaluate((panel) => {
      const area = panel.querySelector('.page-scroll');
      const blocked = area.scrollWidth > area.clientWidth + 1 ? ['overflow'] : [];
      for (const button of area.querySelectorAll('button')) {
        button.scrollIntoView({ block: 'center', behavior: 'instant' });
        const r = button.getBoundingClientRect();
        if (!r.width || !r.height || !button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)))
          blocked.push(button.id || button.textContent);
      }
      return blocked;
    });
    assert.deepEqual(hidden, [], locale + ' 小窗口设置页');
    console.log('小窗口设置和偏好重载通过', locale);
  }
  // 恢复近景偏好后切到实际大地图。先用点击确认定位中心是龙娘，再检查原点滚动。
  await page.click('#interactionCloseup');
  assert.equal(await page.getAttribute('#interactionCloseup', 'aria-checked'), 'true');
  await page.click('#close-settings');
  await page.setViewportSize({ width: 1060, height: 765 });
  await ready();
  await page.click('#map');
  await page.waitForSelector('body[data-location="map"]');
  await ready();
  await page.click('#locate');
  await jump(0);
  const map = await canvas.boundingBox();
  await page.mouse.click(map.x + map.width / 2, map.y + map.height / 2);
  await jump(0);
  assert.equal(await canvas.getAttribute('data-reaction'), hero, '地图中心实际命中龙娘');
  await page.mouse.wheel(0, -100);
  await page.waitForSelector('#locate[aria-pressed="false"]');
  assert.equal(await close(), null, '地图可缩放但不进入角色近景');
}
