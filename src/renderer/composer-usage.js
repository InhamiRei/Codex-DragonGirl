import { detectComposerAnchor } from '../shared/composer-anchor.js';
import { COMPOSER_ANCHOR_GRACE, COMPOSER_LEFT_SHIFT, COMPOSER_UP_SHIFT } from '../shared/composer-placement.js';

const bridge = window.composerUsage;
const metrics = document.getElementById('metrics');
const label = document.getElementById('metrics-label');
const displayCanvas = document.getElementById('metrics-canvas');
const display = displayCanvas.getContext('2d');
const video = document.createElement('video');
video.muted = true;
video.playsInline = true;
const canvas = document.createElement('canvas');
const graphics = canvas.getContext('2d', { willReadFrequently: true });
const labelMask = document.createElement('canvas');
const maskGraphics = labelMask.getContext('2d', { willReadFrequently: true });
let capture = null, timer = null, retry = null, serial = 0, previous = null, previousAt = 0;
let imageSize = '', content = null, lastMeasurement = '', paintedDpr = 0;

// 窗口切换或关闭立即释放指定窗口的视频流，无截图文件或跨窗口采集。
function stopCapture() {
  clearInterval(timer);
  clearTimeout(retry);
  timer = retry = null;
  capture?.getTracks().forEach(track => track.stop());
  capture = null;
  video.srcObject = null;
  // 离开会话时释放上次捕获的像素，窗口复用时再按新视频尺寸分配。
  canvas.width = labelMask.width = 0;
  previous = null;
  previousAt = 0;
  imageSize = '';
}

// 只回传归一化几何、缩放比例和底色，视频画面与对话内容始终留在本地渲染器内存。
function sendAnchor(target, anchor) {
  bridge.anchor({ generation: target.generation, anchor });
}

// 将当前已经绘制的透明字形换算成视频像素，用来识别捕获画面中自己的悬浮文字。
function capturedLabel() {
  if (!previous || !content?.captureRatio || metrics.style.visibility !== 'visible') return null;
  const ratio = content.captureRatio;
  const width = Math.round(displayCanvas.clientWidth * ratio), height = Math.round(displayCanvas.clientHeight * ratio);
  if (width < 1 || height < 1) return null;
  if (labelMask.width !== width) labelMask.width = width;
  if (labelMask.height !== height) labelMask.height = height;
  maskGraphics.clearRect(0, 0, width, height);
  maskGraphics.drawImage(displayCanvas, 0, 0, width, height);
  const x = Math.round(previous.right - COMPOSER_LEFT_SHIFT * previous.scale - width);
  const y = Math.round(previous.y - COMPOSER_UP_SHIFT * previous.scale - height / 2);
  return { x, y, width, height, data: maskGraphics.getImageData(0, 0, width, height).data };
}

// 从指定宿主的视频帧截取底部窄条，检查圆环实际位置与明暗颜色。
function analyze(target) {
  if (!capture || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) { sendAnchor(target, null); return; }
  try {
    if (paintedDpr !== window.devicePixelRatio) fitMetrics();
    const width = video.videoWidth, height = video.videoHeight;
    if (!width || !height) return;
    const band = Math.min(height, Math.max(180, Math.round(height * 0.23)));
    const size = `${width}:${height}`;
    if (imageSize !== size) { previous = null; previousAt = 0; imageSize = size; }
    if (canvas.width !== width || canvas.height !== band) { canvas.width = width; canvas.height = band; }
    graphics.drawImage(video, 0, height - band, width, band, 0, 0, width, band);
    const found = detectComposerAnchor(graphics.getImageData(0, 0, width, band), previous, capturedLabel());
    if (found && !found.obscured) { previous = found; previousAt = Date.now(); }
    else if (Date.now() - previousAt > COMPOSER_ANCHOR_GRACE) previous = null;
    sendAnchor(target, found ? { left: found.left / width, right: found.right / width,
      y: (height - band + found.y) / height, scale: found.scale, dark: found.dark, width, height, obscured: !!found.obscured } : null);
  } catch {
    // 重排期间的一次失败交给主进程的短时容错处理，下一帧继续沿已确认位置查找。
    if (Date.now() - previousAt > COMPOSER_ANCHOR_GRACE) previous = null;
    sendAnchor(target, null);
  }
}

