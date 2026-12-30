import { EYE_ARTWORK } from '../shared/gaze.js';

const ink = '#201a39';

export function shape(ctx, path, fill, stroke = ink, thickness = 7) {
  if (typeof path === 'string') path = new Path2D(path);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill(path);
  }
  if (stroke) {
    ctx.lineWidth = thickness;
    ctx.strokeStyle = stroke;
    ctx.stroke(path);
  }
}

export function gradient(ctx, top, bottom, ...colors) {
  const result = ctx.createLinearGradient(0, top, 0, bottom);
  colors.forEach((color, i) => result.addColorStop(i / (colors.length - 1), color));
  return result;
}

// 1330 × 1182 原画的两截袖子在下沿并不对称。右手在镜像坐标系中绘制。
const hems = [
  { x: 460, half: 36 },
  { x: EYE_ARTWORK.width - 898, half: 50 },
];

const cloth = {
  white: ['#fffaff', '#d7cef3'],
  'pumpkin-witch': ['#694262', '#35223f'],
  'crimson-count': ['#70344a', '#372036'],
  'mint-ghost': ['#fff8ef', '#a6ded7'],
  'pine-plaid': ['#fff6e9', '#d6bead'],
  'midnight-duffle': ['#54506e', '#282841'],
  'gingerbread-baker': ['#f2a263', '#b75c34'],
  'milk-lamb': ['#fffaf0', '#e2d5f3'],
  'berry-lamb': ['#f26070', '#9b293e'],
  'plump-fish': ['#829de1', '#435691'],
};

// 保留原画肩部和上臂，通过画面下沿的肘弯接到手腕。手放下时沿原袖子收回画外。
export function handPosition(side, x, y, lift) {
  return {
    x: hems[side].x + (x - hems[side].x) * lift,
    y: EYE_ARTWORK.height + 110 + (y - EYE_ARTWORK.height - 110) * lift,
  };
}

export function forearm(ctx, side, x, y, outfit) {
  const hem = hems[side], bottom = EYE_ARTWORK.height;
  const angle = Math.atan2(x - hem.x, Math.max(95, bottom - y));
  if (y > bottom + 48) return angle;
  const u = Math.cos(angle), v = Math.sin(angle);
  const a = x - 37 * u, b = y - 37 * v, c = x + 37 * u, d = y + 37 * v;
  const span = Math.max(0, bottom - y);
  const sleeve = new Path2D();
  sleeve.moveTo(hem.x - hem.half, bottom + 5);
  sleeve.bezierCurveTo(hem.x - hem.half, bottom - span * .3, a - v * 52, b + u * 50, a, b);
  sleeve.lineTo(c, d);
  sleeve.bezierCurveTo(c - v * 52, d + u * 50, hem.x + hem.half, bottom - span * .3, hem.x + hem.half, bottom + 5);
  const [base, shade] = cloth[outfit] ?? cloth.white;
  shape(ctx, sleeve, gradient(ctx, y, bottom + 55, shade, base, base, shade), '#111333', 8);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  shape(ctx, 'M-41 -10 Q0 -22 41 -10 L46 18 Q42 33 25 28 Q8 44 -5 34 Q-22 40 -31 28 Q-47 28 -46 16Z',
    gradient(ctx, -5, 36, '#fffaff', '#e6ddff'), '#141432', 7);
  shape(ctx, 'M-37 13 Q0 28 37 13', null, '#b6a7d7', 4);
  ctx.restore();
  return angle;
}
