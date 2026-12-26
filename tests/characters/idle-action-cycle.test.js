import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings } from '../../src/core/settings.js';
import { IdleActionCycle } from '../../src/renderer/idle-action-cycle.js';

// 模拟三次完整眨眼，检查前两次不会提前播放。
function nextAction(cycle) {
  assert.equal(cycle.dueOnNextBlink, false);
  assert.equal(cycle.afterBlink(), null);
  assert.equal(cycle.dueOnNextBlink, false);
  assert.equal(cycle.afterBlink(), null);
  assert.equal(cycle.dueOnNextBlink, true);
  return cycle.afterBlink();
}

test('待机动作默认关闭，与自然眨眼和点击表情的开关互相独立', () => {
  assert.equal(normalizeSettings({}).idleActionCycle, false);
  assert.equal(normalizeSettings({ idleActionCycle: 'false' }).idleActionCycle, false);
  const settings = normalizeSettings({ idleActionCycle: true, blinkEnabled: false, expressionsEnabled: false });
  assert.equal(settings.idleActionCycle, true);
  assert.equal(settings.blinkEnabled, false);
  assert.equal(settings.expressionsEnabled, false);
});

test('每三次完整自然眨眼播放一个动作，六个动作按顺序重复', () => {
  const cycle = new IdleActionCycle();
  const order = ['sad', 'prayer', 'heart', 'white-eyes', 'spiral-eyes', 'omurice'];
  for (const expected of [...order, ...order]) assert.equal(nextAction(cycle), expected);
});

test('交互打断清空眨眼计数，关闭再开启则从哭泣重新开始', () => {
  const cycle = new IdleActionCycle();
  assert.equal(nextAction(cycle), 'sad');
  assert.equal(cycle.afterBlink(), null);
  assert.equal(cycle.afterBlink(), null);
  cycle.resetInterval();
  assert.equal(nextAction(cycle), 'prayer');
  assert.equal(cycle.afterBlink(), null);
  cycle.restart();
  assert.equal(nextAction(cycle), 'sad');
});
