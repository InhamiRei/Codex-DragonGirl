import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, entrance, pieces, readLayout, STORE_VERSION } from '../../plugins/room/view/layout.js';
import { placement } from '../../plugins/room/view/decoration/placement.js';
import { inspectHome } from '../../plugins/room/view/life/home-plan.js';
import { hero, neighbors } from '../../plugins/room/view/life/roster.js';
import { point, distance } from '../../plugins/room/view/life/routes.js';
import { person } from '../../plugins/room/view/life/movement.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';

const base = inspectHome(defaults());
const stored = Object.fromEntries(pieces.map(({ id }) => [id, 0]));
const empty = inspectHome(defaults(), stored);
const now = new Date(2026, 5, 1, 22, 1).getTime();
function room(plan = base) {
  const sim = simulation(plan.layout, null, { now, seed: 37, excursions, plan });
  sim.state.outing = sim.state.nextVisit = 1e6;
  return sim;
}
function until(sim, condition) {
  for (let i = 0; i < 1400 && !condition(); i++) sim.advance(sim.state.updated + 50, true);
  assert.ok(condition(), JSON.stringify(sim.state.party.map((p) => [p.mode, p.site, p.job, p.x, p.z, p.level])));
}

test('收纳清除实体和铺面，重新放到三楼只重建变动层，正式指令走完两跑楼梯', () => {
  assert.deepEqual(base.errors, []);
  assert.deepEqual(base.warnings, []);
  const draft = defaults(), floors = { sofa: 0, carpet: 0 };
  const hidden = inspectHome(draft, floors, base);
  const center = point(...draft.sofa.slice(0, 2));
  assert.equal(hidden.find('sofa'), null);
  assert.ok(!hidden.warnings.includes('sofa'));
  assert.ok(!base.nav.grid(1).valid(center) && hidden.nav.grid(1).valid(center));
  assert.equal(base.nav.grid(1).height(center.x, center.z), 0.033);
  assert.equal(hidden.nav.grid(1).height(center.x, center.z), 0.005);
  assert.equal(hidden.nav.grid(2), base.nav.grid(2));
  assert.equal(hidden.nav.grid(3), base.nav.grid(3));

  const sim = room(empty);
  const { state, home, town, nav, find } = sim;
  const next = inspectHome({ ...draft, sofa: [0, 1, 0] }, { ...stored, sofa: 3 }, empty);
  assert.deepEqual(next.errors, []);
  assert.equal(next.nav.grid(1), empty.nav.grid(1));
  assert.notEqual(next.nav.grid(3), empty.nav.grid(3));
  assert.ok(!sim.interact('sofa'));
  sim.prepareHome(next).commit();
  assert.equal(sim.state, state);
  assert.equal(sim.town, town);
  assert.equal(home, sim.home);
  assert.equal(find('sofa').level, 3);
  assert.equal(nav.grid(3), next.nav.grid(3));
  assert.ok(home.command('sofa'));
  const p = state.party[0];
  assert.deepEqual([...new Set(p.route.map((v) => v.stair).filter(Boolean))], [1, 2]);
  until(sim, () => p.mode === 'use' && p.site === 'sofa');
  const saved = sim.snapshot();
  const again = simulation(next.layout, saved, { now: saved.updated, floors: next.floors });
  assert.equal(again.state.party[0].level, 3);
  assert.equal(again.state.party[0].site, 'sofa');
});

