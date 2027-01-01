import assert from 'node:assert/strict';
import { newLots, venues } from '../../plugins/room/view/city/places.js';
import { verifyPicture } from './room-living.mjs';

// 从原有街区依次沿西岸商街、南部生活区和东岸别墅区环行。每次验收明确核对完整清单。
const loop = [
  'central',
  'market',
  'florist',
  'tea',
  'aquarium',
  'sakura',
  'furniture',
  'pet',
  'music',
  'computer',
  'fashion',
  'supermarket',
  'hospital',
  'bank',
  'breakfast',
  'burger',
  'gym',
  'bakery',
  'guga',
  'penguin',
  'cafe',
  'cinema',
  'funfair',
  'ramen',
  'home',
];
const all = ['home', 'market', 'ramen', ...Object.keys(newLots)];
const houses = ['guga', 'penguin'];

// 等待下一帧合成，不访问生产页面内部的场景和调试对象。
async function paint(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  );
}

// 仅在无头测试里推进模拟宿主时钟。保留完整地图行走、实际进门、到达后再切场景的顺序。
async function advance(page, seconds) {
  // 只推进当前页面内的模拟时钟。
  await page.evaluate((n) => {
    window.roomTime += n * 1000;
  }, seconds);
  await paint(page);
}

// 从俯视小牌尖端下方找到屋顶。取到坐标后移走焦点，让原来被收起的牌恢复到正常布局。
async function clickRoof(page, pin, id) {
  const box = await pin.boundingBox();
  const x = box.x + box.width / 2,
    y = box.y + box.height + 8;
  await page.locator('#apartment').focus();
  await paint(page);
  const covered = (await pin.getAttribute('data-covered')) !== null;
  // 先确认指针确实落在三维画布上，再验证悬停召回和点击命中的是同一栋建筑。
  const hit = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [x, y]);
  assert.equal(hit, 'apartment', id + ' 屋顶被其它控件遮住');
  await page.mouse.move(x, y);
  assert.equal(await page.getAttribute('#apartment', 'data-action'), id, id + ' 实体拾取');
  assert.equal(await pin.getAttribute('data-covered'), null, id + ' 悬停未恢复地名');
  if (covered) console.log('从隐藏小牌的建筑进入', id);
  await page.mouse.click(x, y);
}

// 用按键、触屏、可见小牌或三维建筑选地点，不能直接调用进店接口。
async function selectPlace(ctx, id, input = 'label') {
  const { page, saved } = ctx;
  const pin = page.locator('[data-destination="' + id + '"]');
  assert.equal(await page.getAttribute('body', 'data-location'), 'map');
  if (input === 'roof') {
    await page.click('#top');
    await paint(page);
  }
  if ((await pin.getAttribute('data-covered')) !== null || input === 'keyboard') {
    await pin.focus();
    await page.waitForSelector('[data-destination="' + id + '"]:not([data-covered])');
  }
  if (input === 'keyboard') await pin.press('Enter');
  else if (input === 'touch') await pin.locator('svg').tap();
  else if (input === 'roof') await clickRoof(page, pin, id);
  else await pin.click();
  const state = (await saved()).life;
  assert.equal(state.place, 'map', id + ' 没有先在地图上行走');
  assert.equal(state.journey.entry, id, id + ' 选中地点不正确');
  assert.ok(
    state.party.every((p) => p.mode === 'walk' && p.route.length),
    id + ' 缺少行走队列',
  );
  return state;
}

// 完整消费当前路线。如果角色没有真正抵达，超时附带最后的阻挡人与街道坐标。
async function reach(ctx, id) {
  const { page, saved, arrived } = ctx;
  try {
    // 按实际生活记录等待到达，停在半路时报告最后的队伍状态。
    // 跨城往返比较同一套显存对象。返家时细分模拟时钟，避免一次走完 5.429 秒而跳过上行箭头。
    const lift = id === 'home' && ctx.suite === 'city-journeys';
    await page.waitForFunction(
      ({ goal, step }) => {
        const canvas = document.getElementById('apartment');
        if (!document.getElementById('travel').hidden || canvas.dataset.actorPlace === goal) return true;
        const life = JSON.parse(sessionStorage.getItem('save')).life;
        if (life.place === goal) return true;
        window.roomTime += step;
        if (life.journey?.elapsed > 315) throw Error('行程异常超时');
        return false;
      },
      { goal: id, step: lift ? 250 : 5429 },
    );
    await arrived(id);
  } catch (e) {
    const life = (await saved()).life;
    console.error(
      id,
      life.place,
      life.journey?.elapsed,
      life.party.map((p) => [p.id, p.mode, p.blocker, p.x, p.z]),
    );
    throw e;
  }
  assert.equal(await page.getAttribute('#apartment', 'data-actor-place'), id);
}

