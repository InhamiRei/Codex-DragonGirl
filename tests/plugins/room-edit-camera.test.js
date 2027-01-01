import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { orbitCamera } from '../../plugins/room/view/camera.js';
import { RISE } from '../../plugins/room/view/layout.js';

// 非零左、上偏移和 CSS 尺寸独立于绘制缓冲，避免把页面坐标误用为画布坐标。
function camera(width, height, level) {
  const left = 9.25, top = 63.5;
  const canvas = {
    clientWidth: width, clientHeight: height,
    getBoundingClientRect() { return { left, top, width: this.clientWidth, height: this.clientHeight }; },
  };
  const lens = orbitCamera(canvas, () => {});
  lens.camera.aspect = width / height;
  lens.floor(level);
  lens.edit(true);
  function resize(full, visible = 0) {
    canvas.clientHeight = full;
    lens.camera.aspect = width / full;
    lens.previewHeight(visible);
    lens.update();
  }
  function project(world) {
    const p = world.clone().project(lens.camera);
    return new T.Vector2(left + (1 + p.x) * width / 2, top + (1 - p.y) * canvas.clientHeight / 2);
  }
  return { lens, resize, project, left, top };
}
const sizes = [[1060, 705, 118], [1060, 705, 215], [320, 479, 133], [320, 479, 207]];
function aligned(a, b) {
  assert.ok(a.distanceTo(b) < 1e-6, '屏幕偏移 ' + a.distanceTo(b) + ' CSS px');
}

test('三层斜视、俯视和窄窗展开家具栏后，画面只向下延伸，反复切换不漂移', () => {
  for (const [width, full, drawer] of sizes) for (const level of [1, 2, 3]) {
    const visible = full - drawer, base = RISE * (level - 1);
    const { lens, resize, project } = camera(width, visible, level);
    const targets = [[-3, 0, 1], [1.6, 0.5, -1], [3, 1.8, 0], [0, 2.2, -2]]
      .map(([x, y, z]) => new T.Vector3(x, base + y, z));
    for (const top of [false, true]) {
      if (top) lens.top();
      const frame = targets.map(project), view = lens.snapshot();
      for (let round = 0; round < 3; round++) {
        resize(full, visible);
        targets.forEach((p, i) => aligned(project(p), frame[i]));
        resize(visible);
        targets.forEach((p, i) => aligned(project(p), frame[i]));
      }
      assert.deepEqual(lens.snapshot(), view);
    }
  }
});

test('底栏下扩后旋转、平移、拉近和滚轮锚点仍与原可见区相同，返回网格保留手动视角', () => {
  for (const [width, full, drawer] of sizes) {
    const visible = full - drawer;
    const grid = camera(width, visible, 2), preview = camera(width, full, 2);
    preview.resize(full, visible);
    const x = grid.left + width * 0.55, y = grid.top + visible * 0.53;
    const sample = [new T.Vector3(-0.4, RISE + 0.8, -1), new T.Vector3(1, RISE, 0)];
    for (const { lens } of [grid, preview]) {
      lens.orbit(37, -20);
      lens.update();
      lens.pan(-20, 13);
      lens.update();
      const anchor = lens.point(x, y);
      lens.magnify(2.6, x, y);
      lens.wheelBy(-89, x, y, 0);
      for (let time = 16; time <= 640; time += 16) lens.advance(time);
      lens.update();
      assert.ok(lens.snapshot().zoom > 3);
      assert.ok(lens.point(x, y).distanceTo(anchor) < 1e-7);
    }
    for (const p of sample) aligned(preview.project(p), grid.project(p));
    preview.resize(visible);
    for (const p of sample) aligned(preview.project(p), grid.project(p));
    preview.resize(full, visible);
    preview.lens.edit(false);
    grid.resize(full);
    grid.lens.edit(false);
    for (const p of sample) aligned(preview.project(p), grid.project(p));
  }
});

test('从柜顶、椅背和地面抓取时使用实际世界高度，抓点随指针，后续普通取点仍落在本层', () => {
  for (const [width, full, drawer] of sizes) for (const level of [1, 2, 3]) {
    const visible = full - drawer, base = RISE * (level - 1);
    const { lens, resize, project, left, top } = camera(width, full, level);
    resize(full, visible);
    for (const overhead of [false, true]) {
      if (overhead) lens.top();
      lens.magnify(3.25);
      const x = left + 0.42 * width, y = top + 0.45 * visible;
      const to = new T.Vector2(x + 79, y + 43);
      const floor = lens.point(x, y);
      assert.ok(Math.abs(floor.y - base) < 1e-8);
      for (const height of [0, 0.75, 1.94]) {
        const worldY = base + height;
        const grab = lens.point(x, y, worldY);
        assert.ok(Math.abs(grab.y - worldY) < 1e-8);
        const moved = lens.point(to.x, to.y, worldY).sub(grab);
        aligned(project(grab.clone().add(moved)), to);
        assert.ok(lens.point(x, y).distanceTo(floor) < 1e-8);
        if (height > 1) {
          // 同样的鼠标位移若沿用地板交点差，柜顶会明显越过指针。
          const wrong = lens.point(to.x, to.y).sub(floor);
          assert.ok(project(grab.clone().add(wrong)).distanceTo(to) > 1);
        }
      }
      assert.ok(Math.abs(lens.point(x, y, 0).y) < 1e-8);
    }
  }
});
