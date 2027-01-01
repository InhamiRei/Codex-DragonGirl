import assert from 'node:assert/strict';
import { roster } from '../../plugins/room/view/life/roster.js';

// 统计无头页面合成后的可见像素，排除顶部、边缘和加载图标。单纯的 UI 挂载不能证明有首帧。
export async function verifyPicture(page, label) {
  const bytes = await page.locator('#apartment').screenshot();
  const stats = await page.evaluate(async (src) => {
    const decoded = Uint8Array.from(atob(src), (c) => c.charCodeAt(0));
    const picture = await createImageBitmap(new Blob([decoded], { type: 'image/png' }));
    const c = new OffscreenCanvas(84, 64),
      ctx = c.getContext('2d');
    ctx.drawImage(picture, 0, 0, 84, 64);
    picture.close();
    const rgba = ctx.getImageData(0, 0, 84, 64).data;
    const colors = new Set(),
      bins = new Uint16Array(16);
    for (let y = 8; y < 56; y++)
      for (let x = 12; x < 72; x++) {
        const i = (84 * y + x) * 4;
        colors.add((rgba[i] >> 3) * 1024 + (rgba[i + 1] >> 3) * 32 + (rgba[i + 2] >> 3));
        bins[Math.floor((rgba[i] + rgba[i + 1] + rgba[i + 2]) / 48)]++;
      }
    return [colors.size, Math.max(...bins) / 2880];
  }, bytes.toString('base64'));
  assert.ok(stats[0] > 65 && stats[1] < 0.91, label + ' 画面没有正常合成 ' + stats);
  return stats;
}

// 这里所有事件只发给临时浏览器内核。即使镜头没有移动，同尺寸重显也必须重新画。
export async function repaint({ page, ready, capture }) {
  for (let i = 0; i < 3; i++) {
    if (i) {
      await page.reload();
      await ready();
    }
    const first = await verifyPicture(page, '首帧' + i);
    assert.equal(await page.locator('body').getAttribute('data-painted'), 'true');
    const observed = await page.evaluate(async () => {
      const gl = document.querySelector('#apartment').getContext('webgl2');
      const draw = gl.drawElements;
      let count = 0;
      // 观察重画行为，不调用游戏的绘制函数。
      gl.drawElements = function (...args) {
        count++;
        return draw.apply(this, args);
      };
      // 检查同尺寸原生挂载通知和网页重显两种入口。
      const frames = () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
      window.setState({ visible: true, dark: false });
      await frames();
      const mount = count;
      count = 0;
      document.dispatchEvent(new Event('visibilitychange'));
      await frames();
      const reveal = count;
      count = 0;
      window.setState({ visible: false, dark: true });
      await frames();
      const hidden = count;
      window.setState({ visible: true, dark: false });
      await frames();
      gl.drawElements = draw;
      return { mount, reveal, hidden, resume: count - hidden };
    });
    assert.ok(observed.mount && observed.reveal && observed.resume);
    assert.equal(observed.hidden, 0);
    console.log('首帧与重显', i, first, observed, await verifyPicture(page, '恢复'));
  }
  await capture('repainted');
}

// 只在离线无头内核检查整页切换，防止退回弹窗、画布仍能交互或标题被遮挡。
async function checkPage(page, id) {
  const view = page.locator('#' + id);
  assert.deepEqual(await view.boundingBox(), { x: 0, y: 0, ...page.viewportSize() });
  assert.equal(await page.locator('dialog[open], #apartment:visible, #scene-bar:visible').count(), 0);
  assert.equal(await page.title(), await view.locator('h1').innerText());
  assert.equal(await view.locator('.page-bar button:focus').count(), 1);
  assert.ok(await view.locator('.page-scroll').evaluate((el) => el.scrollWidth <= el.clientWidth));
}

// 九人实际解码和轮换。快速重入、试摆说明以及随时间模式都必须在真实隔离页面验证。
export async function profiles({ page, capture, ready, saved }) {
  assert.equal(await page.isVisible('#lighting'), false);
  assert.equal(await page.locator('#map').innerText(), '');
  // 问号只显示矢量图标，排在龙娘、地图和设置之前。
  assert.equal(await page.locator('#qa').innerText(), '');
  assert.equal(await page.locator('#qa svg').count(), 1);
  assert.deepEqual(
    await page.locator('#scene-bar .tool').evaluateAll((buttons) => buttons.map((button) => button.id)),
    ['qa', 'people', 'follow', 'map', 'prefs'],
  );
  await capture('room-toolbar');
  await page.click('#qa');
  await checkPage(page, 'qa-page');
  assert.equal(await page.locator('#qa-page dt').count(), 4);
  assert.equal(await page.locator('#qa-page dd').count(), 4);
  assert.match(await page.locator('#qa-page dt').last().innerText(), /布置家具/);
  assert.match(
    await page.locator('#qa-page dd').last().innerText(),
    /当然可以.*装修.*退出.*草稿.*完成.*购买家具.*没有开放/,
  );
  assert.doesNotMatch(await page.locator('#qa-page').innerText(), /只花了半天/);
  assert.equal(await page.locator('#qa-page li').count(), 4);
  assert.equal(await page.locator('#qa-page strong').innerText(), '1093312010');
  await capture('qa');
  // 仅读取隔离页面的文字选区，保留问答和群号的复制能力，不访问剪贴板。
  await page.locator('#qa-page strong').dblclick();
  assert.equal(await page.evaluate(() => window.getSelection().toString().trim()), '1093312010');
  await page.click('#close-qa');
  assert.equal(await page.locator('#qa:focus').count(), 1);
  await page.click('#prefs');
  await checkPage(page, 'settings');
  assert.equal(await page.locator('#decorate').count(), 0);
  assert.match(await page.locator('#decorate-hint').textContent(), /主屋.*装修.*草稿/);
  assert.equal(await page.isVisible('#period'), false);
  await capture('settings');
  await page.click('[data-clock="custom"]');
  await capture('settings-custom');
  // 写入失败时保留选项并在当前页提示，恢复后仍能保存下一次选择。
  await page.evaluate(() => {
    window.rejectSave = true;
  });
  await page.click('#period [data-light="day"]');
  await page.waitForSelector('#status[data-error="true"]:visible');
  await page.evaluate(() => {
    window.rejectSave = false;
  });
  await page.click('#period [data-light="night"]');
  assert.equal((await saved()).clock.period, 'night');
  await page.click('#close-settings');
  assert.equal(await page.locator('#prefs:focus').count(), 1);
  assert.equal(await page.getAttribute('#night', 'aria-pressed'), 'true');
  await page.click('#golden');
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save'))?.clock?.period === 'golden');
  await page.reload();
  await ready();
  assert.equal(await page.getAttribute('#golden', 'aria-pressed'), 'true');
  await page.click('#prefs');
  assert.equal(await page.getAttribute('#period [data-light="golden"]', 'aria-pressed'), 'true');
  await page.click('[data-clock="auto"]');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#prefs:focus').count(), 1);
  assert.equal(await page.evaluate(() => !!window.closedByUser), false);
  assert.equal(await page.isVisible('#lighting'), false);
  assert.equal((await saved()).clock.mode, 'auto');
  await page.click('#people');
  assert.equal(await page.locator('#profiles button:visible').count(), 4);
  assert.equal(await page.locator('#view-profile').innerText(), '查看');
  assert.equal(await page.isVisible('#profile-sheet'), false);
  assert.equal(await page.locator('#friend-list,.companions,#profile-name').count(), 0);
  assert.equal(await page.locator('#profile-title').innerText(), '龙娘');
  assert.equal(await page.locator('#profiles progress').count(), 5);
  assert.equal(await page.locator('#profiles strong').innerText(), '100');
  assert.deepEqual(
    await page.locator('#profiles progress').evaluateAll((nodes) => nodes.map((p) => [p.id, p.value])),
    [
      ['hunger', 26],
      ['mood', 92],
      ['hygiene', 86],
      ['energy', 78],
      ['health', 98],
    ],
  );
  // 只读真实三维画布像素。区分完整角色、边缘侧影和出屏的名册成员，不能用头像代替模型。
  async function verifyModel(index) {
    const item = roster[index];
    await page.waitForSelector('#portrait[aria-busy=false]');
    assert.equal(await page.locator('#profile-title').textContent(), item.names['zh-CN']);
    if (item.id === 'claude-girl') {
      await page.locator('#profile-title').dblclick();
      assert.equal(await page.evaluate(() => window.getSelection().toString()), '');
    }
    assert.equal(await page.locator('#portrait').getAttribute('aria-label'), item.names['zh-CN']);
    assert.equal(await page.isVisible('#view-profile'), !index);
    assert.equal(await page.isVisible('.purse'), false);
    assert.equal(await page.isVisible('.stats'), false);
    assert.equal(await page.locator('.meter:visible').count(), 0);
    const data = await page.locator('#portrait').evaluate(async (canvas) => {
      const c = new OffscreenCanvas(64, 84),
        ctx = c.getContext('2d', { willReadFrequently: true });
      const result = [];
      const marks = Array.from(document.querySelectorAll('.group-stage i'));
      // 软件渲染在静止时停绘。用宿主的可见通知请求本帧重绘，合成前采样非保留式 WebGL 画布。
      window.setState({ visible: true, dark: document.documentElement.dataset.dark === 'true', volume: 0 });
      await new Promise((resolve) =>
        requestAnimationFrame(() => {
          const r = canvas.width / canvas.clientWidth;
          for (const mark of marks) {
            if (mark.hidden) {
              result.push(null);
              continue;
            }
            const css = getComputedStyle(mark);
            const x = parseFloat(css.getPropertyValue('--x')),
              y = parseFloat(css.getPropertyValue('--y')),
              s = parseFloat(css.getPropertyValue('--size'));
            ctx.clearRect(0, 0, 64, 84);
            ctx.drawImage(
              canvas,
              (x - s * 0.46) * r,
              (y - s * 1.25) * r,
              s * 0.92 * r,
              s * 1.25 * r,
              0,
              0,
              64,
              84,
            );
            const px = ctx.getImageData(0, 0, 64, 84).data;
            let count = 0,
              color = 0,
              face = 0,
              feet = 0;
            for (let i = 0; i < px.length; i += 4) {
              if (px[i + 3] < 165) continue;
              const row = Math.floor(i / 256);
              if (row > 20 && row < 46) face++;
              if (row >= 73) feet++;
              count++;
              color += px[i] * 3 + px[i + 1] * 5 + px[i + 2] * 7;
            }
            // 依据视口与模型采样框的交集核对露出部分，不把完全出屏的角色当成加载失败。
            const fraction =
              (Math.min(canvas.clientWidth, x + s * 0.46) - Math.max(0, x - s * 0.46)) / (s * 0.92);
            result.push({ count, color, face, feet, x, y, s, fraction });
          }
          resolve();
        }),
      );
      return result;
    });
    assert.equal(data.length, roster.length);
    const shown = data.filter(Boolean);
    const width = page.viewportSize().width;
    assert.ok(shown.length >= 3 && shown.length <= 7);
    if (width === 1060) assert.equal(shown.length, 7);
    const full = shown.filter((q) => q.fraction >= 0.99);
    for (const q of full)
      assert.ok(
        q.count > 1250 && q.face > 455 && q.feet > 55,
        item.id + ' 角色未完整绘出 ' + JSON.stringify(q),
      );
    assert.ok(data[index]?.fraction >= 0.99 && shown.every((o) => o.s <= data[index].s));
    for (const sign of [-1, 1]) {
      let prior = data[index];
      for (let n = 1; n <= 4; n++) {
        const next = data[(index + n * sign + 9) % 9];
        if (n === 1) assert.ok(next?.face > 455 && next?.feet > 55);
        if (n === 4) assert.equal(next, null, '最远的两位应在视口外');
        if (width === 1060 && n === 3)
          assert.ok(
            next?.fraction > 0.22 && next.fraction < 0.5 && next.face > 55,
            '边缘未显示下一位 ' + JSON.stringify(next),
          );
        if (next) {
          assert.ok(
            prior &&
              next.s < prior.s &&
              next.y < prior.y &&
              sign * (next.x - prior.x) > (next.s + prior.s) * 0.5,
            '浅弧两端按顺序退后，人物之间留出间隙',
          );
          assert.ok(data[index].y - next.y < Math.abs(data[index].x - next.x) * 0.17);
        }
        prior = next;
      }
    }
    assert.equal(new Set(full.map((q) => q.color)).size, full.length);
    return data[index].color;
  }
  // 通过脚底阴影换算角色脸部中心，避免依赖固定屏幕尺寸和摆放顺序。
  async function atSlot(index) {
    return page
      .locator('.group-stage i')
      .nth(index)
      .evaluate((m) => {
        const r = m.getBoundingClientRect();
        return {
          x: Math.max(5, Math.min(innerWidth - 5, r.left + r.width * 0.5)),
          y: r.top + r.height * 0.5 - parseFloat(getComputedStyle(m).getPropertyValue('--size')) * 0.73,
        };
      });
  }
  const seen = new Set();
  for (const [i, { id }] of roster.entries()) {
    if (i) await page.click('#next-actor');
    seen.add(await verifyModel(i));
    await capture(id);
  }
  assert.equal(seen.size, 9);
  // 直接点侧后方换到前排，拖动中间人物只旋转展示模型，不误触下一位。
  // 九人依次转过后，点右边的龙娘回到最前排，再点左边的千问娘。
  const side = await atSlot(0);
  await page.mouse.click(side.x, side.y);
  await verifyModel(0);
  const center = await atSlot(0);
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 117, center.y, { steps: 9 });
  await page.mouse.up();
  await verifyModel(0);
  await capture('drag-preview');
  const last = await atSlot(8);
  await page.mouse.click(last.x, last.y);
  await verifyModel(8);
  assert.ok(
    (await page.evaluate(() => window.modelReport.filter((x) => x[1] > 12 && x[2] >= 9).length)) >= 10,
  );
  await page.keyboard.press('ArrowRight');
  await verifyModel(0);
  await page.keyboard.press('ArrowLeft');
  await verifyModel(8);
  // 两侧露出一部分的角色也能点选。由千问娘开始，跨首尾直接点击远端和中间的伙伴。
  for (const k of [2, 5, 3, 1, 4, 7, 0, 6, 8]) {
    const mark = await atSlot(k);
    await page.mouse.click(mark.x, mark.y);
    await verifyModel(k);
  }
  await page.click('#prev-actor');
  await verifyModel(7);
  await page.evaluate(() => {
    for (let i = 0; i < 14; i++) document.querySelector('#next-actor').click();
    for (let i = 0; i < 4; i++) document.querySelector('#prev-actor').click();
  });
  await verifyModel(8);
  await page.setViewportSize({ width: 380, height: 530 });
  await page.evaluate(() => window.setState({ visible: true, dark: true }));
  await verifyModel(8);
  await capture('profile-compact');
  await page.click('#next-actor');
  await page.waitForSelector('#portrait[aria-busy=false]');
  await verifyModel(0);
  await capture('status-compact');
  // 从横向大屏到窄窗，检查正中和左右伙伴。两侧随宽度裁切，最远的一对在屏外。
  for (const [width, height] of [
    [320, 530],
    [684, 466],
    [774, 698],
    [970, 510],
    [1380, 912],
  ]) {
    await page.setViewportSize({ width, height });
    await capture('lineup-' + width);
    await verifyModel(0);
  }
  await page.setViewportSize({ width: 380, height: 530 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('#portrait[aria-busy=false]');
  assert.equal(await page.locator('#profile-title').innerText(), '大肥鱼');
  assert.equal(await page.isVisible('#player-stats'), false);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#profiles', { state: 'hidden' });
  await capture('compact-house');
  // 最窄布局中五个入口仍需处于同一行，防止问号与其它按钮分离。
  await page.setViewportSize({ width: 320, height: 530 });
  // 按实际渲染的按钮上沿比较行位置，不依赖 CSS 声明的布局方式。
  const positions = await page
    .locator('#scene-bar .tool')
    .evaluateAll((tools) => tools.map((button) => button.getBoundingClientRect().top));
  assert.equal(new Set(positions).size, 1);
  await capture('toolbar-narrow');
  await page.click('#people');
  await page.waitForSelector('#portrait[aria-busy=false]');
  assert.equal(await page.locator('#profile-title').innerText(), '龙娘');
  const fit = await page.locator('#profiles').evaluate((panel) => {
    const visible = Array.from(panel.querySelectorAll('#carousel-controls button,#close-profiles'));
    return visible.every((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.left >= 0 &&
        r.right <= innerWidth &&
        r.top >= 0 &&
        r.bottom <= innerHeight &&
        el.scrollWidth <= el.clientWidth + 1
      );
    });
  });
  assert.ok(fit, '320 像素宽的预览页不能裁切入口和方向键');
  await capture('status-narrow');
  await page.click('#view-profile');
  await page.waitForSelector('#portrait[aria-busy=false]');
  await page.locator('#player-stats').scrollIntoViewIfNeeded();
  assert.equal(await page.locator('#profile-sheet progress:visible').count(), 5);
  for (const meter of await page.locator('.meter').all()) {
    const rect = await meter.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= 320 && rect.y >= 0 && rect.y + rect.height <= 530);
  }
  await capture('condition-narrow');
  await page.click('#close-profiles');
  await page.waitForSelector('#profile-sheet', { state: 'hidden' });
  await page.click('#close-profiles');
  await page.setViewportSize({ width: 380, height: 530 });
  await page.click('#people');
  await page.waitForSelector('#portrait[aria-busy="false"]');
  await page.click('#close-profiles');
  await verifyPicture(page, '预览返回');
}

