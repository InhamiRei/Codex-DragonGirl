import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, fits, itemById, pieces, RISE } from '../../plugins/room/view/layout.js';
import { createEditor } from '../../plugins/room/view/decoration/editor.js';
import { defaultMounts, mountById } from '../../plugins/room/view/decoration/mounts.js';
import { atlas } from '../../plugins/room/view/decoration/atlas.js';
import { editBoard } from '../../plugins/room/view/decoration/board.js';
import { placementGhost } from '../../plugins/room/view/decoration/ghost.js';
import { mechanism, movingFurniture } from '../../plugins/room/view/life/mechanisms.js';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { homeFloors, members, placedOn, placement, snapped } from '../../plugins/room/view/decoration/placement.js';

// 使用原始家具、边界和碰撞逻辑。只有画布与渲染替换成记录器，每米对应一百个像素。
function room(level = 1, custom = {}) {
  const layout = Object.freeze({ ...defaults(), ...custom });
  for (const pose of Object.values(layout)) Object.freeze(pose);
  const pointers = new Set(), frames = [], events = [];
  const view = { committed: layout, visible: { ...layout }, picks: 0, points: 0, positions: 0 };
  const canvas = {
    focus() {},
    setPointerCapture: (id) => pointers.add(id),
    hasPointerCapture: (id) => pointers.has(id),
    releasePointerCapture: (id) => pointers.delete(id),
  };
  const scene = {
    interrupt() {},
    pick() {
      view.picks++;
      return itemById.get(view.hit) ?? null;
    },
    point(x, y) {
      view.points++;
      return view.miss ? null : { x: x / 100, z: y / 100 };
    },
    position(piece, pose) {
      view.positions++;
      view.visible[piece.id] = pose;
    },
    editView(real) { view.real = real; },
    place(next, floors = homeFloors()) {
      view.floors = floors;
      view.committed = next;
      view.visible = { ...next };
    },
    highlight(piece, pose, valid, companion) {
      view.highlight = piece && { id: piece.id, pose, valid };
      view.companion = companion;
    },
    orbit: (x, y) => events.push(['orbit', x, y]),
    pan: (x, y) => events.push(['pan', x, y]),
    magnify: (factor) => events.push(['magnify', factor]),
  };
  const editor = createEditor({
    scene, canvas, layout, level, change: (s) => frames.push(s),
    notice: (key) => events.push(key), exit: () => events.push('exit'),
  });
  function key(key, options = {}) {
    const e = { key, ...options, preventDefault() { this.defaultPrevented = true; } };
    editor.keyboard(e);
    return !!e.defaultPrevented;
  }
  function point(type, x, y, button = 0, pointerId = 1) {
    const e = { type: 'pointer' + type, clientX: x, clientY: y, button, pointerId, preventDefault() {} };
    if (type === 'down') editor.down(e);
    else if (type === 'move') editor.move(e);
    else editor.up(e);
  }
  return { editor, layout, view, events, frames, pointers, key, point, scene };
}

test('图集索引逐一覆盖家具款式，新增或移除模型后必须同步生成', () => {
  assert.deepEqual([...atlas].sort(), [...new Set(pieces.map((p) => p.kind))].sort());
});

test('双画按墙面偏移跟手，拒绝旋转，越界红影可重抓，松手才提交吸附', () => {
  const { editor, scene, point, key, view } = room();
  const id = 'bedArt', start = defaultMounts()[id], picks = [];
  scene.grab = (x, y, preferred) => {
    picks.push(preferred);
    return { piece: mountById.get(id) };
  };
  scene.wallAt = (x, y) => ({ ...start, u: x / 1000, y: y / 1000 });
  scene.mount = (key, pose) => { assert.equal(key, id); view.wallPose = pose; };
  point('down', 181, 2135);
  point('move', 3011, 2120);
  assert.equal(view.wallPose.u, 2.711);
  assert.equal(view.highlight.pose.u, 2.7);
  point('up', 3011, 2120);
  assert.equal(editor.state().valid, false);
  key('r');
  point('move', 131, 2000);
  assert.equal(view.wallPose.u, 2.711);
  assert.deepEqual(editor.snapshot().mounts[id], start);
  editor.command('view');
  editor.command('view');
  point('down', 3011, 2120);
  point('move', 513, 2140);
  assert.deepEqual(picks, [undefined, [id]]);
  assert.equal(view.wallPose.u, 0.213);
  point('up', 513, 2140);
  const placed = { ...start, u: 0.2, y: 2.1 };
  assert.deepEqual(editor.snapshot().mounts[id], placed);
  key('ArrowUp');
  assert.deepEqual(editor.snapshot().mounts[id], { ...placed, y: 2.15 });
  editor.command('undo');
  assert.deepEqual(editor.snapshot().mounts[id], placed);
  editor.command('undo');
  assert.deepEqual(editor.snapshot().mounts[id], start);
  assert.equal(editor.state().canUndo, false);
});