// 进入后的视图、按键和存档分别检查，绝不从测试页替换当前场景。
async function stop(ctx, id, i, input = i % 4 === 3 ? 'keyboard' : 'label') {
  const { page, arrived, saved } = ctx;
  if ((await page.getAttribute('body', 'data-location')) !== 'map') {
    await page.click('#map');
    await arrived('map');
  }
  const before = await selectPlace(ctx, id, input);
  await reach(ctx, id);
  if (id !== 'home') await advance(page, 18.15);
  const state = (await saved()).life;
  assert.equal(state.place, id);
  assert.equal(state.party.length, before.party.length);
  if (Object.hasOwn(venues, id)) {
    assert.equal(state.party[0].mode, 'use', id + ' 未进入参观状态');
    assert.equal(state.party[0].site, id + '0');
    assert.equal(await page.locator('#title').textContent(), venues[id].names[0]);
  }
  assert.equal(await page.isVisible('#villa-floors'), houses.includes(id));
  assert.equal(await page.isVisible('#floors'), id === 'home');
  assert.equal(await page.locator('#decorate').count(), 0);
  console.log(
    '走到',
    id,
    '用时',
    (state.clock - before.clock - (id === 'home' ? 0 : 18.15)).toFixed(1),
    '秒内',
  );
}

// 通过画布拖动真实镜头。局部按键和鼠标从不离开无头页面。
async function orbit(page, dx, dy = 0, button = 'left') {
  const b = await page.locator('#apartment').boundingBox();
  const x = b.x + b.width * 0.5 - dx * 0.5,
    y = b.y + b.height * 0.5 - dy * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down({ button });
  await page.mouse.move(x + dx, y + dy, { steps: 2 });
  await page.mouse.up({ button });
  await paint(page);
}

// 每一层从画布找到可以拾取的真台阶，再用鼠标完成上楼和下楼，排除只有页签有效的情况。
async function takeStair(page, next) {
  // 查找从当前镜头可以直接点击的梯面。
  const at = await page.evaluate((floor) => {
    const canvas = document.getElementById('apartment'),
      rect = canvas.getBoundingClientRect();
    for (let y = rect.top + 40; y < rect.bottom - 32; y += 12) {
      for (let x = rect.left + 50; x < rect.right - 30; x += 12) {
        if (document.elementFromPoint(x, y) !== canvas) continue;
        canvas.dispatchEvent(
          new PointerEvent('pointermove', { pointerType: 'mouse', clientX: x, clientY: y, bubbles: true }),
        );
        if (canvas.dataset.stair === 'villa-' + floor) return [x, y];
      }
    }
    return null;
  }, next);
  assert.ok(at, '镜头内没有通往别墅 ' + next + ' 层的台阶');
  await page.mouse.click(...at);
  await page.waitForSelector('[data-villa="' + next + '"][aria-pressed=true]');
  await page.waitForSelector('#apartment:not([data-moving])');
}

// 两座别墅各自切换到庭院外观、楼上和两层剖面，再回到一楼。
async function house(ctx, id) {
  const { page, capture } = ctx;
  const views = [];
  for (const view of ['outside', '2', 'all', '1']) {
    await page.click('[data-villa="' + view + '"]');
    assert.equal(await page.getAttribute('#villa-floors [aria-pressed="true"]', 'data-villa'), view);
    const shot = await capture(id + '-' + view);
    for (const frame of views) assert.ok(!frame.equals(shot));
    views.push(shot);
  }
  await takeStair(page, '2');
  await takeStair(page, '1');
  await page.click('[data-villa="outside"]');
  await page.click('#locate');
  await page.waitForSelector('[data-villa="1"][aria-pressed=true]');
  await page.click('#home');
}

// 每个场所留一组统一时段、俯视及核心物件的画面，进一步覆盖贴地八方向和转回后的状态。
async function angles(ctx, id) {
  const { page, capture } = ctx;
  await page.click('#home');
  await page.click('#golden');
  const warm = await capture(id + '-golden');
  await page.click('#night');
  const cool = await capture(id + '-night');
  assert.ok(!warm.equals(cool));
  await page.click('#day');
  await page.click('#top');
  await capture(id + '-top');
  await page.click('#home');
  await page.click('#plus');
  await page.click('#plus');
  await page.click('#plus');
  await capture(id + '-near');
  await page.click('#home');
  await orbit(page, 0, -185);
  for (let n = 0; n < 8; n++) {
    const photo = await capture(id + '-edge-' + n);
    assert.ok(photo.length > 24000, id + ' 画面内容不足');
    await orbit(page, Math.PI / 4 / 0.00754);
  }
  await page.click('#home');
}

// 无界面入口清单。可用命令行附加地点编号，只重验修改过的画面。
export async function checkCity(ctx) {
  const { page, pkg, suite, capture, saved } = ctx;
  const only = process.argv.slice(3);
  const ids = only.length ? only : Object.keys(newLots);
  assert.deepEqual(loop.slice().sort(), all.slice().sort());
  assert.ok(ids.every((id) => all.includes(id) || (suite === 'city-frames' && ['map', 'full'].includes(id))));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const initial = (await saved()).layout;
  console.log('实际离线包', pkg.info.sha256, suite, JSON.stringify(page.viewportSize()));
  if (suite === 'venues' || suite === 'city-angles') {
    for (const [i, id] of ids.entries()) {
      await stop(ctx, id, i);
      await page.click('#home');
      await paint(page);
      await verifyPicture(page, id);
      await capture(id);
      if (houses.includes(id)) await house(ctx, id);
      if (suite === 'city-angles') await angles(ctx, id);
    }
  } else if (suite === 'city-input') {
    // 完整走到每一处，分别检查建筑射线、按钮子节点的触摸捕获和键盘激活。
    for (const input of ['roof', 'touch', 'keyboard']) {
      const order = only.length ? ids : loop;
      for (const [i, id] of order.entries()) await stop(ctx, id, i, input);
      console.log('实景进入', input, order.length);
    }
  } else if (suite === 'city-journeys') await roundTrips(ctx);
  else if (suite === 'city-map') await markers(ctx);
  else if (suite === 'city-frames') await rotate(ctx, only);
  else if (suite === 'city-bench') await bench(ctx, ids);
  else if (suite === 'city-animation') await animations(ctx, ids);
  else if (suite === 'city-geometry') await geometry(ctx, ids);
  else if (suite === 'city-faults') await faults(ctx);
  else throw Error('专项入口未实现 ' + suite);
  assert.deepEqual((await saved()).layout, initial, '游览改变了主屋物品');
}

