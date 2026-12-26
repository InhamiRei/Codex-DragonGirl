// 飞梭与祝福采用流星魔法阵，徽章采用金焰。颜色与确认过的动态样稿一致。
const breathColors = ['#9d41d6', '#ed96f3', '#fff6ff'];
const blessingColors = ['#9961d8', '#e8b9ff', '#fff9ee'];
const flameColors = ['#ed491e', '#ffb02e', '#fff9c3'];

// 动画以统一的归一化时间和确定性粒子轨迹绘制。
const limit = (value, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, value));
const easeOut = value => 1 - (1 - limit(value)) ** 3;
const pulse = (t, start, end) => t < start || t > end ? 0 : Math.sin(Math.PI * (t - start) / (end - start));
const envelope = t => limit(t / .07) * (1 - limit((t - .62) / .38)) ** 1.3;
const tau = Math.PI * 2;

// 颜色透明度由当前帧统一控制，颜色鲜明且不会覆盖整张棋盘。
function rgba(color, alpha) {
  const n = Number.parseInt(color.slice(1), 16);
  return 'rgba(' + ((n >> 16) & 255) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + limit(alpha) + ')';
}

// 画出带透明边缘的光团，用在光源、目标格以及爆炸核心。
function orb(ctx, x, y, radius, colors, alpha = 1) {
  if (radius <= 0 || alpha <= 0) return;
  const gradient = ctx.createRadialGradient(x, y, radius * .04, x, y, radius);
  gradient.addColorStop(0, rgba(colors[2], alpha));
  gradient.addColorStop(.34, rgba(colors[1], alpha * .86));
  gradient.addColorStop(.72, rgba(colors[0], alpha * .42));
  gradient.addColorStop(1, rgba(colors[0], 0));
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
  ctx.fill();
}

// 四芒星和多角星保留清晰的剪影，在小棋格里也能辨认。
function star(ctx, x, y, radius, color, alpha, points = 4, rotation = 0, inner = .35) {
  if (radius <= 0 || alpha <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.fillStyle = rgba(color, alpha);
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const angle = Math.PI * i / points - Math.PI / 2;
    const r = i % 2 ? radius * inner : radius;
    const px = Math.cos(angle) * r, py = Math.sin(angle) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

// 圆环的外缘带柔光，内缘为实色线条，扩散范围由调用方限定。
function ring(ctx, x, y, radius, color, width, alpha) {
  if (alpha <= 0 || radius <= 0) return;
  ctx.save();
  ctx.strokeStyle = rgba(color, alpha);
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.shadowColor = color;
  ctx.shadowBlur = width * 2.2;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, tau);
  ctx.stroke();
  ctx.restore();
}

// 同样的初始序列在每一帧得到固定火花位置，避免随机闪烁。
function spread(index, salt = 0) {
  const value = Math.sin((index + 1) * 78.233 + salt * 17.719) * 43758.5453;
  return value - Math.floor(value);
}

// 方向性粒子沿两束龙息飞行，星芒随拖尾逐渐淡出。
function beamParticles(ctx, length, unit, t, colors, seed) {
  const alpha = envelope(t);
  for (let i = 0; i < 17; i++) {
    const f = spread(i, seed), delay = .02 + spread(i, seed + 3) * .30;
    const q = limit((t - delay) / (.58 + spread(i, seed + 1) * .18));
    if (t < delay || q >= 1) continue;
    const x = Math.min(length - .02, length * easeOut(q) * (.50 + f * .50));
    const y = (spread(i, seed + 8) - .5) * unit * (.25 + q * .76) + Math.sin(q * 5 + i) * unit * .10;
    const r = unit * (.025 + f * .075) * (1 - q * .45);
    const a = alpha * (1 - q) * .92;
    star(ctx, x, y, r, i % 3 ? colors[2] : colors[1], a, 5, f * tau + q, .4);
  }
}

// 流星龙息，前端星芒明显，两条拖尾各自向对应边缘飞出。
function cometJet(ctx, length, unit, t, colors, seed) {
  const front = Math.max(unit * .05, length * easeOut(t / .43)), alpha = envelope(t);
  const tail = Math.max(0, front - unit * (1.7 + 1.5 * (1 - t)));
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const g = ctx.createLinearGradient(tail, 0, front, 0);
    g.addColorStop(0, rgba(colors[Math.min(i, 1)], 0));
    g.addColorStop(.52, rgba(colors[i], alpha * .7)); g.addColorStop(1, rgba(colors[2], alpha));
    ctx.strokeStyle = g;
    ctx.lineWidth = unit * [.58, .34, .115][i];
    ctx.beginPath();
    ctx.moveTo(tail, ((i - 1) * unit * .16));
    ctx.bezierCurveTo(tail + (front - tail) * .33, Math.sin(t * 18 + seed + i) * unit * .3, front * .94, (i - 1) * unit * .09, front, 0);
    ctx.stroke();
  }
  ctx.restore();
  orb(ctx, front, 0, unit * .48, colors, alpha * .9);
  star(ctx, front, 0, unit * .32, '#fffef1', alpha, 5, t * 1.6, .43);
  for (let i = 0; i < 7; i++) {
    const f = (i + 1) / 8;
    if (front < length * f) continue;
    star(ctx, length * f, Math.sin(i * 2 + seed) * unit * .24, unit * .12, i % 2 ? '#ffe5a0' : colors[2], alpha * .8, 4, t + i);
  }
  beamParticles(ctx, length, unit, t, colors, seed);
}

