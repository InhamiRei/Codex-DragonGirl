import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { defaults } from '../../plugins/room/view/layout.js';
import { hero, neighbors, roster, modelFor } from '../../plugins/room/view/life/roster.js';
import { person, clipClock, walk } from '../../plugins/room/view/life/movement.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';
import { characterRig } from '../../plugins/room/view/life/rig.js';
import { poseActor } from '../../plugins/room/view/life/poses.js';
import { createController, interactionContext } from '../../plugins/room/view/interaction/controller.js';
import { createEmotionState } from '../../plugins/room/view/interaction/emotion-state.js';
import { cityWalking } from '../../plugins/room/view/life/town.js';
import { point } from '../../plugins/room/view/life/routes.js';
import { createInteractionSound } from '../../plugins/room/view/interaction/sound.js';

const layout = defaults();
const epoch = new Date(2026, 5, 1, 22, 1).getTime();

// 用固定的初始布局与时钟创建独立模拟。
function room() {
  const control = createController();
  let now = 0;
  const sim = simulation(layout, null, {
    now: epoch, seed: 17, excursions, shouldHold: control.shouldHold, monotonic: () => now,
  });
  const { state, shifts } = sim;
  state.outing = state.nextVisit = 1e6;
  // 根据当前活动重建角色的互动限制。
  function context(p = state.party[0]) {
    const place = state.place;
    const site = place === 'home' ? sim.find(p.site) : sim.town.site(p);
    return interactionContext({ id: p.id, state, shifts, p, site, place, generation: 1 });
  }
  // 同步推进生活模拟和互动控制器的时间。
  function advance(ms, live = true) {
    now += ms;
    if (control.activeId) control.tick(now, context(state.party.find((p) => p.id === control.activeId) ??
      state.walkers?.find((p) => p.id === control.activeId)));
    sim.advance(epoch + now, live);
  }
  // 逐步推进模拟，确认目标条件在限定时间内出现。
  function until(done) {
    for (let i = 0; i < 900 && !done(); i++) advance(200);
    assert.ok(done());
  }
  // 模拟同一角色的点击次数和输入时间。
  function tap(p = state.party[0], kind = 'tap', count = 1) {
    return control.accept({ id: p.id, kind, count, part: 'whole', at: now }, context(p));
  }
  return { sim, state, control, context, advance, until, tap, time: () => now };
}

test('主卧访客收手后从家具实际站位转身，回应结束后继续原动作', async () => {
  const id = 'grok-girl', lib = await modelFor(id);
  const rig = characterRig(lib.createActor(T, { detail: 0.445, height: 1.25 }));
  try {
    for (const key of ['lampL', 'curtain111', 'bedArt']) {
      const { state, sim, context, control, advance, until, time } = room();
      const site = sim.find(key), job = { kind: 'activity', site: key };
      const p = person(id, site.access, site.yaw);
      Object.assign(p, { mode: 'enter', site: key, phase: 0.9, job });
      state.party[0].until = 60;
      state.party.push(p);
      state.visit = { stage: 'stay', time: 0, duration: 60 };
      until(() => p.mode === 'use' && p.time >= 0.16);
      if (key !== 'bedArt') assert.equal(context(p).canPause, false, key + ' 手还在操作');
      until(() => p.mode === 'use' && p.site === key && p.time >= 1.9);
      const { x, z } = site.goal, yaw = p.yaw + 2.79;
      const camera = { position: { x: x + 3 * Math.sin(yaw), y: 2, z: z + 3 * Math.cos(yaw) } };
      const ctx = () => ({ ...context(p), camera });
      const draw = () => poseActor(rig, p, site, state.clock, 1, control.sample(id, time(), ctx()));
      const before = p.time, light = state.lights[key], initialYaw = p.yaw;
      control.accept({ id, kind: 'tap', part: 'head', at: time() }, ctx());
      advance(1200);
      draw();
      assert.equal(p.time, before, key);
      assert.ok(Math.abs(rig.root.rotation.y - yaw) < 1e-6, key);
      assert.ok(Math.hypot(rig.root.position.x - x, rig.root.position.z - z) < 1e-6, key);
      advance(1500);
      advance(1500);
      draw();
      assert.equal(rig.root.rotation.y, initialYaw);
      assert.equal(p.job, job);
      assert.ok(p.time > before && p.time < before + 0.25);
      assert.equal(state.lights[key], light);
    }
  } finally { rig.dispose(); }
});

