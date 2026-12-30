import { shape, gradient, forearm, handPosition } from './dragon-paint.js';
import { drawArm } from './dragon-arms.js';
import { EYE_ARTWORK } from '../shared/gaze.js';
import { clamp } from '../shared/geometry.js';

// 原画坐标。两手始终位于键盘中部的后方，指尖落点与远排的两枚键帽同步。
const { width, height } = EYE_ARTWORK;
const center = width / 2;
const keyOffset = 62;
const shell = new Path2D('M478 1138 Q665 1141 852 1138 Q875 1136 875 1151 V1158 '
  + 'Q875 1175 857 1175 H473 Q455 1175 455 1158 V1151 Q455 1136 478 1138Z');
const tray = new Path2D('M457 1148 L479 1101 Q483 1093 497 1093 H833 Q847 1093 851 1101 L873 1148Z');
const palm = new Path2D('M-43 -30 C-44 -55 -29 -77 -6 -76 C15 -75 30 -62 34 -43 '
  + 'Q48 -23 35 -18 Q36 -4 21 0 Q10 4 1 -1 Q-18 2 -26 -10 Q-43 -11 -43 -30Z');
const jewel = new Path2D('M665 1143 L679 1156 L665 1169 L651 1156Z');

function keycap(ctx, x, y, w, color) {
  const cap = new Path2D();
  cap.roundRect(x - w / 2, y, w, 27, 6);
  shape(ctx, cap, gradient(ctx, y, y + 26, color, color, '#ad9bd3', '#cfc4ec'), '#76669e', 4);
}

// 低视角下远排窄、近排宽，留出靠角色的空格键。先画手再画键盘，键帽在指尖前遮挡。
function drawKeyboard(ctx, left, right) {
  shape(ctx, tray, '#8476aa', undefined, 8);
  keycap(ctx, center, 1088, 72, '#e1d5ff');
  for (const side of [-1, 1]) {
    const down = side < 0 ? left.press : right.press;
    keycap(ctx, center + side * keyOffset, 1086 + 7 * down, 44, down > .2 ? '#ffe5ad' : '#fffaff');
    keycap(ctx, center + side * 109, 1087, 41, '#fffaff');
    keycap(ctx, center + side * 153, 1087, 39, '#dfd6fa');
  }
  for (let i = -4; i <= 4; i++) {
    const color = i === -4 ? '#ffc5d4' : i === 4 ? '#cab2fa' : '#fffaff';
    keycap(ctx, center + 43 * i, 1113, 39, color);
  }
  shape(ctx, shell, gradient(ctx, 1138, 1175, '#fff', '#eae5fc', '#dcd4f5', '#afa2d9'));
  shape(ctx, jewel, '#a786e1', '#574577', 4);
  shape(ctx, 'M665 1147 L674 1156 L665 1154 L656 1156Z', '#fefbff', null);
}

// 两手交错快落、略停、缓回弹。短连击之间留半拍，各自只在键区内小幅换位。
const beats = [
  [120, 455, 750, 1130, 1750, 2040, 2450],
  [285, 615, 965, 1430, 1600, 1910, 2250, 2610],
];
const period = 3140;

function smooth(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

function handPose(side, time) {
  const rhythm = beats[side];
  const next = rhythm.findIndex(at => at > time);
  const since = time - rhythm.at(next < 0 ? -1 : next - 1) + (next === 0 ? period : 0);
  const until = rhythm[next < 0 ? 0 : next] - time + (next < 0 ? period : 0);
  const lift = smooth((since - 28) / 154) * smooth(until / 100);
  const x = center - keyOffset - 7 * lift * Math.cos(time * .006 + side);
  const y = 1098 - (37 + 5 * Math.sin(time * .008 + side)) * lift;
  return { since, lift, x, y, press: 1 - smooth((since - 30) / 65) };
}

function drawHand(ctx, side, pose, amount, { outfit, arms }) {
  const { lift, press, since } = pose;
  const wrist = arms && drawArm(ctx, arms, side, amount, .66 + .12 * lift, pose.x - 5, pose.y - 36, 'typing');
  const { x, y } = wrist ? { x: wrist.x + 5, y: wrist.y + 36 } : handPosition(side, pose.x, pose.y, amount);
  ctx.save();
  if (side) {
    ctx.translate(width, 0);
    ctx.scale(-1, 1);
  }
  // 两只手的落指点不变，袖子从键盘背后接回各自的手腕。
  if (!arms) forearm(ctx, side, x - 26, y - 20, outfit);
  ctx.translate(x, y);
  ctx.rotate(.09 - .22 * lift);
  ctx.scale(1 + .04 * press, 1 - .09 * press);
  shape(ctx, palm, gradient(ctx, -74, 0, '#fff9eb', '#fff2e2', '#ffd3c7'));
  shape(ctx, 'M35 -18 Q34 -25 29 -30 M1 -1 L1 -14', null, '#c98982', 4);
  shape(ctx, 'M-21 -60 Q-12 -67 -2 -64', null, '#fffdf4', 7);
  if (since < 130) {
    ctx.globalAlpha = 1 - smooth(since / 130);
    ctx.translate(-6 * since / 130, -5 * since / 130);
    shape(ctx, 'M-63 -55 L-79 -61 M-55 -69 L-65 -81', null, '#9674cf', 5);
  }
  ctx.restore();
}

// 手臂与其他动作共用一个时钟，键盘仍在手前方遮住指尖。
export function drawTyping(ctx, elapsed, amount, work) {
  const time = Math.max(0, elapsed - 200) % period;
  const left = handPose(0, time), right = handPose(1, time);
  drawHand(ctx, 0, left, amount, work);
  drawHand(ctx, 1, right, amount, work);
  ctx.translate(0, (1 - amount) * 212);
  drawKeyboard(ctx, left, right);
}
