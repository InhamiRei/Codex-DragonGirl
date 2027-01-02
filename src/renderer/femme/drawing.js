// 所有坐标使用 1330 × 1182 原画像素。画布只在入口适配一次屏幕密度。
export const INK = '#291f32';

// 两个关键帧间平滑启停，端点外保持原来的姿势。
export function ease(start, end, time) {
  const t = Math.max(0, Math.min(1, (time - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

// 抬起、保持、再落回的单次包络。
export function beat(time, up, peak, release, down) {
  return ease(up, peak, time) * (1 - ease(release, down, time));
}

// 在局部坐标画手、道具或头饰。镜像只作用于当前部件。
export function at(c, x, y, angle, draw, sx = 1, sy = 1) {
  c.save();
  c.translate(x, y);
  if (angle) c.rotate(angle);
  if (sx !== 1 || sy !== 1) c.scale(sx, sy);
  draw();
  c.restore();
}

// 路径共享圆头、圆角笔触，细线在缩小后仍连续。
export function shape(c, path, fill, stroke = INK, width = 10) {
  const p = typeof path === 'string' ? new Path2D(path) : path;
  if (fill) {
    c.fillStyle = fill;
    c.fill(p);
  }
  if (stroke && width) {
    c.lineWidth = width;
    c.strokeStyle = stroke;
    c.stroke(p);
  }
  return p;
}

// 光泽、折缝和速写线使用同一支笔。
export function line(c, path, color = INK, width = 7) {
  return shape(c, path, null, color, width);
}

// 圆形及斜椭圆用于杯口、金属倒角和小颗粒。
export function oval(c, x, y, rx, ry, fill, stroke = null, width = 7, angle = 0) {
  const p = new Path2D();
  p.ellipse(x, y, rx, ry, angle, 0, Math.PI * 2);
  return shape(c, p, fill, stroke, width);
}

// 手绘硬边高光和柔和阴影可分别指定色标位置。
export function blend(c, x, y, u, v, ...colors) {
  const fill = c.createLinearGradient(x, y, u, v);
  colors.forEach((color, i) => {
    if (Array.isArray(color)) fill.addColorStop(...color);
    else fill.addColorStop(i / (colors.length - 1), color);
  });
  return fill;
}

// 小菱光只落在杯沿、金属和手势的延长线上，不往螺旋瞳中绘制。
export function glint(c, x, y, r, angle = 0, fill = '#ffe9b2') {
  if (r < 1) return;
  at(c, x, y, angle, () => {
    shape(c, 'M0 -36 Q5 -5 26 0 Q5 4 0 36 Q-4 5 -26 0 Q-4 -4 0 -36Z', fill, '#9c4566', 5);
  }, r / 36, r / 36);
}

// 袖口附近短促的两笔弧线，随惯性收拢。
export function accent(c, x, y, side, amount) {
  if (amount <= .02) return;
  at(c, x, y, -.2, () => {
    c.globalAlpha *= amount;
    line(c, 'M-14 -33 Q10 -3 -7 39 M19 -52 Q53 -8 35 28', '#fff0ee', 19);
    line(c, 'M-14 -33 Q10 -3 -7 39 M19 -52 Q53 -8 35 28', '#ae5174', 10);
  }, side, 1);
}