test('四秒固定截止，连点不延时，慢帧分段恢复，暂停不写入存档', () => {
  const { sim, state, tap, advance, until, control } = room();
  const p = state.party[0];
  assert.ok(sim.interact('tea'));
  until(() => p.mode === 'use' && p.time > 0.65);
  const snapshot = sim.snapshot();
  const { end } = tap();
  assert.deepEqual(sim.snapshot(), snapshot);
  const time = p.time, water = state.drinks.tea, clock = state.clock;
  for (let i = 0; i < 13; i++) {
    advance(300);
    assert.equal(tap(p, 'tap', i + 2).end, end);
    assert.equal(p.time, time);
    assert.equal(state.drinks.tea, water);
    assert.ok(Math.abs(clipClock(p, state.clock) - clock) < 1e-7);
  }
  const saved = sim.snapshot();
  const reopened = simulation(layout, saved, { excursions, now: saved.updated });
  reopened.advance(saved.updated + 400, true);
  assert.ok(reopened.state.party[0].time > time);
  advance(900);
  assert.equal(control.activeId, undefined);
  assert.ok(Math.abs(p.time - time - 0.8) < 1 / 45);
  assert.ok(state.drinks.tea < water);
  tap(p, 'tap', 15);
  const after = p.time;
  advance(100);
  assert.ok(p.time > after);
});

test('长抚摸只保留方向，松手有阻尼。重派同一家具、换任务及补算都放行', () => {
  const { sim, state, until, advance, tap, time, context, control } = room();
  const p = state.party[0];
  sim.interact('grand');
  until(() => p.mode === 'use');
  p.until = 60;
  const first = p.time;
  tap(p, 'stroke');
  control.stroke(0.6, -0.4, time());
  for (let i = 0; i < 32; i++) advance(1000);
  assert.ok(p.mode !== 'use' || p.time > first || p.site !== 'grand');
  // 按模拟时钟读取角色这一帧的回应。
  const sample = () => control.sample(hero, time(), context());
  assert.ok(sample().stroke.x > 0.9 && sample().stroke.y < -0.5);
  assert.equal(sample().strength, 0);
  control.endStroke(time());
  advance(150);
  assert.ok(sample().stroke.x > 0 && sample().stroke.x < 0.9);
  advance(200);
  assert.equal(sample(), null);
  sim.interact('grand');
  until(() => p.mode === 'use' && p.site === 'grand');
  tap();
  sim.interact('grand');
  advance(100);
  assert.ok(p.time > 0);
  control.cancel();
  tap();
  advance(100, false);
  advance(100);
  assert.ok(p.time > 0.28);
  control.cancel();
  tap();
  sim.interact('tea');
  assert.equal(p.mode, 'exit');
  advance(100);
  assert.ok(p.phase < 1);
});

test('连点接续上一姿势，挥手和短抚摸自然收势，总开关可立即释放', () => {
  const { sim, state, until, tap, control, time, context, advance } = room();
  const p = state.party[0];
  sim.interact('sofa');
  until(() => p.mode === 'use');
  // 按模拟时钟读取角色这一帧的回应。
  const sample = () => control.sample(hero, time(), context());
  const first = tap();
  advance(900);
  const pose = sample().pose;
  assert.ok(pose.wave > 0.8);
  const next = tap(p, 'tap', 2);
  assert.equal(next.roundId, first.roundId);
  assert.deepEqual(sample().pose, pose);
  advance(400);
  assert.ok(sample().pose.wave > 0.5);
  advance(480);
  assert.equal(sample().pose.wave, 0);
  assert.ok(sample().pose.gather > 0.2);
  tap(p, 'stroke');
  control.stroke(-0.5, 0.4, time());
  advance(300);
  assert.ok(sample().stroke.x < -0.5);
  control.endStroke(time());
  advance(330);
  assert.equal(Math.abs(sample().pose.yaw), 0);
  assert.equal(Math.abs(sample().pose.pitch), 0);
  const before = p.time;
  control.configure({ interactionEnabled: false });
  assert.equal(tap(), null);
  assert.equal(sample(), null);
  advance(100);
  assert.ok(p.time > before);
});

