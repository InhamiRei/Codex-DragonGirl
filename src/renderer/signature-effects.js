import { PORTRAIT_ARTWORK } from './portrait-artwork.js';
import { portraitSignature, signatureFrameFile } from './portrait-frames.js';
import { BUMP_TAPS, bumpReach } from './portrait-signature.js';
import { paperGear, portraitGear } from '../shared/companion-gear.js';
import { clamp } from '../shared/geometry.js';

const TAU = 2 * Math.PI;
const STAR_COLORS = ['#86bcfa', '#ceadf2', '#f5a8bc', '#f5cf80', '#94dbba'];
const PAPER_COLORS = ['#fff1cc', '#f8ca98', '#e59976', '#934e4b'];
const PAPER_FLIGHT = {
  crane: { colors: PAPER_COLORS, heights: [0.24, 0.39, 0.54], period: 360, flex: 0.19, drift: 0, size: 1 },
  butterfly: { colors: ['#f8dfff', '#c9a9ff', '#bb8df5', '#f4a5c4'], heights: [0.18, 0.46, 0.36],
    period: 220, flex: 0.39, drift: 0.027, size: 1.14 },
  fox: { colors: ['#ffe2a3', '#ffc477', '#ff9964', '#de624e'], heights: [0.51, 0.66, 0.52],
    period: 460, flex: 0.10, drift: 0.050, size: 1.16 },
  whale: { colors: ['#bceeff', '#799cff', '#5983ff', '#69dcf1'], heights: [0.19, 0.59, 0.32],
    period: 810, flex: 0.06, drift: 0.023, size: 1.49 },
};
const mix = (a, b, t) => a + (b - a) * t;
const phase = (time, start, end) => clamp((time - start) / (end - start), 0, 1);
const ease = (t) => t * t * (3 - 2 * t);

export async function loadSignatureEffect(id, settings) {
  const artwork = [...PORTRAIT_ARTWORK.values()].find((entry) =>
    portraitSignature(entry, portraitGear(entry.id, settings), id));
  if (!artwork) throw new Error('没有这个角色特效');
  const { asset } = artwork;
  const gear = portraitGear(artwork.id, settings);
  const signature = portraitSignature(artwork, gear, id);
  const paper = id === 'paper' ? paperGear(settings) : null;
  const files = id === 'bump'
    ? { ready: signatureFrameFile(artwork, 'ready', gear), impact: signatureFrameFile(artwork, 'impact', gear),
      prop: signature.prop, partner: signature.partner }
    : { prop: paper?.prop ?? signature.prop };
  const entries = await Promise.all(Object.entries(files).map(async ([key, file]) => {
    const image = new Image();
    image.src = new URL(file, asset);
    await image.decode();
    return [key, image];
  }));
  return { signature, paperStyle: paper?.id, ...Object.fromEntries(entries) };
}

// 让普通显示器的大场面保持原分辨率，高 DPI 或超宽屏限制实际画布面积。
export function prepareEffectCanvas(canvas, ctx, width, height) {
  const scale = Math.min(devicePixelRatio, 2, Math.sqrt(5_000_000 / (width * height)));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
}

function propAt(ctx, image, x, y, width, angle, tilt = 1, direction = 1) {
  const height = width * image.naturalHeight / image.naturalWidth;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(direction, tilt);
  ctx.drawImage(image, -width / 2, -height / 2, width, height);
  ctx.restore();
}

function oval(ctx, x, y, radius, ratio, angle, start = 0, end = TAU) {
  ctx.beginPath();
  ctx.ellipse(x, y, radius, radius * ratio, angle, start, end);
  ctx.stroke();
}

// 两张动作帧都以实测拳峰为锚，台上的方向与桌宠原位一致。
function drawFistPose(ctx, image, x, y, size, mirror, anchor, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(mirror, 1);
  ctx.rotate(angle);
  ctx.drawImage(image, -anchor[0] * size, -anchor[1] * size, size, size);
  ctx.restore();
}

