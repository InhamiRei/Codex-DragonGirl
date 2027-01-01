import { smooth } from '../life/movement.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const limit = (a, max) => Math.max(-max, Math.min(max, a));

// 俯视正上方没有可靠的水平视线，沿用此前方向。朝向用站稳位置计算，不读上帧渲染的根节点。
export function bearing(p, camera, previous = 0) {
  if (!camera?.position || !p) return previous;
  const { x, y, z } = camera.position;
  // 家具的接近点和入位后的实际站位可能不同，站定后按画面里的落脚点计算。
  const spot = p.mode === 'use' && p.pose ? p.pose : p;
  const dx = x - spot.x, dz = z - spot.z;
  if (Math.hypot(dx, dz) < Math.max(0.02, Math.abs(y - spot.y) * 0.035)) return previous;
  return wrap(Math.atan2(dx, dz) - p.yaw);
}

// 一轮只确定一次脚下的弧线，镜头绕过正后方时头胸补偿小角度，不反向拧脚。
// 头先看过来，胸口跟随，双脚站稳再转体。回程先转头看路，最后放开步态。
export function facing(hold, camera, now, planted) {
  const elapsed = now - hold.stopped, left = hold.end - now;
  const angle = hold.angle;
  const duration = Math.min((hold.end - hold.stopped - 270) * 0.44, 305 + 152 * Math.abs(angle));
  if (duration <= 0 || left <= 0) return;
  const start = (elapsed - 120) / duration, finish = (left - 130) / duration;
  const phase = Math.max(0, Math.min(1, start, finish));
  const progress = smooth(phase);
  const yaw = angle * progress * planted;
  const gaze = smooth(elapsed / 175) * smooth(left / 185);
  const delta = wrap(bearing(hold.p, camera, angle) - angle);
  // 剩余偏差超过可舒适跟随范围时逐步放松，避免旋转镜头 180° 时翻边。
  const adjust = limit(delta, 0.61) * smooth((Math.PI - Math.abs(delta)) / 1.42);
  const look = (angle + adjust - yaw) * gaze;
  const returning = smooth((1.22 - finish) / 0.32);
  const lead = look * (1 - returning) - yaw * (1 - progress) * 1.46 * returning;
  const chest = limit(lead * 0.39, 0.245) * smooth((elapsed - 62) / 164);
  const head = limit(lead - chest, 0.56);
  return { angle, progress, yaw, gaze, chest, head, elapsed, span: hold.end - hold.stopped };
}

// 将同一段转角拆成左右交替的小步。每半步只有摆动脚换落点，支撑脚抵消根节点的转角。
// 返回按原来脚印走逆序，步态相位和导航位置始终由生活模拟持有。
export function turnFeet(rig, turn) {
  const { angle, progress, yaw } = turn;
  if (progress <= 0 || progress >= 1 || Math.abs(angle) < 0.001) return;
  const pairs = Math.ceil(Math.abs(angle) / 1.35);
  const step = progress * pairs;
  const index = Math.floor(step), phase = 2 * (step - index);
  // 两次换脚间留一小段双支撑，避免在相邻采样间出现双脚同时滑动。
  const move = (f) => Math.max(0, Math.min(1, (f - 0.09) / 0.82));
  const lift = Math.sin(move(phase % 1) * Math.PI) ** 2 * Math.min(1, Math.abs(angle) * 3);
  const first = Math.sign(angle);
  const feet = [rig.joint('FootL'), rig.joint('FootR')];
  const hip = rig.joint('Pelvis');
  rig.pelvis(hip.x, hip.y - 0.013 * lift, hip.z);
  for (const sign of [1, -1]) {
    const f = phase - (sign === first ? 0 : 1);
    const swing = f > 0 && f < 1 ? lift : 0;
    const delta = angle * ((index + smooth(move(f))) / pairs) - yaw;
    const { x, y, z } = feet[sign === 1 ? 0 : 1];
    rig.foot(sign, x * Math.cos(delta) + z * Math.sin(delta), y + 0.041 * swing,
      z * Math.cos(delta) - x * Math.sin(delta), 1, -0.096 * swing, delta);
  }
}