test('两处别墅只停一人，全队离店有优先权', () => {
  for (const place of ['guga', 'penguin']) {
    const { sim, state, context, advance, until, tap } = room();
    state.party.push(person(neighbors[0], state.party[0]));
    sim.town.outside();
    assert.ok(sim.town.travel(place));
    until(() => state.place === place && state.party.every((q) => q.mode === 'use'));
    const [p, guest] = state.party, t = guest.time, lead = p.time;
    const clock = clipClock(guest, state.clock);
    assert.ok(context(guest).canPause);
    tap(guest);
    advance(500);
    assert.equal(guest.time, t);
    assert.ok(p.time > lead);
    assert.ok(Math.abs(clipClock(guest, state.clock) - clock) < 1e-7);
    advance(1800);
    advance(1900);
    assert.ok(Math.abs(clipClock(guest, state.clock) - clock - 0.2) < 1 / 45);
    tap(guest);
    state.store.leaveAfter = state.store.time;
    advance(100);
    assert.equal(context(guest).closeup, false);
    assert.equal(guest.mode, 'exit');
  }
});

test('九个模型均有通用回应，端杯、弹琴双手和睡眠支撑保持不变', async () => {
  const { sim, state, control } = room();
  for (const { id } of roster) {
    const lib = await modelFor(id);
    const rig = characterRig(lib.createActor(T, { detail: 0.445, height: 1.25 }));
    try {
      const part = {
        'dragon-girl': 'Tail05', 'da-fei-yu': 'FlukeA', 'jiqi-cat': 'Tail06',
        'glm-girl': 'Tail05', 'grok-girl': 'WingL', 'claude-girl': 'CurlTip',
        'doubao-girl': 'EndR', 'kimi-girl': 'ChimeTip', 'qwen-girl': 'BraidTip',
      }[id];
      // 大地图单击、连点仅改变头骨。耳、发饰随头骨整体移动，各自的局部角度不能改变。
      const walker = { ...person(id, state.party[0]), mode: 'walk', walking: true, gait: 0.24,
        job: { kind: 'stroll' } };
      const camera = { position: { x: walker.x + 3, y: 4, z: walker.z } };
      const street = interactionContext({ id, p: walker, state, place: 'map', rig, camera });
      const map = createController();
      poseActor(rig, walker, null, 1, 0.54);
      const rotations = Object.entries(rig.bones).map(([name, b]) => [name, b.quaternion.clone().normalize()]);
      for (const count of [1, 2]) {
        map.accept({ id, kind: 'tap', part: 'whole', count, at: 300 * count }, street);
        const s = map.sample(id, 300 * count + 280, street);
        poseActor(rig, walker, null, 1, 0.54, s);
        for (const [name, rest] of rotations) {
          const angle = rest.angleTo(rig.bones[name].quaternion.clone().normalize());
          assert.ok(name === 'Head' ? angle > 0.3 : angle < 1e-6, id + name);
        }
      }
      // 站姿的实际手腕超过同侧肩膀，不能只在控制器里生成一个叫 wave 的字符串。
      const idle = person(id, state.party[0]);
      const ctx = interactionContext({ id, p: idle, state, place: 'home', rig });
      const controller = createController({ emotion: createEmotionState() });
      controller.accept({ id, kind: 'tap', part: 'whole', at: 0 }, ctx);
      poseActor(rig, idle, null, 1, 1, controller.sample(id, 610, ctx));
      assert.ok(rig.joint('HandL').x > rig.joint('ArmL').x + 0.08, id + ' 招手外展');
      assert.ok(rig.joint('HandL').y > rig.joint('ArmL').y + 0.035, id + ' 抬手');
      if (id === hero) {
        controller.event({ id, event: 'rest' }, 4200);
        controller.accept({ id, kind: 'tap', part: 'whole', at: 4300 }, ctx);
        poseActor(rig, idle, null, 1, 1, controller.sample(id, 5250, ctx));
        for (const hand of [rig.joint('HandL'), rig.joint('HandR')]) {
          assert.ok(hand.y > rig.joint('Chest').y + 0.04 && hand.y < rig.joint('Head').y);
          assert.ok(hand.z > rig.joint('Chest').z + 0.1);
        }
        const walk = { ...idle, mode: 'walk', walking: true, gait: 0.483, job: { kind: 'activity' } };
        poseActor(rig, walk, null, 0, 1, { planted: 1, strength: 0, age: 0 });
        assert.ok(Math.abs(rig.joint('FootL').y - rig.joint('FootR').y) < 0.002);
      }
      for (const key of ['sofa', 'grand', 'tea', 'bed']) {
        const site = sim.find(key);
        const p = Object.assign(person(id, site.access, site.yaw), {
          mode: 'use', phase: 1, site: key, job: { kind: 'activity' }, time: key === 'tea' ? 1.72 : 0.117,
        });
        const ctx = interactionContext({ id, state, p, site, place: 'home', rig });
        const round = control.accept({ id, kind: 'tap', part: 'whole', at: 0 }, ctx);
        const sample = control.sample(id, 800, ctx);
        assert.ok(sample.strength > 0.5);
        poseActor(rig, p, site, 1);
        const before = ['HandL', 'HandR', 'FootL', 'FootR'].map((name) => rig.joint(name));
        const head = rig.bones.Head.quaternion.clone();
        const rest = rig.bones[part].quaternion.clone().normalize();
        poseActor(rig, p, site, 1, 1, sample);
        for (const [i, name] of ['HandL', 'HandR', 'FootL', 'FootR'].entries()) {
          if (i < 2 && key === 'sofa') continue;
          assert.ok(rig.joint(name).distanceTo(before[i]) < 0.0001, id + key + name);
        }
        if (key === 'sofa') {
          assert.equal(round.motion, 'wave');
          assert.ok(rest.angleTo(rig.bones[part].quaternion.clone().normalize()) > 0.006, id + part);
          poseActor(rig, p, site, 1, 1, control.sample(id, 3999, ctx));
          assert.ok(rest.angleTo(rig.bones[part].quaternion.clone().normalize()) < 0.0002, id + part + ' 收势');
          poseActor(rig, p, site, 1, 1, sample);
          assert.ok(head.angleTo(rig.bones.Head.quaternion) > 0.02);
        } else if (key === 'bed' || key === 'tea')
          assert.ok(head.angleTo(rig.bones.Head.quaternion) < 0.001);
      }
    } finally {
      rig.dispose();
    }
  }
});