import { defaults, itemById, RISE } from '../../plugins/room/view/layout.js';
import { point } from '../../plugins/room/view/life/routes.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';
import { person } from '../../plugins/room/view/life/movement.js';
import { neighbors, hero } from '../../plugins/room/view/life/roster.js';

// 两个店都值班的本地午市，与执行测试的时区无关。
const epoch = new Date(2026, 5, 1, 12, 1).getTime();
const layout = defaults();
// 当前测试使用临时存档。既不操纵真实本机时间，也不在生产代码暴露测试入口。
function fixture(seed = 83) {
  const sim = simulation(layout, null, { now: epoch, seed, excursions });
  sim.state.nextVisit = 10000;
  sim.state.outing = 20000;
  return sim;
}
// 从完整存档恢复，使用签名包中的真实角色、物件和相机。
async function loadFixture({ page, ready }, sim, light = 'day') {
  const snapshot = { version: 2, layout, clock: { mode: 'custom', period: light }, life: sim.snapshot() };
  await page.evaluate((data) => {
    window.setState({ visible: false, dark: false, volume: 0 });
    sessionStorage.setItem('fixedTime', String(data.life.updated));
    sessionStorage.setItem('save', JSON.stringify(data));
  }, snapshot);
  await page.reload();
  await ready();
}
// 只快进生活计算。等待合成层完成真正一帧后再检查坐标和情景。
async function skip(page, seconds) {
  await page.evaluate(async (seconds) => {
    window.roomTime += seconds * 1000;
    const until = performance.now() + 83;
    while (performance.now() < until) await new Promise((resolve) => requestAnimationFrame(resolve));
  }, seconds);
}
// 在独立签名包里完成定位和拉近，不通过脚本读写实际生产场景内部数据。
async function zoom(page, ratio = 2) {
  await page.click('#locate');
  await page.waitForSelector('#apartment:not([data-moving])');
  for (let i = 0; i < ratio; i++) await page.click('#plus');
  await page.waitForSelector('#apartment:not([data-moving])');
}
// 以真实行为状态建立姿态，包含出发、行走和完整落座，不拼装静帧。
function atStation(id, actorId = hero, entering = false) {
  const sim = fixture();
  if (actorId !== hero) {
    sim.state.party[0].until = 2000;
    const guest = person(actorId, { x: -0.34, z: 0.17, level: 1, y: 0.003 });
    sim.state.party.push(guest);
  }
  const p = sim.state.party.at(-1);
  if (actorId === hero) sim.interact(id);
  else {
    p.last = 'seatC';
    p.mode = 'queue';
    p.job = { kind: 'activity', site: id };
    p.until = 0.01;
  }
  // 保留原有九十六秒的步行预算；查看入座时按四十毫秒细分，不缩短跨三层路线的时间。
  const end = sim.state.updated + 96000;
  while (sim.state.updated < end && p.mode !== (entering ? 'enter' : 'use'))
    sim.advance(sim.state.updated + (entering ? 40 : 160), true);
  assert.equal(p.site, id, '抵达 ' + id);
  if (!entering) sim.advance(sim.state.updated + 1370, true);
  return sim;
}
// 核对实际布景和姿态的衔接，截图包括器械起动与工作帧。
export async function poses(ctx) {
  const { page, capture } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const id of (
    process.env.DG_ROOM_EXAM ?? 'sofa,runner,cycle,station,rack,yoga,grand,desk,bed,seatA'
  ).split(',')) {
    const sim = atStation(id);
    await loadFixture(ctx, sim);
    await zoom(page, 3);
    assert.equal(await page.getAttribute('#apartment', 'data-activity'), id);
    await verifyPicture(page, id);
    await capture('pose-' + id);
    await skip(page, 0.46);
    await capture('action-' + id);
  }
}

// 既有队伍的完整存档，用于多人进店、返回和自主离场。
function party(n = 4) {
  const sim = fixture(143);
  for (const [i, id] of neighbors.slice(0, n - 1).entries())
    sim.state.party.push(person(id, { x: i + 0.52, z: 2.92, level: 1, y: 0.006 }));
  sim.town.outside();
  return sim;
}
// 核对店主、全体顾客、两个门口和不同高低的顾客通道。
export async function shopping(ctx) {
  const { page, capture } = ctx;
  for (const name of ['ramen', 'market']) {
    const sim = party();
    sim.town.travel(name);
    for (let i = 0; i < 450 && sim.state.place === 'map'; i++) sim.advance(sim.state.updated + 100, true);
    assert.equal(sim.state.place, name);
    await loadFixture(ctx, sim);
    const staff = name === 'ramen' ? 'grok-girl' : 'doubao-girl';
    assert.equal(await page.getAttribute('#apartment', 'data-owner'), staff);
    assert.equal(await page.getAttribute('#apartment', 'data-service'), 'counter');
    assert.equal(await page.locator('#residents [data-person="' + staff + '"]').count(), 1);
    assert.equal(await page.getAttribute('#apartment', 'data-members'), '4');
    await capture(name + '-arrival');
    await skip(page, 18);
    await capture(name + '-dine');
    await page.click('#plus');
    await page.click('#plus');
    await page.waitForSelector('#apartment:not([data-moving])');
    await capture(name + '-dine-near');
    await skip(page, 2.34);
    await capture(name + '-service');
    await verifyPicture(page, name);
    await page.click('#map');
    await page.waitForSelector('body[data-location="map"]');
    await page.waitForSelector('#travel', { state: 'hidden' });
    assert.equal(await page.locator('#residents [data-party]').count(), 4);
    const pins = await page.locator('#residents [data-party]:visible').allTextContents();
    assert.deepEqual(
      pins.sort(),
      roster
        .slice(0, 4)
        .map((p) => p.names['zh-CN'])
        .sort(),
    );
    assert.ok((await page.locator('#residents [data-friend]:not([data-party]):visible').count()) > 0);
    const rects = await page
      .locator('#residents span:visible')
      .evaluateAll((labels) => labels.map((b) => b.getBoundingClientRect().toJSON()));
    assert.ok(
      rects.every((a, i) =>
        rects
          .slice(0, i)
          .every((b) => a.left >= b.right || a.right <= b.left || a.top >= b.bottom || a.bottom <= b.top),
      ),
    );
    await capture(name + '-return');
    // 以下只改临时存档的本地时间，在同一个店内跨越整点，检查休班、自助、复工和昼夜独立性。
    const opening = name === 'ramen' ? 17 : 8;
    const closing = name === 'ramen' ? 14 : 16;
    for (const [hour, staffed] of [
      [closing, true],
      [opening, false],
    ]) {
      const data = sim.snapshot();
      data.updated = new Date(2026, 5, 1, hour, 0, 0).getTime() - 1100;
      const snapshot = simulation(layout, data, { now: data.updated, excursions });
      await loadFixture(ctx, snapshot, staffed ? 'night' : 'day');
      // 当前场景内必须只有一套真实的当班骨架，不能把员工也塞进顾客队列。
      async function checkService(on) {
        await page.waitForSelector('#apartment[data-service="' + (on ? 'counter' : 'self') + '"]');
        assert.equal(await page.getAttribute('#apartment', 'data-owner'), on ? staff : null);
        assert.equal(await page.getAttribute('#apartment', 'data-members'), '4');
        const count = await page.locator('#residents [data-person="' + staff + '"]').count();
        assert.ok(on ? count === 1 : count <= 1);
      }
      await checkService(staffed);
      await page.click(staffed ? '#day' : '#night');
      await checkService(staffed);
      await skip(page, 1.2);
      await checkService(!staffed);
      await capture(name + (staffed ? '-self' : '-start'));
    }
  }
}