test('选中挂件后指向或点空墙只查看，点空地取消，不写历史', () => {
  const { editor, point, scene } = room();
  const seen = [];
  scene.wallAt = (x) => x > 50 ? defaultMounts().diningArt : null;
  scene.hoverWall = (...xy) => seen.push(xy);
  editor.command('select', 'bedArt');
  const saved = editor.snapshot().mounts;
  point('move', 80, 65);
  editor.leaveCanvas();
  point('down', 75, 80);
  point('up', 75, 80);
  assert.deepEqual(seen, [[80, 65], [], [75, 80]]);
  assert.equal(editor.state().selected, 'bedArt');
  assert.equal(editor.state().moving, false);
  point('down', 10, 20);
  point('up', 10, 20);
  assert.equal(editor.state().selected, null);
  assert.equal(editor.state().canUndo, false);
  assert.equal(editor.snapshot().mounts, saved);
});

test('挂件收纳取出和跨楼层携带不预改归属，批量清空与重置各占一步', () => {
  const { editor, scene, point, layout } = room(2);
  const defaults = defaultMounts(), dest = defaults.guestArt;
  scene.mount = () => {};
  scene.wallAt = () => null;
  scene.wallHint = () => 'top';
  editor.command('select', 'guestArt');
  editor.command('store');
  editor.command('take', 'guestArt');
  assert.equal(editor.state().wallHint, 'top');
  point('down', 0, 0);
  point('up', 0, 0);
  assert.ok(editor.state().moving);
  editor.command('cancel');
  editor.floor(1);
  editor.command('select', 'bedArt');
  editor.floor(2, true);
  assert.equal(editor.state().selected, 'bedArt');
  assert.deepEqual(editor.snapshot().mounts.bedArt, defaults.bedArt);
  scene.wallHint = () => null;
  scene.wallAt = () => ({ ...dest, u: -0.3, y: 2.1 });
  point('down', 1, 1);
  point('up', 1, 1);
  const moved = { ...defaults, guestArt: null, bedArt: scene.wallAt() };
  assert.deepEqual(editor.snapshot().mounts, moved);
  assert.equal(editor.snapshot().layout, layout);
  assert.deepEqual(editor.snapshot().floors, homeFloors());
  editor.command('clear');
  assert.equal(editor.snapshot().mounts.bedArt, null);
  assert.equal(editor.snapshot().mounts.guestClock, null);
  assert.deepEqual(editor.snapshot().mounts.diningArt, defaults.diningArt);
  editor.command('reset');
  assert.deepEqual(editor.snapshot().mounts, defaults);
  editor.command('undo');
  assert.equal(editor.snapshot().mounts.bedArt, null);
  editor.command('undo');
  assert.deepEqual(editor.snapshot().mounts, moved);
  editor.command('undo');
  editor.command('undo');
  assert.deepEqual(editor.snapshot().mounts, defaults);
  editor.command('redo');
  editor.command('redo');
  assert.deepEqual(editor.snapshot().mounts, moved);
});

