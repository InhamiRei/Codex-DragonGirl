import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { defaults } from '../../plugins/room/view/layout.js';
import { hero, modelFor, neighbors } from '../../plugins/room/view/life/roster.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';
import { liftReading } from '../../plugins/room/view/life/lift.js';
import { person, walk } from '../../plugins/room/view/life/movement.js';
import { point } from '../../plugins/room/view/life/routes.js';
import { characterRig } from '../../plugins/room/view/life/rig.js';
import { poseActor } from '../../plugins/room/view/life/poses.js';
import { bearing } from '../../plugins/room/view/interaction/facing.js';
import { createController, interactionContext } from '../../plugins/room/view/interaction/controller.js';

const epoch = new Date(2026, 5, 1, 22, 1).getTime();
// 将角度差折回最短转角。
const wrap = (r) => Math.atan2(Math.sin(r), Math.cos(r));

// 载入真实模型与行程，固定初始相机方向。
async function scene(place, angle) {
  const c = createController();
  let now = 0;
  const sim = simulation(defaults(), null, {
    now: epoch, seed: 17, excursions, shouldHold: c.shouldHold, monotonic: () => now,
  });
  const { state, shifts } = sim;
  let p = state.party[0], baseline;
  const map = place === 'map';
  const lib = await modelFor(hero);
  const rig = characterRig(lib.createActor(T, { detail: 0.54, height: 1.25 }));
  const camera = new T.PerspectiveCamera(map ? 11 : 30, 1.5, 0.1, 300);
  const scale = map ? sim.town.scale : 1;
  state.outing = state.nextVisit = 1e6;
  if (map) {
    baseline = simulation(defaults(), null, { now: epoch, seed: 17, excursions });
    for (const run of [sim, baseline]) {
      run.state.outing = run.state.nextVisit = 1e6;
      run.town.outside();
      run.state.walkers = [];
      assert.ok(run.town.travel('market'));
    }
    p = state.party[0];
  } else assert.ok(sim.interact('tea'));
  // 读取当前人物、场景与相机组成的交互上下文。
  const ctx = () => interactionContext({ id: hero, p, state, shifts, place, camera, rig });
  // 同步推进生活模拟和互动控制器的时间。
  function advance(dt) {
    now += dt;
    c.tick(now, ctx());
    sim.advance(epoch + now, true);
    if (baseline) {
      baseline.advance(epoch + now, true);
      assert.deepEqual(state.party, baseline.state.party);
      assert.deepEqual(state.journey, baseline.state.journey);
    }
  }
  for (let i = 0; i < 80 && (!p.walking || p.gait % 0.5 < 0.12); i++) advance(20);
  assert.ok(p.walking);
  assert.equal(p.mode, 'walk');
  // 相对人物设置观察方向以检验回身动作。
  function face(yaw) {
    const distance = map ? 34 : 4;
    camera.position.set(p.x + Math.sin(yaw) * distance, distance * (map ? 1 : 0.52) + 0.4,
      p.z + Math.cos(yaw) * distance);
    camera.lookAt(p.x, 0.4, p.z);
    camera.updateMatrixWorld();
  }
  face(p.yaw + angle);
  // 根据当前采样姿态更新模型骨骼。
  const draw = (sample) => poseActor(rig, p, null, state.clock, scale, sample);
  draw();
  // 模拟同一角色的点击次数和输入时间。
  const tap = (count = 1) => c.accept({ id: hero, kind: 'tap', count, part: 'whole', at: now }, ctx());
  // 按模拟时钟读取角色这一帧的回应。
  const sample = () => c.sample(hero, now, ctx());
  return { c, p, rig, state, sim, scale, camera, draw, advance, face, tap, sample };
}

