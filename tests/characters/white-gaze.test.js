import test from 'node:test';
import assert from 'node:assert/strict';
import { EyeTracker } from '../../src/renderer/eyes.js';
import { EYE_ARTWORK } from '../../src/shared/gaze.js';

// 固定纹理和不规则权重覆盖边缘裁切、静态像素、部分遮挡和前发阻挡。
function eyePatch(eye, fitted) {
  const width = 51, height = 37, count = width * height, pixels = [];
  const source = Uint8ClampedArray.from({ length: 4 * count }, (_, i) => (i * 71 + (i >> 3)) & 255);
  const foreground = eye.fixedFaceEdge ? new Float32Array(count) : null;
  for (let n = 0; n < count; n++) {
    const x = n % width, y = Math.floor(n / width);
    if (foreground) foreground[n] = Math.max(0, Math.min(1, (y / 5 - x + 7) / 5));
    const protection = foreground?.[n] ?? 0;
    if (protection === 1 || n % 17 === 0) continue;
    const gazeWeight = [0, 1, 0.5, Math.sqrt(0.3), 0.99999][n % 5];
    pixels.push({ index: 4 * n, x, y, gazeWeight, protection });
  }
  // 保留每次写入的完整像素副本，防止两条路径因复用缓冲而误判一致。
  const context = {
    createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(image) { this.frame = image.data.slice(); },
  };
  const visible = { hidden: true };
  return { source, foreground, eye, width, height, scaleX: width / eye.width, scaleY: height / eye.height,
    pixels, context, canvas: visible, output: context.createImageData(width, height), fittedBlink: fitted ? {} : null };
}

// 两份相同的纹理分别交给通用算法和缓存算法，逐帧比较。
test('白衣睁眼缓存与普通逐像素路径一致，视线复位、移出画布和回到相同目标不残留旧帧', () => {
  const tracker = new EyeTracker({ dataset: {} });
  tracker.skin = new Uint8ClampedArray([240, 219, 194, 255]);
  for (const eye of EYE_ARTWORK.eyes) {
    const a = eyePatch(eye, false), b = eyePatch(eye, true);
    tracker.patches = [a, b];
    for (const [x, y] of [[0, 0], [-1, 0], [0, 1], [0.6, -0.8], [0, 0], [-0.3, -0.95], [1, 0], [-1, 0]]) {
      tracker.current = { x, y };
      tracker.paint();
      assert.equal(a.canvas.hidden, b.canvas.hidden);
      assert.deepEqual(a.context.frame, b.context.frame);
    }
    const cache = b.openGaze;
    assert.ok(cache);
    // 表情使用自己的光效画布，再睁眼时不能把光效写回普通视线。
    a.sparkles = b.sparkles = { illuminate: src => src.map(v => 255 - v) };
    for (const amount of [1, 0.1, 0]) {
      tracker.expression.amount = amount;
      tracker.paint();
      assert.deepEqual(a.context.frame, b.context.frame);
      assert.equal(b.openGaze, cache);
    }
  }
});
