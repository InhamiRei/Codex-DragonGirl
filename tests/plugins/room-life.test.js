import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import {
  defaults,
  entrance,
  flights,
  levels,
  pieces,
  readLayout,
  STORE_VERSION,
} from '../../plugins/room/view/layout.js';
import { hero, neighbors, modelFor, roster } from '../../plugins/room/view/life/roster.js';
import { person, walk, advanceWalk } from '../../plugins/room/view/life/movement.js';
import { point, distance } from '../../plugins/room/view/life/routes.js';
import { homeNavigator, homeStart, stairPath, altitude } from '../../plugins/room/view/life/home.js';
import { allStations, fittings, stations } from '../../plugins/room/view/life/stations.js';
import { characterRig } from '../../plugins/room/view/life/rig.js';
import { serving } from '../../plugins/room/view/life/contact.js';
import { poseActor, activityTiming, bike, pedal, press } from '../../plugins/room/view/life/poses.js';
import { simulation } from '../../plugins/room/view/life/simulation.js';
import { excursions } from '../../plugins/room/view/life/excursions.js';
import { localLight, readClock } from '../../plugins/room/view/life/panels.js';
import { doorbell } from '../../plugins/room/view/life/doorbell.js';
import { clearPortrait } from '../../plugins/room/view/life/hit.js';
import { labels } from '../../plugins/room/view/labels.js';

const layout = defaults(),
  nav = homeNavigator(layout),
  find = stations(layout, nav);
// 全员按铃与三人来访放在两家店同时休班的本地时段，班内互斥由排班用例逐边界验证。
const epoch = new Date(2026, 5, 1, 22, 1).getTime();
// 全部测试只读取当前仓库里的数值和骨架，不启动窗口、系统音频或主程序。
function room(seed = 15, notify = () => {}, saved = null, now = epoch) {
  return simulation(layout, saved, { now, seed, notify, excursions });
}
// 离散秒数独立于系统日期和用户的光照模式。
function tick(sim, seconds, live = true) {
  sim.advance(sim.state.updated + seconds * 1000, live);
}
// 逐帧推进到实际目标，禁止无限等待或从测试中直接把人物放到使用状态。
function until(sim, ok, seconds = 65) {
  for (let i = 0; i < Math.ceil(seconds * 10) && !ok(); i++) tick(sim, 0.1);
  assert.ok(
    ok(),
    JSON.stringify(sim.state.party.map((p) => [p.id, p.mode, p.site, p.job?.site, p.x, p.z, p.blocker])),
  );
}
// 检查每层到达点均从入口连通，踏板、手动调整旧档与特殊别名分别检查。
test('日常环境包含原三层全部家具、46 个固定设施和彼此独立的通道', () => {
  assert.deepEqual(
    levels.map((l) => pieces.filter((p) => p.level === l.id).length),
    [39, 24, 29],
  );
  assert.equal(new Set(pieces.map((q) => q.kind)).size, 59);
  assert.equal(fittings.length, 46);
  for (const lang of ['zh-CN', 'zh-TW', 'zh-HK', 'en-US', 'ja-JP', 'ko-KR']) {
    const copy = labels(lang);
    for (const { id } of fittings) assert.ok(copy[id.startsWith('curtain') ? 'curtain' : id], lang + ' ' + id);
  }
  assert.equal(new Set(allStations).size, 138);
  for (const id of allStations) {
    const site = find(id);
    assert.ok(site?.action && Number.isFinite(site.yaw), id);
    if (site.hall) {
      assert.ok(site.access.z < entrance.doorZ);
      assert.ok(site.access.x > 9.2);
      continue;
    }
    const floor = nav.grid(site.level);
    assert.ok(floor.valid(site.access), id);
    const path = nav.route(homeStart, site.access);
    assert.ok(path?.length && distance(path.at(-1), site.access) < 0.08, id);
    const back = nav.route(site.access, homeStart);
    assert.ok(back?.length && distance(back.at(-1), homeStart) < 0.08, id);
    assert.ok(
      path.every((p) => p.stair || nav.grid(p.level).valid(p)),
      id,
    );
    const treads = path.filter((p) => p.tread >= 1 && p.tread <= 18);
    assert.equal(treads.length, (site.level - 1) * 18, id);
  }
  for (const [a, b] of [
    ['desk', 'officeSeat'],
    ['grand', 'stoolGrand'],
    ['studyTable', 'studyChair'],
  ]) {
    assert.equal(find(a).slot, find(b).slot);
  }
  const old = defaults();
  old.case = [-0.46, -2.63, 0];
  old.footrest = [-5.38, -2.17, 0];
  old.seatE[2] = 3;
  const converted = readLayout({ version: STORE_VERSION, layout: old });
  assert.deepEqual(converted.case, layout.case);
  assert.deepEqual(converted.footrest, layout.footrest);
  assert.equal(converted.seatE[2], 3);
  assert.equal(old.case[0], -0.46);
});
// 时段只由操作系统本地时钟决定。未知配置回到自动，不改变用户已选的自定义值。
test('本地时钟跨越黎明、白天、黄昏和夜间，错误时段安全回退', () => {
  for (const [h, m, expected] of [
    [0, 0, 'night'],
    [5, 29, 'night'],
    [5, 30, 'golden'],
    [6, 59, 'golden'],
    [7, 0, 'day'],
    [16, 59, 'day'],
    [17, 0, 'golden'],
    [19, 29, 'golden'],
    [19, 30, 'night'],
    [23, 59, 'night'],
  ]) {
    assert.equal(localLight(new Date(2025, 4, 7, h, m)), expected);
  }
  assert.equal(readClock({ mode: 'auto', period: 'day' }).period, 'day');
  assert.equal(readClock({ mode: 'other' }).mode, 'auto');
});
// 只登记一次手和鞋的网格顶点。实际接触从每帧最终蒙皮回读，不能用腕骨代替掌面。
function contactVertices(rig) {
  const vertices = { HandL: [], HandR: [], FootL: [], FootR: [] };
  rig.actor.model.traverse((mesh) => {
    if (!mesh.isSkinnedMesh) return;
    const { skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < skinIndex.count; i++) {
      const at = skinIndex.getX(i), bone = mesh.skeleton.bones[at], name = bone.name;
      if (mesh.name === 'Shoes' && /^(Foot|Toe)[LR]$/.test(name))
        vertices['Foot' + name.at(-1)].push([mesh, i]);
      if ((name === 'HandL' || name === 'HandR') && skinWeight.getX(i) >= 0.83) {
        // 同一网格还含跟随手腕的宽袖褶边，只验收腕前掌体与指节。
        const p = new T.Vector3().fromBufferAttribute(mesh.geometry.attributes.position, i)
          .applyMatrix4(mesh.bindMatrix).applyMatrix4(mesh.skeleton.boneInverses[at]);
        if (p.addScaledVector(bone.position, -0.25).length() <= 0.4 * bone.position.length())
          vertices[name].push([mesh, i]);
      }
    }
  });
  return vertices;
}