test('试摆只临时替换原面层、墙窗和门套，入场扫光结束停绘，换层和退出归还材质', () => {
  const oak = new T.MeshBasicMaterial(), trim = new T.MeshBasicMaterial();
  const board = editBoard({ oak });
  const mesh = (material) => new T.Mesh(new T.BoxGeometry(), material);
  const house = () => ({
    slab: new T.Group().add(mesh(oak), mesh(trim)),
    sections: [true, false].map((solid) => ({ solid, trim: mesh(trim), full: mesh(trim) })),
    door: { jamb: mesh(trim) },
  });
  function restored(h) {
    assert.equal(h.slab.children[0].material, oak);
    for (const part of h.sections) {
      assert.equal(part.full.material, trim);
      assert.equal(part.trim.material, trim);
    }
    assert.equal(h.door.jamb.material, trim);
  }
  const a = house(), b = house();
  board.show(a, true);
  const grid = a.slab.children[0].material;
  assert.equal(a.slab.children[1].material, trim);
  assert.ok(board.advance(0, 1.5));
  const wall = a.sections[0].full.material, initial = wall.opacity;
  assert.ok(wall.transparent && !wall.depthWrite);
  assert.notEqual(a.sections[1].full.material, wall);
  assert.equal(grid.uniforms.progress.value, 0);
  assert.equal(board.advance(performance.now() + 300, 1.6), false);
  assert.equal(grid.uniforms.progress.value, 1);
  assert.equal(grid.uniforms.aspect.value, 1.6);
  assert.ok(wall.opacity > 0 && wall.opacity < initial);
  board.show(b, false);
  restored(a);
  assert.equal(board.advance(performance.now(), 1.6), false);
  assert.equal(b.slab.children[0].material, grid);
  board.show(null);
  restored(b);
  assert.equal(board.advance(0, 1.5), false);
  board.dispose();
});

test('拖动保留抓取偏移，旋转合并为一步，重复坐标不反复拾取，退出复原', () => {
  const { editor, layout, view, frames, pointers, key, point } = room();
  assert.deepEqual(editor.state(), {
    level: 1, selected: null, moving: false, valid: true, canUndo: false, canRedo: false,
    snap: true, real: false, warning: false, floors: homeFloors(), mounts: defaultMounts(), wallHint: null,
  });
  view.hit = 'stool';
  point('down', 500, 218);
  assert.equal(editor.state().selected, 'stool');
  point('move', 443, 200);
  for (let i = 0; i < 20; i++) point('move', 443, 200);
  assert.equal(view.picks, 1);
  assert.equal(view.points, 2);
  assert.equal(view.positions, 1);
  assert.equal(frames.at(-1).moving, true);
  assert.ok(key('r'));
  key('r', { repeat: true });
  assert.deepEqual(view.visible.stool, [4.3, 2.1, 1]);
  assert.equal(view.committed, layout);
  point('up', 443, 200);
  assert.equal(pointers.size, 0);
  assert.deepEqual(view.committed.stool, [4.3, 2.1, 1]);
  assert.ok(key('z', { ctrlKey: true }));
  assert.deepEqual(view.visible, layout);
  assert.equal(editor.state().canUndo, false);
  assert.ok(key('y', { ctrlKey: true }));
  assert.deepEqual(view.visible.stool, [4.3, 2.1, 1]);
  editor.command('undo');
  assert.ok(key('ArrowRight'));
  assert.deepEqual(view.visible.stool, [4.92, 2.28, 0]);
  assert.equal(editor.state().canRedo, false);
  editor.command('move');
  point('move', 430, 210);
  editor.dispose();
  assert.equal(view.committed, layout);
  assert.equal(view.highlight, null);
  editor.command('rotate');
  editor.dispose();
  assert.deepEqual(view.visible, defaults());
});

test('透视斜视和俯视用实际表面高度抓取，吸附格内模型仍连续跟手，松手再对齐', () => {
  for (const [id, height, slope, zoom, snap] of [
    ['stool', 0.07, 0.43, 10, true], ['seatE', 0.92, 1.55, 15, false],
    ['desk', 0.73, 0.64, 5, true], ['guestCloset', 1.94, 0.55, 12, false],
    ['grand', 1.14, 1.47, 8, true],
  ]) {
    const { level, x, z, r } = itemById.get(id);
    const { scene, editor, view, layout, point } = room(level);
    const hit = new T.Vector3(x + 0.08, RISE * (level - 1) + height, z + 0.1);
    const camera = new T.PerspectiveCamera(32, 1.5, 0.01, 200);
    camera.position.copy(hit).add(new T.Vector3(0, Math.sin(slope), Math.cos(slope)).multiplyScalar(zoom));
    camera.lookAt(hit);
    camera.updateMatrixWorld();
    const ray = new T.Raycaster(), floor = new T.Plane(new T.Vector3(0, 1, 0));
    const screen = (x, z) => {
      const v = hit.clone().add(new T.Vector3(x, 0, z)).project(camera);
      return [(v.x + 1) * 600, (1 - v.y) * 400];
    };
    let grabs = 0;
    scene.grab = () => {
      grabs++;
      return { piece: itemById.get(id), point: hit };
    };
    scene.point = (x, y, worldY) => {
      assert.equal(worldY, hit.y);
      ray.setFromCamera({ x: x / 600 - 1, y: 1 - y / 400 }, camera);
      floor.constant = -worldY;
      return ray.ray.intersectPlane(floor, new T.Vector3());
    };
    if (!snap) editor.command('snap');
    point('down', ...screen(0, 0));
    for (const dx of [0.103, 0.109, 0.112]) {
      point('move', ...screen(dx, 0.013));
      const raw = [x + dx, z + 0.013, r];
      assert.ok(Math.abs(view.visible[id][0] - raw[0]) < 1e-8, id);
      assert.ok(Math.abs(view.visible[id][1] - raw[1]) < 1e-8, id);
      for (const other of members(id)) {
        assert.ok(Math.abs(view.visible[other][0] - layout[other][0] - dx) < 1e-8);
        assert.ok(Math.abs(view.visible[other][1] - layout[other][1] - 0.013) < 1e-8);
      }
      if (snap) assert.deepEqual(view.highlight.pose, snapped(layout, homeFloors(), level, id, ...raw));
      assert.equal(editor.snapshot().layout, layout);
    }
    assert.equal(grabs, 1);
    assert.equal(view.picks, 0);
    if (id === 'stool') {
      const target = view.highlight.pose;
      point('up', ...screen(0.112, 0.013));
      assert.deepEqual(view.committed.stool, target);
      assert.notDeepEqual(target, [4.982, 2.293, 0]);
    } else editor.cancel();
  }
});

