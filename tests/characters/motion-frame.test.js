import test from 'node:test';
import assert from 'node:assert/strict';
import { requestMotionFrame, cancelMotionFrame, dragonFrameDue } from '../../src/renderer/motion-frame.js';

// 单独控制绘制回调和时钟，模拟切换窗口时只有计时器继续运行。
function frameClock(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  t.mock.method(performance, 'now', () => Date.now());
  const schedule = t.mock.method(globalThis, 'setTimeout');
  const frames = new Map();
  let nextId = 0;
  globalThis.requestAnimationFrame = callback => {
    frames.set(++nextId, callback);
    return nextId;
  };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });
  return { frames, schedule };
}

test('丢帧后按当前时间恢复，迟到的旧回调不能重复推进或抢跑下一帧', t => {
  const { frames } = frameClock(t);
  const paints = [];
  const first = requestMotionFrame(time => paints.push(time));
  const late = frames.get(first);
  t.mock.timers.tick(300);
  assert.deepEqual(paints, []);
  const second = requestMotionFrame(time => paints.push(time));
  t.mock.timers.tick(200);
  assert.equal(frames.has(first), false);
  late(16);
  assert.deepEqual(paints, [500]);
  frames.get(second)(510);
  t.mock.timers.tick(1000);
  assert.deepEqual(paints, [500, 510]);
});

test('正常绘制和主动取消共用一次超时检查，静止后停止调度', t => {
  const { frames, schedule } = frameClock(t);
  const paint = t.mock.fn();
  const first = requestMotionFrame(paint);
  const second = requestMotionFrame(paint);
  const late = frames.get(second);
  cancelMotionFrame(second);
  assert.equal(frames.has(second), false);
  late(12);
  frames.get(first)(16);
  t.mock.timers.tick(5000);
  assert.equal(paint.mock.callCount(), 1);
  assert.equal(schedule.mock.callCount(), 1);
});

test('绘制异常仍可见，超时后只重试一次', t => {
  const { frames } = frameClock(t);
  const paint = t.mock.fn();
  paint.mock.mockImplementationOnce(() => { throw new Error('绘制中断'); });
  const id = requestMotionFrame(paint);
  assert.throws(() => frames.get(id)(16), /绘制中断/);
  t.mock.timers.tick(500);
  t.mock.timers.tick(5000);
  assert.equal(paint.mock.callCount(), 2);
});

// 不依赖测试机的屏幕刷新率，逐帧检查两条动画时间线在同一时刻共同绘制或跳过。
test('自动档按显示时间同步眼睛和发梢，呼吸、节能和原速使用独立帧率', () => {
  for (const hz of [30, 60, 75, 90, 120, 144, 165, 240]) {
    for (const [mode, idle, limit] of [['auto', false, 60], ['auto', true, 30], ['eco', false, 30], ['native', true, hz]]) {
      let count = 0;
      for (let frame = 0; frame < hz * 4; frame++) {
        const time = frame * 1000 / hz;
        const due = dragonFrameDue(time, mode, idle);
        assert.equal(dragonFrameDue(time, mode, idle), due);
        if (due) count++;
      }
      assert.equal(count, 4 * Math.min(limit, hz));
    }
  }
  assert.equal(dragonFrameDue(60000, 'auto'), true, '休眠恢复后不能补播积压的帧');
  assert.equal(dragonFrameDue(60008, 'auto'), false);
});