// Chromium 的指定窗口捕获接口直接使用原生桥提供的窗口编号，低帧率足够跟随工具栏。
async function startCapture(target) {
  const current = ++serial;
  stopCapture();
  if (!target) return;
  sendAnchor(target, null);
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { cursor: 'never', mandatory: {
      chromeMediaSource: 'desktop', chromeMediaSourceId: target.sourceId,
      maxWidth: target.width, maxHeight: target.height, maxFrameRate: 3,
    } } });
    if (current !== serial) { stream.getTracks().forEach(track => track.stop()); return; }
    capture = stream;
    video.srcObject = stream;
    await video.play();
    if (current !== serial) return;
    analyze(target);
    timer = setInterval(() => analyze(target), 500);
    // 最小化、窗口退出或捕获结束不会留下原对话的悬浮文字。
    for (const track of stream.getVideoTracks()) track.addEventListener('ended', () => {
      if (current !== serial) return;
      stopCapture(); sendAnchor(target, null);
      retry = setTimeout(() => { if (current === serial) void startCapture(target); }, 2000);
    }, { once: true });
  } catch {
    if (current !== serial) return;
    stopCapture(); sendAnchor(target, null);
    // 权限或宿主短暂变化时延后重试，关闭功能会取消这项工作。
    retry = setTimeout(() => { if (current === serial) void startCapture(target); }, 2000);
  }
}

// 测量实际字形外接框，同时考虑末尾字形可能超出文本的常规前进宽度。
function measureText(size, padding) {
  const font = `400 ${size}px ${getComputedStyle(metrics).fontFamily}`;
  display.font = font;
  display.textAlign = 'left';
  display.textBaseline = 'alphabetic';
  const glyphs = display.measureText(content.text);
  const left = Math.max(0, glyphs.actualBoundingBoxLeft);
  const right = Math.max(glyphs.width, glyphs.actualBoundingBoxRight);
  return { font, glyphs, right, width: left + right + padding * 2 };
}

// 画布以实际像素字形为中心对齐模型文字，并在左右两边留足抗锯齿和末尾符号的边距。
function fitMetrics() {
  if (!content?.text) { metrics.style.visibility = 'hidden'; return; }
  const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
  if (!width || !height) return;
  const padding = Math.max(3, Math.ceil(3.5 * content.scale));
  const ideal = 12 * content.scale;
  let measured = measureText(ideal, padding);
  const preferred = Math.ceil(measured.width + 1);
  if (measured.width > width) {
    const size = Math.max(9 * content.scale, ideal * Math.max(0, width - padding * 2) / (measured.width - padding * 2));
    measured = measureText(size, padding);
  }
  const { glyphs } = measured;
  const fits = measured.width <= width && glyphs.actualBoundingBoxAscent + glyphs.actualBoundingBoxDescent + 2 <= height;
  // 先完成新的测量，再一次性绘制。调整窗口宽度期间保留已经绘制的文字，避免频繁清空画布。
  if (fits) {
    paintedDpr = window.devicePixelRatio || 1;
    const pixelWidth = Math.ceil(width * paintedDpr), pixelHeight = Math.ceil(height * paintedDpr);
    if (displayCanvas.width !== pixelWidth || displayCanvas.height !== pixelHeight) {
      displayCanvas.width = pixelWidth; displayCanvas.height = pixelHeight;
    }
    display.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
    display.font = measured.font;
    display.textAlign = 'left';
    display.textBaseline = 'alphabetic';
    display.clearRect(0, 0, width, height);
    display.fillStyle = content.dark ? '#bdbdc4' : '#67676d';
    const offset = Number.isFinite(content.centerOffset) ? content.centerOffset : 0;
    const baseline = height / 2 + offset + (glyphs.actualBoundingBoxAscent - glyphs.actualBoundingBoxDescent) / 2;
    display.fillText(content.text, width - padding - measured.right, baseline);
    metrics.style.visibility = 'visible';
  }
  // 主进程按文字真实宽度收紧透明窗，鼠标经过旁边无关区域不会影响其遮挡判断。
  const measurement = { revision: content.revision, width: preferred, fits, viewportWidth: width, viewportHeight: height };
  const key = JSON.stringify(measurement);
  if (key !== lastMeasurement) { lastMeasurement = key; bridge.measured(measurement); }
}

// 数值和语言由主进程格式化，主题匹配当前输入工具栏的实际颜色。
bridge.onContent(value => {
  content = value;
  label.textContent = content?.text || '';
  fitMetrics();
});
bridge.onTarget(target => void startCapture(target));
window.addEventListener('resize', fitMetrics);
window.addEventListener('unload', () => { serial++; stopCapture(); });