test('仅互动失效可应用，住宅出口或楼梯与室内隔断则禁止应用', () => {
  const lone = inspectHome(defaults(), { ...stored, table: 1 }, empty);
  assert.ok(lone.warnings.includes('table'));
  assert.deepEqual(lone.errors, []);
  const sim = room(empty);
  sim.prepareHome(lone).commit();
  assert.equal(sim.interact('table'), false);
  // 在客厅和楼梯之间竖放沙发和脚凳，以及在二层折返平台以西封住通道。
  const shut = inspectHome({ ...defaults(), sofa: [5.94, 0.85, 1], stool: [5.94, 2.95, 0] },
    { ...stored, sofa: 1, stool: 1 }, empty);
  const trap = inspectHome({ ...defaults(), sofa: [5.775, -2.8, 1] }, { ...stored, sofa: 2 }, empty);
  for (const plan of [lone, trap]) {
    const id = plan === lone ? 'table' : 'sofa';
    assert.ok(placement(plan.layout, plan.floors, plan.floors[id], id, plan.layout[id]).valid);
    assert.deepEqual(readLayout({ version: STORE_VERSION, layout: plan.layout, floors: plan.floors }), plan.layout);
  }
  assert.ok(shut.errors.includes('entrance'));
  assert.ok(trap.errors.includes('stairs'));
  for (const plan of [shut, trap]) assert.throws(() => sim.prepareHome(plan));
  assert.equal(sim.nav.grid(1), lone.nav.grid(1));
});

test('应用前独立准备快照，撤销不打断喝茶，移走茶几只解除受影响占用和排队', () => {
  const sim = room(), { state } = sim, lead = state.party[0];
  assert.ok(sim.interact('tea'));
  until(sim, () => lead.mode === 'use');
  assert.equal(lead.site, 'tea');
  const guest = person(neighbors[0], sim.find('bed').access);
  const waiting = person(neighbors[1], sim.find('deckTea').access);
  Object.assign(waiting, { mode: 'queue', job: { kind: 'activity', site: 'tea' } });
  state.party.push(guest, waiting);
  state.visit = { stage: 'stay', time: 2, duration: 88, after: { kind: 'activity', site: 'tea' } };
  const original = sim.snapshot(), job = lead.job, guestRoute = guest.route;
  const remove = inspectHome(defaults(), { tea: 0 }, base);
  const failed = sim.prepareHome(remove);
  assert.equal(failed.snapshot.party[0].site, null);
  failed.snapshot.drinks.tea = -1;
  failed.snapshot.party[1].x = 999;
  assert.deepEqual(sim.snapshot(), original);
  assert.ok(sim.find('tea'));
  sim.prepareHome(inspectHome(defaults(), {}, remove)).commit();
  assert.deepEqual(sim.snapshot(), original);
  assert.equal(lead.job, job);
  const pending = sim.prepareHome(remove);
  pending.commit();
  assert.deepEqual(sim.snapshot(), pending.snapshot);
  assert.equal(lead.mode, 'idle');
  assert.ok(!lead.job && !lead.pose && !lead.site && !('pour' in lead));
  assert.equal(waiting.mode, 'idle');
  assert.equal(state.visit.after, null);
  assert.equal(guest.route, guestRoute);
  assert.deepEqual(guest, original.party[1]);
  for (const key of ['clock', 'updated', 'seed', 'laundry', 'drinks']) assert.deepEqual(state[key], original[key]);
});

test('楼梯上的旧目标失效，保留当前踏步和平台，下一跑不会继续', () => {
  const sim = room(), p = sim.state.party[0];
  assert.ok(sim.interact('grand'));
  until(sim, () => p.step?.flight === 1 && p.step.index >= 3);
  const leg = p.leg, step = p.step;
  const plan = inspectHome(defaults(), { grand: 0, stoolGrand: 0 }, base);
  const original = sim.snapshot();
  const pending = sim.prepareHome(plan);
  assert.deepEqual(sim.snapshot(), original);
  pending.commit();
  assert.equal(p.leg, leg);
  assert.equal(p.step, step);
  assert.ok(!p.job.site && !p.route.some((q) => q.stair === 2));
  until(sim, () => p.mode === 'idle');
  assert.equal(p.level, 2);
  assert.ok(sim.nav.grid(2).valid(p));
});

