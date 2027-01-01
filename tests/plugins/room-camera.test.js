import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { orbitCamera } from '../../plugins/room/view/camera.js';
import { fullPartition } from '../../plugins/room/view/shell.js';
import { mountWalls } from '../../plugins/room/view/decoration/mounts.js';
import { softwareRenderer } from '../../plugins/room/view/motion.js';
import { cameraInput, followDelay } from '../../plugins/room/view/life/camera-input.js';
import { placeNames } from '../../plugins/room/view/life/nameplates.js';
import { roster, modelFor } from '../../plugins/room/view/life/roster.js';
import { packModel, unpackModel } from '../../plugins/room/view/life/model-data.js';

// 固定视口、相机和指针位置，方便复核缩放前后的投影。
function wheelView() {
  const canvas = { clientWidth: 1200, clientHeight: 800,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1200, height: 800 }) };
  const lens = orbitCamera(canvas, () => {});
  lens.camera.aspect = 1.5;
  lens.floor(1);
  lens.update();
  const anchor = lens.point(810, 430);
  // 重新投影地面锚点，量出相对原始指针的偏移。
  function drift() {
    const screen = anchor.clone().project(lens.camera);
    return Math.hypot((screen.x + 1) * 600 - 810, (1 - screen.y) * 400 - 430);
  }
  return { lens, drift };
}

// 无界面回归，直接以主屋实际相机、墙宽和门洞复现隔墙缩远消失。
test('住宅全景和 1.53 倍前后保持餐厅、卫浴、卧室和电视隔墙', () => {
  const { lens } = wheelView();
  const view = lens.snapshot();
  for (const zoom of [1, 1.529, 1.531, 2]) {
    lens.restore({ ...view, zoom });
    lens.update();
    assert.equal(lens.wide(), zoom < 1.53);
    for (const id of ['bed-dining', 'bath-entry-left', 'bath-entry-right', 'bath-bed', 'bath-office', 'lounge-tv']) {
      const part = mountWalls.get(id);
      const wall = { ...part, mode: part.nx ? 'divider' : 'inside', height: 2.99 };
      assert.ok(fullPartition(wall, lens.camera.position, lens.target, 0, { wide: lens.wide() }), id);
    }
  }
});

// 无界面验证两种墙向的有限相交，楼层偏移、墙顶和两端都必须参与计算。
test('仅降低挡住取景点的墙段，完整墙与矮墙可覆盖自动模式，整栋保留剖面', () => {
  for (const mode of ['inside', 'divider']) {
    const wall = { mode, width: 3, x: 0, z: 0, height: 3 };
    // 旋转相同场景，让视线分别沿两条坐标轴穿过二层的墙。
    const point = (d, offset, y) => mode === 'inside' ? { x: offset, y, z: d } : { x: d, y, z: offset };
    const target = point(-2, 0, 5), camera = point(2, 0, 7);
    assert.equal(fullPartition(wall, camera, target, 4, {}), false);
    assert.equal(fullPartition(wall, camera, target, 4, { wallMode: 'full' }), true);
    assert.equal(fullPartition(wall, camera, target, 4, { stack: true, wallMode: 'full' }), false);
    for (const eye of [point(-6, 0, 8), point(2, 4, 7), point(2, 0, 10), point(-2, 5, 5)]) {
      assert.equal(fullPartition(wall, eye, target, 4, {}), true);
      assert.equal(fullPartition(wall, eye, target, 4, { wallMode: 'low' }), false);
      assert.equal(fullPartition(wall, eye, target, 4, { high: true }), false);
    }
  }
});

test('住宅 1200×800 同帧连续缩放和反滚不丢失 (810,430) 锚点', () => {
  for (const deltas of [[-100, -100], [-100, 100]]) {
    const { lens, drift } = wheelView();
    const before = lens.snapshot();
    // 同一提交前直接输入两次，调用者不帮 magnify 补相机更新。
    for (const dy of deltas) lens.magnify(Math.exp(-dy * 0.0022), 810, 430);
    assert.ok(drift() < 1, '提交前相机应已同步');
    lens.update();
    assert.ok(drift() < 1, '原版偏移约为 69 或 46 CSS 像素');
    if (deltas[1] > 0) {
      assert.ok(Math.abs(before.zoom - lens.snapshot().zoom) < 1e-8);
      assert.ok(before.target.distanceTo(lens.snapshot().target) < 1e-8);
    }
  }
});

