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
export function paintSignaturePose(ctx, frames, idle, signature, time, still, { staged, end, releaseAt } = {}) {
  const { id, impact, duration } = signature;
  if (id === 'wine-spin') {
    const sheet = frames.get('spin');
    const { columns, views } = signature;
    const turn = (time % duration) / duration;
    const index = still ? 0 : Math.round(turn * views) % views;
    const { width, height } = ctx.canvas;
    ctx.clearRect(0, 0, width, height);
    if (index === 0) ctx.drawImage(idle, 0, 0, width, height);
    else {
      const cell = sheet.naturalWidth / columns;
      ctx.drawImage(sheet, (index % columns) * cell, Math.floor(index / columns) * cell,
        cell, cell, 0, 0, width, height);
    }
    if (still) return REST_POSE;
    // 转身和回弹各自匀速推进。压扁时横向展开，松开时向上弹，底边保持原位。
    const beat = (time % 500) / 500;
    const squash = Math.max(0, Math.cos(beat * 2 * Math.PI)) ** 5;
    const rebound = Math.sin(beat * Math.PI);
    const settle = releaseAt == null ? 1 : 1 - fade(time, Math.max(releaseAt, end - 160), end);
    const energy = fade(time, 0, 140) * settle;
    return {
      ...REST_POSE,
      scaleX: 1 + energy * (0.16 * squash - 0.06 * rebound),
      scaleY: 1 + energy * (0.08 * rebound - 0.20 * squash),
    };
  }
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
  const poseEnd = duration - 560;
  const contact = impact - 360;
  const phase = still ? 'impact' : time < 260 || time > poseEnd ? null : time < contact ? 'ready' : 'impact';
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