test('离家途中新增障碍只绕行，街上取消失效的回家预约，不触碰城市行程', () => {
  const sim = room(empty), { state } = sim, p = state.party[0];
  assert.ok(sim.home.leave(true, true));
  until(sim, () => p.job?.kind === 'leave' && p.leg);
  const plan = inspectHome({ ...defaults(), sofa: [3, 1, 1] }, { ...stored, sofa: 1 }, empty);
  const job = p.job, leaving = state.leaving;
  const oldPath = [p.leg.target, ...p.route];
  sim.prepareHome(plan).commit();
  assert.equal(p.job, job);
  assert.equal(state.leaving, leaving);
  assert.notDeepEqual(p.route, oldPath);
  const grid = sim.nav.grid(1);
  assert.ok(p.route.every((q, i) => grid.clear(p.route[i - 1] ?? p, q)));
  until(sim, () => state.place === 'map');
  state.onReturn = 'sofa';
  const before = sim.snapshot();
  sim.prepareHome(empty).commit();
  assert.deepEqual(sim.snapshot(), { ...before, onReturn: null });
});

test('电梯返家途中保留入户固定段，只修复门内被占用的目的地', () => {
  const sim = room(empty);
  sim.home.returnHome([hero, neighbors[0]]);
  const lead = sim.state.party[0], gate = point(...entrance.landing);
  const end = lead.route.at(-1);
  const prefix = lead.route.slice(0, lead.route.findIndex((v) => distance(v, gate) < 0.001) + 1);
  const plan = inspectHome({ ...defaults(), stool: [end.x, end.z, 0] }, { ...stored, stool: 1 }, empty);
  sim.prepareHome(plan).commit();
  assert.ok(prefix.length > 1);
  assert.deepEqual(lead.route.slice(0, prefix.length), prefix);
  assert.ok(!sim.nav.grid(1).valid(end));
  assert.ok(sim.nav.grid(1).valid(lead.route.at(-1)));
  until(sim, () => !sim.state.homecoming);
  assert.equal(sim.state.party.length, 2);
});

test('访客起身告别时收起座椅，保留告别队列和主人正在使用的座位', () => {
  const sim = room(), { home, state } = sim;
  assert.ok(home.visit([neighbors[0]]));
  until(sim, () => state.party.every((p) => p.mode === 'use'));
  const [lead, guest] = state.party;
  assert.ok(home.leave(false));
  until(sim, () => guest.next?.kind === 'leave');
  const old = structuredClone(lead), job = lead.job, leaving = state.leaving;
  const remove = inspectHome(defaults(), { [guest.site]: 0 }, base);
  sim.prepareHome(remove).commit();
  assert.deepEqual(lead, old);
  assert.equal(lead.job, job);
  assert.equal(guest.site, null);
  assert.equal(guest.job.kind, 'leave');
  assert.equal(state.leaving, leaving);
  until(sim, () => state.party.length === 1);
  assert.equal(state.party[0], lead);
});

test('初次预检能复用正式导航，占住出生点时同层就近避让且重开不漂移', () => {
  const sim = simulation(defaults(), null, { now, floors: stored });
  const at = sim.state.party[0];
  const plan = inspectHome({ ...defaults(), stool: [at.x, at.z, 0] }, { ...stored, stool: 1 }, sim.homePlan);
  const old = point(at.x, at.z);
  assert.equal(plan.nav.grid(2), sim.nav.grid(2));
  assert.equal(plan.nav.grid(3), sim.nav.grid(3));
  assert.ok(!plan.nav.grid(1).valid(old));
  const fresh = simulation(plan.layout, null, { now, floors: plan.floors });
  sim.prepareHome(plan).commit();
  assert.equal(at.level, 1);
  assert.ok(plan.nav.grid(1).valid(at) && distance(at, old) < 1);
  assert.equal(distance(at, fresh.state.party[0]), 0);
  const save = sim.snapshot();
  assert.deepEqual(simulation(plan.layout, save, { now, floors: plan.floors }).snapshot(), save);
});