function exercise(rig, id) {
  let worst = 0;
  const vertices = contactVertices(rig), v = new T.Vector3();
  function contact(key, local, distanceToSurface) {
    let min = Infinity, near = 0;
    for (const [mesh, i] of vertices[key]) {
      mesh.getVertexPosition(i, v).applyMatrix4(mesh.matrixWorld).applyMatrix4(local);
      const gap = distanceToSurface(v);
      min = Math.min(min, gap);
      if (Math.abs(gap) < 0.005) near++;
    }
    assert.ok(near > 1 && Math.abs(min) < 0.0012, id + ' ' + key + ' 近接触点 ' + near + '，偏差 ' + min + ' m');
    worst = Math.max(worst, Math.abs(min));
  }
  for (const name of ['cycle', 'station', 'runner', 'rack', 'yoga']) {
    const s = find(name),
      p = person(id, s.access, s.yaw);
    const local = new T.Matrix4().makeRotationY(s.center.yaw)
      .setPosition(s.center.x, altitude(s.center), s.center.z).invert();
    p.mode = 'use';
    p.phase = 1;
    p.site = name;
    p.y = nav.grid(2).height(p.x, p.z);
    for (let i = 0; i < 65; i++) {
      p.time = i * 0.057;
      poseActor(rig, p, s, 12);
      const { angle, lift } = activityTiming(p);
      for (const sign of [-1, 1]) {
        const suffix = sign > 0 ? 'L' : 'R';
        const [x, y, z] = pedal(-sign, angle);
        if (name === 'cycle') {
          contact('Foot' + suffix, local, v =>
            Math.abs(v.x - x) <= 0.047 && Math.abs(v.z - z) <= 0.0565 ? v.y - y - 0.0205 : Infinity);
          contact('Hand' + suffix, local, v => {
            const d = v.z - (bike.z - bike.reach);
            return d < -0.067 || d > 0.056 || v.y < bike.bar ? Infinity :
              Math.hypot(v.x + sign * bike.grip, v.y - bike.bar) - 0.029;
          });
        } else if (name === 'station') {
          const height = press.start - press.drop * lift;
          contact('Hand' + suffix, local, v =>
            Math.abs(v.x - sign * press.grip) > 0.05 || v.y > height ? Infinity :
              Math.hypot(v.z - press.z, v.y - height) - 0.026);
        } else if (name === 'runner') assert.ok(rig.joint('Foot' + suffix).y > 0.044, '跑带脚掌穿透');
        else if (name === 'rack') assert.ok(rig.joint('Hand' + suffix).x * sign > 0.17);
        else if (name === 'yoga') assert.ok(rig.joint('Pelvis').y < 0.133);
      }
    }
  }
  // 端杯、抬杯和轻抿，覆盖转向的咖啡机踏凳与三楼茶几。回到杯身坐标量两侧杯壁。
  for (const name of ['console', 'gardenTable']) {
    const s = find(name), p = Object.assign(person(id, s.access, s.yaw), { mode: 'use', site: name, phase: 1 });
    const local = new T.Matrix4().makeRotationY(s.center.yaw)
      .setPosition(s.center.x, altitude(s.center), s.center.z).invert();
    for (const time of [0, 0.84, 1.65]) {
      p.time = time;
      poseActor(rig, p, s, time);
      const q = serving(s.cup, 1, time);
      const mug = new T.Matrix4().makeRotationX(q.tilt).setPosition(s.cup.x, q.y, q.z).invert().multiply(local);
      for (const key of ['HandL', 'HandR']) contact(key, mug, v =>
        v.y < -0.061 || v.y > 0.05 ? Infinity : Math.hypot(v.x, v.z) - (0.05 + (v.y + 0.061) * 0.015 / 0.111));
    }
  }
  assert.ok(worst < 0.0012, id + ' 器械最大接触偏差 ' + worst + ' m');
  return worst;
}
// 两段各 18 级，模拟每次换脚的支撑点，平台切层时纵坐标不跳变。
function climb(rig, id) {
  let samples = 0,
    max = 0;
  for (const f of flights)
    for (const up of [true, false]) {
      const path = stairPath(f, up),
        p = person(id, path.shift());
      walk(p, path, { kind: 'stair' });
      const used = new Set();
      for (let i = 0; i < 420; i++) {
        const previous = altitude(p);
        if (advanceWalk(p, 0.037)) break;
        assert.ok(Math.abs(altitude(p) - previous) < 0.025);
        if (!p.step) continue;
        const { index, fraction, start, end } = p.step;
        const sign = index % 2 === 0 ? 1 : -1;
        poseActor(rig, p, null, i * 0.037);
        const tread = fraction < 0.5 ? start : end;
        const ankle = rig.bones[(fraction < 0.5 ? -sign : sign) > 0 ? 'FootL' : 'FootR'].getWorldPosition(
          new T.Vector3(),
        );
        max = Math.max(max, Math.abs(ankle.y - altitude(tread) - 0.062), Math.abs(ankle.z - tread.z));
        samples++;
        if (index > 0 && index <= 18) used.add(index);
      }
      assert.equal(used.size, 18);
      assert.equal(p.level, up ? f.to : f.from);
    }
  assert.ok(max < 0.003, id + ' 脚底偏移 ' + max);
  return { samples, max };
}
// 直接校验按铃和开锁时握点与实体按钮的距离，门仍须等主人后退后才能转动。
function pressKey(rig, id) {
  const sim = room(12),
    s = sim.state,
    visitor = id !== hero;
  sim.home.visit([visitor ? id : neighbors[0]]);
  const p = s.party[visitor ? 1 : 0];
  until(sim, () => p.mode === 'wait' && p.job.aligned && p.time >= 0.364);
  assert.equal(s.door, false);
  assert.equal(s.visit.stage, 'ring');
  poseActor(rig, p, null, s.clock);
  const palm = rig.bones[visitor ? 'HandR' : 'HandL'].getWorldPosition(new T.Vector3());
  const [x, y, z] = entrance.keypad;
  const pad = new T.Vector3(x, y, entrance.doorZ + (visitor ? -1 : 1) * (z + 0.023));
  assert.ok(palm.distanceTo(pad) < 0.001, id + ' 门禁握点偏离按键');
}
// 每人装配一次全部骨骼。92 件家具及固定物逐一执行接近、使用和离开，检查手脚、朝向、姿态和落点。
test('九套原模型覆盖 828 组家具、固定设施、五种器材与两跑双向踏步', async (t) => {
  const rows = allStations.map((id) => find(id));
  const paths = new Map(
    rows.map((s) => [s.id, nav.route(homeStart, s.hall ? point(...entrance.host) : s.access)]),
  );
  let count = 0,
    stepCount = 0,
    largest = 0,
    contactError = 0;
  for (const { id } of roster) {
    const lib = await modelFor(id),
      rig = characterRig(lib.createActor(T, { detail: 0.42, height: 1.25 }));
    try {
      for (const site of rows) {
        const p = person(id, homeStart);
        const path = paths.get(site.id).slice();
        if (site.hall)
          path.push(point(...entrance.inside), point(...entrance.threshold), site.outside, site.access);
        walk(p, path, { kind: 'activity', site: site.id });
        let done = false;
        for (let j = 0; j < 1000 && !done; j++)
          // 用真实地板高度采样完整进场路线。
          done = advanceWalk(p, 0.066, { ground: (x, z, l) => nav.grid(l).height(x, z) });
        assert.ok(done && distance(p, site.access) < 0.081, id + ' ' + site.id);
        p.yaw = site.yaw;
        p.site = site.id;
        for (const [mode, phase] of [
          ['enter', 0.48],
          ['use', 1],
          ['exit', 0.42],
        ]) {
          p.mode = mode;
          p.phase = phase;
          p.time = 2.179;
          const pos = poseActor(rig, p, site, 42.1);
          if (phase === 1) {
            assert.ok(distance(pos, site.goal) < 0.081);
            const forward = rig.root.getWorldDirection(new T.Vector3());
            assert.ok(
              Math.abs(forward.x - Math.sin(site.yaw)) < 0.001 &&
                Math.abs(forward.z - Math.cos(site.yaw)) < 0.001,
            );
          }
          for (const part of ['Head', 'Pelvis', 'FootR', 'FootL', 'HandR', 'HandL']) {
            const joint = rig.joint(part);
            assert.ok(
              Number.isFinite(joint.length()) && joint.length() < 1.98,
              [id, site.id, part, joint.toArray()].join(' '),
            );
          }
        }
        if (pieces.some((p) => p.id === site.id)) count++;
      }
      pressKey(rig, id);
      contactError = Math.max(contactError, exercise(rig, id));
      const { samples, max } = climb(rig, id);
      stepCount += samples;
      largest = Math.max(largest, max);
    } finally {
      rig.dispose();
    }
  }
  assert.equal(count, 828);
  assert.ok(stepCount > 6000);
  t.diagnostic(
    JSON.stringify({ count, additional: roster.length * fittings.length, stepCount, largest, contactError }),
  );
});