test('无效拖放不弹回，从红影原位按实际命中点续拖，合法落位只记一步', () => {
  const { scene, editor, layout, point, view } = room();
  const calls = [];
  scene.grab = (x, y, ids) => {
    calls.push(ids);
    return { piece: itemById.get('seatE'), point: { x: x / 100, y: 0.86, z: y / 100 } };
  };
  point('down', 119, 183);
  point('move', 341, 133);
  point('up', 341, 133);
  assert.deepEqual(view.visible.seatE, [3.33, 1.25, 1]);
  assert.equal(editor.state().valid, false);
  assert.equal(editor.dragging, false);
  assert.ok(!editor.state().canUndo);
  editor.blur();
  point('move', 20, 114);
  assert.deepEqual(view.visible.seatE, [3.33, 1.25, 1]);
  point('down', 321, 115);
  point('move', 316, 115);
  assert.deepEqual(view.visible.seatE, [3.28, 1.25, 1]);
  point('up', 11, 97);
  assert.deepEqual(calls, [undefined, ['seatE']]);
  assert.deepEqual(view.committed.seatE, [0.2, 1.1, 1]);
  editor.command('undo');
  assert.deepEqual(view.visible, layout);
  assert.ok(!editor.state().canUndo);
});

test('错位组合校正后的红影可以微调并抓配件续拖', () => {
  const { scene, editor, layout, point, view, key } = room(3, { stoolGrand: [2.71, -1.77, 2] });
  editor.command('select', 'grand');
  editor.command('align');
  editor.floor(1, true);
  point('down', 0, 510);
  point('up', 0, 510);
  key('ArrowUp');
  assert.deepEqual(view.visible.grand, [0, 5.05, 0]);
  assert.deepEqual(view.visible.stoolGrand, [0.07, 6.77, 0]);
  scene.grab = (x, y, ids) => {
    assert.deepEqual(ids, ['grand', 'stoolGrand']);
    return { piece: itemById.get('stoolGrand'), point: { x: x / 100, y: 0.64, z: y / 100 } };
  };
  point('down', 7, 677);
  point('move', 7, 722);
  assert.deepEqual(view.visible.grand, [0, 5.5, 0]);
  point('up', 7, 722);
  assert.ok(editor.state().valid && !editor.state().moving);
  assert.equal(editor.snapshot().floors.stoolGrand, 1);
  editor.command('undo');
  assert.deepEqual(editor.snapshot().layout, layout);
  assert.ok(!editor.state().canUndo);
});

test('冲突组合停放后按 R 转向、方向键微调，直到合法才写入一步', () => {
  const { editor, layout, view, point, key } = room();
  editor.command('select', 'desk');
  editor.command('move');
  point('down', 380, -200);
  point('up', 380, -200);
  key('r');
  key('ArrowRight');
  assert.deepEqual(view.visible.desk, [3.85, -2, 1]);
  assert.deepEqual(view.visible.officeSeat, [5.03, -1.9, 3]);
  assert.equal(editor.state().valid, false);
  assert.equal(editor.snapshot().layout, layout);
  key('r');
  assert.equal(editor.state().moving, false);
  assert.deepEqual(view.committed.desk, [3.85, -2, 2]);
  assert.deepEqual(view.committed.officeSeat, [3.95, -3.18, 0]);
  editor.command('undo');
  assert.deepEqual(view.visible, layout);
  assert.ok(!editor.state().canUndo);
});