// 走完整条街、逆向与斜跨城区。每轮最后回到相同的一对商店和主屋，避免用场景差异解释内存变化。
async function roundTrips(ctx) {
  const { page, errors, saved, capture } = ctx;
  const client = await page.context().newCDPSession(page);
  const layout = (await saved()).layout;
  const order = loop.slice(0, -3),
    history = [];
  const cross = order.map((_, i) => order[(i * 13 + 3) % order.length]);
  try {
    // 在开始计数前实际转一圈住宅，包含门廊与侧后方。初次加载时在视锥之外的固定构件不占上传预算。
    for (let turn = 0; turn < 4; turn++) await orbit(page, Math.PI / 2 / 0.00754);
    await page.click('#top');
    await paint(page);
    await page.click('#home');
    await paint(page);
    for (const [round, list] of [order, order.slice().reverse(), cross].entries()) {
      const sequence = [...list, ...loop.slice(-3)];
      assert.deepEqual(sequence.slice().sort(), all.slice().sort());
      // 全城俯视只覆盖可游览地块。先扫过四角的外围街景，避免把首次可见的树木、楼群分块计为泄漏。
      await page.click('#map');
      await ctx.arrived('map');
      for (const dx of [-213, 213]) {
        for (const dy of [-173, 173]) {
          await page.click('#top');
          await page.click('#minus');
          await paint(page);
          await orbit(page, dx, dy);
        }
      }
      await page.click('#top');
      await paint(page);
      await page.click('#home');
      await paint(page);
      for (const [index, id] of sequence.entries()) {
        await stop(ctx, id, index + round);
        // 拉面店随最近两处缓存回家。先看完师傅 14.6 秒的递碗和捞面动作，避免把首次上传的餐具当成泄漏。
        if (id === 'ramen') {
          // 分帧走完一个周期，让两种工具都实际绘制，仍在最短 39 秒用餐时限以内。
          for (let step = 0; step < 8; step++) await advance(page, 14.6 / 8);
          assert.equal((await saved()).life.place, id);
          assert.equal(await page.getAttribute('body', 'data-location'), id);
        }
        if (errors.length) assert.fail(errors[0]);
        assert.deepEqual((await saved()).layout, layout, id + ' 改写主屋布局');
        assert.equal(await page.locator('#apartment,#title,#pins,#map').count(), 4);
        const counts = await page.evaluate(() => window.graphicsReport.live);
        console.log('在用资源', round, id, JSON.stringify(counts));
        if (round === 0 || id === 'home') await verifyPicture(page, id);
      }
      // 统一采集姿势、光照与相机方向，多轮行程的起点、方向不同，切掉首次可见面的惰性上传差异。
      await page.click('#home');
      // 每轮从进厢时刻起算，先观察上行中段，再于同一开门进度取样。不能把首次上传的箭头当成泄漏。
      const { clock, lift } = (await saved()).life;
      assert.equal(lift.phase, 'in');
      const elapsed = clock - lift.at;
      assert.ok(elapsed >= 0 && elapsed <= 0.5, '进入住宅时错过电梯出发');
      await advance(page, 1.74 - elapsed);
      const middle = Number(await page.getAttribute('#apartment', 'data-lift-floor'));
      assert.ok([15, 16].includes(middle), '电梯应经过上行中段');
      await advance(page, 4.35 - 1.74);
      assert.equal(await page.getAttribute('#apartment', 'data-lift-floor'), '30');
      assert.equal(await page.getAttribute('#apartment', 'data-lift-doors'), 'open');
      console.log('返程进度', round, elapsed, middle, '30 楼已开门');
      await capture('home-after-' + round);
      await client.send('HeapProfiler.collectGarbage');
      const memory = await client.send('Runtime.getHeapUsage');
      // 记录回家后仍存活的图形对象和峰值。
      const stats = await page.evaluate(() => ({
        active: window.graphicsReport.live,
        peak: window.graphicsReport.peak,
      }));
      const result = { round, ...stats, heap: memory.usedSize, backing: memory.backingStorageSize };
      const perSite = await page.evaluate(() => window.allocationSites?.());
      if (perSite) console.log('占用来源', round, JSON.stringify(perSite));
      console.log('往返资源', JSON.stringify(result));
      history.push(result);
    }
    for (const name of ['Texture', 'Buffer', 'VertexArray', 'Framebuffer', 'Program', 'Renderbuffer']) {
      const values = history.map((h) => h.active[name]);
      assert.ok(values[2] <= values[0] + 3, name + ' 未随场景释放 ' + values);
    }
    assert.ok(history[2].heap < history[0].heap + 8 * 1024 * 1024, '多轮返回相同位置后 JS 堆持续增长');
  } finally {
    await client.detach();
  }
}

