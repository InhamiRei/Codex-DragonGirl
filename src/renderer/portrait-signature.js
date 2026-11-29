import { REST_POSE } from './portrait-motion.js';

const clamp = (value) => Math.min(1, Math.max(0, value));
const pulse = (time, start, end) => Math.sin(Math.PI * clamp((time - start) / (end - start))) ** 2;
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
  const { id, impact, duration } = signature;
  if (id === 'bump') {
    const reach = still ? 1 : bumpReach(time, impact);
    const visible = staged && !still ? 1 - fade(time, 420, 650) * (1 - fade(time, 2950, 3520)) : 1;
    const page = reach > 0.32 ? frames.get('impact') : time >= 220 && time < duration - 430 ? frames.get('ready') : idle;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.globalAlpha = visible;
    ctx.drawImage(page, 0, 0);
    ctx.globalAlpha = 1;
    return still ? REST_POSE : { ...REST_POSE, angle: 6.2 * reach, scaleY: 1 + 0.027 * reach };
  }
  if (id === 'write-note') {
    const writing = time >= 280 && time < impact;
    const stroke = Math.floor((time - 280) / 143);
    const page = still ? frames.get('write') : writing ? frames.get(stroke % 2 ? 'stroke' : 'write')
      : time >= impact && time < duration - 560 ? frames.get('impact') : idle;
    ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.drawImage(page, 0, 0);
    if (still) return REST_POSE;
    const lean = fade(time, 100, 560) * (1 - fade(time, impact - 90, impact + 330));
    const lookUp = pulse(time, impact, impact + 1080);
    return { ...REST_POSE, angle: -2.1 * lean + 2.3 * lookUp, scaleY: 1 - 0.035 * lean + 0.026 * lookUp };
  }
  const end = duration - 560;
  const contact = impact - 360;
  const phase = still ? 'impact' : time < 260 || time > end ? null : time < contact ? 'ready' : 'impact';
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.drawImage(phase ? frames.get(phase) : idle, 0, 0);
  if (still) return REST_POSE;

  const windup = pulse(time, 0, 980);
  const follow = pulse(time, 590, contact);
  const land = pulse(time, contact, impact + 530);
  const settle = pulse(time, impact + 410, duration - 220);
  return {
    ...REST_POSE,
    angle: -3.9 * windup - 4.5 * follow + 3.5 * land - 1.8 * settle,
    scaleY: 1 - 0.047 * windup + 0.022 * follow - 0.072 * land + 0.026 * settle,
  };
}
