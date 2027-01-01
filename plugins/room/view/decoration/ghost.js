import * as T from '../vendor/three.module.min.js';

// 只替换选中实例的材质引用。红影包括从模型分离的琴键、柜门等活动件，
// 不重建几何，也不改同款家具正在使用的共享材质。
export function placementGhost(roots) {
  const red = new T.MeshLambertMaterial({
    color: 0xff354d, emissive: 0xc50921, toneMapped: false,
    transparent: true, opacity: 0.39, depthWrite: false, depthTest: false,
  });
  const hidden = new T.MeshBasicMaterial({ visible: false });
  const active = new Map();
  function tint(mat) {
    return mat.visible === false || !mat.colorWrite ? hidden : red;
  }
  function show(ids) {
    for (const [id, entries] of active) {
      if (ids.includes(id)) continue;
      for (const { root, parts } of entries) {
        delete root.userData.placementGhost;
        for (const { object, material, castShadow, renderOrder } of parts) {
          object.material = material;
          object.castShadow = castShadow;
          object.renderOrder = renderOrder;
        }
      }
      active.delete(id);
    }
    for (const id of ids) {
      if (active.has(id)) continue;
      const entries = [];
      for (const root of roots(id)) {
        if (!root) continue;
        root.userData.placementGhost = true;
        const parts = [];
        root.traverse((object) => {
          if (!object.isMesh && !object.isSprite) return;
          const { material, castShadow, renderOrder } = object;
          parts.push({ object, material, castShadow, renderOrder });
          // 光晕和脚下的软阴影不能染成一整片红色矩形。
          const shadow = object.geometry?.type === 'PlaneGeometry' && material.transparent && material.map;
          object.material = object.isSprite || shadow ? hidden :
            Array.isArray(material) ? material.map(tint) : tint(material);
          object.castShadow = false;
          object.renderOrder = 4;
        });
        entries.push({ root, parts });
      }
      active.set(id, entries);
    }
  }
  function dispose() {
    show([]);
    red.dispose();
    hidden.dispose();
  }
  return { show, dispose };
}
