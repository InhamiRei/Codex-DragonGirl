import { EyeTracker } from './eyes.js';
import { MARO_ASSET } from '../shared/characters.js';
import { MARO_EYE_ARTWORK, MARO_STYLED_EYE_ARTWORK, maroEyeMask, maroGazeMask } from '../shared/maro-eyes.js';

// 复用眨眼时序，视线仅在眼白内轻微移动，眼眶、刘海和身体保持固定。
export function createMaroEyes(character, onBlink) {
  // 使用独立眼睑贴片的画风已经在视线轮廓中排除了前发，只有原版按颜色识别遮挡。
  const artwork = onBlink ? MARO_STYLED_EYE_ARTWORK : MARO_EYE_ARTWORK;
  return new EyeTracker(character, () => {}, {
    asset: MARO_ASSET, artwork, className: 'maro-eye-layer',
    expressions: false, bodyFollow: false, nativeResolution: true, onBlink,
    skinSample: [565, 745, 25, 20], foregroundMask: onBlink ? null : maroEyeMask, gazeMask: maroGazeMask,
  });
}
