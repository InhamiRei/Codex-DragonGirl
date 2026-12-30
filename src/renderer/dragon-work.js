import { EYE_ARTWORK } from '../shared/gaze.js';
import { HAPPY_DURATION } from '../shared/expression.js';
import { clamp } from '../shared/geometry.js';
import { drawTyping } from './dragon-typing.js';
import { drawArm } from './dragon-arms.js';
import { shape, gradient, forearm, handPosition } from './dragon-paint.js';
import { requestMotionFrame, cancelMotionFrame, dragonFrameDue } from './motion-frame.js';

const { width, height } = EYE_ARTWORK;
const center = width / 2;
const violet = '#55437b', berry = '#c97979';
const paths = {
  // 左右花结位置不同，右侧轮廓用手臂绘制时的局部镜像坐标。
  sleeveKnots: [
    new Path2D('M454 1086 Q449 1057 477 1056 Q488 1057 493 1062 Q521 1059 520 1085 '
      + 'Q536 1109 510 1113 Q498 1129 481 1115 Q446 1121 454 1086Z'),
    new Path2D('M392 1114 Q389 1090 410 1090 Q425 1082 439 1097 Q464 1103 455 1122 '
      + 'Q461 1143 439 1148 Q424 1161 407 1149 Q385 1149 388 1130 Q382 1121 392 1114Z'),
  ],
  fist: new Path2D('M-45 18 C-63 -21 -39 -55 -9 -57 Q9 -62 22 -51 Q38 -48 40 -31 Q54 -19 45 -3 Q59 13 42 29 C18 53 -33 53 -45 18Z'),
  finger: new Path2D('M-44 19 C-56 -12 -42 -36 -19 -39 Q-11 -61 16 -71 C40 -83 51 -54 33 -42 L21 -31 Q47 -32 45 -10 Q60 -1 48 18 C35 54 -28 57 -44 19Z'),
  cloud: new Path2D('M-104 51 C-155 36 -162 -32 -113 -56 C-109 -89 -61 -108 -29 -88 C-3 -124 61 -116 75 -78 C122 -84 150 -42 133 -7 C172 32 132 89 80 78 C57 109 -7 108 -28 84 Q-81 108 -104 51Z'),
  spark: new Path2D('M0 -49 C8 -14 12 -9 40 0 C11 9 7 16 0 49 C-8 16 -11 10 -40 0 C-12 -9 -8 -15 0 -49Z'),
  heart: new Path2D('M0 21 C-7 16 -26 2 -24 -10 C-23 -24 -6 -25 0 -14 C7 -25 24 -23 24 -10 C26 3 7 16 0 21Z'),
  letter: new Path2D('M-123 -85 H123 Q149 -85 149 -62 V62 Q149 85 123 85 H-123 Q-149 85 -149 62 V-62 Q-149 -85 -123 -85Z'),
  flap: new Path2D('M-146 -69 Q-142 -85 -123 -85 H123 Q142 -85 146 -69 L22 13 Q0 30 -22 13Z'),
  question: new Path2D('M-63 -40 C-64 -122 70 -129 70 -50 C70 8 18 1 18 35 Q18 45 7 45 H-14 Q-26 45 -26 30 C-26 -17 24 -17 24 -47 C24 -77 -17 -74 -20 -44 Q-21 -30 -33 -30 H-52 Q-62 -30 -63 -40Z'),
};
for (const mask of paths.sleeveKnots) mask.rect(0, 0, width, height);

function ease(x) {
  x = clamp(x, 0, 1);
  return x * x * (3 - 2 * x);
}

function dot(ctx, x, y, radius, fill, line, weight = 7) {
  const circle = new Path2D();
  circle.arc(x, y, radius, 0, Math.PI * 2);
  shape(ctx, circle, fill, line, weight);
}