// 每一处指令都通过实际的射线拾取发出，避免测试代码绕过钢琴、桌面和椅背。
async function pointAt(ctx, id) {
  const { page, project } = ctx;
  const p = itemById.get(id);
  await page.click('[data-level="' + p.level + '"]');
  await page.click('#top');
  await page.waitForSelector('#apartment:not([data-moving])');
  const coords = await project(p.level, p.x, p.z, 0.4);
  await page.mouse.move(...coords);
  const action = await page.getAttribute('#apartment', 'data-action');
  assert.equal(action, id, '点击目标 ' + id);
  return coords;
}
// 冻结生活时钟，逐次核对本次点击发出的新指令，不能误把画布上的旧家具当成地图小牌。
async function direct(ctx, id) {
  const coords = await pointAt(ctx, id);
  const before = await ctx.page.evaluate(() => window.writeCount);
  await ctx.page.mouse.click(...coords);
  await ctx.page.waitForFunction((count) => window.writeCount > count, before);
  const p = (await ctx.saved()).life.party[0];
  // 坐下后必须先起身，下一件家具会先排入 next，不能取消起身或重复原地动作。
  const command = p.next ?? p.job?.next ?? p.job;
  assert.equal(command?.site, id, '家具指令仍停留在 ' + p.site + '，点击目标为 ' + id);
  assert.equal(command.manual, true);
}
// 使用真实场景时间推进至指定姿势，保留实际走过的中间楼层和落脚位置。
async function until(page, condition, limit = 60) {
  const frames = [];
  for (let i = 0; i < limit; i++) {
    const data = await page.evaluate(() => {
      const canvas = document.querySelector('#apartment');
      return [
        canvas.dataset.actorFloor,
        canvas.dataset.activity,
        canvas.dataset.actorPlace,
        canvas.dataset.doorOpen,
        canvas.dataset.members,
        canvas.dataset.residents,
      ];
    });
    frames.push(data);
    if (condition(data)) return frames;
    await skip(page, 1.19);
  }
  throw Error('未到达目标 ' + JSON.stringify(frames.slice(-4)));
}
// 沙发到跑步机、钢琴、电脑；用户手动转开镜头后由定位键重新跟随。
export async function residents(ctx) {
  const { page, capture, saved } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadFixture(ctx, fixture());
  await verifyPicture(page, '龙娘首帧');
  assert.equal(await page.getAttribute('#apartment', 'data-residents'), '1');
  const start = await pointAt(ctx, 'sofa');
  await page.mouse.down();
  await page.mouse.move(start[0] + 62, start[1] + 35, { steps: 3 });
  await page.mouse.up();
  await skip(page, 0.32);
  assert.equal((await saved()).life.party[0].job, null);
  await direct(ctx, 'sofa');
  await until(page, ([l, id]) => id === 'sofa' && l === '1');
  await skip(page, 2.17);
  await zoom(page, 2);
  await capture('seated');
  await direct(ctx, 'runner');
  const leaving = (await saved()).life.party[0];
  assert.equal(leaving.site, 'sofa');
  assert.equal(leaving.mode, 'exit');
  assert.equal(leaving.next.site, 'runner');
  assert.equal(await page.getAttribute('body', 'data-floor'), '2');
  assert.equal(await page.getAttribute('#locate', 'aria-pressed'), 'false');
  await page.click('#locate');
  const record = await until(page, ([l, id]) => id === 'runner' && l === '2');
  assert.ok(record.some(([l, action]) => l === '1' && action === 'walk'));
  assert.ok(record.some(([l, action]) => l === '2' && action === 'walk'));
  await skip(page, 1.89);
  await zoom(page);
  await capture('working-out');
  await direct(ctx, 'grand');
  // 手动选层后保留观察位置，定位才恢复当前住户。
  await page.mouse.move(606, 417);
  await page.mouse.down();
  await page.mouse.move(709, 416);
  await page.mouse.up();
  assert.equal(await page.getAttribute('#locate', 'aria-pressed'), 'false');
  await skip(page, 4);
  assert.equal(await page.getAttribute('body', 'data-floor'), '3');
  assert.equal(await page.getAttribute('#apartment', 'data-actor-floor'), '2');
  await page.click('#locate');
  assert.equal(await page.getAttribute('body', 'data-floor'), '2');
  await until(page, ([l, id]) => id === 'grand' && l === '3');
  await skip(page, 2.26);
  await zoom(page);
  await capture('piano-seat');
  await direct(ctx, 'desk');
  await page.click('#locate');
  const descent = await until(page, ([l, id]) => id === 'desk' && l === '1');
  assert.ok(descent.some(([l]) => l === '2'));
  await skip(page, 2.27);
  await zoom(page, 3);
  const code = await capture('desktop-typing');
  await skip(page, 7.52);
  const journal = await capture('desktop-journal');
  await skip(page, 7);
  const film = await capture('desktop-film');
  assert.ok(!code.equals(journal) && !journal.equals(film) && !film.equals(code));
  assert.deepEqual((await saved()).layout, layout);
  // 演练三楼有三位邻居按铃，上下门口都只能触发一次。
  const visiting = atStation('grand');
  assert.equal(visiting.home.visit(neighbors.slice(0, 3)), true);
  await loadFixture(ctx, visiting, 'golden');
  await until(page, ([, , , door]) => door === 'true');
  // 相机保持自由时仍在三楼。先检查遮挡，再切回真实所在楼层核实可见的四人。
  assert.equal(await page.getAttribute('#apartment', 'data-visible-actors'), '0');
  await page.click('[data-level="1"]');
  await page.waitForSelector('#apartment[data-visible-actors="4"]');
  await capture('greeting');
  await page.keyboard.press('f');
  assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'true');
  await until(page, ([, , , door, group, count]) => door === 'false' && group === '4' && count === '4');
  await skip(page, 14);
  assert.equal(await page.getAttribute('#apartment', 'data-visible-actors'), '4');
  await capture('house-party');
  await verifyPicture(page, '四人同屏');
  assert.equal((await saved()).life.party.length, 4);
}

// 地图的实际页面操作。切回地图、从中途重新寻路和查看另一场景都不直接改写角色坐标。
export async function journey(ctx) {
  const { page, saved, capture, arrived, march } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const sim = fixture(143);
  sim.home.visit(neighbors.slice(0, 3));
  sim.advance(epoch + 43800, true);
  assert.equal(sim.state.visit.stage, 'stay');
  await loadFixture(ctx, sim);
  await page.click('#map');
  await arrived('map');
  assert.equal(await page.isVisible('#lighting'), true);
  assert.equal(await page.locator('#motion,#edit').count(), 0);
  assert.equal(await page.isVisible('#map'), false);
  const team = (await saved()).life.party.map((p) => p.id);
  const labels = await page.locator('#residents span:visible').allTextContents();
  assert.ok(labels.some((v) => v.startsWith('龙娘')));
  assert.equal(team.length, 4);
  const departure = await saved();
  await capture('depart');
  // 指令发出后保留一段可观察的地图移动，先点店名，再点街边空地改变方向。
  await page.click('[data-destination=ramen]');
  await skip(page, 3.591);
  const first = await saved();
  assert.equal(first.life.journey.entry, 'ramen');
  assert.equal(await page.getAttribute('body', 'data-location'), 'map');
  await capture('street-walk');
  await page.click('#home');
  await skip(page, 0.146);
  const box = await page.locator('#apartment').boundingBox();
  // 原来用于改道的点现在位于中央公园，先验证公园可点，再从西侧空地发出普通步行指令。
  await page.mouse.click(box.x + 0.481 * box.width, box.y + 0.801 * box.height);
  assert.equal((await saved()).life.journey.entry, 'central');
  await page.mouse.click(box.x + 0.375 * box.width, box.y + 0.794 * box.height);
  await skip(page, 0.33);
  const ground = await saved();
  assert.equal(ground.life.journey.entry, null);
  assert.ok(ground.life.journey.goal);
  assert.ok(first.life.party[0].x > departure.life.party[0].x + 1.211, '行走后应离开住宅');
  assert.ok(
    Math.hypot(
      ground.life.party[0].x - first.life.party[0].x,
      ground.life.party[0].z - first.life.party[0].z,
    ) < 0.398,
    '改道起点应连续',
  );
  await capture('reroute');
  await skip(page, 2.24);
  await page.click('#home');
  await skip(page, 0.11);
  await page.mouse.click(box.x + 0.616 * box.width, box.y + 0.315 * box.height);
  const third = await saved();
  assert.notDeepEqual(ground.life.journey.goal, third.life.journey.goal);
  assert.equal(third.life.journey.entry, null);
  await skip(page, 1.229);
  await page.click('#home');
  await skip(page, 0.184);
  await page.click('[data-destination=ramen]');
  await skip(page, 4.219);
  await page.click('#back');
  await arrived('home');
  assert.equal(await page.getAttribute('#locate', 'aria-pressed'), 'false');
  assert.equal(await page.getAttribute('#apartment', 'data-actor-place'), 'map');
  await until(page, ([, , place]) => place === 'ramen', 70);
  assert.equal(await page.getAttribute('body', 'data-location'), 'home');
  await capture('home-with-party-away');
  await page.click('#locate');
  await arrived('ramen');
  await skip(page, 14.737);
  await capture('locate-in-ramen');
  assert.deepEqual(
    (await saved()).life.party.map((p) => p.id),
    team,
  );
  await page.click('#map');
  await arrived('map');
  await page.click('[data-destination=market]');
  await skip(page, 6.371);
  const before = await saved();
  assert.equal(before.life.journey.entry, 'market');
  // 过街期间隐藏，恢复后准确接续，不能重回店前起点。
  await page.evaluate(() => window.setState({ visible: false, dark: false }));
  const suspended = await saved();
  await page.evaluate(() => {
    window.roomTime += 3200;
    window.setState({ visible: true, dark: false });
  });
  await skip(page, 0.45);
  assert.notEqual((await saved()).life.party[0].x, suspended.life.party[0].x);
  await march('market');
  await arrived('market');
  await skip(page, 18.6);
  assert.deepEqual(
    (await saved()).life.party.map((p) => p.id),
    team,
  );
  await capture('party-market');
  await page.click('#map');
  await arrived('map');
  await page.click('[data-destination=home]');
  await march('home');
  await arrived('home');
  await skip(page, 13.95);
  await capture('return-home');
  assert.deepEqual(
    (await saved()).life.party.map((p) => p.id),
    team,
  );
  assert.deepEqual((await saved()).layout, layout);
}