test('柜台、楼梯、过街只招呼，切场或同 ID 换岗不继承动作', () => {
  const { state, control } = room();
  const p = state.party[0];
  const staff = interactionContext({ state, place: 'market', id: hero, staff: true });
  const street = interactionContext({ state, place: 'map', id: hero, p });
  const stair = interactionContext({ state, place: 'home', id: hero, p: { ...p, step: {} } });
  for (const ctx of [staff, street, stair]) {
    const round = control.accept({ kind: 'tap', id: hero, at: 0 }, ctx);
    assert.equal(round.end, 1100);
    assert.equal(ctx.closeup, false);
    assert.equal(ctx.canPause, false);
    assert.equal(control.sample(hero, 200, { ...ctx, staff: !ctx.staff }), null);
    assert.equal(control.sample(hero, 200, { ...ctx, generation: 2 }), null);
    assert.equal(control.accept({ kind: 'hold', id: hero, at: 10 }, ctx), null);
  }
});

test('当班提示在子步释放任务，原持有不随下班复活', () => {
  const { sim, state, until, tap, control, time } = room();
  const p = state.party[0];
  sim.interact('sofa');
  until(() => p.mode === 'use');
  tap();
  const query = { state, at: time() + 50, shifts: sim.shifts };
  assert.ok(control.shouldHold(p, query));
  assert.equal(control.shouldHold(p, { ...query, shifts: { commute: () => 'ramen' } }), false);
  assert.equal(control.shouldHold(p, query), false);
});