test('电梯里站定的 Grok 在开门时转向镜头，同行者照常出入，进出厢不改路线', async () => {
  let now = 0;
  const c = createController();
  const sim = simulation(defaults(), null, {
    now: epoch, seed: 21, excursions, shouldHold: c.shouldHold, monotonic: () => now,
  });
  const { state, shifts } = sim, id = 'grok-girl';
  sim.home.returnHome([hero, id]);
  const p = state.party[1], camera = new T.PerspectiveCamera();
  const ctx = () => interactionContext({ id, p, state, shifts, camera, place: 'home' });
  const advance = (ms) => {
    now += ms;
    c.tick(now, ctx());
    sim.advance(epoch + now, true);
  };
  const until = (ready) => {
    for (let i = 0; i < 1000 && !ready(); i++) advance(50);
    assert.ok(ready());
  };
  const lib = await modelFor(id);
  const rig = characterRig(lib.createActor(T, { detail: 0.445, height: 1.25 }));
  function tap(angle) {
    assert.ok(ctx().passenger);
    assert.ok(!ctx().canPause && !ctx().closeup);
    const at = [p.x, p.z], job = p.job, route = p.route;
    camera.position.set(p.x + 4 * Math.sin(angle), 2.2, p.z + 4 * Math.cos(angle));
    const reply = c.accept({ id, at: now, kind: 'tap', part: 'head' }, ctx());
    advance(200);
    assert.equal(c.accept({ id, at: now, kind: 'tap', part: 'head', count: 2 }, ctx()).end, reply.end);
    advance(350);
    const sample = c.sample(id, now, ctx());
    poseActor(rig, p, null, state.clock, 1, sample);
    assert.ok(Math.abs(wrap(rig.root.rotation.y - angle)) < 1e-6);
    assert.deepEqual([p.x, p.z], at);
    assert.equal(p.job, job);
    assert.equal(p.route, route);
  }
  try {
    assert.ok(!ctx().passenger);
    until(() => liftReading(state).gap > 0.95);
    assert.ok(p.hidden && p.job.fromLift && !p.walking);
    tap(-0.55);
    assert.ok(!state.party[0].hidden && p.hidden);
    until(() => !p.hidden);
    assert.ok(!ctx().passenger && !c.sample(id, now, ctx())?.facing);
    until(() => !state.homecoming);
    assert.ok(sim.interact('lift'));
    until(() => p.hidden && p.job?.kind === 'liftOut');
    assert.equal(p.mode, 'away');
    tap(0.48);
    assert.equal(p.yaw, 0, '乘客模拟仍面向门口');
    advance(650);
    assert.equal(c.sample(id, now, ctx()), null);
    until(() => state.lift.phase === 'down');
    assert.ok(!ctx().passenger);
  } finally { rig.dispose(); }
});

test('大地图真实行程中点击和连点与未点击逐帧同行，只有头部偏航改变', async () => {
  const { rig, p, tap, sample, face, draw, advance } = await scene('map', 1.36);
  try {
    const first = tap();
    assert.equal(first.pause, false);
    assert.equal(first.end - first.start, 1100);
    let moving = 0, turned = 0;
    for (let t = 20; t <= 1280; t += 20) {
      const before = [p.x, p.z];
      advance(20);
      if (t === 240 || t === 560) {
        const next = tap(t === 240 ? 2 : 3);
        assert.equal(next.roundId, first.roundId);
        assert.equal(next.end - first.start, 1100);
      }
      const s = sample();
      if (t >= 1100) {
        assert.equal(s, null);
        continue;
      }
      if (Math.hypot(p.x - before[0], p.z - before[1]) > 0.001) moving++;
      assert.ok(!s.facing && !s.planted && s.icon);
      face(p.yaw + (t < 640 ? 1.36 : -1.36));
      const now = sample();
      draw();
      const base = new Map(Object.entries(rig.bones).map(([id, bone]) =>
        [id, [bone.position.clone(), bone.quaternion.clone()]]));
      const tail = rig.joint('TailTip');
      draw(now);
      assert.equal(rig.root.rotation.y, p.yaw);
      assert.ok(rig.joint('TailTip').distanceTo(tail) < 1e-7);
      for (const [id, [pos, rotation]] of base) {
        const bone = rig.bones[id];
        assert.ok(pos.distanceTo(bone.position) < 1e-7, id);
        if (id === 'Head') {
          const yaw = rotation.invert().multiply(bone.quaternion);
          assert.ok(Math.abs(yaw.x) + Math.abs(yaw.z) < 1e-6);
          if (t >= 240 && t <= 800) {
            assert.ok((t < 640 ? 1 : -1) * yaw.y > 0.25);
            turned++;
          }
        } else assert.ok(rotation.normalize().angleTo(bone.quaternion.clone().normalize()) < 1e-6, id);
      }
    }
    assert.ok(moving > 45 && turned > 20);
  } finally { rig.dispose(); }
});

