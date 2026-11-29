import { REST_POSE } from './portrait-motion.js';

const clamp = (value) => Math.min(1, Math.max(0, value));
const fade = (time, start, end) => {
  const t = clamp((time - start) / (end - start));
  return t * t * (3 - 2 * t);
};

export const BUMP_TAPS = [0, 280];

export function bumpReach(time, impact) {
  return Math.max(...BUMP_TAPS.map((offset) => {
  const elapsed = time - impact - offset;
  return fade(elapsed, -105, 0) * (1 - fade(elapsed, 59, 164));
  }));
}

// 身体只接管招牌动作这一段。窗外的特效使用同一个起点和碰撞节拍。
export function paintSignaturePose(ctx, frames, idle, signature, time, still, staged) {
  const { impact, duration } = signature;
  const reach = still ? 1 : bumpReach(time, impact);
  const visible = staged && !still ? 1 - fade(time, 420, 650) * (1 - fade(time, 2950, 3520)) : 1;
  const page = reach > 0.32 ? frames.get('impact') : time >= 220 && time < duration - 430 ? frames.get('ready') : idle;
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.globalAlpha = visible;
  ctx.drawImage(page, 0, 0);
  ctx.globalAlpha = 1;
  return still ? REST_POSE : { ...REST_POSE, angle: 6.2 * reach, scaleY: 1 + 0.027 * reach };
}