// 只在诊断场景切换时按创建来源统计缓冲对象，不保留其图形数据，也不持有对象的强引用。
export function recordAllocations() {
  const gl = WebGL2RenderingContext.prototype;
  const sources = new WeakMap(),
    live = {},
    bound = new WeakMap(),
    remaining = new Set();
  let last = null;
  const make = gl.createBuffer,
    drop = gl.deleteBuffer,
    bind = gl.bindBuffer,
    store = gl.bufferData;
  // 记录创建缓冲时页面所在的场景。
  gl.createBuffer = function (...args) {
    const buffer = make.apply(this, args);
    const place = document.body?.dataset.location ?? 'home';
    if (buffer) {
      const row = { place, bytes: 0 };
      sources.set(buffer, row);
      remaining.add(row);
      live[place] = (live[place] ?? 0) + 1;
    }
    return buffer;
  };
  // 跟踪每个上下文绑定的缓冲，只保留尺寸和首个实例的坐标，不保留原始顶点和 GL 对象。
  gl.bindBuffer = function (target, buffer) {
    if (!bound.has(this)) bound.set(this, new Map());
    bound.get(this).set(target, sources.get(buffer));
    return bind.call(this, target, buffer);
  };
  // 诊断延迟进入视锥的实例分块，区分一次性上传与同位置的重复创建。
  gl.bufferData = function (target, data, ...rest) {
    const row = bound.get(this)?.get(target);
    if (row) {
      row.bytes = data.byteLength ?? data;
      if (data instanceof Float32Array && data.length % 16 === 0 && data[15] === 1) {
        row.at = [data[12], data[13], data[14]].map((n) => +n.toFixed(2));
      }
    }
    return store.call(this, target, data, ...rest);
  };
  // 从原场景的存量中扣除真实释放的缓冲。
  gl.deleteBuffer = function (buffer) {
    if (buffer && sources.has(buffer)) {
      const row = sources.get(buffer);
      live[row.place]--;
      remaining.delete(row);
      sources.delete(buffer);
    }
    return drop.call(this, buffer);
  };
  // 对比相邻两轮的相同场景，仅列出常驻街区和住宅中新上传的缓冲。
  window.allocationSites = () => {
    const added = last
      ? [...remaining].filter((row) => !last.has(row) && ['map', 'home'].includes(row.place))
      : [];
    last = new Set(remaining);
    return { live, added };
  };
}

// 实测全部可见小牌与右侧工具条的边界；透明收起的按钮须可用键盘召回，不能截断文字。
async function pinMetrics(page) {
  await paint(page);
  // 用实际排版边界比较每一对可见按钮。
  const result = await page.evaluate(() => {
    // 将只读浏览器矩形转换成可回读的数值。
    const rect = (e) => e.getBoundingClientRect().toJSON();
    const tools = rect(document.getElementById('tools')),
      canvas = rect(document.querySelector('canvas'));
    const shown = [],
      faults = [];
    // 边界相接不算交叠。
    const covers = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
    const all = document.querySelectorAll('#pins button');
    for (const b of all) {
      const id = b.dataset.destination,
        s = getComputedStyle(b);
      if (b.hasAttribute('data-covered')) {
        if (s.opacity !== '0' || s.pointerEvents !== 'none') faults.push('被隐藏的标签仍在接收点击 ' + id);
        continue;
      }
      const r = rect(b);
      if (r.left < canvas.left || r.right > canvas.right || r.top < canvas.top || r.bottom > canvas.bottom)
        faults.push('越界 ' + id);
      if (covers(tools, r)) faults.push('遮住工具条 ' + id);
      if (shown.some((q) => covers(q, r))) faults.push('标签重叠 ' + id);
      if (r.height > 25 || r.height < 20 || parseFloat(s.fontSize) > 12 || !b.textContent.trim())
        faults.push('尺寸或名称异常 ' + id);
      shown.push({ ...r, id });
    }
    const names = [];
    for (const span of document.querySelectorAll('#residents span:not([hidden])')) {
      const r = rect(span);
      if (shown.some((q) => covers(q, r)) || names.some((q) => covers(q, r)))
        faults.push('姓名重叠 ' + span.textContent);
      if (covers(tools, r)) faults.push('姓名挡住镜头按钮');
      names.push(r);
    }
    if (document.body.scrollWidth > innerWidth || document.body.scrollHeight > innerHeight)
      faults.push('页面溢出');
    return { total: all.length, shown: shown.map((b) => b.id), faults };
  });
  assert.equal(result.total, 25);
  assert.deepEqual(result.faults, []);
  assert.ok(result.shown.length > 0);
  return result.shown;
}