test('住宅真实步态下从前、两侧和背后点击，换脚回身，尾尖位移扣除全身转角', async () => {
  for (const angle of [0, 1.57, -1.57, 3.14]) {
    const { rig, p, face, camera, draw, advance, tap, sample } = await scene('home', angle);
    try {
      const round = tap(), job = p.job, route = p.route;
      // 将尾尖投影到画面，核对可见位移。
      const tip = () => rig.bones.TailTip.getWorldPosition(new T.Vector3()).project(camera);
      // 读取两只脚的世界坐标，检查支撑脚是否滑动。
      const feet = () => ['FootL', 'FootR'].map((name) => rig.bones[name].getWorldPosition(new T.Vector3()));
      let maxTurn = 0, maxTip = 0, maxSlip = 0, stopped, prev, targetAngle;
      let grounded = Infinity, maxAnchorError = 0, startFeet, finalTurn;
      for (let t = 20; t < round.end - round.start; t += 20) {
        advance(20);
        const s = sample();
        assert.ok(s);
        if (s.planted === 0) assert.ok(!s.facing);
        if (s.planted === 1 && !stopped) {
          stopped = [p.x, p.z, p.yaw, p.gait];
          targetAngle = wrap(Math.atan2(camera.position.x - p.x, camera.position.z - p.z) - p.yaw);
          face(p.yaw + angle);
        }
        if (stopped) {
          assert.deepEqual([p.x, p.z, p.yaw, p.gait], stopped);
          assert.equal(p.route, route);
          assert.equal(p.job, job);
        }
        draw(s);
        const turn = wrap(rig.root.rotation.y - p.yaw);
        const now = feet(), actual = tip();
        finalTurn = turn;
        grounded = Math.min(grounded, rig.joint('TailTip').y);
        if (s.planted < 1) assert.ok(Math.abs(turn) < 1e-8);
        else if (!startFeet) startFeet = now;
        else {
          const pivot = rig.root.position, up = new T.Vector3(0, 1, 0);
          const pairCount = Math.max(1, Math.ceil(Math.abs(targetAngle) / 1.35));
          let error = Infinity;
          for (const [i, foot] of now.entries()) {
            for (let k = 0; k <= pairCount; k++) {
              const fixed = startFeet[i].clone().sub(pivot).applyAxisAngle(up, k * targetAngle / pairCount).add(pivot);
              error = Math.min(error, foot.distanceTo(fixed));
            }
          }
          maxAnchorError = Math.max(maxAnchorError, error);
        }
        if (s.planted === 1 && prev)
          maxSlip = Math.max(maxSlip, Math.min(...now.map((v, i) => v.distanceTo(prev[i]))));
        prev = s.planted === 1 ? now : null;
        const base = rig.joint('TailRoot');
        draw();
        rig.root.rotation.y += turn;
        // 将相同根节点朝向、相同尾根高度下的原始剪辑作为基准，排除转身和屈膝的位移。
        const neutral = rig.root.localToWorld(rig.joint('TailTip').sub(rig.joint('TailRoot')).add(base)).project(camera);
        maxTip = Math.max(maxTip, Math.hypot(600 * (actual.x - neutral.x), 400 * (actual.y - neutral.y)));
        maxTurn = Math.max(maxTurn, Math.abs(turn));
      }
      assert.equal(round.end - round.start, 4000);
      assert.ok(maxTip > 70);
      assert.ok(maxAnchorError < 0.001, '去程和折返每帧至少一只脚留在原落点或下一换脚位置');
      assert.ok(maxSlip < 0.008, '跨越换脚时刻的相邻帧也不能双脚明显滑动');
      assert.ok(grounded > 0.05, '尾尖骨保持在地面上方');
      assert.ok(stopped);
      assert.ok(Math.abs(maxTurn - Math.abs(targetAngle)) < 1e-6);
      assert.ok(Math.abs(finalTurn) < 1e-8);
      advance(100);
      assert.equal(sample(), null);
      const moved = Math.hypot(p.x - stopped[0], p.z - stopped[1]);
      assert.ok(moved > 0 && moved < 0.12);
      assert.equal(p.route, route);
      assert.equal(p.job, job);
      draw(sample());
      assert.ok(Math.abs(rig.root.rotation.y - p.yaw) < 1e-8);
    } finally { rig.dispose(); }
  }
});