test('滚轮在帧内合并目标，途中反向立即接手，取消后不会残留倍率', () => {
  const { lens, drift } = wheelView();
  const before = lens.snapshot();
  // 按传入的毫秒时刻把滚动增量交给镜头。
  const send = (px, now) => lens.wheelBy(px, 810, 430, now);
  send(-100, 0);
  send(100, 0);
  lens.advance(16);
  assert.deepEqual(lens.snapshot(), before);
  send(-100, 18);
  send(-100, 19);
  assert.deepEqual(lens.snapshot(), before);
  let last = before.zoom;
  for (let i = 1; i <= 32; i++) {
    lens.advance(19 + i * 16);
    const z = lens.snapshot().zoom;
    assert.ok(z >= last && z - last < 0.24);
    assert.ok(drift() < 1);
    last = z;
  }
  assert.equal(lens.moving, false);
  assert.ok(Math.abs(last - Math.exp(0.44)) < 1e-8);
  for (let i = 0; i < 10; i++) {
    send(-4, 560 + i * 9);
    lens.advance(568 + i * 9);
    assert.ok(lens.snapshot().zoom > last);
    last = lens.snapshot().zoom;
    assert.ok(drift() < 1);
  }
  send(1, 655);
  lens.advance(668);
  assert.ok(lens.snapshot().zoom < last);
  const held = lens.snapshot();
  lens.cancelWheel();
  lens.advance(1000);
  assert.deepEqual(lens.snapshot(), held);
  lens.magnify(1.1);
  assert.ok(Math.abs(lens.snapshot().zoom / held.zoom - 1.1) < 1e-8);
});

test('减弱动态效果即时缩放，无多余动画，反向仍对齐指针', (t) => {
  const previous = globalThis.matchMedia;
  globalThis.matchMedia = (query) => ({ matches: query.includes('prefers-reduced-motion') });
  t.after(() => {
    if (previous) globalThis.matchMedia = previous;
    else delete globalThis.matchMedia;
  });
  const { lens, drift } = wheelView();
  const before = lens.snapshot();
  lens.wheelBy(-100, 810, 430, 10);
  assert.equal(lens.moving, false);
  assert.ok(lens.snapshot().zoom > before.zoom && drift() < 1);
  lens.wheelBy(100, 810, 430, 11);
  assert.equal(lens.moving, false);
  assert.ok(lens.snapshot().target.distanceTo(before.target) < 1e-8);
  assert.ok(drift() < 1);
});

test('近景围绕头部连续调焦，单格不误退，越过下界才请求退镜', () => {
  const { lens } = wheelView();
  const target = new T.Vector3(0.5, 1.03, -0.3);
  lens.portrait(target, 0.18, 0.29, 2.46);
  for (let n = 0; n <= 20; n++) lens.advance(n * 50);
  lens.update();
  assert.equal(lens.wheelBy(160, 810, 430, 1010), true);
  for (let n = 0; n <= 28; n++) {
    lens.advance(1010 + n * 16);
    assert.ok(lens.snapshot().target.distanceTo(target) < 1e-8);
  }
  assert.equal(lens.wheelBy(100, 810, 430, 1520), false);
});

test('进场时立即取消不会反向拉近，退镜途中可以直接接管镜头', () => {
  const { lens } = wheelView();
  const head = new T.Vector3(0.5, 1.03, -0.3);
  lens.portrait(head, 0.18, 0.29, 1.5);
  lens.advance(0);
  const early = lens.snapshot();
  lens.portrait(null);
  lens.pullBack();
  assert.deepEqual(lens.snapshot(), early);
  assert.equal(lens.moving, false);
  lens.portrait(head, 0.18, 0.29, 1.5);
  for (let i = 0; i < 20; i++) lens.advance(i * 50);
  lens.portrait(null);
  lens.pullBack();
  lens.advance(1000);
  const current = lens.snapshot().zoom;
  assert.ok(current > 5.41);
  lens.magnify(0.99);
  assert.ok(Math.abs(lens.snapshot().zoom - current * 0.99) < 1e-8);
  lens.orbit(20, 10);
  const held = lens.snapshot();
  lens.advance(2000);
  assert.deepEqual(lens.snapshot(), held);
});

// 无界面模拟图形上下文。仅已知的软件光栅器降档，硬件和不公开驱动名的设备保留原设置。
test('小屋软件渲染识别不影响硬件加速和受限环境', () => {
  // 仅返回虚构的驱动标识，不访问设备。
  const context = name => ({ getExtension: () => name && { UNMASKED_RENDERER_WEBGL: 1 }, getParameter: () => name });
  for (const driver of ['Google SwiftShader', 'Mesa llvmpipe', 'Microsoft Basic Render Driver'])
    assert.equal(softwareRenderer(context(driver)), true);
  for (const driver of ['ANGLE Metal Renderer: Apple', 'Intel UHD', 'AMD Radeon', 'NVIDIA', null])
    assert.equal(softwareRenderer(context(driver)), false);
});