// 龙娘把拳留在原地。Gemini 短促地连碰两下，中间留一拍看她的反应。
function paintBump(ctx, width, height, origin, time, { ready, impact, prop, partner, signature }) {
  const direction = origin.flipped ? -1 : 1;
  const size = Math.min(width * 0.265, height * 0.51);
  const x = clamp(mix(origin.x, width / 2, 0.79), size * 1.22, Math.max(size * 1.22, width - size * 1.22));
  const y = clamp(mix(origin.y, height * 0.65, 0.76), size * 0.95, Math.max(size * 0.95, height - size * 0.26));
  const dr = ease(phase(time, 110, 400));
  const gem = ease(phase(time, 430, 730));
  const end = 1 - ease(phase(time, 2840, 3450));
  const reach = bumpReach(time, signature.impact);
  const recoil = BUMP_TAPS.reduce((amount, offset) =>
    Math.max(amount, Math.sin(Math.PI * phase(time - signature.impact - offset, 64, 270))), 0);
  const gap = size * ((1 - reach) * (0.046 + (1 - gem) * 0.18) + recoil * 0.042);
  const gemX = x - direction * gap;
  const gemY = y + size * (1 - reach) * (0.022 * (1 - gem) + 0.012 * recoil);

  ctx.globalAlpha = dr * end;
  drawFistPose(ctx, partner, x, y, size * 1.12, direction, [5 / 1254, 997 / 1254]);
  ctx.globalAlpha = gem * end;
  drawFistPose(ctx, reach > 0.32 ? impact : ready, gemX, gemY, size, direction, signature.anchor,
    reach * 0.043 - recoil * 0.057);

  for (const [index, offset] of BUMP_TAPS.entries()) {
    const elapsed = time - signature.impact - offset;
    if (elapsed < -60 || elapsed > 865) continue;
    const energy = index === 0 ? 1 : 0.86;
    const window = Math.hypot(width, height);
    const flash = 1 - phase(elapsed, 40, 220);
    const pulse = ease(phase(elapsed, 0, 610));
    const halo = 1 - phase(elapsed, 170, 700);
    // 碰拳前一帧只有沿拳路的速度线。击中后长短墨线和星片各自飞散。
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(direction, 1);
    ctx.lineCap = 'round';
    ctx.globalAlpha = flash * 0.84;
    ctx.strokeStyle = '#544167';
    for (let ray = 0; ray < 13; ray += 1) {
      const heading = Math.PI + (ray - 6) * 0.112;
      const offset = size * (0.09 + ray % 4 * 0.033);
      const length = Math.min(window * (0.070 + (ray % 4) * 0.028), size * 1.40);
      const drift = length * phase(elapsed, 0, 260) * 0.88;
      ctx.lineWidth = 1.2 + ray % 4 * 0.62;
      ctx.beginPath();
      ctx.moveTo(Math.cos(heading) * (offset + drift), Math.sin(heading) * (offset + drift));
      ctx.lineTo(Math.cos(heading) * (length + drift), Math.sin(heading) * (length + drift));
      ctx.stroke();
    }
    if (elapsed >= 0) {
      const radius = size * (0.14 + 0.15 * ease(phase(elapsed, 0, 115))) * energy;
      ctx.globalAlpha = (1 - phase(elapsed, 75, 225)) * 0.98;
      ctx.fillStyle = '#fff2b9';
      ctx.strokeStyle = '#4f355f';
      ctx.lineWidth = Math.max(2.4, size * 0.012);
      ctx.beginPath();
      for (let point = 0; point < 18; point += 1) {
        const a = point * TAU / 18;
        const length = radius * (point % 2 ? 0.42 : 0.92 + 0.23 * Math.cos(a * 3 + 0.7));
        const px = Math.cos(a) * length, py = Math.sin(a) * length;
        if (point === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.globalAlpha = halo * 0.83;
      ctx.strokeStyle = index ? '#8e93e8' : '#ca7799';
      ctx.lineWidth = 2 + 3 * (1 - pulse);
      oval(ctx, 0, 0, size * 0.18 + window * pulse * 0.36 * energy, 0.46, -0.27, -2.50, 0.78);
      for (let bit = 0; bit < 26; bit += 1) {
        const a = bit * 2.39996;
        const radius = (0.10 + (bit % 7) * 0.031) * window * (0.13 + 0.87 * pulse) * energy;
        const px = Math.cos(a) * radius;
        const py = Math.sin(a) * radius * 0.71 + size * 0.16 * pulse ** 2;
        ctx.globalAlpha = (1 - phase(elapsed, 130, 865)) * (0.58 + (bit % 3) * 0.13);
        if (bit % 6 === 0) propAt(ctx, prop, px, py, size * (0.045 + (bit % 4) * 0.014), a + elapsed * 0.006);
        else {
          ctx.fillStyle = STAR_COLORS[bit % STAR_COLORS.length];
          ctx.beginPath();
          ctx.arc(px, py, Math.max(1.5, size * (0.008 + (bit % 4) * 0.002)), 0, TAU);
          ctx.fill();
        }
      }
    }
    ctx.restore();
  }
}

function cubic(path, t) {
  const other = 1 - t;
  const weights = [other ** 3, 3 * other * other * t, 3 * other * t * t, t ** 3];
  return path.reduce((p, [x, y], i) => [p[0] + weights[i] * x, p[1] + weights[i] * y], [0, 0]);
}

// 起飞、横掠、回身和落回手帐各有航段，尾迹和折翼都取同一条曲线。
function paintPaper(ctx, width, height, origin, time, { prop, signature, paperStyle = 'crane' }) {
  const scale = Math.min(width, height);
  const { colors, heights, period, drift, flex, size } = PAPER_FLIGHT[paperStyle];
  const whale = paperStyle === 'whale';
  const fox = paperStyle === 'fox';
  const butterfly = paperStyle === 'butterfly';
  const side = (fraction) => width * (origin.x > width / 2 ? 1 - fraction : fraction);
  const start = [origin.x, origin.y];
  const top = [side(0.66), height * heights[0]];
  const far = [side(0.24), height * heights[1]];
  const near = [side(0.54), height * heights[2]];
  const crest = fox ? 0.45 : whale ? 0.04 : 0.06;
  const arcs = [
    [start, [side(0.29), height * 0.8], [side(0.79), height * 0.63], top],
    [top, [side(0.56), height * crest], [side(0.17), height * (crest + 0.01)], far],
    [far, [side(0.30), height * 0.68], [side(0.51), height * (fox ? 0.44 : 0.21)], near],
    [near, [side(0.65), height * 0.8], [side(0.27), height * 0.89], start],
  ];
  const sample = (t) => {
    const progress = phase(t, 540, signature.impact + 240);
    const at = progress * arcs.length;
    const segment = Math.min(arcs.length - 1, Math.floor(at));
    const [x, y] = cubic(arcs[segment], at - segment);
    const beat = Math.sin(TAU * (t - 540) / period);
    const lift = fox ? -Math.max(0, beat) : beat;
    return [x, y + lift * drift * scale * Math.sin(Math.PI * progress)];
  };
  const [x, y] = sample(time);
  const [previousX, previousY] = sample(time - 28);
  const horizontal = clamp((x - previousX) / 14, -1, 1);
  const vertical = clamp((y - previousY) / 26, -1, 1);
  const appear = ease(phase(time, 310, 980));
  const landing = 1 - ease(phase(time, signature.impact + 125, signature.impact + 525));
  const wings = 1 - flex + flex * Math.sin(TAU * (time - 680) / period);
  const elapsed = time - signature.impact;

  // 纸带沿着羽尖绕过窗内，走到近处时展开，转弯后慢慢落下一片片纸屑。
  ctx.lineCap = 'round';
  for (let index = 25; index > 0; index -= 1) {
    const tailTime = time - index * 32;
    if (tailTime < 550 || tailTime > signature.impact + 240) continue;
    const [ax, ay] = sample(tailTime);
    const [bx, by] = sample(tailTime + 32);
    const taper = 1 - index / 26;
    ctx.globalAlpha = taper * 0.52 * appear * (1 - phase(elapsed, 400, 1220));
    ctx.strokeStyle = colors[index % 2];
    ctx.lineWidth = 1.3 + taper * scale * 0.012;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 - 2, bx, by);
    ctx.stroke();
    if (whale || butterfly) {
      const width = scale * (whale ? 0.036 : 0.021) * taper;
      const direction = whale ? 1 : Math.sin(tailTime / 64);
      ctx.lineWidth *= 0.33;
      ctx.beginPath();
      ctx.moveTo(ax, ay + width * direction);
      ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 - width * direction, bx, by + width * direction);
      ctx.stroke();
    }
    if (index % 3) continue;
    const fold = scale * (0.007 + (index % 5) * 0.004);
    const drift = (1 - taper) * 22;
    const color = colors[(index / 3) % colors.length];
    if (whale) {
      ctx.lineWidth = Math.max(1, scale * 0.0018);
      ctx.strokeStyle = color;
      oval(ctx, ax + fold * 1.1, ay - (1 - taper) * scale * 0.18, fold * 0.58, 0.9, -0.28);
      continue;
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(ax - fold, ay + drift + fold * 0.55);
    ctx.lineTo(ax, ay + drift - fold * 0.63);
    ctx.lineTo(ax + fold * 0.82, ay + drift - fold * 0.18);
    ctx.lineTo(ax + fold * 0.27, ay + drift + fold * 0.58);
    ctx.closePath();
    ctx.fill();
  }

  // 回到掌心时收束尾迹，蓝鲸落回书中时在同一落点泛起水纹与水花。
  const bloom = phase(elapsed, 0, 1120);
  if (elapsed >= 0 && bloom < 1) {
    const reach = scale * (0.04 + 0.60 * (1 - (1 - bloom) ** 3));
    ctx.globalAlpha = (1 - bloom) ** 1.8 * 0.8;
    ctx.strokeStyle = paperStyle === 'crane' ? '#efab78' : colors[1];
    ctx.lineWidth = 2.5;
    oval(ctx, origin.x, origin.y, reach, 0.47, -0.22, -2.9, -0.55);
    if (whale) {
      for (let ring = 0; ring < 3; ring += 1) {
        ctx.strokeStyle = colors[ring];
        ctx.lineWidth = 3.6 - ring;
        oval(ctx, origin.x, origin.y, reach * (1.05 - ring * 0.21), 0.29, 0);
      }
    }
    ctx.strokeStyle = paperStyle === 'crane' ? '#fff0c4' : colors[0];
    ctx.lineWidth = 1.3;
    const count = whale ? 24 : 16;
    for (let index = 0; index < count; index += 1) {
      const theta = index * Math.PI / count;
      const px = origin.x + Math.cos(theta) * reach * 0.50;
      const py = origin.y - Math.sin(theta) * reach * (whale ? 0.78 : 0.58);
      if (whale) {
        ctx.strokeStyle = colors[index % colors.length];
        oval(ctx, px, py, scale * (0.003 + (index % 5) * 0.0016), 0.65, theta);
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + Math.cos(theta + 0.55) * 13, py - 12, px + Math.cos(theta) * 26, py - Math.sin(theta) * 26);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = appear * landing;
  const span = scale * (0.045 + 0.23 * ease(phase(time, 600, 1780)) * landing) * size;
  const turn = (0.27 + 0.73 * Math.abs(horizontal)) * (horizontal > 0 ? 1 : -1);
  propAt(ctx, prop, x, y, span, 0.37 * vertical * Math.sign(turn), wings, turn);
}

export function paintSignatureEffect(ctx, width, height, origin, time, effect) {
  ctx.save();
  if (effect.signature.id === 'bump') paintBump(ctx, width, height, origin, time, effect);
  else if (effect.signature.id === 'write-note') paintDeathNote(ctx, width, height, origin, time, effect);
  else paintPaper(ctx, width, height, origin, time, effect);
  ctx.restore();
}

// 笔尖的墨迹沿书脊汇聚，翻出的羽翼循同一条曲线升起和离场。
function paintDeathNote(ctx, width, height, origin, time, { prop, signature }) {
  const scale = Math.min(width, height);
  const impact = signature.impact;
  const side = origin.x < width / 2 ? 1 : -1;
  const point = [origin.x, origin.y];
  const rise = [point, [mix(origin.x, width / 2, 0.45), origin.y - scale * 0.10],
    [width * (0.5 + side * 0.25), height * 0.43], [width * (0.5 + side * 0.10), height * 0.40]];
  const depart = [rise[3], [width * (0.5 - side * 0.09), height * 0.26],
    [width * (0.5 - side * 0.26), height * 0.37], [width * (0.5 - side * 0.35), height * 0.18]];
  const sample = (t) => t < impact + 1530 ? cubic(rise, ease(phase(t, impact, impact + 1530)))
    : cubic(depart, ease(phase(t, impact + 1530, signature.duration - 100)));
  const lift = ease(phase(time, impact - 80, impact + 910));
  const gone = ease(phase(time, signature.duration - 1060, signature.duration - 90));
  const ink = ease(phase(time, 330, 1630)) * (1 - ease(phase(time, impact + 300, impact + 1600)));
  const [x, y] = sample(time);
  ctx.lineCap = 'round';

  if (ink > 0) {
    const reach = scale * (0.025 + 0.21 * ease(phase(time, impact - 210, impact + 800)));
    for (let line = 0; line < 3; line += 1) {
      ctx.globalAlpha = ink * (0.52 - line * 0.12);
      ctx.strokeStyle = ['#281c39', '#6a4580', '#9f75a8'][line];
      ctx.lineWidth = 1.7 + scale * 0.003 * (2 - line);
      oval(ctx, origin.x, origin.y - reach * (0.07 + line * 0.15), reach * (1 + line * 0.18),
        0.29, -0.27 * side, -2.9 + line * 0.43, 1.8);
    }
  }
  if (lift <= 0) return;

  // 甩开的墨痕逐渐断成羽毛片，不遮住桌宠和书页。
  for (let tail = 26; tail >= 1; tail -= 1) {
    const then = time - tail * 39;
    if (then < impact) continue;
    const [ax, ay] = sample(then);
    const [bx, by] = sample(then + 39);
    const t = 1 - tail / 27;
    const ripple = Math.cos(then / 185) * scale * 0.038 * lift;
    ctx.globalAlpha = t * (1 - gone) * lift * 0.57;
    ctx.lineWidth = 1 + t * 6;
    ctx.strokeStyle = tail % 2 === 0 ? '#47305e' : '#1b172b';
    ctx.beginPath();
    ctx.moveTo(ax, ay + ripple);
    ctx.quadraticCurveTo((ax + bx) / 2, (ay + by) / 2 - ripple, bx, by + ripple * 0.9);
    ctx.stroke();
    if (tail % 3 !== 0) continue;
    const drift = scale * (0.04 + 0.13 * (1 - t));
    const fx = ax + side * Math.sin(tail * 2.4) * drift;
    const fy = ay + Math.cos(tail * 2.4) * drift;
    const feather = scale * (0.011 + tail % 5 * 0.0027);
    ctx.fillStyle = tail % 2 === 0 ? '#31233f' : '#80648b';
    ctx.beginPath();
    ctx.moveTo(fx - feather, fy + feather * 0.36);
    ctx.quadraticCurveTo(fx - feather * 0.53, fy - feather * 0.62, fx + feather, fy - feather * 0.26);
    ctx.quadraticCurveTo(fx + feather * 0.06, fy + feather * 0.49, fx - feather, fy + feather * 0.36);
    ctx.fill();
  }
  ctx.globalAlpha = lift * (1 - gone);
  const span = Math.min(width * 0.67, height * 0.87) * lift * (1 - gone * 0.34);
  const beat = Math.sin(TAU * (time - impact) / 630);
  propAt(ctx, prop, x, y, span, side * (-0.16 + 0.10 * beat + 0.28 * gone), 0.92 + 0.08 * beat, side);
}