test('住宅平地先收步，原地站稳后不吃掉下一段路线，恢复时只走剩余时间', () => {
  const { sim, state, tap, advance, until, context, time, control } = room();
  const p = state.party[0];
  sim.interact('sofa');
  until(() => p.walking && p.leg && Math.hypot(p.leg.target.x - p.x, p.leg.target.z - p.z) > 0.35);
  const job = p.job, route = p.route, start = [p.x, p.z];
  assert.equal(context().pause, 'walk');
  tap();
  advance(400);
  assert.ok(Math.hypot(p.x - start[0], p.z - start[1]) < 0.255);
  const still = structuredClone(p);
  assert.ok(control.sample(hero, time(), context()).planted > 0.99);
  advance(1800);
  advance(1750);
  assert.deepEqual(p, still);
  assert.equal(p.job, job);
  assert.equal(p.route, route);
  advance(150);
  const distance = Math.hypot(p.x - still.x, p.z - still.z);
  assert.ok(distance > 0 && distance < 0.152, '恢复时不能补走暂停路程');
  until(() => p.mode === 'use');
  assert.equal(p.site, 'sofa');
});

test('临近待机结束时仍能停住，改道立即释放且旧暂停不复活', () => {
  const { sim, state, tap, advance, until } = room();
  const p = state.party[0];
  p.until = 0.08;
  tap();
  advance(500);
  assert.equal(p.mode, 'idle');
  assert.equal(p.time, 0);
  sim.interact('grand');
  assert.equal(p.job.site, 'grand');
  advance(300);
  assert.ok(p.time > 0);
  until(() => p.mode === 'use');
  assert.equal(p.site, 'grand');
});

test('普通店内行走可停，门槛和独立公园桥上步行不拦截，到观景位可近景', () => {
  const { sim, state, context, until, advance, tap } = room();
  sim.town.outside();
  assert.ok(sim.town.travel('cafe'));
  until(() => state.place === 'cafe');
  assert.ok(context().restricted);
  const p = state.party[0];
  until(() => context().pause === 'walk');
  assert.ok(context().closeup);
  tap();
  advance(460);
  const still = p.time;
  advance(410);
  assert.equal(p.time, still);
  until(() => p.mode === 'use');
  assert.ok(context().closeup);
  assert.equal(context().canPause, false);
  const bridge = { ...p, x: 0, z: 0, mode: 'walk', site: null };
  const ctx = interactionContext({ state, id: hero, p: bridge, place: 'central' });
  assert.ok(ctx.restricted && !ctx.canPause && !ctx.closeup);
  assert.ok(interactionContext({ state, id: hero, p, place: 'central' }).closeup);
});

test('大地图开阔路、斑马线、桥面和入口都不停步，闲逛者也保留原时钟', () => {
  const { sim, state, context, advance, tap, control } = room();
  sim.town.outside();
  state.walkers = [];
  const city = cityWalking(), p = state.party[0];
  const clear = city.resolve(point(7.03, 4.466), (v, t) =>
    !t.bridge && !t.passage && city.terrain(v.x, v.z, 0.12) &&
    [-0.43, 0.43].every((dz) => {
      const g = city.terrain(v.x, v.z + dz);
      return g && !g.cross && !g.passage;
    }) && !city.stripes.some((line) => city.nearby(v, line, 1)) &&
    Object.values(city.doors).every((d) => Math.hypot(v.x - d.x, v.z - d.z) > 1.3));
  function start(at) {
    control.cancel();
    Object.assign(p, person(hero, at));
    const target = point(at.x, at.z + 1.5);
    state.journey.goal = target;
    walk(p, [target], { kind: 'street', target });
    assert.equal(context().closeup, false);
    assert.equal(context().canPause, false);
    const round = tap();
    assert.equal(round.end - round.start, 1100);
  }
  start(clear);
  advance(420);
  assert.ok(p.time > 0.41);
  const guest = person(neighbors[0], point(p.x + 0.98, p.z));
  guest.until = 8;
  state.walkers = [guest];
  assert.equal(context(guest).canPause, false);
  assert.equal(tap(guest).pause, false);
  advance(100);
  assert.ok(p.time > 0.51 && guest.time > 0.09);
  state.walkers = [];
  start(clear);
  p.walking = true;
  p.gait = 0.24;
  advance(400);
  const progress = p.time;
  assert.ok(progress > 0.39);
  advance(100);
  assert.ok(p.time > progress + 0.09);
  assert.ok(sim.town.travel('market'));
  assert.equal(state.journey.entry, 'market');
  advance(100);
  assert.ok(p.time > 0);
  state.journey.entry = null;
  const stripe = city.stripes.find((v) => city.terrain(v.x, v.z)?.cross);
  assert.ok(stripe);
  const bridge = point(1.042, 9.288);
  assert.ok(city.terrain(bridge.x, bridge.z).bridge);
  for (const at of [stripe, bridge, city.doors.home]) {
    start(at);
    advance(100);
    assert.ok(p.time > 0);
  }
});