test('跟随访客时自动换层保留闲置时间，菜单关闭后重新计时，只有跟随龙娘不回切', () => {
  let count = 0;
  const input = cameraInput({ locate: () => count++ });
  input.frame(0, false, false);
  input.frame(21000, false, false);
  input.reset(true);
  input.frame(29999, false, false);
  assert.equal(count, 0);
  input.frame(30000, false, false);
  assert.equal(count, 1);
  input.frame(90000, false, true);
  input.frame(92000, true, false);
  input.frame(124000, false, false);
  input.frame(153999, false, false);
  assert.equal(count, 1);
  input.frame(154000, false, false);
  assert.equal(count, 2);
});

// 所有用例只检查无界面的数学状态，使用本地模型，不调用系统设备或真实窗口。
test('自由相机只累计可操作的三十秒，按键、暂停和失焦均重新计时', () => {
  let locks = 0,
    taken = 0;
  const movements = [];
  const input = cameraInput({
    // 记录按键进入自由模式的次数。
    manual() {
      taken++;
    },
    // 记录标准化的组合方向。
    move: (...args) => movements.push(args),
    // 观察闲置触发的次数。
    locate() {
      locks++;
    },
  });
  const key = {
    code: 'KeyD',
    // 模拟已消费键盘事件。
    preventDefault() {
      this.consumed = true;
    },
  };
  assert.equal(followDelay, 30000);
  input.frame(0, false, false);
  input.frame(29999, false, false);
  assert.equal(locks, 0);
  input.frame(30000, false, false);
  assert.equal(locks, 1);
  for (const mod of ['ctrlKey', 'altKey', 'metaKey', 'isComposing', 'defaultPrevented'])
    assert.equal(input.press({ ...key, [mod]: true }, 31000), false);
  assert.equal(input.press({ ...key, target: { isContentEditable: true } }, 31000), false);
  assert.ok(input.press(key, 31000));
  assert.equal(input.active, true);
  assert.ok(key.consumed);
  assert.ok(input.press({ ...key, code: 'KeyW' }, 31000));
  input.frame(31016, false, false);
  assert.equal(taken, 2);
  assert.ok(Math.abs(movements[0][0] - Math.SQRT1_2) < 1e-10);
  assert.equal(movements[0][0], movements[0][1]);
  // 先按方向再按 Shift 也应立刻提速，松开时立即恢复原速。
  input.frame(31080, false, false);
  input.frame(31144, false, false);
  const normal = movements.at(-1)[2];
  input.press({ code: 'ShiftLeft', shiftKey: true }, 31144);
  input.frame(31208, false, false);
  assert.ok(Math.abs(movements.at(-1)[2] / normal - 1.85) < 1e-8);
  input.release({ code: 'ShiftLeft', shiftKey: false }, 31208);
  input.frame(31272, false, false);
  assert.ok(Math.abs(movements.at(-1)[2] - normal) < 1e-8);
  input.frame(95249, false, false);
  assert.equal(locks, 1);
  input.release(key, 95260);
  input.release({ code: 'KeyW' }, 95261);
  assert.equal(input.active, false);
  input.frame(125260, false, false);
  assert.equal(locks, 1);
  input.frame(125261, false, false);
  assert.equal(locks, 2);
  input.frame(125300, true, false);
  input.frame(500000, false, false);
  input.touch(529990);
  input.frame(559989, false, false);
  assert.equal(locks, 2);
  input.frame(559990, false, false);
  assert.equal(locks, 3);
  input.frame(680000, false, true);
  assert.equal(locks, 3);
  input.press(key, 680010);
  input.reset();
  const n = movements.length;
  input.frame(681000, false, false);
  assert.equal(movements.length, n);
});

