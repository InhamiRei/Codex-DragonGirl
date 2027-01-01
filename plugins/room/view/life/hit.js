import * as T from '../vendor/three.module.min.js';
import { RISE } from '../layout.js';
import { fittings } from './stations.js';
import { mountById } from '../decoration/mounts.js';

// 固定物用独立体积与真实家具射线比较。墙、玻璃和顶部吊灯剖开时不拦截画面中背后的家具。
export function furnitureHit(scene) {
  const entries = fittings.filter(f => !mountById.has(f.id)).map(({ id, x, y, z, w, h, d, level }) => ({
    id,
    level,
    box: new T.Box3().setFromCenterAndSize(
      new T.Vector3(x, (level - 1) * RISE + y, z),
      new T.Vector3(w, h, d),
    ),
  }));
  const position = new T.Vector3();
  // 固定陈设的可见性与建筑剖面共用同一判断。
  function visible(id, lens) {
    const { camera, target } = lens;
    const { x, z } = camera.position;
    const high = Math.hypot(x - target.x, z - target.z) < 0.18 * (camera.position.y - target.y);
    if (id.startsWith('curtain')) {
      const turn = +id[8];
      return !high && (turn === 0 ? z > -5.65 : turn === 1 ? x > -7.9 : z < 3.65 && target.z < 3.65);
    }
    if (['diningLight', 'billiardLights'].includes(id))
      return !high && scene.sets.get(scene.level).house.overhead.some((g) => g.visible);
    if (id === 'shower' && scene.sets.get(scene.level).house.screens.some(({ node }) => !node.visible))
      return false;
    if (['bathMirror', 'gymMirror', 'libraryLight', 'lift'].includes(id))
      return !high && z > -5.65;
    if (id === 'corridorLightL' || id === 'corridorLightR') return scene.sets.get(1).house.lampWall.visible;
    if (id === 'frontDesk') return !high && !lens.wide() && x > 1.5 && target.x > 1.5;
    return true;
  }
  // 先测试家具本身，再找更靠镜头的固定物。近处实体墙不可隔墙指挥。
  function pick(place, level, x, y) {
    if (place !== 'home' || !level) return null;
    const lens = scene.active.lens,
      cast = lens.cast(x, y);
    const set = scene.sets.get(level);
    const nearest = cast.intersectObjects(set.pickable, false)
      .find(({ object }) => !object.userData.piece.mount || scene.groups.get(object.userData.piece.id).visible);
    let found = nearest?.object.userData.piece?.id ?? null;
    let best = nearest?.distance ?? Infinity;
    for (const { id, box, level: n } of entries) {
      if (n !== level || !visible(id, lens) || !cast.ray.intersectBox(box, position)) continue;
      const distance = cast.ray.origin.distanceTo(position);
      if (distance < best) {
        found = id;
        best = distance;
      }
    }
    if (!found) return null;
    if (nearest?.object.userData.piece.id === found) {
      for (const { full } of set.house.sections) {
        if (full.visible) {
          const wall = cast.intersectObject(full)[0];
          if (wall && wall.distance + 0.05 < best && !wall.object.material.transparent) return null;
        }
      }
    }
    return found;
  }
  return pick;
}

// 定位时检测正在使用的真实模型。只在目标或观察模式改变时选角度，不在每一帧重新选。
export function clearPortrait(scene, rig, preferred, automatic = false, underQuilt = false) {
  const room = scene.sets.get(scene.level);
  if (!room || !rig?.root.visible) return preferred;
  const lens = scene.active.lens,
    base = lens.camera.position.clone().sub(lens.target);
  const [yaw, pitch] = preferred ?? [
    Math.atan2(base.x, base.z),
    T.MathUtils.clamp(Math.asin(base.y / base.length()), 0.42, 0.98),
  ];
  const mesh = room.pickable.filter(m => !m.userData.piece?.mount || scene.groups.get(m.userData.piece.id).visible);
  // 楼梯扶手也会遮挡镜头。剖开后消失的墙体和透明玻璃不作为实心遮挡物。
  for (const flight of scene.stairs)
    flight.root.traverseVisible((obj) => {
      if (obj.isMesh && !obj.material.transparent) mesh.push(obj);
    });
  // 半墙在剖切时仍然保留。按当前柜门、器材和踏步的位置取样，避免使用合批前的边界。
  for (const { trim } of room.house.sections)
    trim.traverse((obj) => {
      if (obj.isMesh && !obj.material.transparent) mesh.push(obj);
    });
  for (const obj of mesh) obj.updateWorldMatrix(true, false);
  const focus = rig.root.position.clone();
  focus.y += 0.649;
  const head = rig.bones.Head.getWorldPosition(new T.Vector3());
  head.y += 0.226;
  const samples = [
    [head, 6],
    [head.clone(), 2],
    [head.clone(), 2],
    [head.clone().add(new T.Vector3(0, 0.16, 0)), 2],
    [head.clone().add(new T.Vector3(0, -0.14, 0)), 3],
    [rig.bones.Chest.getWorldPosition(new T.Vector3()), 3],
    [rig.bones.HandL.getWorldPosition(new T.Vector3()), 1],
    [rig.bones.HandR.getWorldPosition(new T.Vector3()), 1],
  ];
  // 睡觉本来就要盖住身体，选择镜头时只检查脸部，不会为了寻找被下的双手绕到衣柜后面。
  if (underQuilt) samples.length = 5;
  const cast = new T.Raycaster(),
    hits = [],
    eye = new T.Vector3(),
    delta = new T.Vector3();
  // 只考虑在人物前方的真实表面，忽略角色背后的柜板、靠垫和地板。
  function score(angle, tilt) {
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    const distance = Math.min(12.8, base.length());
    const h = Math.cos(tilt) * distance;
    eye.set(focus.x + sin * h, focus.y + Math.sin(tilt) * distance, focus.z + cos * h);
    for (const side of [-1, 1])
      samples[side < 0 ? 1 : 2][0].set(head.x + cos * side * 0.167, head.y, head.z - sin * side * 0.167);
    let blocked = 0;
    for (const [target, weight] of samples) {
      delta.subVectors(target, eye);
      cast.far = delta.length() - (weight === 1 ? 0.066 : 0.16);
      cast.set(eye, delta.normalize());
      for (const obj of mesh) {
        hits.length = 0;
        if (cast.intersectObject(obj, false, hits).length) {
          blocked += weight;
          break;
        }
      }
    }
    return blocked;
  }
  let best = score(yaw, pitch);
  if (best === 0) return automatic && !underQuilt ? null : preferred;
  let angle = [yaw, pitch];
  // 先略微抬高或移向两侧，仍被柜门、灯罩遮住时才绕到另一面。
  for (const [turn, lift] of [
    [0, 0.247],
    [0.47, 0.09],
    [-0.47, 0.09],
    [0.96, 0.145],
    [-0.96, 0.145],
    [1.43, 0],
    [-1.43, 0],
    [2.15, 0.19],
    [-2.15, 0.19],
    [0, 0.55],
  ]) {
    const high = Math.min(1.116, pitch + lift);
    const loss = score(yaw + turn, high) + Math.abs(turn) * 0.46 + lift;
    if (loss < best) {
      best = loss;
      angle = [yaw + turn, high];
    }
    if (best < 1) break;
  }
  return angle;
}