test('红影只改当前实例和分离机件，重复显示不重建，多材质与阴影原样归还', () => {
  const groups = new Map(), machines = movingFurniture(new T.Group());
  const ghost = placementGhost((id) => [groups.get(id), machines.root(id)]);
  const shared = new T.MeshBasicMaterial({ color: 0x362472 });
  const geometry = new T.BoxGeometry();
  const a = new T.Mesh(geometry, shared), b = new T.Mesh(geometry, shared);
  const pair = [shared, shared.clone()], part = new T.Mesh(geometry, pair);
  const halo = new T.Sprite(new T.SpriteMaterial());
  const owner = new T.Group().add(a, part, halo);
  groups.set('grand', owner);
  groups.set('stoolGrand', new T.Group().add(b));
  a.castShadow = true;
  a.renderOrder = 13;
  mechanism(owner, part, () => {});
  machines.collect(owner, itemById.get('grand'), []);
  assert.ok(machines.root('grand').getObjectById(part.id));
  const sprite = halo.material;
  ghost.show(['grand']);
  assert.equal(b.material, shared);
  const red = a.material;
  assert.ok(red.transparent && red.opacity > 0 && red.opacity < 1 && red.color.r > red.color.g);
  assert.ok(!a.castShadow && !halo.material.visible);
  assert.ok(part.material.every((m) => m === red));
  assert.ok(owner.userData.placementGhost);
  ghost.show(['grand', 'stoolGrand']);
  assert.equal(b.material, red);
  assert.equal(a.material, red);
  ghost.show([]);
  assert.equal(a.material, shared);
  assert.equal(part.material, pair);
  assert.equal(halo.material, sprite);
  assert.ok(!owner.userData.placementGhost && a.castShadow);
  assert.equal(a.renderOrder, 13);
  ghost.show(['grand']);
  ghost.dispose();
  assert.equal(a.material, shared);
  assert.equal(part.material, pair);
});

test('站点警告只影响当前选择的角标，拿起后改用实时占地校验，落位后重新诊断', () => {
  const { editor } = room();
  editor.command('select', 'stool');
  editor.diagnostics(['stool']);
  assert.ok(editor.state().warning);
  editor.command('move');
  assert.ok(!editor.state().warning && editor.state().valid);
  editor.command('cancel');
  assert.ok(editor.state().warning);
  editor.command('rotate');
  assert.ok(!editor.state().warning && editor.state().canUndo);
  editor.command('select', 'desk');
  editor.diagnostics(['officeSeat']);
  assert.ok(editor.state().warning);
});

test('旧档的错位琴凳可手动校正，预览不写回，取消和撤销保持原位置', () => {
  const old = [2.71, -1.77, 2];
  const { editor, layout, point, view } = room(3, { stoolGrand: old });
  assert.ok(fits(layout, itemById.get('stoolGrand'), old));
  editor.command('select', 'grand');
  editor.command('align');
  assert.ok(editor.state().moving && editor.state().valid);
  assert.deepEqual(editor.snapshot().layout.stoolGrand, old);
  assert.deepEqual(view.visible.stoolGrand, defaults().stoolGrand);
  editor.command('cancel');
  assert.deepEqual(view.visible.stoolGrand, old);
  editor.command('align');
  editor.floor(1, true);
  point('down', 0, 550);
  point('up', 0, 550);
  assert.deepEqual(editor.snapshot().layout.stoolGrand, [0.07, 7.22, 0]);
  assert.equal(editor.state().floors.stoolGrand, 1);
  editor.command('undo');
  assert.deepEqual(editor.snapshot().layout, layout);
  assert.equal(editor.state().floors.stoolGrand, 3);
});