// 用原生指针捕获检测拖过标签不会误触，接着在全城缩放下以键盘轮流找回全部入口。
async function markers(ctx) {
  const { page, arrived, ready, capture, saved } = ctx;
  await page.click('#map');
  await arrived('map');
  const before = await saved();
  const ids = await pinMetrics(page);
  assert.ok(ids.includes('home') && ids.includes('ramen') && ids.includes('market') && ids.length < 25);
  const roof = await page.locator('[data-destination=home]').boundingBox();
  const x = roof.x + roof.width / 2,
    y = roof.y + roof.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 148, y + 47, { steps: 3 });
  await page.mouse.up();
  await paint(page);
  assert.deepEqual((await saved()).life.journey, before.life.journey);
  assert.ok(Math.abs((await page.locator('[data-destination=home]').boundingBox()).x - roof.x) > 92);
  const session = await page.context().newCDPSession(page);
  try {
    // 两个触点均限定在临时无头页面，缩放结束不能发出行走指令。
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    // 两个触点以同一个中心张开，模拟双指缩放。
    const touches = (d) => [-1, 1].map((s, i) => ({ x: 497 + s * d, y: 356, id: i + 1 }));
    for (const [type, touchPoints] of [
      ['touchStart', touches(45)],
      ['touchMove', touches(125)],
      ['touchEnd', []],
    ]) {
      await session.send('Input.dispatchTouchEvent', { type, touchPoints });
    }
    await paint(page);
    assert.deepEqual((await saved()).life.journey, before.life.journey);
  } finally {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await session.detach();
  }
  for (const code of ['zh-CN', 'zh-TW', 'zh-HK', 'en-US', 'ja-JP', 'ko-KR']) {
    await page.evaluate((locale) => sessionStorage.setItem('locale', locale), code);
    await page.reload();
    await ready();
    await arrived('map');
    for (const [width, height] of [
      [321, 517],
      [396, 656],
      [724, 554],
      [1228, 785],
    ]) {
      await page.setViewportSize({ width, height });
      await page.click('#home');
      const local = await pinMetrics(page);
      assert.ok(local.includes('home'));
      await page.click('#top');
      const far = await pinMetrics(page);
      assert.ok(far.includes('home'));
      if (width < 500) assert.ok(far.length < 25, '窄窗口应收起互相重叠的地名');
      if (width === 321 || width === 1228) await capture('map-' + code + '-' + width);
      console.log(code, width, '街区', local.length, '全城', far.length);
      if (code === 'zh-CN' || code === 'en-US') {
        for (const id of all) {
          const button = page.locator('[data-destination="' + id + '"]');
          await button.focus();
          await page.waitForSelector('[data-destination="' + id + '"]:not([data-covered])');
          assert.ok((await pinMetrics(page)).includes(id));
        }
      }
    }
  }
  assert.equal((await saved()).life.journey.entry, null);
}

// 几何专项在隔离页内读取签名包构造函数；逐项输出，最后一起报告有问题的地点。
async function geometry({ page }, ids) {
  const { inspectVenue } = await import('./room-venue-geometry.mjs');
  const failures = [];
  for (const id of ids) {
    try {
      const result = await page.evaluate(inspectVenue, id);
      console.log('实物', JSON.stringify(result));
      assert.ok(result.changed && result.triangles > 5000 && result.points > 40, id + ' 动画或实物不足');
      assert.deepEqual(result.collisions, []);
    } catch (e) {
      failures.push(id);
      console.error(id, e.message.slice(0, 280));
    }
  }
  assert.deepEqual(failures, []);
}

// 统计相邻实拍图在店内中心区域的像素差，排除工具栏和远处街道。
async function difference(page, a, b) {
  // 在无头隔离页比较实际绘制像素的差异。
  return page.evaluate(
    // 将两帧转换成相同尺寸的像素数组。
    async (images) => {
      const rgba = [];
      for (const src of images) {
        const bytes = Uint8Array.from(atob(src), (v) => v.charCodeAt(0));
        const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
        const w = image.width,
          h = image.height;
        const c = new OffscreenCanvas(w, h).getContext('2d');
        c.drawImage(image, 0, 0);
        rgba.push(c.getImageData(w * 0.19, h * 0.267, w * 0.614, h * 0.53).data);
        image.close();
      }
      const [p, q] = rgba;
      let delta = 0;
      for (let i = 0; i < p.length; i += 4)
        if (Math.abs(p[i] - q[i]) + Math.abs(p[i + 1] - q[i + 1]) + Math.abs(p[i + 2] - q[i + 2]) > 16)
          delta++;
      return delta;
    },
    [a.toString('base64'), b.toString('base64')],
  );
}