// 六语、窄窗与深浅主题。只改变测试页所见本地时间，实际离线计时保持固定。
export async function timing(ctx) {
  const { page, saved, capture, ready, arrived, march } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadFixture(ctx, fixture());
  await page.evaluate(() => {
    const NativeDate = Date;
    window.hour = 11;
    window.Date = class extends NativeDate {
      // 只在没有构造参数时模拟照明参考时间。
      constructor(...args) {
        super(...(args.length ? args : [2026, 2, 13, window.hour, 0, 0]));
      }
    };
  });
  await page.click('#prefs');
  await page.click('[data-clock=auto]');
  await page.click('#close-settings');
  // 真实休眠唤醒入口需要在每一处重新读取时间。
  async function local(hour, expected) {
    const start = (await saved()).life.clock;
    const guarded = await page.evaluate((h) => {
      window.setState({ visible: false, dark: false });
      window.hour = h;
      window.setState({ visible: true, dark: false });
      return (
        !document.querySelector('#travel').hidden &&
        document.querySelector('#apartment').getAttribute('aria-busy') === 'true'
      );
    }, hour);
    // 同一时段的 data-time 可能早已匹配。先确认重显期间遮罩仍在，再等待实际着色结束，避免把加载层误当房间取样。
    assert.equal(guarded, true);
    await ready();
    await page.waitForFunction(
      (value) => document.querySelector('#apartment').dataset.time === value,
      expected,
    );
    assert.equal(await page.isVisible('#lighting'), false);
    assert.equal((await saved()).life.clock, start);
    await verifyPicture(page, '时段恢复 ' + expected);
  }
  await local(12, 'day');
  await local(18, 'golden');
  await local(22, 'night');
  await page.click('#map');
  await arrived('map');
  assert.equal(await page.getAttribute('#apartment', 'data-time'), 'night');
  assert.equal(await page.isVisible('#lighting'), false);
  // 在地图打开问答后切到后台再恢复，Esc 只能退一层。
  await page.click('#qa');
  await page.evaluate(() => {
    window.setState({ visible: false, dark: true });
    window.setState({ visible: true, dark: false });
  });
  await checkPage(page, 'qa-page');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#qa:focus').count(), 1);
  assert.equal(await page.title(), '城市地图');
  assert.equal(await page.getAttribute('body', 'data-location'), 'map');
  assert.equal(await page.isVisible('#travel'), false);
  await local(6, 'golden');
  await page.click('[data-destination=ramen]');
  await march('ramen');
  await arrived('ramen');
  assert.equal(await page.getAttribute('#apartment', 'data-time'), 'golden');
  await local(11, 'day');
  await page.click('#prefs');
  await page.click('[data-clock=custom]');
  await page.click('#close-settings');
  await page.click('#night');
  await page.click('#map');
  await arrived('map');
  assert.equal(await page.getAttribute('#apartment', 'data-time'), 'night');
  assert.equal(await page.isVisible('#lighting'), true);
  // 字号较长的英文和韩文也按同样的标题、状态和开关检查。
  const locales = ['zh-CN', 'zh-HK', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR'];
  for (const [i, locale] of locales.entries()) {
    const narrow = i % 2 === 1;
    await page.setViewportSize(narrow ? { width: 404, height: 579 } : { width: 1040, height: 726 });
    await page.evaluate((locale) => {
      sessionStorage.setItem('locale', locale);
    }, locale);
    await loadFixture(ctx, fixture());
    await page.evaluate((dark) => window.setState({ visible: true, dark }), narrow);
    assert.equal(await page.getAttribute('html', 'lang'), locale);
    await page.click('#qa');
    await checkPage(page, 'qa-page');
    assert.equal(await page.locator('#qa-page dd').count(), 4);
    assert.doesNotMatch(await page.locator('#qa-page').innerText(), /半天|半日|half a day|반나절/);
    await capture('qa-' + locale);
    // 问答正文可滚动。露出半个像素时浏览器也可能认为号码已可见，实际滚到底部再检查整行和固定返回键。
    const number = page.locator('#qa-page strong');
    await number.scrollIntoViewIfNeeded();
    const before = await number.boundingBox();
    const scroll = page.locator('#qa-page .page-scroll');
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    const frame = await scroll.boundingBox();
    const last = await number.boundingBox();
    const back = await page.locator('#close-qa').boundingBox();
    console.log('问答末行', locale, before.y + before.height, last.y + last.height, frame.y + frame.height);
    assert.ok(await number.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
    assert.ok(last.y >= frame.y && last.y + last.height < frame.y + frame.height);
    assert.ok(back.y >= 0 && back.y + back.height <= frame.y);
    await number.dblclick();
    assert.equal(await page.evaluate(() => window.getSelection().toString().trim()), '1093312010');
    await capture('feedback-' + locale);
    await page.click('#close-qa');
    await page.click('#prefs');
    await checkPage(page, 'settings');
    assert.equal(await page.locator('#decorate').count(), 0);
    const dims = await page
      .locator('#settings')
      .evaluate((d) => [d.scrollWidth, d.clientWidth, d.scrollHeight, d.clientHeight]);
    assert.ok(dims[0] <= dims[1] + 1 && dims[2] <= dims[3] + 1, locale + ' 设置溢出 ' + dims);
    await capture('prefs-' + locale);
    await page.keyboard.press('Escape');
    await page.click('#people');
    await page.waitForSelector('#portrait[aria-busy=false]');
    await capture('roster-' + locale);
    assert.equal(await page.isVisible('#wallet'), false);
    await page.click('#view-profile');
    await page.waitForSelector('#portrait[aria-busy=false]');
    await capture('outfit-' + locale);
    const data = await page.locator('#profiles').evaluate((d) => {
      const labels = Array.from(
        d.querySelectorAll(
          '#profile-title, .purse, .meter, .stats,.bag-heading,.wardrobe,.wardrobe button,.worn,#profile-scroll',
        ),
      );
      return labels
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => [el.textContent, el.scrollWidth, el.clientWidth]);
    });
    assert.deepEqual(data, [], locale + ' 角色卡溢出 ' + JSON.stringify(data));
    // 先读取状态，随后是背包和余额。窄窗要滚到整张信息卡可见，避免只露出上半截。
    const cardPanel = page.locator('.possessions');
    await cardPanel.scrollIntoViewIfNeeded();
    const stats = await cardPanel.locator('#player-stats').boundingBox();
    const bag = await cardPanel.locator('.backpack').boundingBox();
    assert.ok(stats.y + stats.height <= bag.y, locale + ' 状态和背包顺序错误');
    assert.equal(await cardPanel.locator('.bag-heading #wallet:visible').count(), 1);
    if (narrow) {
      // 浏览器只会把元素滚到刚好露出。按实际操作滚到页底，连同卡片下方的留白一起检查。
      const scroll = page.locator('#profile-scroll');
      const before = await cardPanel.boundingBox();
      await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await capture('bag-' + locale);
      const card = await cardPanel.boundingBox();
      const frame = await scroll.boundingBox();
      console.log('窄窗卡片', locale, before.y + before.height, card.y, card.y + card.height);
      assert.ok(card.y >= 49 && card.y + card.height <= 579, locale + ' 窄窗应完整显示状态和背包');
      assert.ok(card.y >= frame.y && card.y + card.height < frame.y + frame.height);
    }
    // 各语言都测最窄纵窗和小型横窗，包含每条装备名称，防止只对短标签适配。
    for (const [width, height] of [
      [320, 530],
      [690, 475],
    ]) {
      await page.setViewportSize({ width, height });
      for (const slot of await page.locator('.wardrobe button').all()) {
        await slot.click();
        assert.ok(
          (await slot.getAttribute('aria-label')).endsWith(await page.locator('#garment-name').textContent()),
        );
      }
      const overflow = await page.locator('#profile-sheet').evaluate((panel) =>
        Array.from(panel.querySelectorAll('button,.worn,.bag-heading,.meter,.purse'))
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => [n.textContent.trim(), n.scrollWidth, n.clientWidth]),
      );
      assert.deepEqual(
        overflow,
        [],
        locale + ' 穿搭或背包超出视口 ' + width + ' ' + JSON.stringify(overflow),
      );
      if (width === 320)
        await page.locator('#profile-scroll').evaluate((s) => (s.scrollTop = s.scrollHeight));
      await capture('compact-' + width + '-' + locale);
    }
    assert.equal(await page.locator('#profile-sheet progress:visible').count(), 5);
    assert.equal(await page.locator('#bag-grid i').count(), 20);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#profile-sheet', { state: 'hidden' });
    assert.equal(await page.locator('#view-profile:focus').count(), 1);
    await page.keyboard.press('Escape');
    await page.waitForSelector('#profiles', { state: 'hidden' });
    await ready();
  }
}
// 故障仅在当前页第一个 WebGL 栅栏和一次重试注入。冻结、换层和恢复均使用真实视图入口。
export async function longLife(ctx) {
  const { page, ready, capture, saved } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadFixture(ctx, atStation('cycle'), 'night');
  await page.evaluate(() => {
    const gl = document.querySelector('#apartment').getContext('webgl2');
    const wait = gl.clientWaitSync.bind(gl);
    window.failed = 0;
    // 仅第一次栅栏查询失败，观察主动重绘。
    gl.clientWaitSync = (...args) => (++window.failed === 1 ? gl.WAIT_FAILED : wait(...args));
    window.setState({ visible: true, dark: true });
  });
  await page.waitForFunction(() => window.failed > 1);
  await verifyPicture(page, '绘制失败一次自动恢复');
  await page.evaluate(() => {
    const gl = document.querySelector('#apartment').getContext('webgl2');
    // 第二次注入持续故障，验证可操作的重试页。
    gl.clientWaitSync = () => gl.WAIT_FAILED;
    window.setState({ visible: true, dark: false });
  });
  await page.waitForSelector('#warning:not([hidden])');
  assert.equal(await page.isEnabled('#back'), true);
  assert.equal(await page.isEnabled('#retry'), true);
  await capture('recoverable');
  await Promise.all([page.waitForNavigation(), page.click('#retry')]);
  await ready();
  await verifyPicture(page, '手动恢复');
  assert.equal(await page.getAttribute('#apartment', 'data-activity'), 'cycle');
  await page.evaluate(() => {
    const gl = document.querySelector('#apartment').getContext('webgl2');
    window.ext = gl.getExtension('WEBGL_lose_context');
    if (!window.ext) throw Error('缺少 WebGL 上下文恢复支持');
    window.ext.loseContext();
  });
  await page.waitForSelector('#warning:not([hidden])');
  await page.evaluate(() => window.ext.restoreContext());
  await page.waitForSelector('#warning[hidden]', { state: 'attached' });
  await ready();
  await verifyPicture(page, '使用器械时上下文恢复');
  assert.equal(await page.locator('#decorate').count(), 0);
  for (const [width, height] of [
    [406, 524],
    [1060, 670],
    [750, 605],
    [1060, 765],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => {
      for (let i = 0; i < 6; i++) {
        window.setState({ visible: false, dark: false });
        window.setState({ visible: true, dark: false });
      }
    });
    await ready();
    await verifyPicture(page, '快速挂载 ' + width);
  }
  // 刚进入城市且加载层仍在时隐藏。底图即使已经建好，隐藏状态也不能凭空揭开遮罩。
  await page.evaluate(() => {
    document.querySelector('#map').click();
    window.setState({ visible: false, dark: false });
  });
  await page.waitForSelector('body[data-location=map]');
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      ),
  );
  assert.equal(await page.getAttribute('#apartment', 'aria-busy'), 'true');
  assert.ok(await page.isVisible('#travel'));
  await page.evaluate(() => window.setState({ visible: true, dark: false }));
  await ready();
  assert.equal(await page.getAttribute('body', 'data-location'), 'map');
  await verifyPicture(page, '后台完成建模后原尺寸重显');
  const sample = party(4);
  sample.town.travel(null, point(6.44, -11.121));
  for (let i = 0; i < 535 && sample.state.party[0].y < 0.2; i++)
    sample.advance(sample.state.updated + 100, true);
  assert.ok(sample.state.party[0].y >= 0.2, '必须实际走到拱桥');
  await loadFixture(ctx, sample);
  await verifyPicture(page, '桥上重开');
  await page.evaluate(() => window.setState({ visible: false, dark: false }));
  const previous = await saved();
  await page.evaluate(() => {
    window.roomTime += 600000;
    sessionStorage.setItem('fixedTime', String(window.roomTime));
  });
  await page.reload();
  await ready();
  const after = await saved();
  assert.ok(Math.abs(after.life.clock - previous.life.clock - 600) < 0.013);
  assert.equal(after.life.updated - previous.life.updated, 600000);
  assert.deepEqual(after.layout, previous.layout);
  assert.deepEqual(after.clock, previous.clock);
  assert.equal(await page.getAttribute('body', 'data-location'), after.life.place);
  assert.equal(await page.getAttribute('#apartment', 'data-actor-place'), after.life.place);
  await verifyPicture(page, '十分钟离线推演');
  await capture('away-ten-minutes');
  await page.evaluate(() => {
    window.setState({ visible: false, dark: true });
    window.setState({ visible: true, dark: true });
  });
  assert.equal((await saved()).life.clock, after.life.clock);
  // 不认识的模拟版本不覆盖原来的家具和时钟。
  await page.evaluate(() => {
    window.setState({ visible: false, dark: false });
    const data = JSON.parse(sessionStorage.getItem('save'));
    data.life.version = 999;
    sessionStorage.setItem('save', JSON.stringify(data));
  });
  await page.reload();
  await page.waitForSelector('#warning:not([hidden])');
  assert.equal((await saved()).life.version, 999);
  assert.equal(await page.evaluate(() => window.writeCount ?? 0), 0);
}

// 从签名视图中装配住宅并检查所有顶点、变换矩阵和实际网格射线。在无头测试页内独立构造，不访问宿主。
export async function survey(ctx) {
  const { page } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const report = await page.evaluate(async () => {
    const T = await import('./vendor/three.module.min.js');
    const { defaults, onFloor, RISE, footprint } = await import('./layout.js');
    const { createScene } = await import('./scene.js');
    const { furnitureHit } = await import('./life/hit.js');
    const { fittings } = await import('./life/stations.js');
    const c = document.createElement('canvas');
    c.style.cssText = 'position:absolute;left:0;top:0;width:960px;height:640px';
    document.body.append(c);
    const layout = defaults(),
      scene = createScene(c, layout, () => {}),
      hit = furnitureHit(scene);
    const missing = [],
      invalid = [],
      occluded = [];
    const inspected = new Set();
    let vertices = 0,
      total = 0,
      fixed = 0;
    // 一个不可见部件也可能影响整组的裁剪球和轮廓。遍历 position、normal、uv 及每个部件的世界矩阵。
    function inspect(world) {
      world.updateMatrixWorld(true);
      world.traverse((m) => {
        if (!m.matrixWorld.elements.every(Number.isFinite)) invalid.push(m.name || m.uuid);
        if (!m.geometry || inspected.has(m.geometry)) return;
        inspected.add(m.geometry);
        const g = m.geometry;
        vertices += g.attributes.position.count;
        for (const [name, attribute] of Object.entries(g.attributes)) {
          if (attribute.array.some((n) => !Number.isFinite(n)))
            invalid.push([m.userData.piece?.id ?? m.name, name]);
        }
      });
    }
    // 沿家具上方、侧前和背后做实际射线检测，禁止靠写死外框穿透其它器具。
    function selectable(level, id, x, z, y, w, d) {
      const lens = scene.active.lens;
      for (const [dx, dz] of [
        [0, 0],
        [0.28, 0.23],
        [-0.31, 0.24],
        [0.21, -0.28],
        [-0.3, -0.26],
        [0.42, 0],
        [0, -0.4],
        [0, 0.422],
        [-0.426, 0],
        [0.36, 0.365],
        [-0.349, 0.367],
        [-0.38, -0.372],
        [0.352, -0.368],
      ]) {
        const pos = new T.Vector3(x + w * dx, (level - 1) * RISE + y, z + d * dz).project(lens.camera);
        if (Math.abs(pos.x) > 1 || Math.abs(pos.y) > 1) continue;
        const px = (pos.x + 1) * c.clientWidth * 0.5,
          py = (1 - pos.y) * c.clientHeight * 0.5;
        const via = scene.destination(px, py) ?? hit('home', level, px, py);
        if (via === id) return true;
      }
      return false;
    }
    try {
      for (const level of [1, 2, 3]) {
        scene.floor(level);
        scene.top();
        scene.draw();
        let rows = onFloor(level)
          .map((p) => {
            const [x, z, w, d] = footprint(p, layout[p.id]);
            return [p.id, x, z, 0.364, w, d, false];
          })
          .concat(
            fittings.filter((p) => p.level === level).map((p) => [p.id, p.x, p.z, p.y, p.w, p.d, true]),
          );
        for (const [j, angle] of [0, 1, -1, 2, 3].entries()) {
          if (j) {
            scene.home();
            scene.interrupt();
            scene.active.lens.floor(level);
            scene.orbit((angle * 1.25) / 0.00754, angle === 2 ? -0.25 / 0.00543 : 0);
            scene.draw();
          }
          rows = rows.filter(([id, x, z, y, w, d, fit]) => {
            const ok = selectable(level, id, x, z, y, w, d);
            if (ok) {
              if (fit) fixed++;
              else total++;
            }
            return !ok;
          });
        }
        for (const [id, x, z, y, w, d, fit] of rows) {
          if (fit) {
            const lens = scene.active.lens;
            // 从正面接近画框，不能拿剖掉整面墙之后的空白位置冒充点击。
            lens.floor(level);
            // 按实际站点的方向查看墙面；四个方位都剖开后仍不可见才判为失败。
            let seen = false;
            for (const rotation of [0, 1, -1, 2]) {
              lens.floor(level);
              lens.orbit((rotation * 1.32) / 0.00754, 0);
              const nearX = id === 'guestClock' ? x - 0.552 : x + 0.43;
              lens.track(nearX, (level - 1) * RISE + 0.843, z + 0.654, 0.02, true);
              scene.draw();
              if (selectable(level, id, x, z, y, w, d)) {
                seen = true;
                break;
              }
            }
            if (seen) fixed++;
            else occluded.push(id);
          } else missing.push(id);
        }
      }
      inspect(scene.active.world);
      inspect(scene.active.life.world);
    } finally {
      scene.dispose();
      c.remove();
    }
    return { missing, invalid, occluded, total, fixed, geometry: inspected.size, vertices };
  });
  console.log('全部室内几何与交互检测', report);
  assert.deepEqual(report.invalid, []);
  assert.deepEqual(report.missing, []);
  assert.equal(report.total, 92);
  assert.deepEqual(report.occluded, []);
  assert.equal(report.fixed, 46);
}

