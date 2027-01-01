import { LEFT, RIGHT, REAR, levels, pieces, itemById, fits, fixtures, footprint, isMat, furniturePairs } from '../layout.js';
import { blocksMount, mountById, mountIds, mountLevel, validMount } from './mounts.js';

// 仅互动位不可分的物件结成固定组合。0 代表收纳中，保留末次位置以恢复自定义间距。
export const members = (id) => furniturePairs.find((ids) => ids.includes(id)) ?? [id];
export const homeFloors = () => Object.fromEntries(pieces.map(({ id, level }) => [id, level]));
export const placedOn = (floors, level) => pieces.filter(({ id }) => floors[id] === level);
export const clean = (n) => Math.round(n * 1e9) / 1e9;
export const same = (a, b) => a.every((n, i) => n === b[i]);
export const sameMount = (a, b) => a === b || !!(a && b && a.wall === b.wall && a.side === b.side && a.u === b.u && a.y === b.y);
export const sameMounts = (a, b) => a === b || mountIds.every((id) => sameMount(a[id], b[id]));
export const floorOf = ({ floors, mounts }, id) => floors[id] ?? mountLevel(mounts[id]);
// 只为栏位、诊断和批量操作派生归属，墙面坐标不混入地面家具存档。
export function displayFloors(floors, mounts) {
  const lookup = { ...floors };
  for (const id of mountIds) lookup[id] = mountLevel(mounts[id]);
  return lookup;
}

// 支点可为主件或配件。旋转时只吸附支点，其他成员按实际相对位置变换。
export function transform(poses, id, pose) {
  const [a, b, r] = poses[id], steps = (pose[2] - r + 4) % 4;
  const changes = { [id]: pose };
  for (const key of members(id)) {
    if (key === id) continue;
    const [x, z, turn] = poses[key];
    let dx = x - a, dz = z - b;
    for (let i = 0; i < steps; i++) [dx, dz] = [dz, -dx];
    changes[key] = [clean(pose[0] + dx), clean(pose[1] + dz), (turn + steps) % 4];
  }
  return changes;
}

// 组合移开后在目标层一次校验。占地、地毯规则和禁放区都使用现版布局数据。
export function placement(poses, floors, level, id, pose, mounts) {
  if (mountById.has(id)) {
    const valid = mountLevel(pose) === level && validMount(id, pose, mounts, poses, floors);
    return { pose, changes: { [id]: pose }, valid };
  }
  const changes = transform(poses, id, pose);
  const occupants = placedOn(floors, level).filter((p) => !Object.hasOwn(changes, p.id));
  const moved = Object.keys(changes).map((key) => ({ ...itemById.get(key), level }));
  occupants.push(...moved);
  const trial = moved.length === 1 ? poses : { ...poses, ...changes };
  const valid = moved.every((p) => fits(trial, p, changes[p.id], false, occupants) &&
    (!mounts || !blocksMount(p, changes[p.id], mounts)));
  return { pose, changes, valid };
}

// 网格固定于世界原点。平行且有重叠段的边在 3.5 厘米内优先贴合。
export function snapped(poses, floors, level, id, x, z, turn) {
  const near = [0.035, 0.035], delta = [0, 0];
  const group = transform(poses, id, [x, z, turn]);
  const targets = placedOn(floors, level).filter((p) => !Object.hasOwn(group, p.id));
  function offer(axis, amount) {
    if (Math.abs(amount) < near[axis]) {
      near[axis] = Math.abs(amount);
      delta[axis] = amount;
    }
  }
  for (const [key, pose] of Object.entries(group)) {
    const piece = itemById.get(key);
    const [a, b, w, d] = footprint(piece, pose);
    offer(0, LEFT + 0.09 + w / 2 - a);
    offer(0, RIGHT - 0.09 - w / 2 - a);
    offer(1, REAR + 0.09 + d / 2 - b);
    offer(1, levels[level - 1].edge - 0.09 - d / 2 - b);
    function edges([u, v, width, depth]) {
      if (Math.abs(v - b) < (d + depth) / 2) offer(0, u - a + Math.sign(a - u) * (w + width) / 2);
      if (Math.abs(u - a) < (w + width) / 2) offer(1, v - b + Math.sign(b - v) * (d + depth) / 2);
    }
    for (const box of fixtures[level - 1]) edges(box);
    for (const other of targets) if (isMat(piece) === isMat(other)) edges(footprint(other, poses[other.id]));
  }
  const axis = (n, i) => near[i] < 0.035 ? clean(n + delta[i]) : Math.round(n * 10) / 10;
  return [axis(x, 0), axis(z, 1), turn];
}