function sparkle(ctx, x, y, scale, rotation = 0, color = '#ffe08b') {
  if (scale <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.rotate(rotation);
  shape(ctx, paths.spark, color, '#92568a', 6);
  shape(ctx, 'M-4 -21 L-9 -6 L-20 0', null, '#fffce8', 6);
  ctx.restore();
}

// 拿信和托腮要让指尖盖住道具，掌心跟随手腕。其它衣装沿用原来的袖型。
function hand(ctx, side, targetX, targetY, lift, outfit, turn, gesture = 'grip', palm) {
  const pointing = gesture === 'thinking';
  const { x, y } = palm ?? handPosition(side, targetX, targetY, lift);
  ctx.save();
  if (side) { ctx.translate(width, 0); ctx.scale(-1, 1); }
  let angle = 0;
  if (!palm) {
    ctx.save();
    if (outfit === 'white' && (pointing || gesture === 'celebrate')) ctx.clip(paths.sleeveKnots[side], 'evenodd');
    angle = forearm(ctx, side, x - 13 * Math.sin(turn), y + 36, outfit);
    ctx.restore();
  }
  ctx.translate(x, y);
  ctx.rotate(angle * .5 + turn);
  shape(ctx, pointing ? paths.finger : paths.fist, gradient(ctx, -52, 44, '#fff9ec', '#ffefdf', '#ffc9bd'), undefined, 8);
  shape(ctx, pointing ? 'M23 -32 L20 -13 M45 -10 L32 -9' : 'M40 -31 L26 -25 M45 -3 L33 -3', null, berry, 5);
  shape(ctx, 'M40 23 C28 25 28 2 9 7 Q-1 10 3 21', null, berry, 5);
  shape(ctx, pointing ? 'M5 -53 L17 -61' : 'M-28 -33 Q-20 -42 -9 -42', null, '#fffefa', 8);
  ctx.restore();
}

// 单手托腮，另一侧肩膀、花结和袖子完全沿用原画。
function thinking(ctx, ms, amount, { outfit, arms }) {
  const breath = Math.sin(ms / 485);
  const tap = Math.max(0, Math.sin(ms / 210)) ** 4;
  const x = 498 + breath * 4, y = 970 + breath * 4 - 8 * tap;
  const palm = arms && drawArm(ctx, arms, 0, amount, 1.39 + .03 * tap, x, y, 'thinking');
  hand(ctx, 0, x, y, amount, outfit, .11 + .08 * tap, 'thinking', palm);
  ctx.save();
  ctx.globalAlpha = amount;
  const rise = 13 * breath;
  dot(ctx, 185, 342 + rise, 15, '#fffbff', violet);
  dot(ctx, 154, 280 + rise, 24, '#faf5ff', violet);
  ctx.translate(156, 145 + rise);
  ctx.rotate(-.095 + .035 * breath);
  ctx.scale(.66 + amount * .22, .66 + amount * .22);
  shape(ctx, paths.cloud, gradient(ctx, -81, 101, '#fff', '#fffaff', '#e5d9ff'), violet, 9);
  for (let i = 0; i < 3; i++) {
    const beat = Math.max(0, Math.sin(ms / 225 - i * .94)) ** 3;
    dot(ctx, (i - 1) * 62, 4 - 21 * beat, 18 + 4 * beat, beat > .4 ? '#ed9aa8' : '#9270cc', null);
  }
  ctx.restore();
}

// 纸封和双手围绕同一个中心摇摆，问号反向补偿镜像，始终可读。
function waiting(ctx, ms, amount, { flipped, outfit, arms }) {
  const wave = Math.sin(ms / 462);
  const ask = Math.sin(Math.PI * clamp((ms % 3200) / 800, 0, 1)) ** 2;
  const y = 1059 + 7 * wave - 28 * ask;
  const palms = arms && [0, 1].map(side => drawArm(ctx, arms, side, amount,
    1.06 + .14 * ask + (side ? -.045 : .045) * wave, 526, y + 6 + (side ? 7 : -7) * wave, 'waiting'));
  ctx.save();
  ctx.translate(center, y + (1 - amount) * 245);
  ctx.rotate(.045 * wave);
  shape(ctx, paths.letter, gradient(ctx, -55, 85, '#c5b4f4', '#efeaff', '#c9b9ef'), undefined, 9);
  shape(ctx, 'M-135 70 L-33 -2 M135 70 L33 -2', null, '#8c79bf', 7);
  shape(ctx, paths.flap, gradient(ctx, -85, 12, '#fffefd', '#fff4fd', '#e9daff'), violet);
  dot(ctx, 0, 12, 39, '#ffb0b6', '#853f6d');
  dot(ctx, 0, 12, 30, '#e77591', '#ffe4c4', 4);
  ctx.translate(0, 12);
  shape(ctx, paths.heart, '#fff6d9', null);
  ctx.restore();
  for (const side of [0, 1]) hand(ctx, side, 526, y + 6 + (side ? 7 : -7) * wave, amount, outfit, .05, 'grip', palms?.[side]);
  ctx.save();
  ctx.globalAlpha = amount;
  ctx.translate(1216, 191 + 13 * wave - 35 * ask);
  ctx.rotate(.14 + .11 * ask);
  ctx.scale(flipped ? -1 : 1, 1);
  shape(ctx, paths.question, gradient(ctx, -102, 48, '#ffefaf', '#ffbe68'), violet, 10);
  dot(ctx, -4, 85, 23, '#ffc372', violet, 10);
  shape(ctx, 'M-43 -58 Q-36 -82 -8 -82', null, '#ffffed', 8);
  ctx.restore();
  sparkle(ctx, 1110, 205 - 35 * ask, amount * (.42 + .22 * ask));
}

// 两次错开半拍的举手。星屑从发梢两侧飞出再下落，避开原画的眼睛。
function celebrate(ctx, ms, amount, { outfit, arms }) {
  for (const side of [0, 1]) {
    const t = Math.max(0, ms - side * 65);
    const pump = Math.sin(Math.PI * clamp(t / 515, 0, 2)) ** 2;
    const lift = Math.min(amount, ease(t / 225), ease((HAPPY_DURATION - ms) / 330));
    const x = (side ? 381 : 415) - 27 * pump, y = 1028 - 64 * pump;
    if (arms) drawArm(ctx, arms, side, lift, 1.1 + .51 * pump, x - 13, y - 22, 'celebrate');
    else hand(ctx, side, x, y, lift, outfit, -.08 - .08 * pump, 'celebrate');
    ctx.save();
    if (side) { ctx.translate(width, 0); ctx.scale(-1, 1); }
    for (let i = 0; i < 6; i++) {
      const p = clamp((t - 120 - 91 * i) / (1050 + 60 * (i % 3)), 0, 1);
      const ax = 260 - (55 + (i % 3) * 73) * p;
      const ay = 895 + 960 * p * p - (1190 + (i % 3) * 234) * p;
      const size = Math.sin(Math.PI * p) * amount;
      if (i % 2 === 0) sparkle(ctx, ax, ay, size * (i === 2 ? 1.28 : .84), .36 - .9 * p);
      else {
        ctx.save();
        ctx.translate(ax, ay);
        ctx.rotate(7 * p + i);
        ctx.scale(size, size);
        shape(ctx, 'M-11 -28 Q6 -24 13 -26 L9 27 Q-3 22 -15 24Z', i === 3 ? '#a99cff' : '#ff9cbb', '#714976', 4);
        ctx.restore();
      }
    }
    sparkle(ctx, x - 93, y - 30, lift * (.36 + pump * .45), -.25);
    ctx.restore();
  }
}

const gestures = { thinking, typing: drawTyping, waiting, celebrate };

// 全部动作共用一个抬手进度。先把手收回袖底，再让下一组手势接管，避免手部叠影。
export class DragonWork {
  constructor(canvas, keyboard, repaint) {
    this.canvas = canvas;
    this.keyboard = keyboard;
    this.repaint = repaint;
    this.tilt = this.frame = this.progress = 0;
    this.action = this.next = '';
    this.tick = this.tick.bind(this);
  }

  setAction(action, layout, portrait) {
    this.flipped = layout.flipped;
    this.arms = portrait?.workArms;
    this.outfit = layout.appearance?.settings?.dragonOutfitId ?? 'white';
    this.width = Math.min(width, Math.round(layout.rect.width * window.devicePixelRatio * 2));
    this.next = action;
    if (!this.frame && action) {
      this.begin(performance.now());
      this.frame = requestMotionFrame(this.tick);
    }
  }

  begin(time) {
    this.action = this.next;
    this.start = this.last = time;
    const typing = this.action === 'typing';
    this.canvas.hidden = typing;
    this.keyboard.hidden = !typing;
    this.layer = typing ? this.keyboard : this.canvas;
    this.portion = typing ? 3 : 1;
    this.ctx = this.layer.getContext('2d');
    this.ctx.resetTransform();
    this.ctx.clearRect(0, 0, this.layer.width, this.layer.height);
  }

  tick(time) {
    if (dragonFrameDue(time, 'eco')) {
      const delta = Math.max(0, time - this.last);
      this.last = time;
      const leaving = this.next !== this.action;
      this.progress = clamp(this.progress + delta / (leaving ? -155 : 260), 0, 1);
      if (leaving && !this.progress) {
        if (!this.next) return this.reset();
        this.begin(time);
      }
      const ms = Math.max(0, time - this.start);
      const amount = ease(this.progress);
      const ctx = this.ctx;
      if (this.layer.width !== this.width) {
        this.layer.width = this.width;
        this.layer.height = Math.round(this.width * height / width / this.portion);
      }
      ctx.resetTransform();
      ctx.clearRect(0, 0, this.layer.width, this.layer.height);
      ctx.scale(this.layer.width / width, this.layer.height * this.portion / height);
      if (this.portion === 3) ctx.translate(0, -height * 2 / 3);
      ctx.lineJoin = ctx.lineCap = 'round';
      // 手、手腕与袖子一律实绘，只有思绪点等装饰可渐隐。
      gestures[this.action](ctx, ms, amount, this);
      const target = this.action === 'thinking' ? -3 + .56 * Math.sin(ms / 485)
        : this.action === 'waiting' ? 2.25 + 1.05 * Math.sin(ms / 462) : 0;
      if (this.tilt !== target * amount) {
        this.tilt = target * amount;
        this.repaint();
      }
    }
    this.frame = requestMotionFrame(this.tick);
  }

  reset() {
    this.arms = undefined;
    if (!this.frame) return;
    cancelMotionFrame(this.frame);
    this.action = this.next = '';
    this.frame = this.tilt = this.progress = 0;
    this.canvas.hidden = this.keyboard.hidden = true;
    this.repaint();
  }
}