// 来访全程从电梯开始。换层、重复步进和手动改道都不能产生第二次铃声。
test('三楼按铃、来客排队、开门避让和一至三人共同出行', () => {
  for (const count of [1, 2, 3]) {
    const events = [];
    const m = room(76, (k, v) => events.push([k, v?.id ?? v]));
    const s = m.state,
      p = s.party[0];
    s.nextVisit = 1e6;
    assert.equal(m.interact('grand'), true);
    until(m, () => p.site === 'grand' && p.mode === 'use');
    assert.equal(p.level, 3);
    assert.equal(m.home.visit([neighbors[0], neighbors[0]]), false);
    const chosen = neighbors.slice(count - 1, 2 * count - 1);
    assert.equal(m.home.visit(chosen), true);
    assert.equal(m.home.visit(chosen), false);
    until(m, () => s.visit.stage === 'ring');
    assert.equal(events.filter((e) => e[0] === 'bell').length, 1);
    until(m, () => s.door);
    assert.equal(p.level, 1);
    assert.ok(distance(p, point(...entrance.host)) < 0.064);
    assert.ok(s.party.slice(1).every((v) => v.z < entrance.doorZ));
    until(m, () => s.visit.stage === 'stay');
    assert.equal(s.door, false);
    assert.deepEqual(
      s.party.map((a) => a.id),
      [hero, ...chosen],
    );
    until(m, () => s.party.slice(1).every((a) => a.mode === 'use'));
    assert.equal(new Set(s.party.slice(1).map((a) => find(a.site).slot)).size, count);
    assert.equal(events.filter((e) => e[0] === 'bell').length, 1);
    assert.equal(m.home.leave(true), true);
    until(m, () => s.place === 'map', 165);
    assert.deepEqual(
      s.party.map((a) => a.id),
      [hero, ...chosen],
    );
    assert.equal(new Set(s.party.concat(s.walkers).map((p) => p.id)).size, s.party.length + s.walkers.length);
  }
});
// 设备占用期间龙娘等待，后来的指令可以立即取消等待。椅子和设备的预留共用编号。
test('器械与座位互斥，改道先落到平台，关灯结果可恢复', () => {
  const m = room(3),
    s = m.state,
    p = s.party[0];
  s.nextVisit = s.outing = 1e6;
  m.interact('runner');
  until(m, () => p.step?.index === 8);
  const original = [p.x, p.y, p.z];
  m.interact('grand');
  m.interact('lampL');
  assert.deepEqual([p.x, p.y, p.z], original);
  until(m, () => p.level === 2);
  until(m, () => p.mode === 'use' && p.site === 'lampL');
  assert.equal(s.lights.lampL, false);
  const restored = room(77, undefined, m.snapshot(), s.updated);
  assert.equal(restored.state.lights.lampL, false);
  const q = person(neighbors[0], find('cycle').access, find('cycle').yaw);
  q.job = { kind: 'activity', site: 'cycle' };
  q.site = 'cycle';
  q.phase = 1;
  q.mode = 'use';
  q.until = 15;
  s.party.push(q);
  m.interact('cycle');
  until(m, () => p.mode === 'queue');
  assert.equal(q.site, 'cycle');
  m.interact('sofa');
  until(m, () => p.mode === 'use' && p.site === 'sofa');
  assert.equal(p.level, 1);
  assert.equal(s.party.filter((v) => v.site === 'cycle').length <= 1, true);
});
// 音频节点全部由内存中的记录器替代，不接触真实声卡、桌面或系统音量。
test('静音不创建设备、门铃跟随主音量、隐藏时停止且不重放', () => {
  let creates = 0,
    stops = 0,
    notes = 0,
    master;
  const bell = doorbell(() => {
    creates++;
    return {
      state: 'running',
      currentTime: 2,
      destination: null,
      // 只保留第一个总音量节点，不输出音频。
      createGain() {
        // 时间包络仅需提供与浏览器一致的接口。
        const gain = { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} };
        master ??= gain;
        // 连接和断开都在内存完成。
        return { gain, connect() {}, disconnect() {} };
      },
      // 用启动计数表示本次生成的谐波。
      createOscillator() {
        return {
          frequency: { value: 0 },
          // 测试不连接真实音频设备。
          connect() {},
          // 一次调用代表一条谐波开始。
          start() {
            notes++;
          },
          // 测试节点无须清理声源。
          stop() {},
        };
      },
      // 核对隐藏时释放上下文。
      async close() {
        stops++;
      },
    };
  });
  bell.set(0);
  assert.equal(bell.ring(), false);
  assert.equal(creates, 0);
  bell.set(0.4);
  assert.equal(bell.ring(), true);
  assert.equal(notes, 6);
  const volume = master.value;
  bell.set(0.8);
  assert.equal(master.value, volume * 2);
  bell.set(0);
  assert.equal(stops, 1);
  assert.equal(master.value, 0);
  bell.set(0.4);
  assert.equal(creates, 1);
  assert.equal(notes, 6);
  bell.close();
  const m = room(6),
    s = m.state;
  m.home.visit(neighbors.slice(0, 3));
  const later = [];
  const loaded = room(0, (k) => later.push(k), m.snapshot(), s.updated + 47000);
  assert.equal(later.length, 0);
  assert.equal(loaded.state.party.length, 4);
  tick(loaded, 1);
  assert.ok(!later.includes('bell'));
});
// 旧布局、未知格式、短期路线恢复与时间回拨。十分钟恢复后延续新的日程，不按离线天数循环。
test('三层离线重开、时间变更、重放和高版本状态保护', () => {
  const m = room(75619),
    p = m.state.party[0];
  m.interact('cycle');
  until(m, () => p.mode === 'use');
  const save = m.snapshot(),
    raw = JSON.stringify(save);
  const back = room(9, undefined, save, save.updated + 3287);
  assert.equal(back.state.party[0].site, 'cycle');
  const same = back.snapshot();
  back.advance(same.updated);
  assert.deepEqual(back.state, same);
  back.advance(same.updated - 60000);
  assert.equal(back.state.clock, same.clock);
  // 回拨后立即校正时不重算回拨区间。将回拨保存后重新打开也适用。
  const rewound = back.snapshot();
  back.advance(same.updated);
  assert.equal(back.state.clock, same.clock);
  assert.equal(room(9, undefined, rewound, same.updated).state.clock, same.clock);
  back.advance(same.updated + 500);
  assert.ok(Math.abs(back.state.clock - same.clock - 0.5) < 0.00001);
  assert.equal(JSON.stringify(save), raw);
  for (const days of [1, 4, 180]) {
    const copy = room(88, undefined, save, save.updated + 86400000 * days);
    assert.ok(Math.abs(copy.state.clock - save.clock - days * 86400) < 0.002);
    assert.ok(copy.state.party.length <= 4);
    assert.ok(JSON.stringify(copy.state).length < 524288);
  }
  for (const malformed of [
    { ...save, version: 10 },
    { ...save, party: [] },
    { ...save, party: [save.party[0], save.party[0]] },
    { ...save, place: 'missing' },
    { ...save, place: 'map', journey: null },
    { ...save, place: 'market', store: null },
    { ...save, party: [{ ...save.party[0], job: null }] },
    { ...save, party: [{ ...save.party[0], step: { flight: 4 } }] },
    { ...save, visit: { stage: 'stay', time: 1 } },
  ])
    assert.throws(() => room(0, undefined, malformed), /生活存档/);
});

