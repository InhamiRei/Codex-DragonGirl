import test from 'node:test';
import assert from 'node:assert/strict';

// 纯内存时钟和计数画布，不创建 Electron 窗口。真实可见性、速度、帧率和积雪厚度另在托管桌面验证。
test('飘雪遵守每秒 20 帧的绘制预算，停止后无预约，恢复与卡顿不补画', async t => {
  let now = 0, serial = 0, paints = 0;
  const frames = new Map();
  const media = Object.assign(new EventTarget(), { matches: false });
  const page = Object.assign(new EventTarget(), { hidden: false });
  const noop = () => {};
  // 只替身化用于计数的绘图接口。按实际清空整张画布的次数统计重绘。
  const ctx = { clearRect: () => paints++, beginPath: noop, moveTo: noop, lineTo: noop,
    quadraticCurveTo: noop, closePath: noop, fill: noop, setTransform: noop, arc: noop };
  const canvas = { clientWidth: 188, clientHeight: 102, getContext: () => ctx };
  // 作用域仅限本用例，在断言失败时也还原原始全局对象。
  for (const [key, value] of Object.entries({
    document: page, window: { devicePixelRatio: 2 }, matchMedia: () => media,
    getComputedStyle: () => ({ getPropertyValue: () => '#fff' }),
    Path2D: class { moveTo = noop; lineTo = noop; addPath = noop; },
    DOMMatrix: class { rotate = noop; },
    ResizeObserver: class { observe = noop; disconnect = noop; },
    requestAnimationFrame: callback => { frames.set(++serial, callback); return serial; },
    cancelAnimationFrame: id => frames.delete(id),
  })) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => { if (saved) Object.defineProperty(globalThis, key, saved); else delete globalThis[key]; });
  }
  t.mock.method(performance, 'now', () => now);
  const { bindSidebarSnow } = await import('../../src/renderer/sidebar-snow.js');

  // 只消费已经预约的回调；不得因重设速度或重复显示而同时排入两帧。
  function step(time) {
    now = time;
    assert.equal(frames.size, 1);
    const [id, render] = frames.entries().next().value;
    frames.delete(id);
    render(now);
    assert.equal(frames.size, 1);
  }

  for (const hz of [24, 30, 50, 60, 90, 120, 144, 240]) {
    now = 0;
    const snow = bindSidebarSnow(canvas);
    snow.configure('fast', 'dots', true);
    const initial = paints;
    for (let i = 1; i <= 10 * hz; i++) step(i * 1000 / hz);
    assert.equal(paints - initial, 200, hz + ' Hz');
    step(now + 750);
    step(now + 1);
    assert.equal(paints - initial, 201);

    // 减少动态效果或隐藏时立即停止。恢复首帧不能追赶不可见期间的时间。
    media.matches = true;
    media.dispatchEvent(new Event('change'));
    assert.equal(frames.size, 0);
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    assert.equal(frames.size, 1);
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    assert.equal(frames.size, 0);
    now += 10_000;
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    const resumed = paints;
    step(now + 20);
    assert.equal(paints, resumed);
    snow.configure('normal', 'dots', false);
    assert.equal(frames.size, 0);
    snow.configure('slow', 'dots', true);
    snow.destroy();
    assert.equal(frames.size, 0);
  }
});