test('固定组合按所选支点整体移动旋转，保留自定义间距与朝向，整个组合一次撤销', () => {
  for (const [id, other, anchor, expected, custom] of [
    ['desk', 'officeSeat', [3.1, -3.2, 1], [4.28, -3.1, 3]],
    ['studyChair', 'studyTable', [-4.1, -3.1, 1], [-3.09, -3.19, 3]],
    ['grand', 'stoolGrand', [2.5, -3.5, 1], [4.23, -3.63, 3], { stoolGrand: [2.57, -1.76, 2] }],
  ]) {
    const { editor, layout, view, point } = room(itemById.get(id).level, custom);
    editor.command('select', id);
    editor.command('move');
    editor.command('rotate');
    const x = anchor[0] * 100, y = anchor[1] * 100;
    point('move', x, y);
    assert.equal(editor.state().valid, true, id);
    assert.deepEqual(view.visible, { ...layout, [id]: anchor, [other]: expected });
    assert.equal(view.companion.piece.id, other);
    assert.deepEqual(view.companion.pose, expected);
    point('down', x, y);
    point('up', x, y);
    assert.equal(view.picks, 0);
    assert.deepEqual(view.committed, view.visible);
    editor.command('undo');
    assert.deepEqual(view.committed, layout);
    assert.equal(editor.state().canUndo, false);
    editor.command('redo');
    assert.deepEqual(view.committed[other], expected);
    assert.deepEqual(view.committed[id], anchor);
    editor.dispose();
  }
});

test('同伴撞墙整组停放，点击新位置整体落位，餐椅不带着餐桌移动', () => {
  const { editor, layout, events, view, point, key } = room();
  editor.command('select', 'desk');
  editor.command('move');
  assert.ok(fits(layout, itemById.get('desk'), [3.8, -2, 0]));
  point('move', 380, -200);
  assert.deepEqual(view.visible.officeSeat, [3.7, -0.82, 2]);
  assert.equal(editor.state().valid, false);
  assert.equal(view.highlight.valid, false);
  assert.equal(events.at(-1), 'blocked');
  point('down', 380, -200);
  point('up', 380, -200);
  assert.deepEqual(view.visible.officeSeat, [3.7, -0.82, 2]);
  assert.deepEqual(view.visible.desk, [3.8, -2, 0]);
  assert.equal(editor.snapshot().layout, layout);
  assert.equal(editor.state().canUndo, false);
  assert.equal(editor.state().moving, true);
  assert.equal(fits(layout, itemById.get('desk'), [3.6, -3.2, 0]), false);
  point('move', 360, -320);
  assert.deepEqual(view.visible.desk, [3.8, -2, 0]);
  point('down', 360, -320);
  point('up', 360, -320);
  assert.deepEqual(view.visible.officeSeat, [3.5, -2.02, 2]);
  editor.command('select', 'seatA');
  key('ArrowRight');
  assert.deepEqual(view.visible.seatA, [-4.98, 0.22, 0]);
  assert.deepEqual(view.visible.table, layout.table);
  editor.dispose();
});

test('全屋按时间顺序撤销，切层和失焦撤去拖动预览，捕获丢失和无法投影都不落位', () => {
  const { editor, layout, view, pointers, key, point } = room();
  editor.command('select', 'stool');
  key('ArrowRight');
  view.hit = 'stool';
  for (const type of ['pointercancel', 'lostpointercapture', 'blur', 'miss', 'floor']) {
    point('down', 492, 228);
    assert.equal(editor.dragging, true);
    point('move', 430, 210);
    if (type === 'blur') editor.blur();
    else if (type === 'floor') editor.floor(2);
    else if (type === 'miss') {
      view.miss = true;
      point('up', 440, 210);
      view.miss = false;
    } else editor.up({ type, pointerId: 1 });
    assert.equal(pointers.size, 0);
    assert.equal(editor.dragging, false);
    assert.equal(editor.state().moving, false);
    assert.deepEqual(view.visible.stool, [4.92, 2.28, 0]);
  }
  editor.command('select', 'stool');
  assert.equal(editor.state().selected, null);
  assert.equal(editor.state().canUndo, true);
  editor.command('select', 'barA');
  key('ArrowRight');
  assert.deepEqual(view.visible.barA, [6.22, 1.83, 2]);
  assert.deepEqual(view.visible.bar, layout.bar);
  editor.floor(1);
  editor.command('undo');
  assert.deepEqual(view.visible.stool, [4.92, 2.28, 0]);
  assert.deepEqual(view.visible.barA, layout.barA);
  editor.floor(2);
  editor.command('undo');
  assert.deepEqual(view.visible, layout);
  editor.dispose();
});