// 性能测量只安装在临时页面。记录真实 GL 资源创建释放、主画布提交帧和首次可绘制时间。
export function instruments() {
  const stats = (window.graphicsReport = {
    frames: [],
    portrait: [],
    draws: 0,
    live: {},
    peak: {},
    ready: 0,
    first: 0,
  });
  const ids = new WeakSet();
  const gl = WebGL2RenderingContext.prototype;
  for (const k of ['Buffer', 'Texture', 'VertexArray', 'Program', 'Framebuffer', 'Renderbuffer']) {
    stats.live[k] = 0;
    stats.peak[k] = 0;
    for (const kind of ['create', 'delete']) {
      const key = kind + k,
        original = gl[key];
      if (!original) continue;
      // 只观察浏览器原生返回的对象，重复释放不能当成新的释放。
      gl[key] = function (...args) {
        const result = original.apply(this, args);
        if (kind === 'create' && result) {
          ids.add(result);
          stats.live[k]++;
          stats.peak[k] = Math.max(stats.peak[k], stats.live[k]);
        }
        if (kind === 'delete' && args[0] && ids.delete(args[0])) stats.live[k]--;
        return result;
      };
    }
  }
  // 计划帧开始后直到下一次刷新都算作同一个提交窗口。
  let stamp = 0;
  const raf = window.requestAnimationFrame.bind(window);
  // 把绘制调用归到浏览器实际帧。
  window.requestAnimationFrame = (cb) =>
    raf((t) => {
      stamp = t;
      cb(t);
    });
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const original = gl[k];
    // 只统计住宅画布，独立预览不应掩盖住宅停绘。
    gl[k] = function (...args) {
      if (this.canvas.id === 'portrait' && stats.portrait.at(-1) !== stamp) stats.portrait.push(stamp);
      if (this.canvas.id === 'apartment') {
        if (stats.frames.at(-1) !== stamp) stats.frames.push(stamp);
        stats.draws++;
      }
      return original.apply(this, args);
    };
  }
  const observer = new MutationObserver(() => {
    if (document.body?.dataset.ready !== 'true') return;
    stats.ready ||= performance.now();
    if (document.querySelector('#travel')?.hidden || !document.querySelector('#travel')) {
      observer.disconnect();
      raf(() =>
        raf(() => {
          stats.first = performance.now();
        }),
      );
    }
  });
  observer.observe(document, {
    subtree: true,
    attributes: true,
    attributeFilter: ['hidden', 'data-painted', 'data-ready'],
  });
}
// 同一款 Headless Shell、相同分辨率和设备上采集住宅、地图、商户、九位朋友展示台的独立样本。
export async function performance(ctx) {
  const { page, reference, capture } = ctx;
  const client = await page.context().newCDPSession(page);
  await page.waitForFunction(() => window.graphicsReport.first > 0);
  await verifyPicture(page, '首帧性能样本');
  // 主动回收测试内核未引用堆对象，不使用桌面或外部进程指标推测使用量。
  async function memory() {
    await client.send('HeapProfiler.collectGarbage');
    const data = await client.send('Runtime.getHeapUsage');
    return {
      jsMiB: Math.round(data.usedSize / 104858) / 10,
      backingMiB: Math.round(data.backingStorageSize / 104858) / 10,
    };
  }
  // 只计有真实 WebGL 提交的一帧，静态房屋没有提交时返回零。
  async function sample(name, ms = 1520) {
    await page.waitForTimeout(312);
    const result = await page.evaluate(async (duration) => {
      const stats = window.graphicsReport;
      const first = stats.frames.length,
        draws = stats.draws;
      const t0 = performance.now();
      await new Promise((resolve) => setTimeout(resolve, duration));
      const elapsed = performance.now() - t0;
      const frames = stats.frames.slice(first);
      const delta = frames
        .slice(1)
        .map((f, i) => f - frames[i])
        .sort((a, b) => a - b);
      return {
        readyMs: Math.round(stats.ready),
        composedMs: Math.round(stats.first),
        frames: frames.length,
        medianMs: +(delta[Math.floor(delta.length * 0.5)] ?? 0).toFixed(2),
        p95Ms: +(delta[Math.floor(delta.length * 0.95)] ?? 0).toFixed(2),
        framesPerSec: +((frames.length * 1000) / elapsed).toFixed(1),
        drawsPerFrame: Math.round((stats.draws - draws) / Math.max(1, frames.length)),
        live: stats.live,
      };
    }, ms);
    Object.assign(result, await memory());
    console.log('实测', name, JSON.stringify(result));
    assert.ok(result.composedMs > 0);
    return result;
  }
  const first = await sample('one');
  await page.evaluate(() => window.setState({ visible: false, dark: false, volume: 0 }));
  assert.equal((await sample('hidden', 668)).frames, 0);
  await page.evaluate(() => window.setState({ visible: true, dark: false, volume: 0 }));
  if (reference) {
    await page.click('#map');
    await ctx.arrived('map');
    await sample('old-town');
    await page.click('[data-destination=ramen]');
    await ctx.arrived('ramen');
    await sample('old-ramen');
    await client.detach();
    return;
  }
  assert.ok(first.frames > 5);
  // 使用同一台渲染器反复切换全部九人，关闭预览后不应保留上一人的 GPU 缓冲区。
  const memoryRows = [];
  for (let i = 0; i < 3; i++) {
    await page.click('#people');
    for (const [j, item] of roster.entries()) {
      if (j) await page.click('#next-actor');
      await page.waitForSelector('#portrait[aria-busy=false]');
      assert.equal(await page.locator('#profile-title').textContent(), item.names['zh-CN']);
      if (item.id === 'claude-girl') {
        await page.locator('#profile-title').dblclick();
        assert.equal(await page.evaluate(() => window.getSelection().toString()), '');
      }
    }
    if (i === 0) assert.equal((await sample('behind-profile', 521)).frames, 0, '预览期间住宅仍在绘制');
    await page.click('#close-profiles');
    memoryRows.push(await sample('preview-' + i, 513));
  }
  for (const k of ['Texture', 'Buffer', 'Program', 'VertexArray']) {
    const counts = memoryRows.map((q) => q.live[k]);
    assert.ok(counts[2] <= counts[0] + 3, k + ' 在关闭预览后增长 ' + counts);
  }
  const sim = party();
  await loadFixture(ctx, sim);
  await sample('map-group');
  sim.town.travel('ramen');
  untilStore(sim, 'ramen');
  sim.advance(sim.state.updated + 17000, true);
  await loadFixture(ctx, sim);
  await sample('five-ramen');
  await capture('performance-ramen');
  const home = fixture();
  home.home.visit(neighbors.slice(0, 3));
  home.advance(home.state.updated + 21300, true);
  await loadFixture(ctx, home);
  await sample('four-home');
  const gym = atStation('runner');
  await loadFixture(ctx, gym);
  await zoom(page, 2);
  await sample('gym-reflection');
  await client.detach();
}
// 按正常步态抵达商店，分离进店前的行走与渲染采样。
function untilStore(sim, place) {
  for (let i = 0; i < 480 && sim.state.place !== place; i++) sim.advance(sim.state.updated + 100, true);
  assert.equal(sim.state.place, place);
}

// 访客按各自的真实路线先后到位。用同一间健身房观察不同服装、尾巴和器械同时活动的情况。
export async function gymVisits(ctx) {
  const { page, project, capture, changedPixels, saved } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let pairs = 0;
  const unique = new Set();
  for (let i = 0; i < neighbors.length; i++) {
    for (const ids of [
      ['rack', 'station', 'runner'],
      ['cycle', 'yoga'],
    ]) {
      // 每个站位都取自行走、到达并开始动作后的状态，组合时只保留一份主人和不同的来客。
      const sim = fixture(33);
      // 两位店员也要逐台验收，组合访客的存档统一在两家店都休班的夜间重开。
      sim.state.updated = new Date(2026, 5, 1, 22, 1).getTime();
      sim.state.party[0].until = 2000;
      sim.state.visit = { stage: 'stay', time: 0, duration: 172 };
      for (const [index, id] of ids.entries()) {
        const neighbor = neighbors[(i + index) % neighbors.length];
        const member = atStation(id, neighbor).state.party[1];
        assert.equal(member.mode, 'use');
        assert.equal(member.level, 2);
        assert.equal(member.site, id);
        sim.state.party.push(member);
        unique.add(neighbor + '/' + id);
      }
      await loadFixture(ctx, sim);
      await page.click('[data-level="2"]');
      await page.mouse.dblclick(...(await project(2, -4.801, -1.418, 0, false, false)));
      await page.waitForSelector('#apartment:not([data-moving])');
      assert.equal(await page.getAttribute('#apartment', 'data-residents'), String(ids.length + 1));
      assert.equal(await page.getAttribute('body', 'data-floor'), '2');
      const actors = (await saved()).life.party.slice(1);
      assert.deepEqual(
        actors.map((p) => p.site),
        ids,
      );
      const name = i + '-' + ids[0];
      await verifyPicture(page, name);
      const a = await capture('gym-' + name);
      await skip(page, 0.46);
      const b = await capture('next-' + name);
      const diff = await changedPixels(a, b);
      assert.ok(diff.total > 110 && diff.fraction < 0.24, '器械或人物姿态未按时钟更新 ' + name);
      console.log(
        '访客器械',
        name,
        actors.map((p) => p.id + '/' + p.site),
        diff.total,
      );
      pairs += ids.length;
    }
  }
  assert.equal(pairs, 40);
  assert.equal(unique.size, 40);
  // 再查看第一位朋友按铃、主人解锁和开门后的实际门口。等候期间不手动改变门扇。
  const door = fixture();
  door.home.visit(neighbors.slice(0, 3));
  for (const [i, name] of ['ring', 'unlock', 'welcome'].entries()) {
    // 对准动作时钟采样，避免靠改动演员位置来检查手掌和门锁。
    function aligned() {
      if (i === 2) return door.state.visit.stage === 'inside';
      const p = door.state.party[i ? 0 : 1];
      return p.mode === 'wait' && p.job?.aligned && p.time >= 0.37;
    }
    for (let j = 0; j < 3000 && !aligned(); j++) door.advance(door.state.updated + 11, true);
    assert.ok(aligned() && door.state.door === (i === 2));
    await loadFixture(ctx, door, 'golden');
    await page.click('#home');
    await page.mouse.dblclick(...(await project(1, 10.57, -0.432, 1.13, false, false)));
    await page.waitForSelector('#apartment:not([data-moving])');
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), String(i === 2));
    await capture('entrance-' + name);
  }
}

// 使用连续流逝的临时时钟，在同一场地、同一来客组合下比较有提交的真实帧，不用回调频率替代帧率。
export async function smooth(ctx) {
  const { page } = ctx;
  const rows = [];
  // 从固定恢复点起按一倍速运行，重复抽查运动和跟随取景，预览与主场景分开记录。
  async function run(sim, follow = false) {
    await loadFixture(ctx, sim);
    if (follow) {
      await page.click('#locate');
      await page.waitForSelector('#apartment:not([data-moving])');
    }
    await page.evaluate(() => {
      const real = performance.now();
      // 本用例只替换临时页面的模拟时钟。
      Date.now = () => window.roomTime + Math.floor(performance.now() - real);
    });
  }
  // 逐次采样主场景或预览的实际 GL 调用及浏览器帧间隔。
  async function record(label, portrait = false) {
    await page.waitForTimeout(574);
    const row = await page.evaluate(
      async ({ label, portrait }) => {
        const stats = window.graphicsReport,
          t0 = performance.now(),
          start = stats.draws,
          list = portrait ? stats.portrait : stats.frames;
        const i0 = list.length,
          begin = stats.frames.length;
        const refresh = [];
        // 记录浏览器实际调度，便于分辨图形提交间隔和系统帧间隔。
        while (performance.now() - t0 < 3260)
          refresh.push(await new Promise((resolve) => requestAnimationFrame(resolve)));
        const elapsed = performance.now() - t0,
          frames = list.slice(i0);
        const gaps = frames
          .slice(1)
          .map((t, i) => t - frames[i])
          .sort((a, b) => a - b);
        // 所有时长保留到十分之一毫秒。
        const round = (x) => Math.round(x * 10) / 10;
        return {
          label,
          elapsed: round(elapsed),
          fps: round((1000 * frames.length) / elapsed),
          refresh: round((1000 * refresh.length) / elapsed),
          median: round(gaps[Math.floor(gaps.length * 0.5)]),
          p95: round(gaps[Math.floor(gaps.length * 0.95)]),
          slow: gaps.filter((g) => g > 45).length,
          max: round(gaps.at(-1)),
          draws: round((stats.draws - start) / frames.length),
          home: stats.frames.length - begin,
        };
      },
      { label, portrait },
    );
    console.log('连续样本', JSON.stringify(row));
    assert.ok(row.fps > 0 && row.max > 0, label + ' 没有绘制');
    if (portrait) assert.equal(row.home, 0, '预览时仍有场景提交');
    rows.push(row);
  }
  const sim = fixture();
  sim.interact('grand');
  await run(sim);
  await record('house');
  await page.click('#people');
  await page.waitForSelector('#portrait[aria-busy=false]');
  await record('preview', true);
  await page.click('#close-profiles');
  await run(sim, true);
  await record('follow');
  const map = party();
  map.town.travel('ramen');
  await run(map);
  await record('city');
  await run(map, true);
  await record('city-follow');
  untilStore(map, 'ramen');
  map.advance(map.state.updated + 13200, true);
  await run(map);
  await record('ramen');
  await run(atStation('desk'), true);
  await record('desk');
  await page.evaluate(() => window.setState({ visible: false, dark: false, volume: 0 }));
  const counts = await page.evaluate(async () => {
    const stats = window.graphicsReport,
      i = stats.frames.length + stats.portrait.length;
    await new Promise((resolve) => setTimeout(resolve, 430));
    return stats.frames.length + stats.portrait.length - i;
  });
  assert.equal(counts, 0);
  console.log('连续绘制对照合计', rows.length, '场景，隐藏时无提交');
}

