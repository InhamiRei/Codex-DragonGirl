import { DRAGON_BODICE_RECT } from '../shared/dragon-gear.js';
import { EYE_ARTWORK } from '../shared/gaze.js';

// 画面左右。衣身和鬓发的边界取自散发白衣原图。只揭开正在移动的一侧。
const cut = [
  new Path2D('M400 1183 V988 H608 V1183Z'),
  new Path2D('M736 1183 V992 H974 V1183Z'),
];
const front = [
  new Path2D('M490 1183 Q501 1148 528 1114 Q546 1080 566 1064 Q562 1043 582 1035 '
    + 'Q587 1005 602 997 L615 993 L618 977 H636 V1183Z'),
  new Path2D('M721 977 L742 979 L748 998 Q777 1006 772 1040 Q786 1056 783 1071 '
    + 'Q801 1100 807 1121 C810 1069 858 1011 914 949 L987 986 '
    + 'C931 1026 881 1056 856 1113 Q840 1146 853 1183 H721Z'),
];
const cap = new Path2D();
cap.arc(0, 0, 88, 0, Math.PI * 2);
const upper = new Path2D('M-250 -520 H250 V0 H82 A82 82 0 0 1 -82 0 H-250Z');
const lower = new Path2D('M-240 780 V0 H-82 A82 82 0 0 1 82 0 H240 V780Z');
const cuff = new Path2D('M0 0 H480 V648 L252 642 Q236 676 155 614 Q117 639 82 607 Q40 624 0 595Z');

// 两张手臂图均为 480 × 768。右臂先转换到左臂的局部坐标，最后随整个人物镜像。
const shoulder = [{ x: 554, y: 1051 }, { x: 525, y: 1057 }];
const elbow = { x: 213, y: 430 };
const upperAngle = Math.atan2(336 - elbow.x, elbow.y - 138);
const lowerAngle = Math.atan2(elbow.x - 122, 671 - elbow.y);
const upperLength = Math.hypot(336 - elbow.x, elbow.y - 138) * .46;
const lowerLength = Math.hypot(elbow.x - 122, 671 - elbow.y);
const mix = (a, b, t) => a + (b - a) * t;

function sprite(ctx, arms, side, part, bareCuff = false, lengthScale = 1) {
  ctx.save();
  // 两截袖子共用圆形肘尖，先固定裁剪半径，再缩短前臂的投影。
  ctx.clip(part);
  ctx.scale(1, lengthScale);
  ctx.rotate(part === upper ? -upperAngle : -lowerAngle);
  ctx.translate(-elbow.x, -elbow.y);
  if (bareCuff) ctx.clip(cuff);
  if (side) { ctx.translate(480, 0); ctx.scale(-1, 1); }
  ctx.drawImage(arms.sprites[side], 0, 0);
  ctx.restore();
}

function mirror(ctx, side) {
  if (side) { ctx.translate(EYE_ARTWORK.width, 0); ctx.scale(-1, 1); }
}

// 肩到肘的长度固定，先确定肘，再围绕肘弯曲。收手时前臂朝向镜头，投影变短。
export function drawArm(ctx, arms, side, lift, angle, x, y, gesture) {
  const origin = shoulder[side];
  const raised = mix(.55, angle, lift);
  const ex = origin.x - upperLength * Math.sin(raised);
  const ey = origin.y + upperLength * Math.cos(raised);
  const dx = x - origin.x + upperLength * Math.sin(angle);
  const dy = y - origin.y - upperLength * Math.cos(angle);
  const bend = Math.atan2(-dx, dy);
  const rotation = mix(.45, bend, lift);
  const reach = mix(117, Math.hypot(dx, dy), lift) - 42 * Math.sin(Math.PI * lift);
  if (lift > 0) {
    ctx.save();
    ctx.clip(cut[side]);
    ctx.drawImage(arms.plate, ...DRAGON_BODICE_RECT);
    ctx.restore();

    // 旋转整块上臂，花结和袖纹随肩关节一起走，肘窝用同色圆弧封口。
    ctx.save();
    mirror(ctx, side);
    ctx.translate(ex, ey);
    ctx.rotate(raised);
    ctx.scale(.46, .46);
    ctx.fillStyle = '#eee9fa';
    ctx.strokeStyle = '#070d2a';
    ctx.lineWidth = 13;
    ctx.fill(cap);
    ctx.stroke(cap);
    sprite(ctx, arms, side, upper);
    ctx.restore();

    ctx.save();
    ctx.clip(front[side]);
    ctx.drawImage(arms.portrait, 0, 0);
    ctx.restore();

    // 屈肘后手腕位于衣身前。指尖动作保留袖口，以独立手形接替素材里的拳头。
    ctx.save();
    mirror(ctx, side);
    ctx.translate(ex, ey);
    ctx.rotate(rotation);
    ctx.scale(.46, .46);
    sprite(ctx, arms, side, lower, gesture !== 'celebrate', reach / (.46 * lowerLength));
    ctx.restore();
  }
  return { x: ex - reach * Math.sin(rotation), y: ey + reach * Math.cos(rotation) };
}