test('右拖平移不取消，右键单击与 Esc 分级取消，双指接管不会落位', () => {
  const { editor, layout, view, events, pointers, key, point } = room();
  view.hit = 'stool';
  point('down', 487, 228);
  point('up', 487, 228);
  assert.equal(editor.state().moving, false);
  editor.command('move');
  point('move', 430, 210);
  point('down', 430, 210, 2);
  point('up', 460, 225, 2);
  assert.deepEqual(events.at(-1), ['pan', 30, 15]);
  assert.equal(editor.state().moving, true);
  point('down', 460, 225, 2);
  point('up', 460, 225, 2);
  assert.equal(editor.state().moving, false);
  assert.equal(editor.state().selected, 'stool');
  assert.deepEqual(view.visible, layout);
  point('down', 487, 228);
  point('move', 430, 210);
  point('down', 530, 210, 0, 2);
  point('move', 580, 210, 0, 2);
  assert.deepEqual(events.at(-1), ['magnify', 1.5]);
  point('up', 430, 210);
  point('up', 580, 210, 0, 2);
  assert.equal(pointers.size, 0);
  assert.deepEqual(view.visible, layout);
  editor.command('move');
  assert.ok(key('Escape'));
  assert.equal(editor.state().selected, 'stool');
  assert.ok(key('Escape'));
  assert.equal(editor.state().selected, null);
  assert.ok(key('Escape'));
  assert.equal(events.pop(), 'exit');
  view.hit = null;
  point('down', 10, 30);
  point('up', 40, 55);
  assert.deepEqual(events.at(-1), ['orbit', 30, 25]);
  assert.ok(key('ArrowUp'));
  assert.deepEqual(events.at(-1), ['orbit', 0, -9]);
  for (const cmd of ['Home', '+', '-', 'w']) assert.equal(key(cmd), false);
  assert.equal(key('z', { ctrlKey: true, isComposing: true }), false);
  editor.dispose();
});

test('收纳组合后拿出，取消不出库，跨楼层落位、撤销与还原都不复制编号', () => {
  const { editor, view, point, layout } = room(3);
  const run = editor.command;
  run('select', 'stoolGrand');
  run('store');
  const stored = editor.state().floors;
  assert.equal(stored.grand, 0);
  assert.equal(stored.stoolGrand, 0);
  editor.floor(1);
  run('take', 'grand');
  run('cancel');
  assert.equal(editor.state().selected, null);
  assert.deepEqual(view.floors, stored);
  run('take', 'grand');
  // 5.1 米会压住露台门前的固定区，错误落点不能把组合取出一半。
  point('down', 0, 510);
  point('up', 0, 510);
  assert.deepEqual(view.floors, stored);
  assert.deepEqual(view.visible.stoolGrand, [0.07, 6.82, 0]);
  assert.equal(editor.state().selected, 'grand');
  assert.equal(editor.state().valid, false);
  run('cancel');
  assert.equal(editor.state().selected, null);
  assert.deepEqual(view.floors, stored);
  run('take', 'grand');
  point('down', 0, 550);
  point('up', 0, 550);
  assert.equal(view.floors.grand, 1);
  assert.equal(view.floors.stoolGrand, 1);
  assert.deepEqual(view.visible.stoolGrand, [0.07, 7.22, 0]);
  assert.equal(view.companion.piece.level, 1);
  const all = [1, 2, 3].flatMap((l) => placedOn(view.floors, l));
  assert.equal(new Set(all.map((p) => p.id)).size, 92);
  assert.equal(all.length, 92);
  run('undo');
  assert.deepEqual(view.floors, stored);
  run('undo');
  assert.deepEqual(view.floors, homeFloors());
  run('redo');
  run('redo');
  assert.equal(view.floors.stoolGrand, 1);
  editor.dispose();
  assert.deepEqual(view.visible, layout);
  assert.deepEqual(view.floors, homeFloors());
});