// 实测完整三十秒的闲置阈值。只在静音测试页内发送事件，角色时钟和浏览器的真实帧时钟相互独立。
export async function camera(ctx) {
  const { page, capture, saved, changedPixels, arrived } = ctx;
  await loadFixture(ctx, fixture());
  // 镜头选择状态由公开按钮和实际渲染内容交叉确认。
  const tracking = () => page.getAttribute('#locate', 'aria-pressed');
  assert.equal(await tracking(), 'false');
  const original = await capture('free');
  // 时间起点取用户最后一次抬键的真实时间，不包含后续截图。
  await page.evaluate(() =>
    document.addEventListener(
      'keyup',
      () => {
        window.releasedAt = performance.now();
      },
      { once: true },
    ),
  );
  await page.keyboard.down('d');
  await page.waitForTimeout(356);
  await page.keyboard.up('d');
  const moved = await capture('move-right');
  assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'false');
  assert.ok((await changedPixels(original, moved)).fraction > 0.36, 'D 没有产生平移');
  assert.deepEqual((await saved()).layout, layout);
  // 主机可见性通知不能意外清零计时器。观察状态只读取页面，不代替用户点击定位。
  const idle = await page.evaluate(async () => {
    const button = document.getElementById('locate'),
      start = window.releasedAt;
    let refreshed = false,
      following = 0,
      moving = false;
    while (performance.now() - start < 33000) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
      if (!refreshed && performance.now() - start > 15104) {
        window.setState({ visible: true, dark: true, volume: 0 });
        refreshed = true;
      }
      if (button.getAttribute('aria-pressed') === 'true') {
        following = performance.now() - start;
        moving = document.getElementById('apartment').hasAttribute('data-moving');
        break;
      }
    }
    return { following, moving };
  });
  console.log('从真实松键到跟随开始的毫秒数', idle);
  assert.ok(idle.following >= 29999 && idle.following <= 30500 && idle.moving);
  await page.waitForSelector('#apartment:not([data-moving])');
  assert.ok((await changedPixels(moved, await capture('idle-focus'))).fraction > 0.4);
  for (const key of ['a', 's', 'w', 'd']) {
    await page.click('#locate');
    await page.keyboard.down(key);
    await page.waitForTimeout(140);
    assert.equal(await tracking(), 'false');
    await page.keyboard.up(key);
  }
  await page.click('#locate');
  await page.mouse.move(372, 314);
  await page.mouse.wheel(0, -30);
  await page.waitForFunction(
    () => document.getElementById('locate').getAttribute('aria-pressed') === 'false',
  );
  await page.click('#locate');
  // 点击定位后测试指针停在按钮，先移回画布再拖动。
  await page.mouse.move(372, 314);
  await page.mouse.down();
  await page.mouse.move(523, 409, { steps: 5 });
  await page.mouse.up();
  assert.equal(await tracking(), 'false');
  await page.click('#locate');
  await page.click('#prefs');
  await page.keyboard.press('d');
  await page.click('#close-settings');
  assert.equal(await tracking(), 'true');
  await page.keyboard.down('a');
  await page.waitForTimeout(105);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  const before = await capture('blur');
  await page.waitForTimeout(210);
  await page.keyboard.up('a');
  assert.ok(
    (await changedPixels(before, await capture('blur-after'))).fraction < 0.004,
    '失焦后镜头继续漂移',
  );
  await page.click('#map');
  await arrived('map');
  const homePin = page.locator('[data-destination=home]');
  const beforeMap = await homePin.boundingBox();
  // 记录真实按键期间送达的帧数。松键还会结算最后一段移动，地标的投影在下一帧才更新。
  await page.evaluate(() => {
    window.mapInputFrames = 0;
    // 只在按键生效期间计数，不改变相机和时钟。
    function measure() {
      if (window.mapInputFinished) return;
      window.mapInputFrames++;
      requestAnimationFrame(measure);
    }
    document.addEventListener('keydown', () => requestAnimationFrame(measure), { once: true });
    document.addEventListener('keyup', () => { window.mapInputFinished = true; }, { once: true });
  });
  await page.keyboard.down('w');
  await page.waitForTimeout(300);
  await page.keyboard.up('w');
  const atRelease = await homePin.boundingBox();
  const frames = await page.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.mapInputFrames)))));
  const afterMap = await homePin.boundingBox();
  console.log('地图平移帧数及地标纵坐标', { frames, start: beforeMap.y, release: atRelease.y, end: afterMap.y });
  assert.ok(afterMap.y > beforeMap.y + 20);
  assert.equal(await tracking(), 'false');
  await page.click('#home');
  await page.waitForSelector('#apartment:not([data-moving])');
  await page.click('[data-destination=ramen]');
  assert.equal(await tracking(), 'false');
  await ctx.march('ramen');
  await arrived('ramen');
  assert.equal(await tracking(), 'false');
  const shop = await capture('ramen-free');
  await page.keyboard.down('s');
  await page.waitForTimeout(343);
  await page.keyboard.up('s');
  assert.ok((await changedPixels(shop, await capture('ramen-move'))).fraction > 0.31, '店内 S 没有平移');
}

// 在队伍和独立行人同时经过的地图上核对模型身份、视口边界与真实文字框。
export async function nameplates(ctx) {
  const { page, capture, saved } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const [i, locale] of ['zh-CN', 'en-US', 'zh-TW', 'ko-KR', 'ja-JP', 'zh-HK'].entries()) {
    await page.evaluate((locale) => sessionStorage.setItem('locale', locale), locale);
    const sim = party();
    await loadFixture(ctx, sim);
    const state = (await saved()).life;
    assert.equal(state.party.length, 4);
    assert.ok(state.walkers.length > 0);
    // 使用旧存档中的 极其猫编号，核对英文地图、轮盘标题、左右切换提示与模型读屏名称。
    if (locale === 'en-US') {
      assert.equal(await page.locator('#residents [data-person="jiqi-cat"]').innerText(), 'Gemini');
      await page.setViewportSize({ width: 1060, height: 765 });
      await page.click('#people');
      await page.waitForSelector('#portrait[aria-busy=false]');
      await page.click('#next-actor');
      await page.waitForSelector('#portrait[aria-busy=false]');
      assert.match(await page.getAttribute('#next-actor', 'aria-label'), /Gemini$/);
      await page.click('#next-actor');
      await page.waitForSelector('#portrait[aria-busy=false]');
      assert.equal(await page.locator('#profile-title').innerText(), 'Gemini');
      assert.equal(await page.getAttribute('#portrait', 'aria-label'), 'Gemini');
      assert.equal(await page.isVisible('#view-profile'), false);
      await capture('gemini-en');
      await page.click('#close-profiles');
      assert.deepEqual(
        (await saved()).life.party.map((p) => p.id),
        state.party.map((p) => p.id),
      );
    }
    for (const width of [1060, 402]) {
      await page.setViewportSize({ width, height: width === 1060 ? 765 : 566 });
      await page.click('#home');
      await page.waitForTimeout(97);
      const labels = await page.evaluate(() => {
        const box = document.querySelector('#apartment').getBoundingClientRect();
        // 记录所有标签在实际浏览器中的可见范围。
        const rect = (node) => node.getBoundingClientRect().toJSON();
        const obstacles = [...document.querySelectorAll('#tools,#pins button:not([data-covered])')].map(rect);
        return [...document.querySelectorAll('#residents [data-person]:not([hidden])')].map((node) => {
          const b = rect(node);
          const fits =
            b.top >= box.top &&
            b.bottom <= box.bottom &&
            b.left >= box.left &&
            b.right <= box.right &&
            obstacles.every(
              (a) => a.bottom <= b.top || a.top >= b.bottom || a.right <= b.left || a.left >= b.right,
            );
          obstacles.push(b);
          return { id: node.dataset.person, name: node.textContent, fits };
        });
      });
      const expected = [...state.party, ...state.walkers].map((p) => p.id).sort();
      assert.deepEqual(
        labels.map((l) => l.id).sort(),
        expected,
        locale + ' ' + width + ' 姓名应与屏幕内所有人物对应',
      );
      for (const item of labels) {
        assert.equal(item.name, roster.find((q) => q.id === item.id).names[locale]);
        assert.ok(item.fits, locale + width + JSON.stringify(item));
      }
      if (i < 2) await capture('labels-' + width + '-' + locale);
    }
    await page.setViewportSize({ width: 1060, height: 765 });
  }
}

// 通过模拟真正步行到达的落点，按统一的生活快照推进，逐段检查揭被、伏案、按键与离开。
export async function sequences(ctx) {
  const { page, capture, saved } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const id of (process.env.DG_ROOM_EXAM ?? 'bed,guestBed,desk,grand').split(',')) {
    const sim = atStation(id, hero, true),
      p = sim.state.party[0];
    while (!p.phase && p.mode === 'enter') sim.advance(sim.state.updated + 25, true);
    assert.equal(p.mode, 'enter');
    await loadFixture(ctx, sim);
    await zoom(page, 2);
    // 离开跟随后固定镜头，检查摆件是否自己跳变。
    async function view(k) {
      await capture(id + '-' + k);
      assert.equal(await page.getAttribute('#apartment', 'data-activity'), id);
    }
    await view(0);
    const { mountTime } = await import('../../plugins/room/view/life/movement.js');
    const duration = mountTime(sim.find(id));
    let phase = p.phase;
    for (const t of [0.17, 0.3, 0.4, 0.51, 0.66, 0.78, 0.85, 0.916, 1.04]) {
      await skip(page, (t - phase) * duration);
      phase = t;
      await view(Math.round(t * 100));
    }
    await page.click('#locate');
    await page.click('#plus');
    await page.click('#plus');
    await page.click('#plus');
    await view('full');
    await skip(page, 1.11);
    await view('late');
    const active = (await saved()).life;
    assert.equal(active.party[0].mode, 'use');
    // 用实际存档发出下一条指令，检查起身中间帧和部件复位。
    const leaving = simulation(layout, active, { now: active.updated, excursions });
    leaving.interact(id === 'bed' ? 'desk' : 'bed');
    assert.equal(leaving.state.party[0].mode, 'exit');
    await loadFixture(ctx, leaving);
    await zoom(page, 1);
    for (const [i, amount] of [0.16, 0.28, 0.21, 0.39].entries()) {
      await skip(page, duration * amount);
      await capture(id + '-exit-' + i);
    }
    assert.notEqual(await page.getAttribute('#apartment', 'data-activity'), id);
  }
}

// 从角色定位后的真实视野两侧取样，含俯仰变化，确认遮挡、屏幕与手部位置。
export async function sightlines(ctx) {
  const { page, capture } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const id of (process.env.DG_ROOM_EXAM ?? 'desk,grand,studyTable').split(',')) {
    await loadFixture(ctx, atStation(id));
    await zoom(page, 4);
    await capture(id + '-center');
    let previous = [0, 0];
    // 在测试视口内做有限距离的拖动，所有画面通过实际相机操作得到。
    for (const [n, point] of [
      [0.2, -0.115],
      [-0.24, 0],
      [-0.49, -0.095],
      [-0.61, 0.091],
      [0.38, 0.161],
      [0.61, 0.177],
      [0.218, 0.38],
      [-0.36, 0.32],
      [-0.022, 0.512],
      [-0.625, -0.148],
    ].entries()) {
      const dx = -(point[0] - previous[0]) / 0.00754,
        dy = (point[1] - previous[1]) / 0.00543;
      await page.mouse.move(496, 360);
      await page.mouse.down();
      await page.mouse.move(496 + dx, 360 + dy, { steps: 3 });
      await page.mouse.up();
      await skip(page, 0.124);
      await capture(id + '-' + n);
      previous = point;
    }
  }
}

// 无头临时页拒绝创建 Worker 时九位原模型仍可加载，旧页面不能占用下次打开的角色列表。
export async function fallback({ page, capture }) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => window.modelAttempts === 1);
  await verifyPicture(page, '本地回退');
  for (let i = 0; i < 3; i++) {
    await page.click('#people');
    await page.click('#next-actor');
    await page.click('#close-profiles');
  }
  await page.click('#people');
  for (const [index, role] of roster.entries()) {
    if (index) await page.click('#next-actor');
    await page.waitForSelector('#portrait[aria-busy=false]');
    assert.equal(await page.locator('#profile-title').innerText(), role.names['zh-CN']);
    await capture('local-' + role.id);
  }
  await page.click('#close-profiles');
  await verifyPicture(page, '无工作线程返回住宅');
  assert.equal(await page.evaluate(() => window.modelAttempts), 1);
}