// 两个喷射方向由棋盘真实边界计算。单侧无法超过棋盘边缘。
function drawBreath(ctx, frame, t) {
  const { origin, bounds, unit, kind } = frame, colors = breathColors;
  const alpha = envelope(t);
  const axes = kind === 'column'
    ? [[-Math.PI / 2, origin.y - bounds.top], [Math.PI / 2, bounds.bottom - origin.y]]
    : [[Math.PI, origin.x - bounds.left], [0, bounds.right - origin.x]];
  ctx.save();
  ctx.beginPath();
  ctx.rect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
  ctx.clip();
  orb(ctx, origin.x, origin.y, unit * (.48 + .30 * pulse(t, 0, .6)), colors, alpha * .82);
  for (const [angle, distance] of axes) {
    ctx.save();
    ctx.translate(origin.x, origin.y);
    ctx.rotate(angle);
    cometJet(ctx, distance, unit, t, colors, angle + 1);
    ctx.restore();
  }
  ring(ctx, origin.x, origin.y, unit * (.30 + .35 * easeOut(t / .60)), colors[2], unit * .030, pulse(t, 0, .75) * .8);
  ctx.restore();
}

// 目标格出现光轮和星芒，祝福始终只点亮引擎实际消去的同色格。
function targetBurst(ctx, target, unit, q, colors, index) {
  if (q <= 0 || q >= 1) return;
  const a = pulse(q, 0, 1);
  orb(ctx, target.x, target.y, unit * (.25 + .22 * easeOut(q)), colors, a * .55);
  ring(ctx, target.x, target.y, unit * (.19 + .28 * easeOut(q)), colors[1], unit * .027, a * .82);
  star(ctx, target.x, target.y, unit * (.13 + .19 * pulse(q, 0, .7)), colors[2], a, 4, index * .13 + q * .8, .30);
  for (let j = 0; j < 3; j++) {
    const angle = j * tau / 3 + index;
    const d = unit * (.12 + q * .33);
    star(ctx, target.x + Math.cos(angle) * d, target.y + Math.sin(angle) * d, unit * .065, colors[2], a * .8, 4, angle);
  }
}

// 曲线上的流动光点从龙娘头像飞到对应宝石，以粉白魔法阵及星芒标出落点。
function drawBlessing(ctx, frame, t) {
  const { origin, hits, unit, fullBoard } = frame, colors = blessingColors;
  const alpha = envelope(t);
  orb(ctx, origin.x, origin.y, unit * (1.05 + .30 * pulse(t, .06, .72)), colors, alpha * .85);
  const radius = unit * (.46 + .86 * easeOut(t / .55));
  ring(ctx, origin.x, origin.y, radius, colors[0], unit * .035, alpha * .74);
  ring(ctx, origin.x, origin.y, radius * .87, colors[2], unit * .03, alpha * .92);
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.rotate(t * .85);
  ctx.strokeStyle = rgba(colors[1], alpha * .92);
  ctx.lineWidth = unit * .025;
  for (const direction of [0, Math.PI]) {
    ctx.beginPath();
    for (let i = 0; i < 3; i++) {
      const angle = i * tau / 3 - Math.PI / 2 + direction, r = radius * .86;
      if (i === 0) ctx.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
      else ctx.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
    ctx.closePath();
    ctx.stroke();
  }
  for (let i = 0; i < 8; i++) star(ctx, Math.cos(i * tau / 8) * radius, Math.sin(i * tau / 8) * radius, unit * .10, colors[2], alpha, 4, i);
  ctx.restore();
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i], dx = h.x - origin.x, dy = h.y - origin.y;
    if (Math.abs(dx) + Math.abs(dy) < unit * .2) continue;
    const dist = Math.hypot(dx, dy), delay = .055 + (i % 3) * .026;
    if (!fullBoard && t > delay && t < .67) {
      const q = easeOut((t - delay) / (.31 + Math.min(.10, dist / unit * .012)));
      const bend = .17;
      const cx = (origin.x + h.x) / 2 + dy * bend * (i % 2 ? 1 : -1);
      const cy = (origin.y + h.y) / 2 - dx * bend * (i % 2 ? 1 : -1);
      const px = (1 - q) ** 2 * origin.x + 2 * q * (1 - q) * cx + q ** 2 * h.x;
      const py = (1 - q) ** 2 * origin.y + 2 * q * (1 - q) * cy + q ** 2 * h.y;
      const traceAlpha = alpha * (q < 1 ? .73 : .38 * (1 - limit((t - .42) / .25)));
      ctx.save();
      ctx.lineCap = 'round';
      ctx.strokeStyle = rgba(colors[0], traceAlpha * .64);
      ctx.lineWidth = unit * .075;
      ctx.beginPath();
      ctx.moveTo(origin.x, origin.y);
      const qcx = origin.x + (cx - origin.x) * q, qcy = origin.y + (cy - origin.y) * q;
      ctx.quadraticCurveTo(qcx, qcy, px, py);
      ctx.stroke();
      ctx.strokeStyle = rgba(colors[2], traceAlpha);
      ctx.lineWidth = unit * .032;
      ctx.stroke();
      ctx.restore();
      if (q < 1) star(ctx, px, py, unit * .12, colors[2], alpha, 4, i + t);
    }
    const arrival = delay + .18 + Math.min(.07, dist / unit * .014);
    targetBurst(ctx, h, unit, (t - arrival) / .58, colors, i);
  }
}

