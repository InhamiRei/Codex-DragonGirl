import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { defaults, itemById, RISE } from '../../plugins/room/view/layout.js';
import { availableFaces, blocksMount, defaultMounts, mountIds, mountWorld, validMount } from '../../plugins/room/view/decoration/mounts.js';
import { projectWall } from '../../plugins/room/view/decoration/wall-view.js';
import { inspectHome } from '../../plugins/room/view/life/home-plan.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';

const layout = defaults();
test('原八组有效，留言板、镜墙和整排书柜不能挂双画，高柜也不能反向插进画框', () => {
  const mounts = defaultMounts();
  assert.equal(mountIds.length, 8);
  for (const id of mountIds) assert.ok(validMount(id, mounts[id], mounts, layout), id);
  const faces = level => availableFaces('diningArt', level, mounts, layout);
  assert.ok(!faces(1).has('bath-office:1'));
  assert.ok(!faces(2).has('gym-mirror:1'));
  assert.ok(!faces(3).has('library-back:1'));
  const moved = { wall: 'library-back', side: 1, u: 0, y: 1.8 };
  assert.ok(!validMount('diningArt', moved, mounts, layout));
  assert.ok(validMount('diningArt', moved, mounts, layout, { libraryA: 0, libraryB: 0 }));
  assert.ok(blocksMount(itemById.get('libraryA'), layout.libraryA, { ...mounts, diningArt: moved }));
});

test('高柜与挂钟留有缝隙仍能遮住视线，移高柜后的旧网格可以刷新挂件警告', () => {
  const mounts = defaultMounts(), room = { ...layout, libraryA: [-6.07, -5.16, 0] };
  mounts.guestClock = { wall: 'library-back', side: 1, u: -1.565, y: 1.72 };
  assert.ok(validMount('guestClock', mounts.guestClock, mounts, room));
  const blocked = inspectHome(room, {}, undefined, mounts);
  assert.ok(blocked.warnings.includes('guestClock'));
  assert.equal(blocked.find('guestClock'), null);
  mounts.guestClock = { wall: 'library-music', side: -1, u: 0.22, y: 1.72 };
  const moved = inspectHome(room, {}, blocked, mounts);
  assert.equal(moved.nav.grid(3), blocked.nav.grid(3));
  assert.ok(!moved.warnings.includes('guestClock'));
  assert.ok(moved.find('guestClock'));
});

test('墙面射线沿作者横轴换算，正反面高度一致，首抓允许取墙外红影', () => {
  for (const side of [1, -1]) {
    const pose = { wall: 'library-music', side, u: 0.36, y: 1.87 };
    const { x, y, z } = mountWorld(pose);
    const target = new T.Vector3(x, 2 * RISE + y, z);
    const position = target.clone().add(new T.Vector3(2 * side, 0.6, 0));
    const lens = { target, camera: { position }, cast: () => new T.Raycaster(position, target.clone().sub(position).normalize()) };
    const hit = projectWall(lens, 3, 0, 0, 'guestClock');
    assert.equal(hit.wall, pose.wall);
    assert.equal(hit.side, side);
    assert.ok(Math.abs(hit.u - pose.u) < 1e-8 && Math.abs(hit.y - y) < 1e-8);
    target.z -= 2.2;
    assert.ok(projectWall(lens, 3, 0, 0, 'guestClock', pose).u > 2.45);
  }
});

test('挂钟跨层改向后可从同侧观赏，收纳只在应用事务提交时释放，不重建地面网格', () => {
  const mounts = defaultMounts();
  mounts.guestClock = { wall: 'bed-dining', side: -1, u: 0, y: 1.71 };
  const plan = inspectHome(layout, {}, undefined, mounts);
  const sim = simulation(layout, null, { plan, now: new Date(2026, 5, 1, 22, 1).getTime(), seed: 15 });
  const p = sim.state.party[0], s = sim.find('guestClock');
  assert.equal(s.level, 1);
  assert.ok(s.access.z > s.center.z);
  assert.ok(sim.interact('guestClock'));
  for (let i = 0; i < 450 && p.mode !== 'use'; i++) sim.advance(sim.state.updated + 100, true);
  assert.equal(p.site, 'guestClock');
  assert.equal(p.mode, 'use');
  assert.ok(Math.cos(p.yaw - Math.atan2(s.center.x - p.x, s.center.z - p.z)) > 0.999);
  const next = inspectHome(layout, {}, plan, { ...mounts, guestClock: null });
  assert.equal(next.nav.grid(1), plan.nav.grid(1));
  assert.ok(!next.warnings.includes('guestClock'));
  const staged = sim.prepareHome(next);
  assert.equal(p.site, 'guestClock');
  assert.equal(staged.snapshot.party[0].site, null);
  staged.commit();
  assert.equal(p.site, null);
  assert.equal(sim.find('guestClock'), null);
  assert.equal(sim.interact('guestClock'), false);
});