test('顶栏跨层带整组家具，取消、无效落点、切换预览和定位不改变归属', () => {
  const { editor, view, layout, point, key } = room(3);
  for (const id of ['stoolGrand', 'grand']) {
    editor.command('select', id);
    editor.floor(3, true);
    assert.equal(editor.state().moving, false);
    editor.floor(2, true);
    assert.equal(editor.state().moving, true);
    assert.equal(view.companion.piece.level, 2);
    editor.floor(1, true);
    assert.equal(view.companion.piece.level, 1);
    assert.deepEqual(editor.state().floors, homeFloors());
    if (id === 'stoolGrand') key('Escape');
    else {
      point('down', 0, 510);
      point('up', 0, 510);
      assert.equal(editor.state().selected, 'grand');
      assert.equal(editor.state().valid, false);
      assert.equal(view.companion.piece.level, 1);
      assert.deepEqual(view.visible.grand, [0, 5.1, 0]);
      assert.deepEqual(editor.snapshot().floors, homeFloors());
      editor.command('view');
      assert.deepEqual(view.visible, layout);
      editor.command('view');
      assert.deepEqual(view.visible.grand, [0, 5.1, 0]);
      point('down', 18, 510, 2);
      point('up', 18, 510, 2);
    }
    assert.equal(editor.state().selected, null);
    assert.deepEqual(view.visible, layout);
    assert.deepEqual(view.floors, homeFloors());
    assert.equal(editor.state().canUndo, false);
    editor.floor(3, true);
  }
  editor.command('select', 'grand');
  editor.floor(1, false);
  assert.equal(editor.state().selected, null);
  editor.command('select', 'seatE');
  editor.command('view');
  editor.floor(2, true);
  assert.equal(editor.state().moving, false);
  assert.deepEqual(editor.state().floors, homeFloors());
  editor.dispose();
});

test('跨层搬动不需要先收纳，切层取消、已收纳不阻挡、目标层碰撞与整层清空可撤销', () => {
  const { editor, view, point, layout } = room(2);
  const run = editor.command;
  run('select', 'stoolA');
  run('move');
  editor.floor(1);
  assert.equal(editor.state().moving, true);
  run('cancel');
  assert.equal(view.floors.stoolA, 2);
  assert.equal(placement(layout, view.floors, 1, 'stoolA', layout.stool).valid, false);
  run('select', 'stool');
  run('store');
  assert.ok(placement(layout, view.floors, 1, 'stoolA', layout.stool).valid);
  editor.floor(2);
  run('select', 'stoolA');
  editor.floor(1, true);
  point('down', 490, 230);
  point('up', 490, 230);
  assert.equal(view.floors.stoolA, 1);
  assert.equal(view.floors.stool, 0);
  run('clear');
  assert.equal(placedOn(view.floors, 1).length, 0);
  assert.equal(placedOn(view.floors, 2).length, 23);
  run('reset');
  assert.deepEqual(view.floors, homeFloors());
  assert.deepEqual(view.visible, layout);
  run('undo');
  assert.equal(placedOn(view.floors, 1).length, 0);
  run('undo');
  assert.equal(view.floors.stoolA, 1);
  run('undo');
  assert.equal(view.floors.stoolA, 2);
  assert.equal(view.floors.stool, 0);
});

test('网格吸附、靠墙和椅边对齐可关闭，预览不改变试摆历史', () => {
  const { editor, view, point, layout, key } = room();
  const floors = homeFloors();
  assert.deepEqual(snapped(layout, floors, 1, 'seatE', 0.22, 1.06, 1), [0.2, 1.1, 1]);
  assert.deepEqual(snapped(layout, floors, 1, 'seatE', 0.22, 7.08, 1), [0.2, 7.07, 1]);
  assert.deepEqual(snapped(layout, floors, 1, 'seatE', 4.01, 2.25, 1), [3.995, 2.3, 1]);
  editor.command('snap');
  editor.command('select', 'seatE');
  editor.command('move');
  point('down', 22, 106);
  point('up', 22, 106);
  assert.deepEqual(view.visible.seatE, [0.22, 1.06, 1]);
  editor.command('view');
  editor.command('store');
  key('r');
  assert.equal(view.real, true);
  assert.equal(view.floors.seatE, 1);
  assert.deepEqual(view.visible.seatE, [0.22, 1.06, 1]);
  key('Escape');
  assert.equal(view.real, false);
  editor.command('undo');
  assert.deepEqual(view.visible, layout);
});

test('逐件收起并放回 92 件家具，关闭吸附时保留原坐标、间距和朝向', () => {
  for (const { id, level, x, z } of pieces) {
    const { editor, point, view, layout } = room(level);
    editor.command('snap');
    editor.command('select', id);
    editor.command('store');
    assert.deepEqual(pieces.filter((p) => !view.floors[p.id]).map((p) => p.id).sort(),
      [...members(id)].sort(), id);
    editor.command('take', id);
    point('down', x * 100, z * 100);
    point('up', x * 100, z * 100);
    assert.deepEqual(view.floors, homeFloors(), id);
    assert.deepEqual(view.visible, layout, id);
    editor.dispose();
  }
});
