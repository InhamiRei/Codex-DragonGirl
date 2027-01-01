import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaults, furniturePairs, pieces } from '../../plugins/room/view/layout.js';
import { createEditor } from '../../plugins/room/view/decoration/editor.js';
import { homeFloors, placement } from '../../plugins/room/view/decoration/placement.js';
import { homeNavigator } from '../../plugins/room/view/life/home.js';
import { inspectHome } from '../../plugins/room/view/life/home-plan.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';
import { stations } from '../../plugins/room/view/life/stations.js';
import { meetingPlace } from '../../plugins/room/view/life/gathering.js';
import { choreStation } from '../../plugins/room/view/life/routines.js';
import { neighbors } from '../../plugins/room/view/life/roster.js';
import { person } from '../../plugins/room/view/life/movement.js';

const empty = () => Object.fromEntries(pieces.map(({ id }) => [id, 0]));
const sites = (layout, floors) => stations(layout, homeNavigator(layout, floors), floors);
function room(layout, floors) {
  const now = new Date(2026, 5, 1, 22, 1).getTime();
  const m = simulation(layout, null, { floors, now, seed: 43, excursions });
  m.state.outing = m.state.nextVisit = 1e6;
  return m;
}
function until(m, condition) {
  for (let i = 0; i < 600 && !condition(); i++) m.advance(m.state.updated + 200, true);
  assert.ok(condition(), JSON.stringify(m.state.party.map((p) => [p.level, p.site, p.mode, p.job?.site])));
}

test('原版 92 件全部可用，按真实楼层入座，三组桌椅各自共用一个位置', () => {
  const floors = homeFloors(), layout = defaults(), plan = inspectHome(layout, floors);
  assert.deepEqual(plan.warnings, []);
  assert.equal(pieces.length, 92);
  for (const { id, level } of pieces) {
    const s = plan.find(id);
    assert.equal(s.level, level, id);
    assert.equal(s.goal.level, level, id);
    assert.ok(plan.nav.grid(level).valid(s.access), id);
  }
  for (const [name, seat] of furniturePairs) {
    assert.equal(plan.find(name).slot, seat);
    assert.deepEqual(plan.find(name).goal, plan.find(seat).goal);
  }
  for (const id of ['seatA', 'seatB', 'seatC', 'seatD']) assert.equal(plan.find(id).match, 'table');
  assert.equal(plan.find('bar').action, 'mix');
  assert.equal(plan.find('barA').action, 'barDrink');
  assert.equal(plan.find('ladder').match, 'libraryA');
});

test('餐桌、吧台按空位派遣，人在座时切换调饮与品饮不换座', () => {
  for (const [id, first, next] of [['table', 'seatB', 'seatD'], ['bar', 'barA', 'barB']]) {
    const m = room(defaults(), homeFloors()), p = m.state.party[0];
    const guest = person(neighbors[0], m.find(first).access);
    guest.job = { kind: 'activity', site: first };
    m.state.party.push(guest);
    assert.ok(m.interact(id));
    assert.equal(p.job.site, next);
    m.state.party.pop();
    until(m, () => p.mode === 'use');
    assert.equal(p.site, next);
    assert.equal(m.find(p.site, p.job).action, id === 'bar' ? 'mix' : 'dine');
    if (id === 'bar') {
      assert.ok(m.interact(next));
      assert.equal(m.find(p.site, p.job).action, 'barDrink');
      assert.ok(m.interact('bar'));
      assert.equal(m.find(p.site, p.job).action, 'mix');
      assert.equal(p.site, next);
      assert.equal(p.mode, 'use');
    }
  }
});

test('座椅跨层、反向、过远或隔墙时只休息，桌台无配套则不派人', () => {
  const floors = { ...empty(), seatB: 2, table: 1, seatA: 1, seatD: 1, barA: 2, bar: 2 };
  const layout = { ...defaults(), seatA: [-5.03, 0.22, 2], seatD: [-3.71, 2.92, 2], barA: [6.17, 1.83, 0] };
  const find = sites(layout, floors);
  for (const id of ['seatB', 'seatA', 'seatD', 'barA']) assert.equal(find(id)?.action, 'sit', id);
  assert.equal(find('table'), null);
  assert.equal(find('bar'), null);
  assert.equal(meetingPlace({ meeting: 0 }, 0, find), undefined);
  // 客厅和露台之间的玻璃位于 z=3.65。看似紧贴桌边，实则不能越过玻璃用餐。
  const split = sites({ ...defaults(), seatA: [-4, 4.04, 2], table: [-4, 2.99, 0] },
    { ...empty(), seatA: 1, table: 1 });
  assert.equal(split('seatA').action, 'sit');
  assert.equal(split('table'), null);
});