// 无头预览独立检查切人全过程。逐帧读取 WebGL 实际颜色缓存，捕获肉眼可见、结束时已经消失的空帧。
export async function carousel({ page, capture }) {
  await page.click('#people');
  await page.waitForSelector('#portrait[aria-busy=false]');
  await capture('opening');
  // 只观察当前临时页面，禁止用强制重绘来掩盖换人期间的清屏。
  const report = await page.evaluate(async () => {
    const canvas = document.getElementById('portrait'),
      spinner = document.getElementById('profile-spinner'),
      ctx = new OffscreenCanvas(160, 100).getContext('2d', { willReadFrequently: true });
    let resets = 0;
    const observer = new MutationObserver((records) => {
      resets += records.length;
    });
    observer.observe(canvas, { attributes: true, attributeFilter: ['width', 'height'] });
    // 每一帧分别统计整排和前排中央的非透明覆盖，核对画布尺寸、可见性和加载图标。
    function sample() {
      ctx.clearRect(0, 0, 160, 100);
      ctx.drawImage(canvas, 0, 0, 160, 100);
      const px = ctx.getImageData(0, 0, 160, 100).data;
      let area = 0,
        middle = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i + 3] < 128) continue;
        area++;
        if (Math.abs(((i / 4) % 160) - 80) < 30) middle++;
      }
      const bounds = canvas.getBoundingClientRect();
      return {
        area,
        middle,
        spinner: !spinner.hidden,
        shown:
          canvas === document.getElementById('portrait') &&
          canvas.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        size: [bounds.top, bounds.width, bounds.height, canvas.width, canvas.height].join('/'),
      };
    }
    const series = [];
    // 光标跨越首尾，反向后再次返回龙娘，轮盘不得显示金币或状态条。
    for (const key of ['next', 'next', 'prev', 'prev', 'prev', 'next', 'turn']) {
      const frames = [];
      await new Promise((resolve) => {
        // 页面渲染回调已经在排队，探针紧随每次实际绘制运行。
        function inspect() {
          frames.push(sample());
          // 尚未抵达下一位时连点及折返，不能闪现中途角色的资料或旧画面。
          if (key === 'turn') {
            const side = ['next', null, 'next', null, 'prev', 'prev'][frames.length - 1];
            if (side) document.getElementById(side + '-actor').click();
          } else if (frames.length === 1) document.getElementById(key + '-actor').click();
          if (
            (frames.length > (key === 'turn' ? 6 : 1) && canvas.getAttribute('aria-busy') === 'false') ||
            frames.length > 160
          )
            resolve();
          else requestAnimationFrame(inspect);
        }
        requestAnimationFrame(inspect);
      });
      if (document.querySelector('#profile-sheet').getClientRects().length)
        throw Error('轮换时出现了龙娘详情');
      series.push({ key, frames, name: document.getElementById('profile-title').textContent });
    }
    observer.disconnect();
    return { series, resets };
  });
  const frames = report.series.flatMap((s) => s.frames);
  const sizes = [...new Set(frames.map((f) => f.size))];
  const summary = {
    resets: report.resets,
    sizes,
    frames: frames.length,
    minArea: Math.min(...frames.map((f) => f.area)),
    maxArea: Math.max(...frames.map((f) => f.area)),
    minMiddle: Math.min(...frames.map((f) => f.middle)),
    blank: frames.filter((f) => !f.area).length,
    peakChange: Math.max(
      ...report.series.flatMap(({ frames }) =>
        frames
          .slice(1)
          .map((f, i) => Math.abs(f.area - frames[i].area) / Math.max(f.area, frames[i].area, 1)),
      ),
    ),
  };
  console.log('选角连续采样', summary);
  assert.equal(report.resets, 0, '换人时写入画布宽高会清空已经渲染的内容');
  assert.equal(sizes.length, 1, '查看入口或者姓名变化不能挤压预览画布');
  assert.ok(frames.every((f) => f.shown && !f.spinner));
  assert.ok(
    report.series.every((s) => s.frames.length >= 5 && s.frames.length <= 160),
    '动画未完成或瞬移',
  );
  assert.deepEqual(
    report.series.map((s) => s.name),
    [1, 2, 1, 0, 8, 0, 0].map((i) => roster[i].names['zh-CN']),
  );
  assert.ok(
    summary.minArea > 2200 && summary.minMiddle > 900 && summary.peakChange < 0.2,
    '轮盘出现空帧或面积突变',
  );
  assert.equal(await page.locator('#profiles .stepper[title]').count(), 0);
  for (const [key, index] of [
    ['prev', 8],
    ['next', 1],
  ]) {
    const aria = await page.getAttribute('#' + key + '-actor', 'aria-label');
    assert.ok(aria.endsWith(roster[index].names['zh-CN']));
  }
  assert.equal(await page.isVisible('#wallet'), false);
  assert.equal(await page.isVisible('#player-stats'), false);
  assert.equal(await page.locator('#view-profile').evaluate((el) => getComputedStyle(el).opacity), '1');
  await capture('returned');
  // 按用户窗口比例核对大肥鱼与 GLM 娘，随后检查减弱动态效果、窄窗和短宽窗。
  let selected = 0;
  for (const [width, height, steps] of [
    [940, 706, 1],
    [936, 704, 4],
    [690, 530, 4],
    [380, 530, 1],
    [330, 529, 1],
    [1060, 590, 1],
    [1428, 692, 8],
  ]) {
    if (width === 690) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height });
    for (let i = 0; i < steps; i++) await page.click('#next-actor');
    selected = (selected + steps) % roster.length;
    await page.waitForSelector('#portrait[aria-busy=false]');
    await capture('actual-' + width);
    assert.equal(await page.locator('#profile-title').innerText(), roster[selected].names['zh-CN']);
    assert.equal(await page.isVisible('#wallet'), false);
    assert.equal(await page.isVisible('#view-profile'), !selected);
    assert.equal(await page.locator('.group-stage i').count(), roster.length);
    assert.ok((await page.locator('.group-stage i[hidden]').count()) >= 2);
    if (width === 940 || width === 936)
      assert.equal(await page.locator('.group-stage i:not([hidden])').count(), 7);
  }
  await page.click('#close-profiles');
}

// 先从真实三维射线选中用户截图中的单椅，随后用同一个隔离页面核实详情栏。
export async function wardrobe(ctx) {
  const { verifyWardrobe } = await import('./room-wardrobe.mjs');
  await direct(ctx, 'seatE');
  assert.equal(await ctx.page.getAttribute('#apartment', 'title'), null);
  await verifyWardrobe(ctx);
}

// 纯无头场馆验收。使用每一处真实地图入口和四人正常步行结果，核对动作、转身、离场与存档。
export async function outings(ctx) {
  const { page, capture, saved } = ctx;
  const { outings: activities } = await import('../../plugins/room/view/life/outings.js');
  const ids = process.argv.length > 3 ? process.argv.slice(3) : Object.keys(activities);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(Object.keys(activities).length, 22);
  for (const name of ids) {
    const sim = party(),
      state = sim.state;
    assert.ok(sim.town.travel(name));
    for (let i = 0; i < 1700 && state.place === 'map'; i++) sim.advance(state.updated + 175, true);
    assert.equal(state.place, name, name + ' 到达');
    for (let i = 0; i < 150 && !state.party.every((p) => p.mode === 'use'); i++)
      sim.advance(state.updated + 240, true);
    for (const p of state.party) {
      assert.equal(p.mode, 'use', name + ' ' + p.id);
      assert.equal(sim.town.site(p).action, activities[name][0]);
    }
    await loadFixture(ctx, sim);
    assert.equal(await page.getAttribute('#apartment', 'data-members'), '4');
    assert.equal(await page.getAttribute('#apartment', 'data-activity'), name + '0');
    await skip(page, 1.25);
    await capture(name + '-group');
    await zoom(page, 2);
    const start = await capture(name + '-near');
    await skip(page, 1.53);
    const next = await capture(name + '-action');
    assert.ok(!start.equals(next), name + ' 画面没有变化');
    await verifyPicture(page, name);
    assert.equal((await saved()).life.place, name);
    for (let k = 0; k < 550 && state.place === name; k++) sim.advance(state.updated + 175, true);
    assert.equal(state.place, 'map', name + ' 离店');
    console.log('四人体验', name, activities[name][0]);
  }
}

// 只在无头临时存档里推进，直至真正进入下一阶段。超时保留阶段与角色坐标。
function advanceUntil(sim, ok, seconds = 100, step = 40) {
  const end = sim.state.updated + seconds * 1000;
  while (!ok() && sim.state.updated < end) sim.advance(sim.state.updated + step, true);
  assert.ok(
    ok(),
    JSON.stringify([
      sim.state.lift,
      sim.state.party.map((p) => [p.id, p.site, p.x, p.z, p.mode, p.job?.kind]),
    ]),
  );
}

// 各次焦距都从同一层的透视镜头取得，不能把楼梯或门的点击当成布置指令。
async function focusPart(ctx, level, x, z, y = 0.045) {
  const { page, project } = ctx;
  await page.click('[data-level="' + level + '"]');
  await page.click('#home');
  await page.waitForSelector('#apartment:not([data-moving])');
  const at = await project(level, x, z, y, false, false);
  await page.mouse.dblclick(...at);
  await page.waitForSelector('#apartment:not([data-moving])');
}

// 电梯必须能实际进出，液位、滚筒与晾晒分别跟随真实动作和生活时钟。
export async function housework(ctx) {
  const { page, capture, saved } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // 读取本帧实际发布的电梯、门与人物状态。
  const attr = (name) => page.getAttribute('#apartment', 'data-' + name);
  const sim = fixture();
  sim.home.returnHome([hero, ...neighbors.slice(0, 3)]);
  await loadFixture(ctx, sim);
  await focusPart(ctx, 1, 10.61, -5.46, 1.59);
  assert.equal(await attr('lift-floor'), '1');
  assert.equal(await attr('visible-actors'), '0');
  assert.equal(await attr('door-open'), 'false');
  await capture('lift-lobby');
  await skip(page, 1.75);
  assert.ok([15, 16].includes(Number(await attr('lift-floor'))));
  await capture('lift-riding');
  await skip(page, 2.85);
  assert.equal(await attr('lift-floor'), '30');
  assert.equal(await attr('lift-doors'), 'open');
  assert.equal(await attr('door-open'), 'false');
  await capture('lift-arrival');
  await skip(page, 2.83);
  await capture('lift-hall');
  await skip(page, 10);
  assert.equal(await attr('visible-actors'), '4');
  assert.equal(await attr('door-open'), 'false');
  assert.equal(await attr('lift-doors'), null);
  // 真正点击轿门发出出行指令。中途右键取消应留在住宅，不影响双击聚焦。
  await loadFixture(ctx, fixture());
  await page.click('#home');
  const elevator = await ctx.project(1, 10.63, -5.476, 1.29, false, false);
  await page.mouse.move(...elevator);
  assert.equal(await attr('action'), 'lift');
  await page.mouse.click(...elevator);
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).life.leaving?.manual);
  await skip(page, 2.01);
  assert.equal(await attr('door-open'), 'false');
  await page.mouse.click(...elevator, { button: 'right' });
  await page.waitForFunction(() => !JSON.parse(sessionStorage.getItem('save')).life.leaving);
  assert.equal(await attr('actor-place'), 'home');
  // 第二次保留指令，乘客在门收拢以前不能消失。查看楼层面板不会重发出行指令。
  await loadFixture(ctx, fixture());
  await page.click('#home');
  await page.mouse.click(...elevator);
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).life.leaving?.manual);
  await skip(page, 8.17);
  assert.equal(await attr('door-open'), 'false');
  await skip(page, 2.41);
  assert.equal(await attr('door-open'), 'true');
  await focusPart(ctx, 1, 10.63, -5.476, 1.29);
  await skip(page, 5.34);
  assert.equal(await attr('door-open'), 'false');
  assert.equal(await attr('lift-doors'), 'open');
  assert.equal(await attr('visible-actors'), '1');
  await capture('lift-board');
  await skip(page, 1.18);
  assert.equal(await attr('visible-actors'), '1');
  await capture('lift-close');
  const floors = new Set();
  for (let i = 0; i < 69; i++) {
    await skip(page, 0.078);
    const floor = Number(await attr('lift-floor'));
    assert.equal(await attr('actor-place'), 'home');
    if (floor < 30) assert.equal(await attr('visible-actors'), '0');
    if (floor === 13 && !floors.has(floor)) await capture('lift-down');
    floors.add(floor);
    if (floor === 1) break;
  }
  assert.deepEqual(
    [...floors],
    Array.from({ length: 30 }, (_, i) => 30 - i),
  );
  await capture('ground-floor');
  await skip(page, 1.32);
  await ctx.arrived('map');
  console.log('点击电梯，关门后从 30 楼逐层下行到大堂', floors.size);
  // 端起同一只杯子，保存液位，放回，再次接近时不重新注满。
  const tea = atStation('tea');
  await loadFixture(ctx, tea);
  await zoom(page, 3);
  const initial = (await saved()).life.drinks.tea;
  assert.ok(initial > 0.49 && initial < 0.65);
  await capture('tea-first');
  await skip(page, 8.73);
  const rest = (await saved()).life.drinks.tea;
  assert.ok(rest < initial - 0.29 && rest > 0);
  await capture('tea-less');
  await skip(page, 5.1);
  // 隐藏触发正常的存档钩子，测试使用同一签名包重新读档。
  await page.evaluate(() => window.setState({ visible: false, dark: false, volume: 0 }));
  assert.equal((await saved()).life.drinks.tea, 0);
  await page.evaluate(() => window.setState({ visible: true, dark: false, volume: 0 }));
  await capture('tea-empty');
  const wash = fixture();
  wash.state.laundry.wear = 3;
  const s = wash.state,
    p = s.party[0];
  for (const [key, name] of [
    ['load', 'washer-fill'],
    ['unload', 'washer-ready'],
    ['hang', 'laundry-hang'],
    ['gather', 'laundry-collect'],
    ['putAway', 'laundry-closet'],
  ]) {
    advanceUntil(wash, () => p.chore === key && p.mode === 'use' && p.time > 1.18, 160);
    assert.equal(p.id, hero);
    await loadFixture(ctx, wash);
    await zoom(page, 3);
    await capture(name);
    if (key === 'load') {
      await skip(page, 4.62);
      await capture('washer-running');
    }
    if (key === 'hang') {
      await skip(page, 3.6);
      await capture('laundry-air');
    }
  }
  advanceUntil(wash, () => s.laundry.stage === 'clean');
  assert.ok(!p.hidden && s.laundry.wear === 0);
  console.log('电梯、茶杯、洗衣到入柜通过', s.clock);
}