test('站稳后连点仍按首轮截止，镜头过正后方不翻边，遇同伴立即收手让路', async () => {
  const { c, p, rig, state, tap, advance, sample, face, draw, camera } = await scene('home', 3.13);
  try {
    const round = tap();
    assert.equal(round.end - round.start, 4000);
    advance(420);
    const turn = sample().facing;
    assert.ok(turn.angle > 3);
    face(p.yaw - 3.13);
    const next = tap(2);
    assert.equal(next.roundId, round.roundId);
    assert.equal(next.end - next.start, 4000);
    advance(240);
    assert.ok(sample().facing.yaw > turn.yaw);
    camera.position.set(p.x, p.y + 40, p.z);
    assert.equal(bearing(p, camera, turn.angle), turn.angle);
    assert.equal(sample().facing.angle, turn.angle);
    const friend = person(neighbors[0], point(p.x + 0.68, p.z));
    walk(friend, [point(p.x - 1, p.z)], { kind: 'activity', site: 'sofa' });
    friend.yaw = -Math.PI / 2;
    state.party.push(friend);
    const before = p.time;
    advance(80);
    assert.ok(p.time > before);
    assert.equal(c.activeId, undefined);
    assert.equal(sample(), null);
    draw();
    assert.equal(rig.root.rotation.y, p.yaw);
  } finally { rig.dispose(); }
});

test('真实空闲和沙发坐姿的尾巴均有回应，坐姿保留尾根及原朝向', async () => {
  const { c, p, rig, state, sim, advance, face, camera } = await scene('home', 0);
  try {
    sim.home.cancelActivity();
    Object.assign(p, person(hero, p));
    p.until = 20;
    let now = 0;
    for (const seated of [false, true]) {
      if (seated) {
        assert.ok(sim.interact('sofa'));
        for (let k = 0; k < 200 && p.mode !== 'use'; k++) advance(100);
        assert.equal(p.mode, 'use');
      }
      face(p.yaw + 1.1);
      const site = seated ? sim.find('sofa') : null;
      const ctx = interactionContext({ id: p.id, p, site, state, place: 'home', rig, camera });
      const r = c.accept({ id: p.id, kind: 'tap', at: now, count: 1, part: 'whole' }, ctx);
      assert.ok(c.shouldHold(p, { at: now, state, shifts: sim.shifts }));
      let delta = 0, root = 0;
      for (let t = 0; t < 4000; t += 60) {
        const s = c.sample(p.id, now + t, ctx);
        poseActor(rig, p, site, 0.001 * t, 1, s);
        const tip = rig.joint('TailTip'), q = rig.bones.TailRoot.quaternion.clone();
        if (seated) assert.equal(rig.root.rotation.y, p.yaw);
        poseActor(rig, p, site, 0.001 * t, 1);
        delta = Math.max(delta, tip.distanceTo(rig.joint('TailTip')));
        root = Math.max(root, q.normalize().angleTo(rig.bones.TailRoot.quaternion.clone().normalize()));
      }
      assert.ok(delta > (seated ? 0.013 : 0.28));
      assert.ok(seated ? root < 1e-6 : root > 0.4);
      assert.equal(r.end - r.start, 4000);
      c.cancel();
      now += 5000;
    }
  } finally { rig.dispose(); }
});
