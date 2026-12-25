import { clamp, STAGE_PADDING } from './geometry.js';
import { opaqueAt } from './hit-test.js';

// 列表窗口按实际行数展开，四行以上在正文内滚动。外圈为阴影预留透明边距。
export const WAIT_LIST = Object.freeze({ width: 316, header: 46, row: 64, bottom: 8, inset: 10, radius: 20 });

// 按信封超出立绘的实际宽度留位，列表自带的透明边距就是两者之间的空隙。
export function waitListBounds(rect, area, count, showInstance = false, overhang = STAGE_PADDING) {
  const { width: preferred, header, row, bottom, inset } = WAIT_LIST;
  const width = Math.min(preferred + (showInstance ? 80 : 0) + 2 * inset, area.width);
  const height = Math.min(header + row * Math.min(count, 4) + bottom + 2 * inset, area.height);
  const left = rect.x - area.x, right = area.x + area.width - rect.x - rect.width;
  const gap = clamp(overhang, 0, STAGE_PADDING);
  let x = left >= right ? rect.x - width - gap : rect.x + rect.width + gap;
  let y = rect.y + Math.min(rect.height, height) - height;
  if (Math.max(left, right) < width + gap) {
    const above = rect.y - area.y, below = area.y + area.height - rect.y - rect.height;
    x = rect.x + (rect.width - width) / 2;
    // 窄屏上下排布保留原有竖向间距，避免横向避让头饰时带动列表上下移动。
    const verticalGap = 28;
    y = above >= below ? rect.y - height - verticalGap : rect.y + rect.height + verticalGap;
  }
  return {
    x: Math.round(clamp(x, area.x, area.x + area.width - width)),
    y: Math.round(clamp(y, area.y, area.y + area.height - height)),
    width, height,
  };
}

// 位置以立绘左上角为基准。只在贴边时换到右侧，数字和信封始终正向显示。
const ANCHORS = { dragon: [.105, .09], maro: [.1, .075], kokkoro: [.145, .115], kanna: [.095, .075] };
// 信封相对原锚点向外、向下各挪十二个逻辑像素，贴左边换侧时同步镜像水平间距。
const BADGE_OFFSET = 12;

// 根据当前画风和装扮的透明度检查信封轮廓，沿斜上方让开龙角、帽子和发饰。
export function waitBadgeBounds(rect, visible, role, flipped, mask) {
  const size = Math.min(visible.width, visible.height, Math.round(clamp(rect.width * .2, 36, 44)));
  const radius = size / 2;
  const [dx, dy] = ANCHORS[role] ?? [0, 0];
  const right = rect.x - visible.x < radius && visible.x + visible.width - rect.x - rect.width >= radius;
  const inset = rect.width * dx - BADGE_OFFSET;
  const anchor = right ? rect.x + rect.width - inset : rect.x + inset;
  const top = rect.y + rect.height * dy + BADGE_OFFSET - radius;
  // 大尺寸自定义图没有预设锚点，横向避让也不能超过原生窗口为角色预留的边距。
  const minX = Math.max(visible.x, rect.x - STAGE_PADDING);
  const maxX = Math.min(visible.x + visible.width, rect.x + rect.width + STAGE_PADDING) - size;
  let x, y;
  // 信封位于下半部，数字位于右上角。沿两块图案留出几像素空隙，避免小幅呼吸时碰到头饰。
  function occupied() {
    if (!mask) return false;
    for (let v = -2; v <= size + 2; v += 2) {
      for (let u = -2; u <= size + 2; u += 2) {
        if ((v < size * .21 && u < size * .45) || (v > size * .58 && u > size * .85)) continue;
        const nx = (x + u - rect.x) / rect.width;
        if (opaqueAt(mask, { x: flipped ? 1 - nx : nx, y: (y + v - rect.y) / rect.height })) return true;
      }
    }
    return false;
  }
  for (let step = 0; step <= 32; step += 2) {
    x = Math.round(clamp(anchor - radius + (right ? step : -step), minX, maxX));
    y = Math.round(clamp(top - step, visible.y, visible.y + visible.height - size));
    if (!occupied()) break;
  }
  return { x, y, width: size, height: size };
}