// 通过真实设置暂停与恢复各地点，暂停以后仍能转动镜头。隐藏页面后不能继续发起任何图形绘制。
async function animations(ctx, ids) {
  const { page, capture, ready } = ctx;
  const checks = [];
  // 设置里只控制城市环境，测试时固定人物时钟以独立检查动画层。
  async function toggle(enabled) {
    await page.click('#prefs');
    if ((await page.getAttribute('#ambient', 'aria-checked')) !== String(enabled))
      await page.click('#ambient');
    assert.equal(await page.getAttribute('#ambient', 'aria-checked'), String(enabled));
    await page.click('#close-settings');
    await paint(page);
  }
  // 媒体查询的 change 事件在下一轮页面刷新时派发。
  await page.waitForSelector('#ambient[aria-checked="false"]', { state: 'attached' });
  assert.equal(await page.getAttribute('#ambient', 'aria-checked'), 'false');
  for (const [i, id] of ids.entries()) {
    await stop(ctx, id, i);
    await page.click('#home');
    await paint(page);
    // 先确认关闭时静止，两张画面之间保留足够多的动态帧。
    const one = await capture(id + '-paused');
    await page.waitForTimeout(337);
    const two = await page.screenshot();
    const still = await difference(page, one, two);
    assert.equal(still, 0, id + ' 暂停后仍在变化');
    await toggle(true);
    const before = await capture(id + '-run');
    const deadline = Date.now() + 6500;
    let moving = 0,
      shot;
    do {
      await page.waitForTimeout(592);
      shot = await page.screenshot();
      moving = await difference(page, before, shot);
    } while (moving < 12 && Date.now() < deadline);
    console.log('环境像素', id, still, moving);
    if (moving < 12) checks.push(id);
    if (ctx.directory && shot) {
      const fs = await import('node:fs/promises');
      await fs.writeFile(ctx.directory + '/' + id + '-next.png', shot);
    }
    await toggle(false);
    await orbit(page, -57, -8);
    const after = await capture(id + '-turned');
    assert.ok((await difference(page, after, shot)) > 1000);
    // 隐藏后再次统计绘制命令，不允许残留定时提交。
    const drawn = await page.evaluate(async () => {
      window.setState({ visible: false, dark: false, volume: 0 });
      const start = window.graphicsReport.draws;
      await new Promise((resolve) => setTimeout(resolve, 222));
      const count = window.graphicsReport.draws - start;
      window.setState({ visible: true, dark: false, volume: 0 });
      return count;
    });
    assert.equal(drawn, 0, id + ' 后台仍在绘制');
    await ready();
  }
  assert.deepEqual(checks, [], '以下场景的可见区域缺少动画');
}

// 独立观察每次场景绘制使用的视图矩阵，不把只刷新钟表或人物的帧误计成镜头旋转。
export function viewMeter() {
  const gl = WebGL2RenderingContext.prototype;
  const locate = gl.getUniformLocation,
    upload = gl.uniformMatrix4fv,
    views = new WeakSet();
  // 只记录名称为 viewMatrix 的标准观察矩阵位置。
  gl.getUniformLocation = function (program, name) {
    const slot = locate.call(this, program, name);
    if (name === 'viewMatrix' && slot) views.add(slot);
    return slot;
  };
  // 同一帧可能绘制不同的反射和投影，取主画布上的真实相机朝向。
  gl.uniformMatrix4fv = function (slot, transpose, value, ...rest) {
    const stats = window.turnMetrics;
    if (stats && this.canvas.id === 'apartment' && views.has(slot) && Math.abs(value[14]) > 3) {
      stats.min = Math.min(stats.min, value[0]);
      stats.max = Math.max(stats.max, value[0]);
    }
    return upload.call(this, slot, transpose, value, ...rest);
  };
}

// 每段环绕都在同一个无头视图中通过原始指针路径发生，统计实际提交到主画布的帧间隔。
async function rotate(ctx, only) {
  const { page, capture, arrived } = ctx;
  const order = only.length ? only : ['map', 'full', 'aquarium', 'funfair', 'supermarket'];
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  for (const [i, id] of order.entries()) {
    const city = id === 'map' || id === 'full';
    if (city) {
      if ((await page.getAttribute('body', 'data-location')) !== 'map') {
        await page.click('#map');
        await arrived('map');
      }
      await page.click(id === 'map' ? '#home' : '#top');
    } else {
      await stop(ctx, id, i);
      await page.click('#home');
    }
    await page.waitForSelector('#apartment:not([data-moving])');
    await capture('turn-' + id + '-before');
    const box = await page.locator('#apartment').boundingBox();
    const x = box.x + 112,
      y = box.y + box.height * 0.657;
    // 右键拖动在各处统一平移，城市环绕使用实际的 Shift 加左键。
    const button = 'left';
    if (city) await page.keyboard.down('Shift');
    await page.mouse.move(x - 7, y);
    await page.mouse.down({ button });
    await page.mouse.move(x, y);
    // 通过真实指针事件绕目标一整圈，同时采集图形提交间隔。
    const measured = await page.evaluate(
      // 按同一速度完成三百六十度环绕。
      async ({ x, y, city }) => {
        const stats = window.graphicsReport;
        const count = stats.frames.length,
          startDraw = stats.draws;
        const canvas = document.getElementById('apartment');
        const duration = 30000;
        window.turnMetrics = { min: 1, max: -1 };
        let start = performance.now(),
          now = start;
        while (now - start < duration) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          now = performance.now();
          const delta = (Math.min((now - start) / duration, 1) * Math.PI * 2) / 0.00754;
          canvas.dispatchEvent(
            new PointerEvent('pointermove', {
              pointerId: 1,
              pointerType: 'mouse',
              isPrimary: true,
              buttons: 1,
              shiftKey: city,
              clientX: x + delta,
              clientY: y,
              bubbles: true,
            }),
          );
        }
        const stamps = stats.frames.slice(count);
        const gaps = stamps
          .slice(1)
          .map((v, i) => v - stamps[i])
          .sort((a, b) => a - b);
        // 按实测帧间距排序选取百分位数。
        const percentile = (q) => +gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))].toFixed(2);
        const sweep = window.turnMetrics.max - window.turnMetrics.min;
        window.turnMetrics = null;
        return {
          sweep,
          duration: Math.round(now - start),
          frames: stamps.length,
          commands: Math.round((stats.draws - startDraw) / stamps.length),
          median: percentile(0.5),
          p95: percentile(0.95),
          p99: percentile(0.99),
          max: percentile(1),
        };
      },
      { x, y, city },
    );
    await page.mouse.up({ button });
    if (city) await page.keyboard.up('Shift');
    await paint(page);
    const end = await capture('turn-' + id + '-after');
    console.log('环绕', id, JSON.stringify(measured));
    assert.ok(measured.sweep > 1.795, '视图矩阵未覆盖完整正反面 ' + id);
    assert.ok(end.length > 20000 && measured.frames > 10 && measured.duration >= 30000);
    assert.equal(await page.getAttribute('#locate', 'aria-pressed'), 'false');
  }
}