// 爆炸轮廓分层绘制，亮芯与外焰保持同一中心。
function blastShape(ctx, x, y, size, colors, alpha, points, inner, phase) {
  if (alpha <= 0) return;
  const g = ctx.createRadialGradient(x, y, size * .02, x, y, size);
  g.addColorStop(0, rgba(colors[2], alpha));
  g.addColorStop(.30, rgba(colors[2], alpha * .92));
  g.addColorStop(.58, rgba(colors[1], alpha * .88));
  g.addColorStop(.90, rgba(colors[0], alpha * .80));
  g.addColorStop(1, rgba(colors[0], alpha * .45));
  ctx.fillStyle = g;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = i * Math.PI / points + phase, r = size * (i % 2 ? inner : (.79 + spread(i, 4) * .21));
    const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r;
    if (i === 0) {
      ctx.moveTo(px, py);
    } else {
      ctx.lineTo(px, py);
    }
  }
  ctx.closePath();
  ctx.fill();
}

// 徽章的火焰、波纹和碎片一律限制在真实 3×3 命中区内。
function drawFlame(ctx, frame, t) {
  const { origin, hits, unit } = frame, colors = flameColors;
  const a = envelope(t), x = origin.x, y = origin.y, progress = easeOut(t / .56);
  const left = Math.min(...hits.map(h => h.x)) - unit * .50, top = Math.min(...hits.map(h => h.y)) - unit * .50;
  const right = Math.max(...hits.map(h => h.x)) + unit * .50, bottom = Math.max(...hits.map(h => h.y)) + unit * .50;
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, right - left, bottom - top);
  ctx.clip();
  blastShape(ctx, x, y, unit * (.26 + 1.82 * progress), colors, a * .92, 13, .54, -.17 + t * .35);
  blastShape(ctx, x, y, unit * (.20 + 1.14 * progress), ['#ff7929', '#ffd451', '#fff9bd'], a * .94, 8, .45, t * .28);
  orb(ctx, x, y, unit * (.48 + .30 * progress), colors, a);
  ring(ctx, x, y, unit * (.18 + 1.74 * progress), colors[2], unit * .035, a * pulse(t, .05, .90));
  for (let i = 0; i < 22; i++) {
    const delay = spread(i, 2) * .16, q = limit((t - delay) / .76);
    if (t < delay || q >= 1) continue;
    const angle = spread(i, 7) * tau, d = unit * (1.10 + spread(i, 5) * .77) * easeOut(q);
    const r = unit * (.05 + spread(i, 4) * .09) * (1 - q * .5);
    const px = x + Math.cos(angle) * d, py = y + Math.sin(angle) * d;
    star(ctx, px, py, r, i % 3 ? colors[2] : colors[1], a * (1 - q), 4, angle + q * 2, .39);
  }
  ctx.restore();
}

// 真实结算帧提供方向、原点和命中格。动画只回放这些道具效果。
export function drawMatch3PowerEffect(ctx, frame, t) {
  if (t <= 0 || t >= 1) return;
  if (frame.kind === 'row' || frame.kind === 'column') drawBreath(ctx, frame, t);
  else if (frame.kind === 'blessing') drawBlessing(ctx, frame, t);
  else if (frame.kind === 'flame') drawFlame(ctx, frame, t);
}