// 系统音频初次启动时可能稍晚才进入可播放状态。仅用内存对象模拟，不将声音送到音响。
test('门铃允许音频初始化，隐藏期间完成的解锁不会补响', async () => {
  let notes = 0;
  const starts = [];
  const bell = doorbell(() => {
    const pending = Promise.withResolvers();
    starts.push(pending);
    return {
      state: 'suspended',
      currentTime: 0,
      destination: null,
      // 初始化的完成时刻由用例控制。
      async resume() {
        await pending.promise;
        this.state = 'running';
      },
      // 内存测试节点只统计连接和开始指令。
      createGain() {
        return {
          // 时间包络只提供接口，测试不播放声音。
          gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
          // 测试增益节点无真实输出。
          connect() {},
          // 断开时没有音频设备。
          disconnect() {},
        };
      },
      // 不创建真实波形。
      createOscillator() {
        return {
          frequency: {},
          // 不向外部音响发送数据。
          connect() {},
          // 统计本轮触发次数。
          start() {
            notes++;
          },
          // 不保留延迟播放任务。
          stop() {},
        };
      },
      // 模拟系统音频资源释放。
      async close() {
        this.state = 'closed';
      },
    };
  });
  bell.set(0.35);
  bell.ring();
  assert.equal(notes, 0);
  starts[0].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notes, 6);
  bell.set(0);
  bell.set(0.25);
  bell.ring();
  bell.set(0);
  starts[1].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notes, 6);
  bell.set(0.5);
  bell.prime();
  starts[2].resolve();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notes, 6);
  assert.equal(bell.ring(), true);
  assert.equal(notes, 12);
  bell.close();
});

