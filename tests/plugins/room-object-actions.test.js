import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { defaults, RISE } from '../../plugins/room/view/layout.js';
import { modelFor, hero } from '../../plugins/room/view/life/roster.js';
import { characterRig } from '../../plugins/room/view/life/rig.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { person } from '../../plugins/room/view/life/movement.js';
import { poseActor } from '../../plugins/room/view/life/poses.js';
import { globeAngle, fruitPose } from '../../plugins/room/view/life/object-actions.js';

const room = () => simulation(defaults(), null, { now: new Date(2026, 5, 1, 22, 1).getTime(), seed: 15 });

test('拨球与按停都贴在球面，手臂从 .998 到满权重不跳', async () => {
  const site = room().find('globe');
  const lib = await modelFor(hero);
  const rig = characterRig(lib.createActor(T, { detail: 0.445, height: 1.25 }));
  try {
    const reach = weight => {
      rig.sample('Idle', 0);
      rig.touch(-1, -0.13, 0.548, 0.177, weight);
      return rig.joint('HandR');
    };
    assert.ok(reach(0.998).distanceTo(reach(1)) < 0.002);
    const center = new T.Vector3(site.center.x, (site.level - 1) * RISE + 1.137, site.center.z);
    const p = Object.assign(person(hero, site.access, site.yaw), { mode: 'use', site: site.id, phase: 1 });
    for (const time of [0.47, 0.68, 0.88, 3.3]) {
      p.time = time;
      poseActor(rig, p, site, time);
      const pad = rig.root.localToWorld(rig.joint('HandR').add(rig.fingertip(-1).pad));
      assert.ok(Math.abs(pad.distanceTo(center) - 0.305) < 0.001, '触球 ' + time);
    }
    assert.ok(Math.abs(globeAngle(3.37) - 2 * Math.PI) < 1e-9);
  } finally {
    rig.dispose();
  }
});

test('再次点同一件不会把球、唱片或摘果动作倒回，单轮只取一枚', () => {
  const sim = room(), p = sim.state.party[0];
  for (const id of ['lemon', 'record', 'globe']) {
    assert.ok(sim.interact(id));
    for (let i = 0; i < 650 && !(p.site === id && p.mode === 'use' && p.time >= 1.8); i++)
      sim.advance(sim.state.updated + 100, true);
    assert.equal(p.site, id);
    assert.equal(p.mode, 'use');
    const t = p.time;
    assert.ok(t >= 1.8 && sim.interact(id));
    assert.equal(p.time, t);
  }
  const rest = fruitPose(0, 0);
  assert.notDeepEqual(fruitPose(2, 1), rest);
  for (const t of [4, 8, 12]) assert.deepEqual(fruitPose(t, 1), rest);
});
