import test from 'node:test';
import assert from 'node:assert/strict';
import { createWhiteBlink } from '../../src/renderer/white-blink.js';
import { WhiteSadPose } from '../../src/renderer/white-sad.js';

// 构造一小块带纹理的眼区，让取错行或把背景一起拖动在数值上可辨认。
function pixels(width, height, color) {
  const image = new Uint8ClampedArray(4 * width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) image.set(color(x, y), 4 * (y * width + x));
  return image;
}

const skin = [238, 225, 211, 255], lash = [51, 36, 66, 255];
const width = 40, height = 64;
const eye = { x: 0, y: 0, width, height, iris: { cx: 20, rx: 11 } };
const shape = { open: [[5, 14, 19, 52], [35, 14, 19, 52]], closed: [[5, 31, 36], [35, 31, 36]] };
// 每行使用不同颜色，便于检测虹膜是否被压缩。
function iris(y) { return [90 + y, 60, 150 + y, 255]; }
const open = pixels(width, height, (x, y) =>
  x < 5 || x >= 35 || y < 14 || y >= 52 ? skin : y < 19 ? lash : iris(y));
const closed = pixels(width, height, (x, y) => x >= 5 && x < 35 && y >= 31 && y < 36 ? lash : skin);
const clean = pixels(width, height, () => skin);
// 读取单个像素的颜色及透明度。
function pixelAt(frame, x, y) {
  const i = 4 * (y * width + x);
  return [...frame.subarray(i, i + 4)];
}

test('祈祷半闭时保留仍然可见的虹膜纹理，完全闭合与睁开回到原画', () => {
  const morph = createWhiteBlink(open, closed, width, height, eye, { shape, cleanPatch: clean, prayer: true });
  const frame = open.slice();
  morph.paint(frame, .5);
  assert.deepEqual(pixelAt(frame, 20, 16), skin); // 眼皮原来的位置
  assert.deepEqual(pixelAt(frame, 20, 24), lash);
  assert.deepEqual(pixelAt(frame, 20, 34), iris(34));
  assert.deepEqual(pixelAt(frame, 20, 49), skin); // 收起的虹膜下缘
  morph.paint(frame, 1);
  assert.deepEqual(frame, closed);
  morph.paint(frame, 0);
  assert.deepEqual(frame, open);
});

test('祈祷闭眼时，刘海投影造成的单列凸起不会跟着睫毛移动', () => {
  const columns = Array.from({ length: 31 }, (_, i) => [5 + i, i === 15 ? 8 : 14, 19, 52]);
  const shaded = open.slice();
  for (let y = 8; y < 14; y++) shaded.set(lash, 4 * (y * width + 20));
  const morph = createWhiteBlink(shaded, closed, width, height, eye, {
    shape: { open: columns, closed: shape.closed }, cleanPatch: clean, prayer: true,
  });
  const frame = shaded.slice();
  for (const fraction of [.25, .5, .75]) {
    morph.paint(frame, fraction);
    for (let y = 14; y < 37; y++) assert.deepEqual(pixelAt(frame, 20, y), pixelAt(frame, 19, y));
  }
});

test('含泪时每列只保留一条睫毛，眼外、透明度和睫毛两端保持原样', () => {
  const pose = new WhiteSadPose({ canvas: { width, height } }, { whiteBlinkShape: [shape] }, eye, 0);
  for (const amount of [.35, .7, 1]) {
    const frame = open.slice();
    pose.deform(open, frame, amount);
    let moved = false;
    for (let x = 0; x < width; x++) {
      let bands = 0, inLash = false;
      for (let y = 0; y < height; y++) {
        const i = 4 * (y * width + x);
        assert.equal(frame[i + 3], open[i + 3]);
        if (x < 5 || x >= 35) assert.deepEqual(pixelAt(frame, x, y), pixelAt(open, x, y));
        const dark = frame[i] < 75;
        if (dark && !inLash) bands++;
        if (dark !== (open[i] < 75)) moved = true;
        inLash = dark;
      }
      assert.equal(bands, x >= 5 && x < 35 ? 1 : 0);
    }
    assert.ok(moved);
  }
});