// 镜头水平朝向随环绕改变，视角朝下时 W 仍往屏幕上侧移动。
test('四面和俯视时 WASD 沿镜头地面前方和右侧移动，远近不改变高度', () => {
  const lens = orbitCamera({ clientWidth: 960, clientHeight: 740 }, () => {});
  lens.camera.aspect = 960 / 740;
  for (const level of [1, 2, 3, 0])
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 3 * Math.PI])
      for (const top of [false, true]) {
        lens.floor(level);
        if (top) lens.top();
        lens.orbit(yaw / 0.00754, 0);
        lens.update();
        const { target, camera } = lens;
        const forward = camera.getWorldDirection(new T.Vector3());
        forward.y = 0;
        forward.normalize();
        const right = new T.Vector3(-forward.z, 0, forward.x);
        const start = target.clone();
        lens.move(0, 1, 0.05);
        const ahead = target.clone().sub(start);
        assert.ok(ahead.clone().normalize().dot(forward) > 0.9999999);
        const middle = target.clone();
        lens.move(1, 0, 0.05);
        const diff = target.clone().sub(middle);
        assert.ok(diff.normalize().dot(right) > 0.9999999);
        lens.move(-1, 0, 0.05);
        lens.move(0, -1, 0.05);
        assert.ok(target.distanceTo(start) < 1e-8);
      }
});

// 六名同屏居民靠在同一处时各自成签，靠近边角和高优先级地名时也不覆盖。
test('拥挤位置不丢掉独自行走的姓名，角色和地名互不遮挡', () => {
  for (const width of [355, 404, 1060])
    for (const ratio of [0, 0.34, 0.5, 0.9, 1])
      for (const y of [7, 187, 339]) {
        const reserved = [
          { left: width * 0.4, right: width * 0.6, top: 143, bottom: 171 },
          { left: width - 52, right: width, top: 52, bottom: 255 },
        ];
        const people = roster.slice(0, 6).map(({ id }, i) => ({
          id,
          x: Math.round((width - 8) * ratio + i),
          head: y,
          foot: y + 22,
          width: 48 + i * 4,
          radius: 7,
        }));
        const rows = placeNames(people, { width, height: 360, reserved });
        assert.equal(rows.length, people.length);
        for (const { p, x, y } of rows) {
          const box = { left: x - p.width / 2, right: x + p.width / 2, top: y - 10, bottom: y + 10 };
          assert.ok(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= 360);
          assert.ok(
            reserved.every(
              (b) => b.left >= box.right || b.right <= box.left || b.top >= box.bottom || b.bottom <= box.top,
            ),
          );
          reserved.push(box);
        }
      }
});

// 真实使用可转移数组的结构化克隆。取同一时刻的行走、坐下、眨眼，核对全部关节、几何和表情。
test('九套后台模型往返后与原骨架、顶点及动画完全对应', async () => {
  for (const { id } of roster) {
    const lib = await modelFor(id);
    const source = lib.createActor(T, { detail: 0.46, height: 1.25 });
    // 传输分身独占底层数组，对照角色继续保有原始剪辑，避免播放已被转移的空数组。
    const original = packModel(source.model).packed;
    const packed = structuredClone(original);
    const buffers = new Set();
    // 逐个收集测试分身持有的数组，与签名视图内的 Transferable 语义一致。
    function collect(value) {
      if (!value || typeof value !== 'object') return;
      if (ArrayBuffer.isView(value)) buffers.add(value.buffer);
      else for (const child of Object.values(value)) collect(child);
    }
    collect(packed);
    const data = structuredClone(packed, { transfer: [...buffers] });
    assert.ok([...buffers].every((b) => b.byteLength === 0));
    const actor = lib.createActor(T, { model: unpackModel(data), height: 1.25 });
    const second = packModel(actor.model).packed;
    assert.deepEqual(second.meshes, original.meshes, id);
    assert.deepEqual(second.bones, original.bones, id);
    assert.deepEqual(second.clips, original.clips, id);
    const clipTimes = [
      ['Walk', 0.47],
      ['Bench', 1.75],
      ['Floor', 0.36],
      ['Blink', 0.05],
    ];
    for (const [clip, time] of clipTimes) {
      source.play(clip, time);
      actor.play(clip, time);
      source.model.traverse((node) => {
        if (!node.isBone && !node.isMesh) return;
        const other = actor.model.getObjectByName(node.name);
        assert.ok(other, id + ' ' + node.name);
        assert.deepEqual(other.matrixWorld.elements, node.matrixWorld.elements);
        if (node.isMesh) assert.deepEqual(other.morphTargetInfluences, node.morphTargetInfluences);
      });
    }
    actor.dispose();
    source.dispose();
  }
});