// 用真实射线和几何体验证自动取景。畅通时保持用户视角，柜门挡住脸部时只改变取景，不移动家具或人物。
test('定位检查头部和手部遮挡，跨楼层或视线清晰时不额外旋转', () => {
  const room = { pickable: [], house: { sections: [] } },
    root = new T.Group(),
    bones = {};
  for (const name of ['Head', 'Chest', 'HandL', 'HandR']) {
    const b = (bones[name] = new T.Bone());
    root.add(b);
    b.position.set(0, name === 'Head' ? 0.67 : 0.53, 0);
  }
  const rig = { root, bones },
    lens = { camera: { position: new T.Vector3(0, 4, 8) }, target: new T.Vector3() };
  const scene = { sets: new Map([[1, room]]), active: { lens }, level: 1, stairs: [] };
  const panel = new T.Mesh(new T.BoxGeometry(0.98, 3, 0.38), new T.MeshBasicMaterial());
  try {
    const start = [0, 0.49];
    assert.equal(clearPortrait(scene, rig, null, true), null);
    panel.position.set(0, 1.5, 1.6);
    room.pickable.push(panel);
    const angle = clearPortrait(scene, rig, start, true);
    assert.ok(angle && Math.abs(angle[0]) > 0.15);
    assert.equal(clearPortrait(scene, rig, angle, true), null);
    assert.deepEqual(panel.position.toArray(), [0, 1.5, 1.6]);
    assert.deepEqual(root.position.toArray(), [0, 0, 0]);
    scene.level = 2;
    assert.deepEqual(clearPortrait(scene, rig, start), start);
  } finally {
    panel.material.dispose();
    panel.geometry.dispose();
  }
});
