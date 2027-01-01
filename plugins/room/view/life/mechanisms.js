import * as T from '../vendor/three.module.min.js';
import { batchDetails } from '../materials.js';
import { RISE } from '../layout.js';
import { activityTiming } from './poses.js';

const moving = new WeakMap();
// 在合批前把部件登记到所属家具。保持原始局部轴心，使脚踏、琴键、转盘可单独运动。
export function mechanism(owner, object, animate, merge = true) {
  if (!moving.has(owner)) moving.set(owner, []);
  moving.get(owner).push({ object, animate, merge });
  return object;
}
// 物件底座仍按原材质合批，只有会动的部分进入第二次深度绘制。
export function movingFurniture(world) {
  const machines = new Map();
  // 可动部件独立于楼层根节点绘制，摆放和撤销时与静态家具共用同一变换。
  function position(piece, g) {
    const device = machines.get(piece.id);
    if (!device) return;
    device.level = piece.level;
    device.base.position.copy(g.position);
    if (piece.level) device.base.position.y += (piece.level - 1) * RISE;
    else device.base.visible = false;
    device.base.rotation.copy(g.rotation);
    device.base.updateWorldMatrix(true, true);
  }
  // 分离前记录相对家具的矩阵，不能把旋转过的键盘与屏幕移回世界原点。
  function collect(g, piece, pickable) {
    const movers = moving.get(g);
    if (!movers) return;
    const base = new T.Group();
    world.add(base);
    g.updateWorldMatrix(true, true);
    for (const { object, merge } of movers) {
      const parent = new T.Group();
      parent.matrix.copy(g.matrixWorld).invert().multiply(object.parent.matrixWorld);
      parent.matrix.decompose(parent.position, parent.quaternion, parent.scale);
      base.add(parent);
      parent.add(object);
      if (merge && object.isGroup) batchDetails(object);
      object.traverse((m) => {
        if (!m.isMesh) return;
        m.castShadow = false;
        if (m.material.transparent) return;
        m.userData.piece = piece;
        pickable.push(m);
      });
    }
    machines.set(piece.id, { base, level: piece.level, movers, last: null });
    position(piece, g);
    moving.delete(g);
  }
  // 把角色当前实际动作传给器材，离开后归位一次，不持续重绘休眠显示器。
  function update(floor, uses, drinks) {
    for (const [id, device] of machines) {
      device.base.visible = device.level > 0 && (!floor || floor === device.level);
      if (!device.base.visible) continue;
      const p = uses?.get(id);
      const fill = drinks?.[id];
      if (!p && device.last === false && device.fill === fill) continue;
      const sample = p ? activityTiming(p) : { t: 0, angle: 0, weight: 0, lift: 0 };
      sample.fill = device.fill = fill;
      for (const { object, animate } of device.movers) animate(object, sample, p);
      device.last = !!p;
    }
  }
  return { collect, position, update, root: (id) => machines.get(id)?.base };
}