// 聚会中的角色、道具、名字、接触影和气泡应随楼层一同出现或隐藏。
export async function companions(ctx) {
  const { page, capture } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const sim = fixture(),
    s = sim.state;
  assert.equal(sim.home.visit(neighbors.slice(0, 3)), true);
  advanceUntil(sim, () => s.visit?.talk && s.party.every((p) => p.mode === 'use'), 95);
  sim.advance(s.updated + 730, true);
  await loadFixture(ctx, sim, 'golden');
  await focusPart(ctx, 1, -4.18, 1.13, 0.6);
  const icons = page.locator('#residents .mood:visible');
  // 等待切层后的可见模型数，不把预加载和后台生活的角色算进来。
  const visible = async (n) => page.waitForSelector('#apartment[data-visible-actors="' + n + '"]');
  await visible(4);
  assert.equal(await icons.count(), 1);
  assert.equal(await icons.getAttribute('data-mood'), 'chat');
  assert.equal(await icons.getAttribute('data-actor'), hero);
  await capture('together');
  await skip(page, 2.18);
  assert.equal(await icons.count(), 1);
  assert.equal(await icons.getAttribute('data-mood'), 'yum');
  assert.equal(await icons.getAttribute('data-actor'), s.visit.talk.friend);
  await capture('reply');
  await page.click('[data-level="2"]');
  await visible(0);
  assert.equal(await icons.count(), 0);
  await capture('upstairs-hide-party');
  await page.click('[data-level="0"]');
  await visible(4);
  await page.click('[data-level="1"]');
  await visible(4);
  await skip(page, 3);
  assert.equal(await icons.count(), 0);
  // 模拟截图场景。把真实的跑步机动作放到二楼，再从一楼观察相同水平位置。
  const gym = atStation('runner');
  await loadFixture(ctx, gym);
  await page.click('[data-level="1"]');
  await visible(0);
  assert.equal(await icons.count(), 0);
  assert.equal(await page.getAttribute('#apartment', 'data-actor-floor'), '2');
  await capture('one-floor-hidden');
  await page.click('[data-level="2"]');
  await visible(1);
  assert.equal(await icons.count(), 1);
  await capture('second-floor-active');
  await page.click('[data-level="3"]');
  await visible(0);
  await page.click('[data-level="0"]');
  await visible(1);
  // 每层各一人加一名同层朋友，反复切换不依赖哪个人是龙娘。
  const multi = atStation('tea');
  const ids = ['seatA', 'runner', 'grand'];
  ids.forEach((id, i) => {
    const p = atStation(id, neighbors[i]).state.party[1];
    multi.state.party.push(p);
  });
  multi.state.visit = { stage: 'stay', time: 55, duration: 190 };
  await loadFixture(ctx, multi);
  for (const [floor, count] of [
    [1, 2],
    [2, 1],
    [3, 1],
    [0, 4],
    [1, 2],
  ]) {
    await page.click('[data-level="' + floor + '"]');
    await visible(count);
    if (!floor) await capture('stacked');
    const people = await icons.evaluateAll((elements) => elements.map((el) => el.dataset.actor));
    assert.ok(people.every((id) => !floor || multi.state.party.find((p) => p.id === id)?.level === floor));
  }
  await capture('split-floors');
}

// 实际送到无头页的键盘、鼠标及焦点事件。截图和存档分别验证相机与人物的状态。
export async function commands(ctx) {
  const { page, capture, arrived, saved, changedPixels } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadFixture(ctx, fixture());
  // 从冻结的人物状态确认两个旋转键确实驱动相机。回正后反向旋转应有不同结果。
  async function spin(key, name) {
    await page.click('#home');
    await page.keyboard.down(key);
    await page.waitForTimeout(298);
    await page.keyboard.up(key);
    await page.waitForSelector('#apartment:not([data-moving])');
    return capture(name);
  }
  const home = await capture('home-angle');
  const q = await spin('q', 'home-turn-left');
  const e = await spin('e', 'home-turn-right');
  for (const [a, b] of [
    [home, q],
    [home, e],
    [q, e],
  ])
    assert.ok((await changedPixels(a, b)).fraction > 0.27, '相机没有明显环绕');
  assert.equal((await saved()).life.party[0].job, null);
  // 真正点击家具下指令，再用右键接管。右键平移过程中不可撤销。
  async function pan() {
    await page.mouse.move(432, 417);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(546, 467, { steps: 6 });
    await page.mouse.up({ button: 'right' });
  }
  await direct(ctx, 'runner');
  await pan();
  assert.equal((await saved()).life.party[0].job.site, 'runner');
  await page.mouse.click(546, 467, { button: 'right' });
  assert.equal((await saved()).life.party[0].mode, 'idle');
  assert.equal((await saved()).life.party[0].job, null);
  await page.click('#map');
  await arrived('map');
  assert.equal(await page.locator('#walk-label,#waypoint').count(), 0);
  const mapLeft = await spin('q', 'map-turn-left'),
    mapRight = await spin('e', 'map-turn-right');
  assert.ok((await changedPixels(mapLeft, mapRight)).fraction > 0.34);
  await page.click('#home');
  await page.click('[data-destination=market]');
  await page.waitForSelector('#apartment[data-route=walking]');
  await skip(page, 1.4);
  const first = (await saved()).life.journey;
  assert.equal(first.entry, 'market');
  assert.doesNotMatch(await page.locator('header').innerText(), /前往|便利店/);
  await capture('route');
  await pan();
  assert.equal((await saved()).life.journey.entry, 'market');
  await page.click('#home');
  await page.click('[data-destination=ramen]');
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).life.journey.entry === 'ramen');
  await capture('replaced');
  await page.mouse.click(332, 498, { button: 'right' });
  await page.waitForSelector('#apartment:not([data-route])');
  const stopped = (await saved()).life;
  assert.equal(stopped.place, 'map');
  assert.equal(stopped.journey.entry, null);
  assert.equal(stopped.journey.goal, null);
  await capture('cancelled');
  await skip(page, 2.32);
  assert.equal(await page.getAttribute('#apartment', 'data-route'), null);
  await skip(page, 5.7);
  await page.waitForSelector('#apartment[data-route=walking]');
  await capture('autonomous-again');
  console.log('Q/E 双向环绕、地图改道、桌面与地图右键单击、右键拖动、短暂停留后恢复通过');
}

// 同一束射线应只有一个最近的实心面。对整墙与剖开的踢脚板、内外两端分别取样，覆盖三个楼层。
export async function seams(ctx) {
  const { page, capture } = ctx;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const stats = await page.evaluate(async () => {
    const T = await import('./vendor/three.module.min.js');
    const { defaults, RISE } = await import('./layout.js');
    const { createScene } = await import('./scene.js');
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;z-index:80';
    document.body.append(canvas);
    const scene = createScene(canvas, defaults(), () => {});
    const bad = [];
    let checks = 0,
      walls = 0,
      target = 0;
    const ray = new T.Raycaster();
    // 每组取门洞中央与相邻墙/窗各一束射线，透明的整墙几何也必须保留真实开口。
    const gaps = [
      [[-1.17, -2.4, -4], [-1.17, 0.09, 1.05], [-1.17, 5.2, 3.2], [3.65, 0.17, 3.4]],
      [[-0.91, 4, 1.2]],
      [[-0.29, 0, 3.2]],
    ];
    let openings = 0;
    for (const level of [1, 2, 3]) {
      scene.floor(level);
      scene.draw();
      const { sections } = scene.sets.get(level).house;
      const ids = new Set();
      for (const w of sections) {
        if (!w.solid) continue;
        if (!w.id || ids.has(w.id) || !(w.height > 0) || !Number.isFinite(w.rotation))
          throw Error('墙面标识或尺寸无效 ' + level + 'F ' + w.id);
        ids.add(w.id);
        walls++;
        for (const part of w.interior ? [w.full, w.trim] : [w.full]) {
          part.updateWorldMatrix(true, true);
          const side = part === w.full ? '整墙' : '剖面';
          for (const end of [-1, 1]) {
            for (const h of [0.0237, 0.0561, 0.0854, 0.1319, 0.1456, 0.1482, 0.2019, 0.3193])
              for (const z of [-0.0508, -0.0197, 0.0126, 0.0363, 0.0518]) {
                const origin = part.localToWorld(new T.Vector3(end * (w.width / 2 + 0.236), h, z));
                const dir = new T.Vector3(-end, 0, 0).transformDirection(part.matrixWorld);
                ray.set(origin, dir);
                ray.far = 0.282;
                const hits = ray.intersectObject(part, true).filter((v) => !v.object.material.transparent);
                checks++;
                if (level === 2 && Math.abs(w.x + 1.35) < 0.001 && w.z < 0) target++;
                if (
                  !hits.length ||
                  (hits.length > 1 && Math.abs(hits[0].distance - hits[1].distance) < 0.00003)
                ) {
                  bad.push([level, w.x, w.z, side, end, h, z, ...hits.slice(0, 3).map((v) => v.distance)]);
                }
              }
          }
        }
      }
      const before = scene.active.lens.snapshot();
      const original = new Map();
      const roots = sections.flatMap((s) => [s.full, s.trim]);
      for (const root of roots) root.traverse((m) => { if (m.isMesh) original.set(m, m.material); });
      scene.setEditing(true);
      scene.draw();
      const after = scene.active.lens.snapshot();
      if (before.zoom !== after.zoom || before.yaw !== after.yaw || before.pitch !== after.pitch ||
          !before.target.equals(after.target)) throw Error('试摆改变了相机 ' + level + 'F');
      for (const m of original.keys())
        if (!m.material.transparent || m.material.depthWrite) throw Error('未虚化的墙窗 ' + level + 'F');
      const covered = (x, z) => {
        ray.set(new T.Vector3(x, (level - 1) * RISE + 1.16, z + 0.4), new T.Vector3(0, 0, -1));
        ray.far = 0.8;
        return ray.intersectObjects(roots, true).length > 0;
      };
      for (const [z, door, side] of gaps[level - 1]) {
        if (covered(door, z) || !covered(side, z)) throw Error('门洞或邻墙错位 ' + level + 'F ' + door);
        openings++;
      }
      scene.setEditing(false);
      scene.draw();
      for (const [mesh, material] of original)
        if (mesh.material !== material) throw Error('退出试摆后墙窗材质未还原 ' + level + 'F');
    }
    // 所有可移动灯具集中在一楼。检查光源和灯罩一起迁移，收纳后不再照亮原楼层。
    const lamps = [...scene.groups].filter(([, g]) => g.userData.lamp).map(([id]) => id);
    const floors = Object.fromEntries(Object.keys(defaults()).map((id) => [id, 0]));
    const layout = defaults();
    for (const [i, id] of lamps.entries()) {
      floors[id] = 1;
      layout[id] = [-6.2 + i * 1.1, 1.35, 0];
    }
    scene.place(layout, floors);
    scene.floor(1);
    scene.draw();
    const lit = () => scene.active.world.children.filter((l) => l.isPointLight && l.visible && l.intensity > 0);
    const total = lit().length;
    for (const id of lamps) {
      const g = scene.groups.get(id);
      const bulb = g.localToWorld(new T.Vector3(...g.userData.lamp));
      if (!lit().some((light) => light.position.distanceTo(bulb) < 0.001)) throw Error('缺少灯光 ' + id);
    }
    scene.place(layout, { ...floors, [lamps[0]]: 0 });
    scene.draw();
    if (lit().length !== total - 1) throw Error('收纳后光源仍然存在');
    scene.place(defaults());
    // 真正把相机放在用户反馈的二楼墙角，几何来自签名包，镜头不经过桌面。
    scene.floor(2);
    const lens = scene.active.lens;
    lens.track(-1.368, RISE + 0.532, -2.222, 0.016, true, [-0.57, 0.372]);
    // 各帧从相同的目标点连续缩放，不重新生成墙面。
    window.inspectSeam = (factor) => {
      lens.magnify(factor);
      scene.draw();
    };
    // 主动释放检查画布，后续分组不得沿用此处的 WebGL 上下文。
    window.finishSeam = () => {
      scene.dispose();
      canvas.remove();
      delete window.inspectSeam;
      delete window.finishSeam;
    };
    scene.draw();
    return { bad: bad.slice(0, 9), overlaps: bad.length, checks, walls, target, openings, lamps: lamps.length, total };
  });
  console.log('三层整墙和剖面端部', stats);
  try {
    for (const [i, factor] of [1.21, 1.66, 1.267, 0.963, 1.036, 0.971].entries()) {
      await page.evaluate((f) => window.inspectSeam(f), factor);
      await capture('corner-' + i);
    }
    assert.ok(stats.walls > 10 && stats.checks > 1200 && stats.target === 160);
    assert.equal(stats.openings, 6);
    assert.ok(stats.total > 14 && stats.total === 7 + stats.lamps);
    assert.equal(stats.overlaps, 0);
  } finally {
    await page.evaluate(() => window.finishSeam());
  }
}