// 在隔离视图的公开 DOM 上记录操作、行程反馈与实际加载层首帧，角色步行时间单独扣除。
function watchReady() {
  const pane = document.getElementById('travel'),
    canvas = document.getElementById('apartment');
  const list = (window.visitTimes = []);
  let hit = 0,
    waiting = 0,
    painted = 0,
    walkAt = 0;
  // 有原生指针捕获时只有 pointerup 能早于地图行走回调。
  document.addEventListener(
    'pointerup',
    // 收到本次操作时清空上一次的计时。
    () => {
      hit = performance.now();
      walkAt = 0;
    },
    true,
  );
  // 以页面真实的加载层变化为准记录反馈时刻。
  const observer = new MutationObserver((records) => {
    for (const { target } of records) {
      if (target === canvas && canvas.dataset.route === 'walking' && hit)
        // 记录三维步行线路首次参与绘制的合成帧。
        requestAnimationFrame(() => {
          walkAt = performance.now() - hit;
        });
      if (target !== pane) continue;
      if (!pane.hidden) {
        waiting = performance.now();
        // 以加载层第一次可见帧为反馈时刻。
        requestAnimationFrame(() => {
          painted = performance.now();
        });
      } else if (waiting) {
        const end = performance.now();
        const id = document.body.dataset.location;
        list.push({
          id,
          view: Math.round(end - waiting),
          feedback: Math.round(walkAt || painted - hit),
          first: Math.round(painted - waiting),
        });
        waiting = 0;
      }
    }
  });
  observer.observe(pane, { attributes: true, attributeFilter: ['hidden'] });
  observer.observe(canvas, { attributes: true, attributeFilter: ['data-route'] });
}

// 同一地点用五个新文档分别测首次访问与回访。回访只切画面，角色仍在原址，没有额外出门和返回。
async function bench(ctx, ids) {
  const { page, arrived, ready } = ctx;
  const numbers = {};
  // 页面离开时仍会写一次生活快照，在新文档的初始化阶段清空临时副本，确保每轮都从主屋首次出发。
  await page.addInitScript(() => sessionStorage.removeItem('save'));
  // 将同一地点、同一分辨率的数据聚合，不用全场平均掩盖个别地点停顿。
  function record(row, current) {
    const samples = (numbers[row.id] ??= []);
    (samples[current] ??= []).push(row.view);
    (samples.feedback ??= []).push(row.feedback);
    (samples.first ??= []).push(row.first);
  }
  for (const id of ids) {
    assert.notEqual(id, 'home');
    for (let k = 0; k < 5; k++) {
      await page.reload();
      await ready();
      assert.equal(
        await page.getAttribute('body', 'data-location'),
        'home',
        '冷启动不能使用上轮保存的详细地点',
      );
      assert.equal((await ctx.saved()).life.place, 'home');
      await page.evaluate(watchReady);
      await page.click('#map');
      await arrived('map');
      await selectPlace(ctx, id);
      await reach(ctx, id);
      await page.click('#back');
      await arrived('map');
      await page.click('#locate');
      await arrived(id);
      const data = await page.evaluate(() => window.visitTimes);
      assert.deepEqual(
        data.map((r) => r.id),
        ['map', id, 'map', id],
      );
      for (const [i, v] of data.entries()) record(v, i < 2 ? 'cold' : 'warm');
      console.log('样本', id, k, JSON.stringify(data));
    }
  }
  for (const [id, samples] of Object.entries(numbers)) {
    const result = {};
    for (const [key, values] of Object.entries(samples)) {
      values.sort((a, b) => a - b);
      result[key] = values[Math.floor(values.length / 2)];
      result[key + 'Max'] = values.at(-1);
    }
    console.log('耗时中位数', id, JSON.stringify(result));
    assert.ok(result.feedback >= 0 && result.first > 0 && result.cold > 0 && result.warm > 0);
  }
}

