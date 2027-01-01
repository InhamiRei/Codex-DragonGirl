import * as T from '../vendor/three.module.min.js';
import { RISE } from '../layout.js';
import { smooth } from './movement.js';
import { handleRadius, cupWall } from './contact.js';
import { expressionLayer } from './emotion.js';
import { eyelidsFor } from './blink.js';

// 关节解算统一使用局部米制向量。
const vector = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z);
// 逐节求解时使用独立旋转对象。
const rotation = () => new T.Quaternion();
// 握把、卧推和捧杯的手腕局部角，左右镜像。掌面顺着前臂，杯子另随杯口倾斜。
const wrist = {
  cycle: [-1.39, -0.28, -0.46],
  press: [-2.02, -0.14, -0.74],
  cup: [-1.21, -0.42, -0.6],
};
// 原始角色只有站、走和几种坐姿。手脚接触解算在原剪辑采样后执行，完全不更改角色包。
export function characterRig(actor) {
  const root = new T.Group(),
    model = actor.object,
    bones = {};
  root.add(model);
  model.traverse((node) => {
    if (node.isBone) bones[node.name] = node;
  });
  const dirty = new Map(),
    originals = new WeakMap(),
    hands = new Map(),
    soles = new Map();
  let clip,
    timeInfo,
    closed = 0;
  const eyelids = eyelidsFor(actor);
  const face = expressionLayer(actor);
  // 本帧姿势给出最低闭合程度，睡眠和观星的过渡不受行走剪辑影响。
  function rest(amount) {
    closed = amount;
  }
  // 动作采样结束后只结算一次眼睑，避免奔跑加速或定帧时闭眼卡住。
  function expression(id, clock, emotion) {
    eyelids(id, clock, closed);
    face?.(emotion);
  }
  // 每次取样前还原附加姿势，防止动画混合器跳过相同时间的定帧而累积骨骼偏移。
  function restore() {
    for (const [node, values] of dirty) {
      node.quaternion.copy(values.rotation);
      node.position.copy(values.position);
    }
    dirty.clear();
    closed = 0;
    model.position.set(0, 0, 0);
    model.rotation.set(0, 0, 0);
  }
  // 只备份受到修正的节点。换动作时原剪辑重新管理所有关节。
  function remember(bone) {
    if (dirty.has(bone)) return;
    // 骨架数量固定，复用每根骨骼的姿态备份，连续敲击时不再逐帧克隆四元数。
    let data = originals.get(bone);
    if (!data) {
      data = { rotation: rotation(), position: vector() };
      originals.set(bone, data);
    }
    data.rotation.copy(bone.quaternion);
    data.position.copy(bone.position);
    dirty.set(bone, data);
  }
  // 保留原模型的头发、睫毛、衣摆、呼吸和尾巴运动，站姿不反复 play。
  function sample(action, seconds = 0, phase = 1) {
    restore();
    if (action !== clip) {
      actor.play(action);
      timeInfo = actor.status();
      clip = action;
    }
    const { intro, length } = timeInfo;
    const t = phase < 1 ? intro * phase : intro + (seconds % Math.max(0.001, length - intro));
    actor.seek(t);
    return timeInfo;
  }
  // 把骨骼世界坐标变换回角色脚下的局部米制空间，地图小比例也适用。
  function joint(name) {
    const bone = bones[name];
    return root.worldToLocal(bone.getWorldPosition(vector()));
  }
  // 只在首次看画或看钟时从该角色的绑定眼部测一次中心，之后随头骨换算。
  let eyeCenter;
  function sight() {
    if (!eyeCenter) {
      const eyes = actor.model.getObjectByName('Eyes');
      const i = eyes?.skeleton?.bones.indexOf(bones.Head) ?? -1;
      if (i < 0) return joint('Head').add(vector(0, 0.2));
      eyeCenter = new T.Box3().setFromBufferAttribute(eyes.geometry.attributes.position).getCenter(vector())
        .applyMatrix4(eyes.bindMatrix).applyMatrix4(eyes.skeleton.boneInverses[i]);
    }
    return root.worldToLocal(bones.Head.localToWorld(eyeCenter.clone()));
  }
  // 世界空间的定向转回父骨骼空间。描边壳和真正的皮肤共用骨架。
  function aim(bone, end, target, weight = 1) {
    remember(bone);
    const base = bone.getWorldPosition(vector());
    const from = end.getWorldPosition(vector()).sub(base).normalize();
    const to = root.localToWorld(target.clone()).sub(base).normalize();
    const parent = bone.parent.getWorldQuaternion(rotation());
    const delta = rotation().setFromUnitVectors(from, to);
    const q = parent.clone().invert().multiply(delta).multiply(parent).multiply(bone.quaternion);
    bone.quaternion.slerp(q, weight);
  }
  // 解析两节肢体的三角形。至多保留毫米级的余量，手足不会因伸直而翻向另一侧。
  function solve(names, goal, pole, weight = 1) {
    if (weight <= 0) return;
    const [start, mid, end] = names;
    const a = joint(start),
      b = joint(mid),
      c = joint(end);
    const l = a.distanceTo(b),
      r = b.distanceTo(c);
    // lerp 原地改变 c，必须先量取末节的真实长度。
    if (weight < 1) goal = c.lerp(goal, weight);
    const unit = goal.clone().sub(a);
    const d = T.MathUtils.clamp(unit.length(), Math.abs(l - r) + 0.0002, l + r - 0.0002);
    unit.normalize();
    const along = (l * l - r * r + d * d) / (2 * d),
      height = Math.sqrt(Math.max(0, l * l - along * along));
    pole.addScaledVector(unit, -pole.dot(unit)).normalize();
    const pivot = a.clone().addScaledVector(unit, along).addScaledVector(pole, height);
    aim(bones[start], bones[mid], pivot);
    aim(bones[mid], bones[end], a.addScaledVector(unit, d));
  }
  // 左臂处于局部 +X，肘部始终向身侧、略向下。
  function hand(sign, x, y, z, weight = 1) {
    const side = sign > 0 ? 'L' : 'R';
    solve(
      ['Arm' + side, 'Elbow' + side, 'Hand' + side],
      vector(x, y, z),
      vector(sign * 0.57, -0.82, -0.28),
      weight,
    );
  }
  // 每只手只在首次触碰时取一次绑定顶点，指腹和握持共用，保留原皮肤权重门限。
  function handSurface(sign) {
    if (hands.has(sign)) return hands.get(sign);
    const bone = bones[sign > 0 ? 'HandL' : 'HandR'];
    const points = [],
      v = vector();
    actor.model.traverse((mesh) => {
      if (!mesh.isSkinnedMesh) return;
      const at = mesh.skeleton.bones.indexOf(bone);
      if (at < 0) return;
      const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
      const bind = mesh.skeleton.boneInverses[at];
      for (let i = 0; i < position.count; i++) {
        if (skinIndex.getX(i) !== at || skinWeight.getX(i) < 0.83) continue;
        v.fromBufferAttribute(position, i)
          .applyMatrix4(mesh.bindMatrix)
          .applyMatrix4(bind)
          .multiplyScalar(model.scale.x);
        points.push(v.clone());
      }
    });
    // 喇叭袖外沿可能也完全跟随手骨。按绑定姿势从手腕沿前臂向前取掌心，
    // 覆盖掌体、拇指与指节，排除两侧外扩的袖边。按键仍使用原来的完整指腹采样。
    const axis = bone.position.clone().multiplyScalar(model.scale.x);
    const radius = axis.length() * 0.4;
    const center = axis.multiplyScalar(0.25);
    const palm = points.filter(p => p.distanceToSquared(center) <= radius ** 2);
    // 弯举时器械随手走。取朝向指节和拇指的掌缘内侧，留半个杆径给圆手包握。
    const toward = vector(0, -1, 1).normalize(), hold = vector();
    let edge = -Infinity, count = 0;
    for (const p of palm) edge = Math.max(edge, p.dot(toward));
    for (const p of palm)
      if (p.dot(toward) >= edge - 0.014) {
        hold.add(p);
        count++;
      }
    if (count) hold.multiplyScalar(1 / (count * model.scale.x));
    const surface = {
      bone,
      hold,
      cycle: gripPad(sign, palm, 'cycle'),
      press: gripPad(sign, palm, 'press'),
      cup: gripPad(sign, palm, 'cup'),
      tip: fingerPad(bone, sign, points),
    };
    hands.set(sign, surface);
    return surface;
  }
  function heldAt(sign) {
    const { bone, hold } = handSurface(sign);
    return root.worldToLocal(bone.localToWorld(hold.clone()));
  }
  // 从实际蒙皮上测出敲键角度下的指腹中心。
  function fingertip(sign) {
    return handSurface(sign).tip;
  }
  function fingerPad(bone, sign, points) {
    const orient = rotation().setFromEuler(new T.Euler(-0.49, 0, -sign * 0.21));
    let low = Infinity;
    for (const point of points) low = Math.min(low, point.applyQuaternion(orient).y);
    const pad = vector();
    let used = 0;
    for (const point of points)
      if (point.y < low + 0.003) {
        pad.add(point);
        used++;
      }
    if (used) pad.multiplyScalar(1 / used);
    if (used) pad.y = low;
    return { bone, orient, pad };
  }
  // 车把沿 Z 轴，手从上方压住；横杠沿 X 轴，手从下方托住。先将掌面中心对准轴线，
  // 再沿每个顶点所在的圆柱截面反推腕高。只保留腕偏移和朝向，不缓存顶点云。
  function gripPad(sign, points, kind) {
    const over = kind === 'cycle';
    const [pitch, yaw, roll] = wrist[kind];
    const orient = rotation().setFromEuler(new T.Euler(pitch, sign * yaw, sign * roll));
    const pad = vector(), v = vector();
    if (!points.length) return { orient, pad };
    for (const p of points) pad.add(p);
    pad.multiplyScalar(1 / points.length).applyQuaternion(orient);
    // 从两侧捧靠近身体的一半杯壁，留出杯柄所在的中线。
    const cup = kind === 'cup';
    if (cup) pad.z += 0.021;
    const [[r0, y0], [r1, y1]] = cupWall;
    let extent = 0;
    for (const p of points) {
      v.copy(p).applyQuaternion(orient);
      let radius = handleRadius[kind];
      if (cup) {
        const h = v.y - pad.y;
        if (h < y0 || h > y1) continue;
        radius = r0 + (r1 - r0) * (h - y0) / (y1 - y0);
      }
      const d = over ? v.x - pad.x : v.z - pad.z;
      if (Math.abs(d) > radius) continue;
      const depth = cup ? -sign * v.x : over ? -v.y : v.y;
      extent = Math.max(extent, Math.sqrt(radius * radius - d * d) + depth);
    }
    if (cup) pad.x = -sign * extent;
    else pad.y = over ? -extent : extent;
    return { orient, pad };
  }
  function grip(sign, kind, x, y, z, weight, pitch = 0) {
    if (weight <= 0) return;
    const surface = handSurface(sign);
    let { orient, pad } = surface[kind];
    if (pitch) {
      const turn = rotation().setFromAxisAngle(vector(1, 0, 0), pitch);
      pad = pad.clone().applyQuaternion(turn);
      orient = turn.multiply(orient);
    }
    hand(sign, x - pad.x, y - pad.y, z - pad.z, weight);
    orientHand(surface.bone, orient, weight);
  }
  // 先把手腕放在按键上方，再把手掌转到敲击角度，返回的触点可直接用来验收。
  function touch(sign, x, y, z, weight = 1) {
    grip(sign, 'tip', x, y, z, weight);
  }
  function orientHand(bone, orient, weight) {
    remember(bone);
    const q = bone.parent
      .getWorldQuaternion(rotation())
      .invert()
      .multiply(root.getWorldQuaternion(rotation()))
      .multiply(orient);
    bone.quaternion.slerp(q, weight);
  }
  // 踏板和躺椅都固定脚掌俯仰角。鞋跟与前掌在脚踝局部投影，左右鞋各角度只测一次。
  function sole(sign, pitch = 0) {
    const key = sign + ':' + pitch;
    if (soles.has(key)) return soles.get(key);
    const shoe = actor.model.getObjectByName('Shoes');
    const { position, skinIndex } = shoe?.geometry?.attributes ?? {};
    // 无标准鞋楦时，踏面加上此值仍是原来的 78mm 脚踝高度。
    const fallback = 0.0575;
    if (!shoe?.isSkinnedMesh || !position || !skinIndex || !shoe.skeleton) return fallback;
    const side = sign > 0 ? 'L' : 'R';
    const foot = shoe.skeleton.bones.indexOf(bones['Foot' + side]);
    const toe = shoe.skeleton.bones.indexOf(bones['Toe' + side]);
    const bind = shoe.skeleton.boneInverses[foot];
    if (!bind) return fallback;
    const v = vector(), c = Math.cos(pitch), s = Math.sin(pitch);
    let support = 0;
    for (let i = 0; i < position.count; i++) {
      const bone = skinIndex.getX(i);
      if (bone !== foot && bone !== toe) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(shoe.bindMatrix).applyMatrix4(bind);
      support = Math.max(support, (v.z * s - v.y * c) * model.scale.x);
    }
    soles.set(key, support || fallback);
    return soles.get(key);
  }
  // 小腿跟随踏步和脚踏。最后把脚掌还原到水平面，脚尖不会扎入踏板。
  function foot(sign, x, y, z, weight = 1, pitch = 0, yaw = 0) {
    const side = sign > 0 ? 'L' : 'R';
    solve(
      ['Thigh' + side, 'Shin' + side, 'Foot' + side],
      vector(x, y, z),
      vector(0.141 * sign, 0.026, 1),
      weight,
    );
    const ankle = bones['Foot' + side];
    remember(ankle);
    const q = ankle.parent
      .getWorldQuaternion(rotation())
      .invert()
      .multiply(root.getWorldQuaternion(rotation()));
    if (yaw) q.multiply(rotation().setFromAxisAngle(vector(0, 1, 0), yaw));
    if (pitch) q.multiply(rotation().setFromAxisAngle(vector(1, 0, 0), pitch));
    ankle.quaternion.slerp(q, weight);
  }
  // 对原剪辑作微小关节叠加，不直接覆写躯干朝向。
  function bend(name, x = 0, y = 0, z = 0) {
    const bone = bones[name];
    if (!bone) return;
    remember(bone);
    bone.rotateX(x);
    bone.rotateY(y);
    bone.rotateZ(z);
  }
  // 重新对准骨盆而非模型最外层，对齐同一张桌椅的不同身高与坐姿。
  function pelvis(x, y, z, tilt = 0) {
    model.rotation.x = tilt;
    const target = vector(x, y, z).sub(joint('Pelvis'));
    model.position.add(target);
  }
  // 骨骼、容器及随身道具全部从场景中解绑。
  function dispose() {
    restore();
    actor.dispose();
    root.removeFromParent();
  }
  return {
    actor,
    root,
    model,
    bones,
    rest,
    expression,
    sample,
    joint,
    sight,
    hand,
    grip,
    heldAt,
    fingertip,
    touch,
    foot,
    sole,
    bend,
    pelvis,
    dispose,
  };
}
// 连续踏步采用交替落脚。支撑脚位于真正的踏面，摆动脚先抬高再越过下一阶的前沿。
export function stairFeet(rig, p) {
  const step = p.step,
    u = step.fraction;
  const dir = step.up ? 1 : -1,
    lead = step.index % 2 === 0 ? 1 : -1;
  const run = Math.abs(step.end.z - step.start.z);
  const rise = step.end.y + (step.end.level - step.start.level) * RISE - step.start.y;
  // Q 版角色单腿短于两级间距，采用一脚先登、另一脚并步的步式。下楼先伸脚再下降。
  function footTarget(sign) {
    const f = Math.max(0, Math.min(1, u * 2 - (sign === lead ? 0 : 1)));
    const lift = Math.sin(Math.PI * f);
    const stride = smooth((f - (step.up ? 0.211 : 0)) / 0.789);
    const climb = step.up ? smooth(f / 0.421) : smooth((f - 0.579) / 0.421);
    return { sign, z: run * (stride - u), y: 0.062 + rise * (climb - u) + lift * 0.051, lift };
  }
  const a = footTarget(lead),
    b = footTarget(-lead);
  // 取两腿都能够到的支撑高度，膝盖按实测腿长弯曲。摆动脚抬起时躯干轻微偏向支撑脚。
  const mid = (a.z + b.z) / 2;
  // 按支撑腿长度限制骨盆高度，避免脚掌离地。
  const ceiling = (leg) => leg.y + 0.017 + Math.sqrt(Math.max(0, 0.238 ** 2 - (leg.z - mid) ** 2));
  const body = Math.min(0.304, ceiling(a), ceiling(b));
  rig.pelvis(0.014 * lead * (b.lift - a.lift), body, mid);
  rig.bend('Spine', 0.096 * dir);
  for (const leg of [a, b]) rig.foot(leg.sign, leg.sign * 0.073, leg.y, leg.z, 1, -0.138 * leg.lift);
  rig.bend('ArmL', lead * 0.31 * Math.sin(u * Math.PI));
  rig.bend('ArmR', -lead * 0.31 * Math.sin(u * Math.PI));
}
// 实际跨距与根部位移保持同步。支撑期鞋跟向后，离地期脚尖向前。
export function strideFeet(rig, cycle, run = false, planted = 0) {
  const pace = run ? 0.493 : 0.455;
  const bounce = Math.cos(4 * Math.PI * cycle);
  rig.pelvis(0, (run ? 0.299 : 0.294) - bounce * (run ? 0.017 : 0.009), 0);
  if (run) rig.bend('Spine', 0.173);
  for (const sign of [-1, 1]) {
    const f = (cycle + (sign > 0 ? 0 : 0.5)) % 1;
    const support = run ? 0.391 : 0.5;
    const air = Math.max(0, (f - support) / (1 - support));
    // 停在双支撑附近，保留脚掌的前后落点，只收完最后少量抬脚高度。
    const lift = Math.sin(air * Math.PI) * (1 - planted);
    const z = f < support ? (support * 0.5 - f) * pace : (smooth(air) - 0.5) * pace * support;
    rig.foot(sign, sign * 0.073, 0.063 + (run ? 0.121 : 0.057) * lift, z, 1, (run ? 0.47 : 0.21) * lift);
    const swing = Math.cos(Math.PI * 2 * f);
    if (run) rig.hand(sign, sign * 0.156, 0.437 + 0.054 * swing, 0.078 - 0.133 * swing);
    else rig.bend(sign > 0 ? 'ArmL' : 'ArmR', 0.33 * swing * (1 - planted));
  }
}
