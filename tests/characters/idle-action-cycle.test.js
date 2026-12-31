import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSettings } from '../../src/core/settings.js';
import { IdleActionCycle, statusFade } from '../../src/renderer/idle-action-cycle.js';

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

test('同频循环只在一起起步时随机错开，不重置已在进行的计数或改变顺序',t=>{
  const random=t.mock.method(Math,'random',()=>0);
  for(const interval of [3,4,5,6]){
    const face=new IdleActionCycle(),action=new IdleActionCycle();
    face.setFrequency(interval);
    action.setFrequency(interval);
    for(let offset=1;offset<interval;offset++){
      face.resetInterval();
      action.resetInterval();
      random.mock.mockImplementation(()=> (offset-.5)/(interval-1));
      face.staggerStart(action);
      assert.equal(face.blinks,offset);
      assert.equal(action.blinks,0);
      const calls=random.mock.callCount();
      face.staggerStart(action);
      assert.equal(random.mock.callCount(),calls);
      assert.equal(face.nextIndex,0);
      assert.equal(action.nextIndex,0);
      face.resetInterval();
      action.afterBlink();
      face.staggerStart(action);
      assert.equal(face.blinks,0);
    }
    face.resetInterval();
    action.setFrequency(interval===3?4:3);
    face.staggerStart(action);
    assert.equal(face.blinks,0);
  }
});

test('每三次完整自然眨眼播放一个动作，五种表情按顺序重复', () => {
  const cycle = new IdleActionCycle();
  const order = ['sad', 'heart', 'white-eyes', 'spiral-eyes', 'happy'];
  for (const expected of [...order, ...order]) assert.equal(nextAction(cycle), expected);
});

test('待机优先默认关闭，旧的工作时播放设置不自动授予打断权限', () => {
  const previous = normalizeSettings({idleActionCycle:true,idleActionBlinks:24,idleDuringTasks:true});
  assert.equal(previous.idleOverridesStatus,false);
  assert.equal(previous.idleActionBlinks,3);
  assert.equal(normalizeSettings({idleOverridesStatus:true}).idleOverridesStatus,true);
});

test('循环可选三到六次，切换频率或跳过冲突轮次不会改变下一项', () => {
  const cycle = new IdleActionCycle();
  for (const [index,interval] of [3,4,5,6].entries()) {
    assert.equal(normalizeSettings({idleActionBlinks:String(interval)}).idleActionBlinks,interval);
    assert.equal(normalizeSettings({idleActionBlinks:interval}).idleActionBlinks,interval);
    cycle.afterBlink();
    cycle.setFrequency(interval);
    for (let n=0;n<interval;n++) assert.equal(cycle.afterBlink(true),null);
    for (let n=1;n<interval;n++) assert.equal(cycle.afterBlink(),null);
    assert.equal(cycle.dueOnNextBlink,true);
    assert.equal(cycle.afterBlink(),['sad','heart','white-eyes','spiral-eyes'][index]);
  }
  for (const invalid of [0,2,7,12,24,4.5,'5x',true]) assert.equal(normalizeSettings({idleActionBlinks:invalid}).idleActionBlinks,3);
});

test('第三次眨眼遇到冲突，跳过整轮且不跳过下一个动作', () => {
  const cycle = new IdleActionCycle();
  assert.equal(nextAction(cycle),'sad');
  for (let i=0; i<3; i++) assert.equal(cycle.afterBlink(true),null);
  assert.equal(nextAction(cycle), 'heart');
});

test('切换到待机时最后 360 毫秒平滑淡出', () => {
  assert.deepEqual([900,360,180,0,-10].map(statusFade),[1,1,.5,0,0]);
  for (let i=360; i>0; i--) assert.ok(statusFade(i)>statusFade(i-1));
});

test('交互打断清空眨眼计数，关闭再开启则从哭泣重新开始', () => {
  const cycle = new IdleActionCycle();
  assert.equal(nextAction(cycle), 'sad');
  assert.equal(cycle.afterBlink(), null);
  assert.equal(cycle.afterBlink(), null);
  cycle.resetInterval();
  assert.equal(nextAction(cycle), 'heart');
  assert.equal(cycle.afterBlink(), null);
  cycle.restart();
  assert.equal(nextAction(cycle), 'sad');
});