// 场景异常只在当前临时页注入两次指定的读取失败，其余资源完全由原签名包提供。
async function faults(ctx) {
  const { page, origin, errors, capture, saved, ready, arrived } = ctx;
  const initial = (await saved()).layout;
  // 记录预期的单次网络层报错，不接受其它异常或重复报错。
  async function refuseOnce(file, select, expect) {
    const url = origin + file;
    const failed = page.waitForEvent('requestfailed', (req) => req.url() === url);
    const from = errors.length;
    await page.route(url, (r) => r.abort('failed'), { times: 1 });
    await select();
    await failed;
    await page.waitForSelector('#trip-error:not([hidden])');
    const induced = errors.slice(from);
    assert.ok(
      induced.length <= 1 && induced.every((s) => /^Failed to load resource: net::ERR_FAILED$/.test(s)),
      induced.join(' '),
    );
    errors.splice(from, induced.length);
    console.log('预设失败仅命中', file, induced.length);
    assert.equal(await page.getAttribute('body', 'data-location'), expect);
    assert.equal(await page.getAttribute('#apartment', 'aria-busy'), 'false');
  }
  // 重试重载隔离文档，宿主、人物和存档都通过正式接口恢复。
  async function retry(id) {
    const reloaded = page.waitForEvent('domcontentloaded');
    await page.click('#retry-trip');
    await reloaded;
    await ready();
    await arrived(id);
    assert.deepEqual((await saved()).layout, initial);
    assert.equal(await page.isVisible('#trip-error'), false);
  }
  await refuseOnce('district.js', () => page.click('#map'), 'home');
  await capture('map-error');
  // 仅让本次临时存档写入失败。
  await page.evaluate(() => {
    window.rejectSave = true;
  });
  await page.click('#retry-trip');
  await page.waitForSelector('#status[data-error="true"]:not([hidden])');
  assert.equal(await page.getAttribute('body', 'data-location'), 'home');
  assert.ok(await page.isVisible('#trip-error'));
  // 恢复临时存档以验证重试行为。
  await page.evaluate(() => {
    window.rejectSave = false;
  });
  await retry('map');
  // 只中断第一次加载公园场景，验证故障后可从包内重试。
  await refuseOnce(
    'city/gardens.js',
    // 读不到公园资源时必须保留当前人物和出行意图。
    async () => {
      await selectPlace(ctx, 'central');
      // 队伍到门口才触发详细模型请求。
      await page.waitForFunction(() => {
        if (!document.querySelector('#travel').hidden || !document.querySelector('#trip-error').hidden)
          return true;
        window.roomTime += 1272;
        return false;
      });
    },
    'map',
  );
  await capture('park-error');
  // 复现页面时模拟时钟与刚收到的宿主快照对齐，避免把测试加速误作系统时间回拨。
  await page.evaluate(() => sessionStorage.setItem('fixedTime', String(window.roomTime)));
  await retry('central');
  await page.click('#map');
  await arrived('map');
  // 延迟第一次访问，取消后立即重访同一别墅。保证真实请求只发出一次。
  async function delay(id, file, other) {
    const url = origin + 'city/' + file;
    const gate = Promise.withResolvers();
    const request = page.waitForRequest(url);
    let count = 0;
    // 计数限定在延迟的模块，不包含公共依赖。
    const inspect = (req) => {
      if (req.url() === url) count++;
    };
    page.on('request', inspect);
    await page.route(
      url,
      // 只挂起第一次资源读取，解除后仍走正常验签路径。
      async (route) => {
        await gate.promise;
        await route.fallback();
      },
      { times: 1 },
    );
    try {
      await selectPlace(ctx, id, 'keyboard');
      await page.waitForSelector('#apartment[data-route="walking"]');
      assert.equal(await page.locator('#walk-label').count(), 0);
      assert.equal(await page.locator('#title').innerText(), '城市地图');
      await capture('heading-' + id);
      // 只在模拟时间里推进居民的正常步行。
      await page.waitForFunction(() => {
        if (!document.querySelector('#travel').hidden) return true;
        window.roomTime += 4171;
        return false;
      });
      await request;
      assert.equal(await page.getAttribute('#apartment', 'aria-busy'), 'true');
      assert.ok((await page.locator('#travel-label').textContent()).includes(venues[id].names[0]));
      await capture('loading-' + id);
      await page.keyboard.press('Escape');
      await arrived('map');
      assert.equal(await page.getAttribute('#locate', 'aria-pressed'), 'false');
      if (other) {
        await selectPlace(ctx, other, 'keyboard');
        await reach(ctx, other);
      } else {
        const b = page.locator('[data-destination="' + id + '"]');
        await b.focus();
        await b.press('Enter');
        await page.waitForSelector('#travel:not([hidden])');
      }
    } finally {
      gate.resolve();
    }
    await arrived(other ?? id);
    await page.waitForTimeout(538);
    assert.equal(count, 1);
    page.off('request', inspect);
    assert.equal(await page.getAttribute('body', 'data-location'), other ?? id);
    assert.deepEqual((await saved()).layout, initial);
  }
  await delay('guga', 'villas.js');
  await page.click('[data-villa="2"]');
  await page.click('#map');
  await arrived('map');
  await delay('tea', 'food.js', 'hospital');
  await stop(ctx, 'music', 1);
  await stop(ctx, 'guga', 2);
  assert.equal(await page.getAttribute('#villa-floors [aria-pressed="true"]', 'data-villa'), '2');
  await page.click('[data-villa="1"]');
  await stop(ctx, 'home', 3);
  await capture('recovered-home');
}