test('空闲可停，正喝到嘴边、搬运或使用器械时只作短回应', () => {
  const { sim, state, context, tap, advance, control } = room();
  const p = state.party[0];
  assert.equal(context().pause, 'idle');
  tap();
  advance(400);
  assert.equal(p.time, 0);
  control.cancel();
  for (const key of ['tea', 'cycle', 'runner']) {
    const site = sim.find(key);
    const user = { ...p, site: key, phase: 1, time: 1.72, mode: 'use', job: { kind: 'activity' } };
    const ctx = interactionContext({ state, place: 'home', id: hero, p: user, site });
    assert.ok(!ctx.canPause && ctx.brief && !ctx.limits.free);
  }
  p.carry = true;
  assert.ok(!context().canPause && context().brief);
});

test('情绪调整动作和节奏，关掉后保留回应，密集连点不会压掉主动作', () => {
  const { state, context } = room();
  const emotion = createEmotionState(), control = createController({ emotion });
  const ctx = context();
  // 在指定时刻注入点击，验证连续回应。
  const click = (at, count = 1) => control.accept({ id: hero, kind: 'tap', part: 'whole', at, count }, ctx);
  const first = click(0);
  assert.equal(first.motion, 'wave');
  click(130, 2);
  assert.equal(first.end, 4000);
  assert.ok(control.sample(hero, 540, ctx).pose.wave > 0.9);
  assert.ok(control.sample(hero, 2040, ctx).pose.gather > 0.2);
  control.event({ id: hero, event: 'rest' }, 4200);
  control.event({ id: hero, event: 'welcome' }, 4200);
  const glad = click(4300);
  assert.equal(glad.motion, 'cup');
  assert.ok(glad.tempo > 1);
  assert.notEqual(click(8400).motion, 'cup');
  assert.ok(click(8500, 6).tired);
  control.configure({ interactionEmotion: false });
  assert.equal(emotion.read(hero, 8500).lastReaction, undefined);
  assert.ok(click(13000));
  assert.equal(state.party[0].mode, 'idle');
});

test('声源只播一次，静音、未就绪、缺失、限频和迟到资源均不补响', async () => {
  let now = 0, starts = 0, stops = 0, closes = 0, ready;
  const device = {
    state: 'running',
    decodeAudioData: async (bytes) => bytes,
    createGain: () => ({ gain: {}, connect() {}, disconnect() {} }),
    createBufferSource: () => ({
      connect() {}, disconnect() {}, start() { starts++; }, stop() { stops++; },
    }),
    async close() { closes++; },
  };
  const player = createInteractionSound({
    create: () => device, now: () => now,
    assets: { greet: 'ok', pet: 'missing', surprise: 'late' },
    load: async (key) => {
      if (key === 'missing') throw Error();
      if (key === 'late') return new Promise((resolve) => { ready = resolve; });
      return {};
    },
  });
  player.prime();
  player.set(0.5);
  player.prime();
  assert.equal(player.play(1, 'greet'), false);
  await new Promise(setImmediate);
  assert.equal(player.play(1, 'greet'), false);
  assert.equal(player.play(2, 'pet'), false);
  assert.ok(player.play(3, 'greet'));
  assert.equal(player.play(4, 'greet'), false);
  player.stop();
  assert.equal(player.play(5, 'greet'), false);
  now = 600;
  assert.ok(player.play(6, 'greet'));
  player.set(0);
  ready({});
  await new Promise(setImmediate);
  player.set(1);
  assert.equal(player.play(7, 'surprise'), false);
  assert.deepEqual([starts, stops, closes], [2, 2, 1]);
  player.close();
});
