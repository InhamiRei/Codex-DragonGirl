// 留出圆环前的呼吸空间，并补偿真实模型文字与悬浮字形的视觉高度差。
export const COMPOSER_LEFT_SHIFT = 6;
export const COMPOSER_UP_SHIFT = 2;
export const COMPOSER_ANCHOR_GRACE = 2200;

// 将视频帧中的归一化锚点转换为宿主实际逻辑坐标，Windows 跨 DPI 时以锚点所在屏幕为准。
export function composerPlacement(frame, anchor, screen, preferredWidth = null) {
  const physical = frame.physicalBounds;
  const source = physical || frame;
  const aspect = (anchor.width / anchor.height) / (source.width / source.height);
  // 宿主正在改变尺寸时，旧视频帧的长宽比例无法可靠定位输入栏。
  if (!Number.isFinite(aspect) || Math.abs(aspect - 1) > 0.09) return null;
  const raw = { x: source.x + source.width * anchor.right, y: source.y + source.height * anchor.y };
  const point = physical ? screen.screenToDipPoint({ x: Math.round(raw.x), y: Math.round(raw.y) }) : raw;
  const dpi = physical ? screen.getDisplayNearestPoint(point).scaleFactor : 1;
  const scale = anchor.scale * source.width / anchor.width / dpi;
  const right = point.x - COMPOSER_LEFT_SHIFT * scale;
  const center = point.y - COMPOSER_UP_SHIFT * scale;
  const available = (anchor.right - anchor.left) * source.width / dpi - COMPOSER_LEFT_SHIFT * scale;
  const desired = Number.isFinite(preferredWidth) && preferredWidth > 0 ? Math.max(65 * scale, preferredWidth) : Infinity;
  const width = Math.floor(Math.min(available, 440 * scale, desired));
  const height = Math.ceil(24 * scale + 4);
  if (!Number.isFinite(scale) || scale < 0.45 || scale > 3.5 || width < 65 * scale || height < 1) return null;
  const bounds = { x: Math.round(right - width), y: Math.round(center - height / 2), width, height };
  return { scale, bounds, centerOffset: center - (bounds.y + height / 2) };
}

// 按视频像素比较同一工具栏的位置，微小的边缘识别误差无需重新放置原生窗口。
export function nearComposerAnchor(previous, candidate, distance = 3) {
  if (!previous || !candidate || previous.width !== candidate.width || previous.height !== candidate.height) return false;
  const tolerance = Math.max(previous.scale, candidate.scale) * distance;
  return Math.abs(previous.right - candidate.right) * candidate.width <= tolerance
    && Math.abs(previous.y - candidate.y) * candidate.height <= tolerance
    && Math.abs(previous.scale - candidate.scale) <= Math.max(0.12, Math.max(previous.scale, candidate.scale) * .1);
}

// 在同一宿主中容忍短暂漏帧，保持已确认的锚点并吸收细小抖动。持续失去定位时仍会收起。
export function stabilizeComposerAnchor(previous, candidate, hovering, lastConfirmedAt, now = Date.now()) {
  if (!candidate || candidate.obscured) {
    const retain = previous && lastConfirmedAt > 0 && (now - lastConfirmedAt <= COMPOSER_ANCHOR_GRACE || candidate?.obscured && hovering);
    return retain ? previous : null;
  }
  if (!nearComposerAnchor(previous, candidate, hovering ? 4 : 2.5)) return candidate;
  const tolerance = Math.max(previous.scale, candidate.scale) * 3;
  const left = hovering ? Math.min(previous.left, candidate.left)
    : Math.abs(previous.left - candidate.left) * candidate.width <= tolerance ? previous.left : candidate.left;
  return { ...candidate, left: Math.min(left, previous.right - 1 / candidate.width), right: previous.right, y: previous.y, scale: previous.scale };
}