test('朝墙书柜、脱离书架的梯子、完全遮盖的垫子和散开的琴凳不再隔空互动', () => {
  const floors = { ...empty(), shelf: 1, ladder: 3, bed: 1, guestBed: 1, porchRug: 1, grand: 3, stoolGrand: 3 };
  const layout = {
    ...defaults(), shelf: [6.07, -2.87, 1], stoolGrand: [3.4, -1.77, 0],
    porchRug: [-4.26, 1.35, 0], bed: [-5.43, 1.35, 0], guestBed: [-3.09, 1.35, 0],
  };
  const find = sites(layout, floors);
  for (const id of ['shelf', 'ladder', 'porchRug', 'grand', 'stoolGrand']) assert.equal(find(id), null, id);
  assert.equal(find('bed').action, 'sleep');
  assert.equal(sites(layout, { ...floors, guestBed: 0 })('porchRug').action, 'stretch');
});

test('真实编辑撤销与重做同时改变两件占用，旋转后从新琴凳面向琴键', () => {
  const layout = defaults(), floors = { ...empty(), grand: 3, stoolGrand: 3 };
  const scene = { place() {}, highlight() {}, position() {} };
  const editor = createEditor({ scene, canvas: {}, layout, floors, level: 3, change() {}, notice() {} });
  const current = () => {
    const draft = editor.snapshot();
    return sites(draft.layout, draft.floors);
  };
  editor.command('select', 'grand');
  editor.command('rotate');
  const rotated = current()('grand');
  assert.equal(rotated.action, 'play');
  assert.equal(rotated.yaw, 1.5 * Math.PI);
  assert.ok(rotated.goal.x > layout.grand[0]);
  editor.command('undo');
  assert.equal(current()('grand').yaw, Math.PI);
  editor.command('redo');
  assert.deepEqual(current()('stoolGrand').goal, rotated.goal);
  editor.command('store');
  assert.equal(current()('grand'), null);
  editor.command('undo');
  assert.deepEqual(current()('grand').goal, rotated.goal);
  const move = placement(layout, empty(), 1, 'grand', [2.5, 1.1, 1]);
  assert.ok(move.valid);
  const m = room({ ...layout, ...move.changes }, { ...empty(), grand: 1, stoolGrand: 1 });
  assert.ok(m.interact('grand'));
  until(m, () => m.state.party[0].mode === 'use');
  assert.equal(m.state.party[0].level, 1);
  assert.ok(Math.sin(m.state.party[0].yaw) < -0.99);
});

test('收空后居民正常行动，叠好的衣物等衣柜摆回再入柜，杯量不丢', () => {
  const m = room(defaults(), empty()), s = m.state;
  for (const { id } of pieces) assert.equal(m.interact(id), false, id);
  s.laundry = { stage: 'folded', wear: 0, until: 0 };
  s.drinks.tea = 0.35;
  assert.equal(choreStation(s, m.find), null);
  until(m, () => s.party[0].mode === 'use');
  assert.equal(s.laundry.stage, 'folded');
  assert.ok(!s.party[0].carry);
  m.prepareHome(inspectHome(defaults(), { ...empty(), wardrobe: 1, tea: 1 })).commit();
  assert.equal(choreStation(s, m.find), 'wardrobe');
  assert.equal(s.drinks.tea, 0.35);
  until(m, () => s.laundry.stage === 'clean');
  assert.equal(s.party[0].site, 'wardrobe');
  assert.equal(choreStation(s, m.find), null);
});

test('长凳挡住固定晾衣点后暂缓提篮，腾出操作面再由主人晾晒', () => {
  const layout = { ...defaults(), bench: [-0.734, 7.07, 0] };
  const m = room(layout, { ...empty(), bench: 1 });
  m.state.laundry = { stage: 'basket', wear: 0, until: 0 };
  assert.equal(m.interact('clothesline'), false);
  assert.equal(choreStation(m.state, m.find), null);
  m.advance(m.state.updated + 4500);
  assert.equal(m.state.laundry.stage, 'basket');
  assert.ok(!m.state.party[0].carry);
  m.prepareHome(inspectHome(layout, empty())).commit();
  assert.equal(choreStation(m.state, m.find), 'clothesline');
  until(m, () => m.state.laundry.stage === 'drying');
  assert.equal(m.state.party[0].site, 'clothesline');
});

test('全屋收空仍能迎来三位邻居、分别活动、道别并继续生活', () => {
  const m = room(defaults(), empty()), s = m.state;
  const used = new Set(), stored = new Set(pieces.map(({ id }) => id));
  assert.ok(m.home.visit(neighbors.slice(0, 3)));
  until(m, () => s.visit?.stage === 'stay');
  assert.equal(s.party.length, 4);
  for (let i = 0; i < 420 && s.party.length > 1; i++) {
    m.advance(s.updated + 1000);
    for (const p of s.party) {
      assert.ok(!stored.has(p.site) && !stored.has(p.job?.site));
      if (p.mode === 'use') used.add(p.id);
    }
  }
  assert.equal(used.size, 4);
  assert.equal(s.party.length, 1);
  until(m, () => s.party[0].mode === 'use');
  assert.ok(m.find(s.party[0].site));
});