import { lineup, arcDistance, pickedSlot } from '../../plugins/room/view/life/lineup.js';
// 每位角色都转到过正中。宽窗只见部分侧翼，窄窗也不强求塞下全部角色。
test('选角浅弧左右留空隙，最外两人完全出屏，可见伙伴可直接选中且循环无跳帧', () => {
  assert.equal(arcDistance(8, 0), -1);
  assert.equal(arcDistance(0, 8), 1);
  assert.equal(arcDistance(7, 0.5), -2.5);
  for (const [w, h] of [
    [320, 414],
    [320, 751],
    [330, 480],
    [380, 480],
    [620, 410],
    [774, 644],
    [946, 701],
    [1060, 711],
    [1290, 584],
    [1800, 1120],
  ]) {
    for (let current = 0; current < 9; current++) {
      const { slots, arrowY } = lineup(w, h, current);
      assert.equal(slots.length, 9);
      const center = slots[current];
      assert.equal(center.x, w / 2);
      assert.equal(center.y, lineup(w, h, 0).slots[0].y);
      assert.ok(center.x > center.size * 0.52);
      const shown = slots.filter((p) => p.visible).length;
      assert.ok(shown >= 3 && shown <= 7);
      if (w === 1060) assert.equal(shown, 7);
      for (const [i, p] of slots.entries()) {
        const side = Math.abs(arcDistance(i, current));
        assert.ok(p.size > 0 && p.y - p.size * 1.27 >= 0 && p.y < arrowY);
        if (side === 4) {
          assert.equal(p.visible, false);
          assert.ok(p.x + 0.6 * p.size < 0 || p.x - 0.6 * p.size > w);
        }
        // 原模型最宽的鱼尾离中心 0.511，检查纵向小窗也保留外缘空隙。
        if (side <= 1) assert.ok(p.visible && Math.min(p.x, w - p.x) > p.size * 0.52 + w * 0.015);
        if (w === 1060 && side === 3) assert.ok(p.x < 0 || p.x > w);
        if (w === 1060 && side <= 2) assert.ok(p.x > 0.52 * p.size && p.x + 0.52 * p.size < w);
        if (!p.visible) assert.equal(pickedSlot(slots, p.x, p.y - 0.73 * p.size), -1);
        // 只露出部分脸时，点击屏幕内的一侧仍应选中该伙伴。
        const x = Math.max(2, Math.min(w - 2, p.x));
        if (Math.abs(x - p.x) < p.size * 0.35) assert.equal(pickedSlot(slots, x, p.y - 0.73 * p.size), i);
        if (i === current) continue;
        const offset = arcDistance(i, current);
        const closer = slots[(i - Math.sign(offset) + 9) % 9];
        assert.ok(p.size < closer.size && p.depth > closer.depth && p.y < closer.y);
        const gap = Math.sign(offset) * (p.x - closer.x);
        assert.ok(gap > (p.size + closer.size) * 0.5, '相邻角色的轮廓之间应留出空隙');
        assert.ok(center.y - p.y < Math.abs(p.x - center.x) * 0.17, '脚底弧度过大');
      }
    }
    // 接缝发生在整个身体出屏后，前后两帧不得在可见区域瞬移或缩到零。
    for (let i = -45; i < 45; i++) {
      const a = lineup(w, h, i * 0.1),
        b = lineup(w, h, (i + 1) * 0.1);
      for (let j = 0; j < 9; j++) {
        const p = a.slots[j],
          q = b.slots[j];
        assert.ok(p.size > a.slots[0].size * 0.29);
        if (!p.visible && !q.visible) continue;
        assert.ok(Math.abs(p.size - q.size) < 0.063 * Math.max(...a.slots.map((s) => s.size)));
        assert.ok(Math.abs(b.slots[j].x - a.slots[j].x) < w * 0.042);
      }
    }
  }
});

// 无界面复现退镜时触控板的细小滚动。超出普通倍率时向内滚不应反向跳远，向外滚也只应退一小步。
test('退镜中滚轮从当前倍率接管，不能被普通视角上限截断', () => {
  for (const pixels of [-1, 1]) {
    const { lens } = wheelView();
    lens.portrait(new T.Vector3(0.5, 1.03, -0.3), 0.18, 0.29, 1.5);
    for (let i = 0; i < 20; i++) lens.advance(i * 50);
    lens.portrait(null);
    lens.pullBack();
    lens.advance(1000);
    lens.advance(1050);
    const start = lens.snapshot().zoom;
    assert.ok(start > 5.41);
    lens.wheelBy(pixels, 600, 400, 1050);
    for (let i = 1; i <= 30; i++) lens.advance(1050 + 16 * i);
    const expected = pixels < 0 ? start : start * Math.exp(-pixels * 0.0022);
    assert.ok(Math.abs(lens.snapshot().zoom - expected) < 1e-7,
      '滚动 ' + pixels + ' 时倍率从 ' + start + ' 跳到了 ' + lens.snapshot().zoom);
  }
});
