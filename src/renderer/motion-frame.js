// 各动画共享一个超时检查。平时只用浏览器的绘制帧，静止后不轮询。
const STALL_MS = 360;
const pending = new Map();
let watchdog = null;

// 同一窗口的视线和发梢共用绘制时刻，避免错开一帧让合成器做两次工作。
const cadence = new Map();

// 自动档的跟随上限为 60 帧，只有慢呼吸时为 30 帧。原速档直接跟随屏幕。
export function dragonFrameDue(time, mode, breathing = false) {
  if (mode === 'native') return true;
  const fps = mode === 'eco' || breathing ? 30 : 60;
  const clock = cadence.get(fps);
  if (clock?.last === time) return true;
  // 容忍刷新时钟的小幅抖动，按上个目标时间推进，兼容 90 和 144 Hz 等非整倍刷新率。
  if (clock && time > clock.last && time + 1 < clock.next) return false;
  const step = 1000 / fps;
  const base = clock && time > clock.last && time - clock.next < step - 1 ? clock.next : time;
  cadence.set(fps, { last: time, next: base + step });
  return true;
}

// 根据最早到期的帧安排一次检查。
function armWatchdog() {
  if (watchdog !== null || !pending.size) return;
  const oldest = pending.values().next().value;
  watchdog = setTimeout(checkFrames, Math.max(1, Math.ceil(oldest.due - performance.now())));
}

// 只恢复到期的帧，新提交的任务留到下一轮。
function checkFrames() {
  watchdog = null;
  const now = performance.now();
  try {
    for (const [id, frame] of [...pending]) {
      if (frame.due > now) break;
      if (pending.get(id) !== frame) continue;
      // 原回调即便迟到也不能再次推进动作。用真实经过时间恢复，不补播旧帧。
      pending.delete(id);
      cancelAnimationFrame(id);
      frame.paint(now);
    }
  } finally {
    armWatchdog();
  }
}

// 登记回调和截止时间，过滤已过时的绘制请求。
export function requestMotionFrame(paint) {
  const frame = { paint, due: performance.now() + STALL_MS };
  const id = requestAnimationFrame(time => {
    if (pending.get(id) !== frame) return;
    // 绘制正常完成才解除保护。单次绘制异常仍上报，超时检查只重试一次。
    paint(time);
    pending.delete(id);
  });
  pending.set(id, frame);
  armWatchdog();
  return id;
}

// 取消帧时同时解除超时保护。
export function cancelMotionFrame(id) {
  if (!pending.delete(id)) return;
  cancelAnimationFrame(id);
  if (!pending.size) {
    clearTimeout(watchdog);
    watchdog = null;
  }
}
