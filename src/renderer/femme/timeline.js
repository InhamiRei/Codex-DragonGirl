import { ENTER_MS, LEAVE_MS } from '../../shared/work-transition.js';
import { ease } from './drawing.js';
import { tapPose, TIMING } from './pose.js';

// 关闭动态时只取单帧，保留状态可辨性和现有的自动收起时刻。
export const STILL_TIME = Object.freeze({
  tap: 450, command: 207, wink: 436, success: 350, failure: 1500, waiting: 669, nap: 1970,
  drowsy: 1450, skill: 1552, compact: 2320, paint: 2330, summon: 2350, read: 1360, write: 1880,
  stopped: 590, sweat: 1150, idea: 570, search: 820, bounce: 330, groove: 667, reel: 490,
});

// 点击只冻结手中道具的局部时间。任务快照和过期时间仍然按真实时钟推进。
export class FemmeTimeline {
  // 每个实例只有一双可见的手、一次歪头和一个退场进度，没有待播队列。
  reset() {
    this.visible = this.tap = this.leaving = null;
  }

  // 连点时把当前耳尖和眼睑值传给下一拍，不将它们先归零。
  poke(now, fromIdle = false) {
    this.tap = { start: now, from: this.reaction(now) ?? {}, fromIdle };
  }

  // 任务结果打断歪头时，从当前角度收回。头部先回正，耳尖稍晚归位。
  reaction(now, still = false) {
    const tap = this.tap;
    if (!tap) return null;
    if (tap.release != null) {
      const age = now - tap.release;
      if (age >= LEAVE_MS || still) return null;
      const amount = 1 - ease(0, LEAVE_MS - 38, age);
      const from = tap.held;
      return { tilt: from.tilt * amount, lid: from.lid * amount, flush: from.flush * amount,
        ear: from.ear * (1 - ease(25, LEAVE_MS, age)) };
    }
    if (now - tap.start >= TIMING.tap) return null;
    return tapPose(still ? STILL_TIME.tap : now - tap.start, tap.from);
  }

  // 只收起眼前的道具，下一帧仍从最新任务决定要抬起哪一件。
  frame(now, target, still = false) {
    let reaction = this.reaction(now, still);
    let old = this.visible;
    if (old && (!target || old.name !== target.name || old.turn !== target.turn || old.start !== target.start)) {
      this.leaving ??= { at: now, weight: old.weight };
    }
    // 点到自动舞步时先收手，保留本次歪头。真正有新任务接管时再让位。
    const interrupted = this.tap?.fromIdle ? !!target : this.leaving || target?.source === 'task';
    if (reaction && this.tap.release == null && interrupted) {
      this.tap.release = now;
      this.tap.held = reaction;
      reaction = this.reaction(now, still);
    }
    if (!reaction) this.tap = null;
    if (this.leaving) {
      const progress = still ? 1 : ease(0, LEAVE_MS, now - this.leaving.at);
      if (progress < 1 && this.leaving.weight > 0) {
        // 退场只改变腕部高度，不再推进摇壶、书页或笔尖。
        old.weight = this.leaving.weight * (1 - progress);
        return { ...old, tap: reaction, leaving: true };
      }
      this.leaving = this.visible = old = null;
    }
    if (target && !old) {
      const { name, turn, start } = target;
      old = this.visible = { name, turn, start, last: now, age: 0, weight: 0 };
    }
    if (!old) return { name: null, age: 0, weight: 0, tap: reaction };
    // 上一帧的停手状态也参与判断，哪怕唤醒时跳过了中间数帧，也不会补摇。
    const freeze = reaction && now - this.tap.start < 1110;
    if (!freeze && !old.frozen) old.age += Math.max(0, now - old.last);
    old.last = now;
    old.frozen = !!freeze;
    // 连入场也走道具自己的时钟，刚抬手便被点到时不能偷偷把整套道具再向上抬。
    old.weight = still ? 1 : ease(0, ENTER_MS, old.age);
    return { ...old, age: still ? STILL_TIME[old.name] ?? 950 : old.age, tap: reaction };
  }
}

// 设置页使用同一套局部时间和手势轨迹。思考后演示灵感，结束时只收手，不缩小预览。
export function previewPerformance(scene, time, still = false) {
  const age = still ? STILL_TIME[scene] ?? 950 : time;
  if (scene === 'tap') return { name: null, age, weight: 0, tap: tapPose(age) };
  const idea = scene === 'think' && age >= TIMING.think + LEAVE_MS;
  const name = idea ? 'idea' : scene;
  const phase = idea ? age - TIMING.think - LEAVE_MS : age;
  const weight = still ? 1 : ease(0, ENTER_MS, phase) * (1 - ease(TIMING[name], TIMING[name] + LEAVE_MS, phase));
  return { name, age: phase, weight, sweat: name === 'sweat' ? weight : 0 };
}
