import { DASHBOARD_THEME_CHANGE } from './dashboard-theme.js';

// 三档速度共用同一批雪花，只改变动画时间的推进倍率。
const speedRates = { slow: 0.5, normal: 1, fast: 2 };
// 与显示器刷新对齐，但高刷屏也只按每秒 20 帧的预算重绘。
const frameInterval = 50;

// 六条带侧枝的晶臂只构建一次，所有雪花、所有帧共用同一条矢量路径。
function makeCrystal() {
  const arm = new Path2D();
  arm.moveTo(0, 0);
  arm.lineTo(0, -1);
  arm.moveTo(-0.24, -0.72);
  arm.lineTo(0, -0.49);
  arm.lineTo(0.24, -0.72);
  const crystal = new Path2D();
  for (let angle = 0; angle < 360; angle += 60) crystal.addPath(arm, new DOMMatrix().rotate(angle));
  return crystal;
}
const crystal = makeCrystal();

// 用侧栏共用的画布保存积雪轮廓，切换页面时落雪自然延续。
export function bindSidebarSnow(canvas) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const flakes = [];
  // 三个阶段共用一片雪面，停留越久，后续落雪能堆得越厚。
  const stages = [
    { start: 0, fraction: 0.27 },
    { start: 90, fraction: 0.60 },
    { start: 240, fraction: 1 },
  ];
  // 按等距位置记录厚雪的高度（像素）。两处宽坡之间只下沉几像素，坡顶留出圆缓的过渡。
  const ridgeHeights = [
    7, 8, 9.5, 10.8, 11.5, 11.5, 10.9, 9.8, 8.7, 8, 7.8,
    8.2, 9, 10.2, 11.5, 12.5, 13, 13, 12.4, 11.2, 10,
  ];
  let buildup = 0.06;
  let elapsed = 0;
  let width, height, lastFrame, nextFrame, rate, style, windowVisible, snowColor;
  let frameId = null;
  let disposed = false;

  // 用相邻采样点间的平滑曲线勾出雪面，只填充一次，整片积雪颜色一致。
  function drawBank() {
    const spacing = width / (ridgeHeights.length - 1);
    ctx.beginPath();
    ctx.moveTo(0, height);
    ctx.lineTo(0, height - ridgeHeights[0] * buildup);
    for (let i = 0; i < ridgeHeights.length - 1; i++) {
      const middle = (ridgeHeights[i] + ridgeHeights[i + 1]) / 2;
      ctx.quadraticCurveTo(i * spacing, height - ridgeHeights[i] * buildup, (i + 0.5) * spacing, height - middle * buildup);
    }
    ctx.lineTo(width, height - ridgeHeights.at(-1) * buildup);
    ctx.lineTo(width, height);
    ctx.closePath();
    ctx.fill();
  }

  // 按时间推进缓慢的侧向漂移和下落，触及雪面时再从顶部补入一片。
  function paint(seconds) {
    elapsed += seconds;
    const stage = stages.findLast(({ start }) => elapsed >= start);
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = snowColor;
    ctx.strokeStyle = ctx.fillStyle;
    if (!reducedMotion.matches) {
      ctx.beginPath();
      for (const flake of flakes) {
        flake.phase += 0.6 * seconds;
        flake.x = (1 + flake.x + Math.sin(flake.phase) * 5 * seconds / width) % 1;
        flake.y += flake.speed * seconds;
        const index = Math.round(flake.x * (ridgeHeights.length - 1));
        const radius = flake.radius;
        const visibleRadius = style === 'crystals' ? radius * 3 : radius;
        if (seconds > 0 && flake.y + visibleRadius >= height - ridgeHeights[index] * buildup) {
          // 每次触地都给整片雪面添一点厚度，三个阶段始终保持这两处缓坡。
          buildup = Math.min(stage.fraction, buildup + radius * 0.0027);
          flake.x = Math.random();
          flake.y = -visibleRadius;
        }
        const x = flake.x * width;
        if (style === 'crystals') {
          ctx.save();
          ctx.translate(x, flake.y);
          ctx.rotate(flake.phase * 0.15);
          ctx.scale(visibleRadius, visibleRadius);
          ctx.lineWidth = Math.max(0.18, 0.7 / visibleRadius);
          ctx.stroke(crystal);
          ctx.restore();
        } else {
          ctx.moveTo(x + radius, flake.y);
          ctx.arc(x, flake.y, radius, 0, 2 * Math.PI);
        }
      }
      if (style === 'dots') ctx.fill();
    }
    drawBank();
  }

  // 使用原时间轴安排下一个落点，避免定时器合并造成不均匀的跳步。
  // 遇到卡顿只绘制当前帧，不追补过期画面，雪花移动距离仍由真实间隔决定。
  function tickSnow() {
    if (disposed || frameId === null) return;
    const now = performance.now();
    if (now >= nextFrame) {
      nextFrame += (1 + Math.floor((now - nextFrame) / frameInterval)) * frameInterval;
      paint(Math.min((now - lastFrame) / 1000, 0.15) * rate);
      lastFrame = now;
    }
    frameId = requestAnimationFrame(tickSnow);
  }

  // 隐藏、最小化、停用和销毁共用同一个取消入口，再次显示时从当前时间开始。
  function stopSnow() {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null;
  }

  // 隐藏窗口时停止计时，减少动态效果时保留静态积雪。
  function sync() {
    if (disposed || !rate) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const visible = windowVisible && !document.hidden && width > 0 && height > 0;
    if (!visible || reducedMotion.matches) stopSnow();
    if (!visible) return;
    const scale = window.devicePixelRatio;
    const pixelWidth = Math.round(width * scale), pixelHeight = Math.round(height * scale);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
    // 按整个标题区的面积分配雪花，初次打开时从顶到底都能看到细雪。
    const count = Math.min(48, Math.ceil(width * height / 850));
    flakes.length = Math.min(flakes.length, count);
    while (flakes.length < count) {
      flakes.push({
        x: Math.random(),
        y: (flakes.length + Math.random()) / count * (height - 2),
        phase: Math.random() * Math.PI * 2,
        speed: 5 + Math.random() * 5,
        radius: 0.7 + Math.random() * 0.75,
      });
    }
    paint(0);
    if (!reducedMotion.matches && frameId === null) {
      lastFrame = performance.now();
      nextFrame = lastFrame + frameInterval;
      frameId = requestAnimationFrame(tickSnow);
    }
  }

  // 换主题只给现有雪花和积雪重新上色，粒子、画布尺寸及计时保持原样。
  function refreshPalette() {
    snowColor = getComputedStyle(canvas).getPropertyValue('--snow').trim();
    if (windowVisible && !document.hidden && width > 0 && height > 0) paint(0);
  }

  // 只处理已保存且实际发生变化的偏好，后台快照不会重建定时器或粒子。
  function configure(speed, nextStyle, visible) {
    const nextRate = speedRates[speed];
    if (rate === nextRate && style === nextStyle && windowVisible === visible) return;
    rate = nextRate;
    style = nextStyle;
    windowVisible = visible;
    sync();
  }

  // 关闭动效或窗口时移除全部订阅，释放粒子及高分屏画布的像素缓冲。
  function destroy() {
    disposed = true;
    stopSnow();
    observer.disconnect();
    document.removeEventListener('visibilitychange', sync);
    document.removeEventListener(DASHBOARD_THEME_CHANGE, refreshPalette);
    reducedMotion.removeEventListener('change', sync);
    flakes.length = 0;
    canvas.hidden = true;
    canvas.width = canvas.height = 0;
  }

  canvas.hidden = false;
  refreshPalette();
  const observer = new ResizeObserver(sync);
  observer.observe(canvas, { box: 'device-pixel-content-box' });
  document.addEventListener('visibilitychange', sync);
  document.addEventListener(DASHBOARD_THEME_CHANGE, refreshPalette);
  reducedMotion.addEventListener('change', sync);
  return { configure, destroy };
}
