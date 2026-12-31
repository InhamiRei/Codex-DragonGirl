import { leaveWeight } from '../shared/work-transition.js';
import { DRAGON_ACTIONS } from '../shared/expression.js';
import { DEFAULT_IDLE_BLINKS } from '../shared/status-expressions.js';

// 播放顺序与设置页的说明一致。
export const IDLE_FACES = ['sad', 'heart', 'white-eyes', 'spiral-eyes', 'happy'];
export const IDLE_ACTIONS = DRAGON_ACTIONS.map(([,name]) => name);

// 所有循环动作都保留自己的眼神。技能等睁眼工作状态仍可叠加循环表情。
export function acceptsFace(name,pose,prop) {
  return IDLE_FACES.includes(name) && !IDLE_ACTIONS.includes(prop) && !pose?.closed &&
    !['sleep','wink','stopped'].includes(pose?.name);
}

// 利用原有 900 毫秒停顿的最后 360 毫秒平滑淡出，道具、眼睑与背景共用同一进度。
export function statusFade(remaining) {
  return leaveWeight(360-remaining,360);
}

// 只数自然眨眼，用户打断时重新计数，下一次继续轮到的动作。
export class IdleActionCycle {
  // 两个实例独立维护计数、顺序和频率。
  constructor(items = IDLE_FACES) {
    this.items = items;
  }
  blinks = 0;
  nextIndex = 0;
  interval = DEFAULT_IDLE_BLINKS;

  // 修改频率后重新计数，保留下一项的顺序。
  setFrequency(interval) {
    this.interval = interval;
    this.resetInterval();
  }

  // 同频且同时从零起步时，表情从 1 到 N−1 中随机取一个初值，之后两个循环各自计数。
  staggerStart(other) {
    if (this.interval === other.interval && this.blinks === 0 && other.blinks === 0)
      this.blinks = 1 + Math.floor(Math.random() * (this.interval - 1));
  }

  // 先判断是否需要停顿，不提前更改序号。
  get dueOnNextBlink() {
    return this.blinks + 1 === this.interval;
  }

  // 用户打断时只清空本轮计数。
  resetInterval() {
    this.blinks = 0;
  }

  // 关闭循环或切走龙娘后再开启时从第一项开始。
  restart() {
    this.resetInterval();
    this.nextIndex = 0;
  }

  // 眨眼达到阈值后返回本轮动作，再推进序号。
  afterBlink(skip = false, random = false, allowed = () => true) {
    if (++this.blinks < this.interval) return null;
    this.resetInterval();
    if (skip) return null;
    // 顺序模式绕过不兼容项；随机模式允许连续抽到同一动作。
    const items = random ? this.items : this.items.slice(this.nextIndex).concat(this.items.slice(0,this.nextIndex));
    const order = items.filter(allowed);
    if (!order.length) return null;
    if (random) return order[Math.floor(Math.random()*order.length)];
    this.nextIndex = (this.items.indexOf(order[0])+1) % this.items.length;
    return order[0];
  }
}
