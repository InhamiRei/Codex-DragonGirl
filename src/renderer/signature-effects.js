import { PORTRAIT_ARTWORK } from './portrait-artwork.js';
import { portraitSignature, signatureFrameFile } from './portrait-frames.js';
import { BUMP_TAPS, bumpReach } from './portrait-signature.js';
import { portraitGear } from '../shared/companion-gear.js';
import { clamp } from '../shared/geometry.js';

const TAU = 2 * Math.PI;
const STAR_COLORS = ['#86bcfa', '#ceadf2', '#f5a8bc', '#f5cf80', '#94dbba'];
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
  const files = { ready: signatureFrameFile(artwork, 'ready', gear), impact: signatureFrameFile(artwork, 'impact', gear),
    prop: signature.prop, partner: signature.partner };
  const entries = await Promise.all(Object.entries(files).map(async ([key, file]) => {
    const image = new Image();
    image.src = new URL(file, asset);
    await image.decode();
    return [key, image];
  }));
  return { signature, ...Object.fromEntries(entries) };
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

export function paintSignatureEffect(ctx, width, height, origin, time, effect) {
  paintBump(ctx, width, height, origin, time, effect);
}
