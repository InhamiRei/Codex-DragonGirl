import * as T from './vendor/three.module.min.js';
import { random, texture, timber, batchDetails } from './materials.js';
import { levels, LEFT, RIGHT, REAR, entrance } from './layout.js';
import { aperture, stairGuards } from './stairs.js';
import { mountWalls } from './decoration/mounts.js';

// 截取地板矩形并减掉梯井，同一算法用于楼板承重层和面层。
export function slabParts(rect, slot) {
  if (!slot) return [rect];
  const [l, r, a, b] = rect;
  const x0 = Math.max(l, slot.left),
    x1 = Math.min(r, slot.right);
  const z0 = Math.max(a, slot.rear),
    z1 = Math.min(b, slot.front);
  if (x0 >= x1 || z0 >= z1) return [rect];
  return [
    [l, x0, a, b],
    [x1, r, a, b],
    [x0, x1, a, z0],
    [x0, x1, z1, b],
  ].filter(([l, r, a, b]) => r - l > 0.0001 && b - a > 0.0001);
}

// 使用室内空间的米制 UV 坐标，切除楼梯洞口后地板拼缝仍然连续。
function finishFloor(parent, kit, rect, slot, material, tileW, tileD, y = 0) {
  for (const [left, right, back, front] of slabParts(rect, slot)) {
    const width = right - left,
      depth = front - back;
    const plane = new T.PlaneGeometry(width, depth);
    const { position, uv } = plane.attributes;
    for (let i = 0; i < position.count; i++)
      uv.setXY(
        i,
        (position.getX(i) + width / 2 + left) / tileW,
        (position.getY(i) - depth / 2 - back) / tileD,
      );
    const floor = kit.mesh(parent, plane, material, left + width / 2, y, back + depth / 2);
    floor.rotation.x = -Math.PI / 2;
    floor.castShadow = false;
  }
}

// 不同楼层分别使用橡木、橡胶拼砖、石材及户外防腐木。
export function finishes(kit) {
  const { surface } = kit;
  // 用成组拼缝、矿物碎屑和细小色差区分地砖。
  function tile(gym) {
    const rng = random(gym ? 964 : 541);
    return texture(512, 512, (c, w, h) => {
      c.fillStyle = gym ? '#393d45' : '#8a9d9d';
      c.fillRect(0, 0, w, h);
      for (let x = 0; x < 4; x++)
        for (let y = 0; y < 4; y++) {
          const palette = gym ? ['#5d6466', '#595e62', '#606569'] : ['#b6c8bf', '#b2c4bd', '#a9bebc'];
          c.fillStyle = palette[Math.floor(rng() * palette.length)];
          c.fillRect(128 * x + 1, 128 * y + 1, 126, 126);
          c.fillStyle = '#ffffff26';
          c.fillRect(128 * x + 1, 128 * y + 1, 126, 1);
        }
      for (let i = 0; i < 30000; i++) {
        c.fillStyle = ['#2e34394a', '#fff4d046', '#c7d9d749', '#d2a47445'][i % 4];
        c.fillRect(rng() * w, rng() * h, rng() * 1.8, rng() * 1.8);
      }
    });
  }
  // 用同一纹理控制表面反光和微小的立体起伏。
  function sheet(map, color, roughness, bumpScale) {
    return surface(color, { map, roughness, bumpMap: map, bumpScale });
  }
  // 户外大砖有错缝、浅色孔洞、细砂骨料和磨圆的边缘。
  function terraceStone() {
    const seed = random(664);
    return texture(1024, 768, (c, w, h) => {
      c.fillStyle = '#817669';
      c.fillRect(0, 0, w, h);
      for (let row = 0; row < 4; row++)
        for (let j = -1; j < 4; j++) {
          const x = j * 256 + (row % 2) * 128,
            z = row * 192;
          c.fillStyle = ['#c2b9a7', '#cbc1b4', '#bcb3a5', '#cfc7b9', '#c7b9a9'][Math.floor(seed() * 5)];
          c.fillRect(x + 1, z + 1, 254, 190);
          c.fillStyle = '#e1d8c9';
          c.fillRect(x + 2, z + 1, 253, 1.6);
          for (let k = 0; k < 550; k++) {
            c.fillStyle = seed() < 0.46 ? '#6554431a' : '#e1d4c840';
            c.fillRect(x + seed() * 256, z + seed() * 192, 1.7 + seed() * 5, 0.48 + seed() * 1.1);
          }
        }
      for (let j = 0; j < 38500; j++) {
        c.fillStyle = seed() > 0.5 ? '#41393324' : '#fffbef76';
        c.fillRect(seed() * w, seed() * h, 0.5 + seed() * 1.92, seed() * 2.47);
      }
    });
  }
  const oak = timber(),
    deck = timber(true),
    rock = terraceStone();
  return {
    oak: sheet(oak, '#fff6ed', 0.52, 0.004),
    smoked: sheet(oak, '#dbc2ae', 0.48, 0.004),
    deck: sheet(deck, '#d1bca6', 0.76, 0.011),
    travertine: sheet(rock, '#e7e8e4', 0.65, 0.008),
    tile: sheet(tile(false), '#fbffff', 0.42, 0.005),
    rubber: sheet(tile(true), '#e4f0ea', 0.85, 0.009),
  };
}

// 楼板同时保留双层金属包边和露台下缘的结构厚度。
function buildSlab(parent, kit, level, finish) {
  const { group, block, brass } = kit;
  const deck = group(parent);
  const { edge, glass } = levels[level - 1],
    slot = aperture(level);
  for (const [x1, x2, z1, z2] of slabParts([LEFT - 0.079, RIGHT + 0.079, REAR - 0.079, edge + 0.079], slot)) {
    block(deck, (x1 + x2) / 2, -0.179, (z1 + z2) / 2, x2 - x1, 0.348, z2 - z1, '#373844');
  }
  // 立边单独放置，不把收口的装饰条穿过楼梯开口。
  for (const [y, h, color] of [
    [-0.06, 0.105, '#815c47'],
    [-0.133, 0.024, brass],
    [-0.298, 0.084, '#282d39'],
  ]) {
    for (const z of [REAR - 0.081, edge + 0.081]) block(deck, 0.65, y, z, 17.27, h, 0.012, color);
    for (const x of [LEFT - 0.081, RIGHT + 0.081])
      block(deck, x, y, (edge + REAR) / 2, 0.012, h, edge - REAR + 0.172, color);
  }
  finishFloor(
    deck,
    kit,
    [LEFT, RIGHT, REAR, glass],
    slot,
    level === 3 ? finish.smoked : finish.oak,
    6.1,
    2.9,
  );
  if (glass < edge) finishFloor(deck, kit, [LEFT, RIGHT, glass, edge], slot, finish.travertine, 4.56, 3.06);
  if (level === 1) {
    // 起居室与露台之间是三道推拉门轨道。石材分隔带与嵌入式户外木台保持齐平。
    for (const [a, b] of [
      [LEFT + 0.159, -1.218],
      [1.685, RIGHT - 0.158],
    ]) {
      finishFloor(deck, kit, [a, b, glass + 0.253, edge - 0.163], null, finish.deck, 4.46, 3.053, 0.005);
      for (const x of [a, b])
        block(deck, x, 0.007, (glass + edge) / 2 + 0.045, 0.022, 0.011, edge - glass - 0.41, brass);
    }
    for (const z of [glass + 0.058, glass - 0.046, glass + 0.008])
      block(deck, 0.65, 0.023, z, 17.098, 0.012, 0.012, brass);
  }
  if (level === 1) finishFloor(deck, kit, [-1.62, 1.5, REAR, -1.17], slot, finish.tile, 1.78, 1.78, 0.006);
  if (level === 2) finishFloor(deck, kit, [LEFT, -1.35, REAR, edge], slot, finish.rubber, 2.76, 2.76, 0.006);
  if (level === 3) {
    // 露天花园中央石材路与两面的木台齐平，留出上楼通道。
    finishFloor(deck, kit, [LEFT, -1.1, glass, edge], slot, finish.deck, 6.25, 2.95, 0.008);
    finishFloor(deck, kit, [2.14, 6.6, glass, edge], slot, finish.deck, 6.25, 2.95, 0.008);
  }
  if (slot)
    for (const x of [slot.left - 0.013, slot.right + 0.013]) {
      block(deck, x, -0.069, (slot.front + slot.rear) / 2, 0.032, 0.153, slot.front - slot.rear, brass);
    }
  batchDetails(deck);
  return deck;
}

// 窗帘用连续的褶皱曲面，收束的腰线和垂坠的下摆在侧面也有厚度。
function curtain(parent, kit, sign, width, color) {
  const { mesh, rod, brass } = kit;
  const geo = new T.PlaneGeometry(1, 1, 60, 18),
    p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5,
      v = p.getY(i) + 0.5;
    const fold = Math.cos(u * 11 * Math.PI + 0.36 * Math.sin(v * 5));
    const gathered = Math.exp(-Math.pow((v - 0.38) * 5, 2));
    const x = sign * (width / 2 - 0.035 - u * (0.65 - 0.345 * gathered + 0.093 * (1 - v)));
    const z = 0.171 + (0.068 - 0.03 * gathered) * fold + 0.025 * Math.sin(8 * v + 3 * u);
    p.setXYZ(i, x, 0.079 + 2.887 * v + 0.016 * fold * (1 - v), z);
  }
  geo.computeVertexNormals();
  const item = mesh(parent, geo, color, 0, 0, 0);
  item.castShadow = false;
  item.userData.independent = true;
  const tie = rod(
    parent,
    [sign * (width / 2 - 0.346), 1.153, 0.217],
    [sign * (width / 2 - 0.027), 1.15, 0.248],
    0.019,
    brass,
  );
  tie.userData.independent = true;
  // 在窗帘固定端拉开褶皱，不缩放相邻玻璃或带动窗框。
  return (value) => {
    const scale = value ? Math.min(3.02, width * 0.587) : 1;
    item.scale.x = scale;
    item.position.x = sign * (width / 2 - 0.035) * (1 - scale);
    tie.visible = !value;
  };
}

// 自动剖墙只检查从取景点到镜头的有限视线。穿过门洞、墙外或墙顶时保留完整隔墙。
export function fullPartition(wall, camera, target, base, { wallMode = 'auto', stack, high }) {
  if (stack || wallMode === 'low') return false;
  if (wallMode === 'full') return true;
  if (high) return false;
  // 两种室内墙段分别沿 Z 和 X 轴排列，墙高相对于所在楼层。
  const axis = wall.mode === 'divider' ? 'x' : 'z';
  const along = axis === 'x' ? 'z' : 'x';
  const distance = camera[axis] - target[axis];
  if (Math.abs(distance) < 1e-6) return true;
  const t = (wall[axis] - target[axis]) / distance;
  if (t <= 0 || t >= 1) return true;
  const offset = target[along] + (camera[along] - target[along]) * t - wall[along];
  const height = target.y + (camera.y - target.y) * t - base;
  return Math.abs(offset) > wall.width / 2 || height < 0 || height > wall.height;
}

// 每层独立的墙面、玻璃构件、栏杆和固定陈设共享剖切状态。
export function shell(parent, kit, level, finish) {
  const { wood, darkWood, brass, bulb, glass, ink, cream, surface, group, block, rod } = kit;
  const slab = buildSlab(parent, kit, level, finish);
  stairGuards(parent, kit, level);
  const fixed = group(parent),
    walls = [],
    overhead = [],
    screens = [];
  const drapes = new Map();
  const drape = surface('#f0e3d6', { side: T.DoubleSide });
  const { edge, glass: front } = levels[level - 1];
  // 临近相机的一面保留细边或低墙，整屋环绕时从不同方向都能看清室内。
  function wall(x, z, width, rotation, mode, finish = '#e4d5bd', h = 2.994, low = 0.735, id = null) {
    const base = group(parent, x, 0, z, rotation);
    const full = group(base),
      trim = group(base);
    const interior = mode === 'divider' || mode === 'inside';
    if (finish) {
      // 墙芯从踢脚板顶面开始，两个端面不再共面叠色。完整墙和剖切矮墙共用同一条接缝。
      const plinth = 0.147;
      block(full, 0, (h + plinth) / 2, 0, width, h - plinth, 0.118, finish);
      block(full, 0, h - 0.014, 0, width + 0.018, 0.067, 0.147, '#443d42');
      block(full, 0, plinth / 2, 0, width, plinth, 0.148, darkWood);
      if (interior) {
        block(trim, 0, (low + plinth) / 2, 0, width, low - plinth, 0.117, finish);
        block(trim, 0, low + 0.017, 0, width + 0.012, 0.047, 0.158, wood, 0.011);
        block(trim, 0, plinth / 2, 0, width, plinth, 0.134, darkWood);
        if (mode === 'inside' && width > 0.88) {
          const n = Math.floor(width / 0.079);
          for (let i = 1; i < n; i++)
            block(
              trim,
              (i * width) / n - width / 2,
              (low + plinth) / 2,
              0,
              0.031,
              low - plinth,
              0.134,
              '#9a6a50',
            );
        }
      } else block(trim, 0, 0.042, 0, width, 0.079, 0.113, darkWood);
    } else block(trim, 0, 0.016, 0, width, 0.027, 0.087, '#594f50');
    walls.push({ full, trim, mode, x, z, interior, width, solid: !!finish, rotation, height: h, id });
    return full;
  }
  // 实墙使用语义编号。玻璃、栏杆和公共区域不提供挂件定位点。
  function solidWall(id, x, z, width, rotation, mode, finish, h, low) {
    return wall(x, z, width, rotation, mode, finish, h, low, id);
  }
  function mountWall(id, mode, finish, h, low) {
    const { x, z, width, yaw } = mountWalls.get(id);
    return solidWall(id, x, z, width, yaw, mode, finish, h, low);
  }
  // 独立窗格及内侧的小压条在近距离保持清晰，朝镜头一侧自动剖开。
  function glazing(x, z, w, turn, mode, count, curtains = false) {
    const g = wall(x, z, w, turn, mode, null);
    for (let j = 0; j < count; j++) {
      const mx = ((j + 0.5) * w) / count - w * 0.5;
      block(g, mx, 1.53, -0.018, w / count - 0.034, 2.892, 0.01, glass);
      block(g, mx, 0.113, 0, w / count - 0.024, 0.029, 0.055, brass);
    }
    for (let j = 0; j <= count; j++) {
      const wide = j === 0 || j === count;
      block(g, (w * j) / count - w / 2, 1.512, 0, wide ? 0.081 : 0.044, 3.018, 0.082, ink);
      block(g, (w * j) / count - w / 2 - 0.017, 1.512, 0.047, 0.009, 2.917, 0.01, '#887564');
    }
    for (const y of [0.041, 2.988]) block(g, 0, y, 0, w + 0.085, 0.078, 0.104, ink);
    block(g, 0, 2.921, 0.012, w, 0.019, 0.081, brass);
    if (curtains)
      for (const sign of [-1, 1]) {
        const key = 'curtain' + level + Math.round((turn * 2) / Math.PI) + sign;
        drapes.set(key, curtain(g, kit, sign, w, drape));
      }
    return g;
  }
  // 厚实的玻璃栏板和扶手沿露台边界连续布置，基脚灯与立柱一一对应。
  function rail(x, z, w, rot, n) {
    const g = group(fixed, x, 0, z, rot);
    block(g, 0, 0.053, 0, w, 0.093, 0.079, '#47444a');
    block(g, 0, 1.057, 0, w, 0.049, 0.068, '#373344', 0.014);
    block(g, 0, 1.082, 0.009, w, 0.009, 0.049, brass);
    for (let i = 0; i <= n; i++) {
      const u = (w * i) / n - w / 2;
      block(g, u, 0.549, 0, 0.035, 1.03, 0.045, ink);
      block(g, u, 0.134, 0, 0.066, 0.198, 0.072, ink);
      if (i < n) {
        block(g, u + w / n / 2, 0.567, 0, w / n - 0.029, 0.965, 0.012, glass);
        if (rot === 0) {
          block(g, u, 0.079, -0.039, 0.212, 0.075, 0.082, ink, 0.014);
          block(g, u, 0.087, -0.086, 0.161, 0.033, 0.018, bulb, 0.006);
        }
      }
    }
  }
  if (front < edge) {
    rail(0.65, edge, RIGHT - LEFT, 0, 13);
    for (const x of [LEFT, RIGHT]) rail(x, (front + edge) / 2, edge - front, Math.PI / 2, 3);
    block(fixed, 0.65, 0.007, front, RIGHT - LEFT, 0.014, 0.134, darkWood);
    block(fixed, 0.65, 0.016, front - 0.033, RIGHT - LEFT, 0.013, 0.014, brass);
    // 剖切保留两端门套和局部收边，让露台与室内的边界从正面也看得清。
    for (const s of [-1, 1]) {
      const jamb = group(fixed, 0.65 + s * 8.486, 0, front);
      block(jamb, 0, 1.51, 0, 0.133, 3.021, 0.186, ink, 0.012);
      block(jamb, -s * 0.072, 1.509, 0, 0.014, 2.953, 0.059, brass);
      block(jamb, -s * 0.079, 1.518, 0.068, 0.022, 2.861, 0.018, bulb);
    }
  }
  // 外墙、梯间边梁和整层窗框的高度一致，楼板底面严丝合缝。
  // 首层东墙真正留出入户通道，入口内外没有贯穿人物路线的隐藏玻璃。
  if (level === 1) {
    const [start, end] = entrance.passage;
    glazing(RIGHT, (REAR + start) / 2, start - REAR, -Math.PI / 2, 'right', 4);
    glazing(RIGHT, (end + 3.65) / 2, 3.65 - end, -Math.PI / 2, 'right', 2);
    for (const z of [start, end]) block(fixed, RIGHT, 1.507, z, 0.122, 3.014, 0.094, wood);
    block(fixed, RIGHT, 0.017, (start + end) / 2, 0.127, 0.024, end - start, brass);
  } else glazing(RIGHT, (REAR + 3.65) * 0.5, 3.65 - REAR, -Math.PI / 2, 'right', 7);
  glazing(7.839, REAR, 2.72, 0, 'back', 2);
  // 非水平物件的子树保留独立开关，俯视装修时不挡住可选家具。
  function suspended(x, z) {
    const g = group(parent, x, 0, z);
    overhead.push(g);
    return g;
  }
  // 隔间的高立件跟随墙体让出视线。低矮地台、水管和投影继续留在原位置。
  function partition(x, y, z, occludes) {
    const node = group(parent, x, y, z);
    screens.push({ node, occludes });
    return node;
  }
  // 剖面墙的可见性属于镜头，太阳投影属于房子。固定轮廓只引用已合并的几何数据。
  const casters = group(parent);
  casters.visible = false;
  const depthOnly = new T.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
  // 只在阴影贴图脏时启用投影副本，移动相机不产生额外的阴影重绘。
  function stableCast(part, cast) {
    part.updateWorldMatrix(true, true);
    const inverse = parent.matrixWorld.clone().invert();
    part.traverse((object) => {
      if (!object.isMesh || !object.castShadow) return;
      object.castShadow = false;
      if (!cast) return;
      const proxy = new T.Mesh(object.geometry, depthOnly);
      proxy.matrixAutoUpdate = false;
      proxy.matrix.multiplyMatrices(inverse, object.matrixWorld);
      proxy.castShadow = true;
      casters.add(proxy);
    });
  }
  // 合并固定构件时以可见性边界为单位，不跨越移动家具和楼梯。
  function complete() {
    batchDetails(fixed);
    for (const part of walls) {
      batchDetails(part.full);
      batchDetails(part.trim);
      const tall = !part.interior && part.mode !== 'front';
      stableCast(part.full, tall);
      stableCast(part.trim, !tall);
    }
    for (const { node } of screens) {
      batchDetails(node);
      stableCast(node, true);
    }
    for (const g of overhead) {
      batchDetails(g);
      stableCast(g, true);
    }
  }
  // 只改变几何体对相机的遮挡，保留灯光和投影。
  function cutaway(camera, target, { editing, wide, stack, below, wallMode }) {
    const high = Math.hypot(camera.x - target.x, camera.z - target.z) < 0.18 * (camera.y - target.y);
    const view = { wallMode, stack, high };

    for (const w of walls) {
      let visible = false;
      if (w.interior) {
        visible = fullPartition(w, camera, target, parent.position.y, view);
      } else if (!high) {
        switch (w.mode) {
          case 'back':
            visible = camera.z > w.z;
            break;
          case 'front':
            visible = camera.z < w.z && target.z < w.z;
            break;
          case 'left':
            visible = camera.x > w.x;
            break;
          case 'right':
            visible = camera.x < w.x;
            break;
        }
      }
      if (below && !w.interior) visible = true;

      // 试摆斜视显示虚化的原墙和窗框，俯视只留墙脚，门洞沿用原始分段。
      w.full.visible = editing ? !high : visible;
      w.trim.visible = editing || !visible;
      // 仅自动避让的遮挡段压到踢脚高度。全景与近景沿用同一高度，缩放不会突然切墙。
      if (editing) w.trim.scale.y = w.solid ? (w.interior ? 0.44 : 4) : 6;
      else w.trim.scale.y = w.interior && wallMode !== 'low' && !stack && !visible && !high ? 0.427 : 1;
    }
    for (const { node, occludes } of screens) node.visible = wide || stack || !occludes(camera, target);
    for (const g of overhead) {
      // 逐个估算吊灯与镜头到取景点的距离。被灯罩挡住的餐桌视野和台球桌视野自动剖开吊灯。
      let blocked = false;
      if (!wide && !stack) {
        const dx = camera.x - target.x,
          dz = camera.z - target.z;
        const span = dx * dx + dz * dz;
        for (const offset of [-0.72, 0, 0.72]) {
          const x = g.position.x + offset - target.x,
            z = g.position.z - target.z;
          const t = (x * dx + z * dz) / Math.max(0.001, span);
          const h = target.y - parent.position.y + (camera.y - target.y) * t;
          if (t > 0 && t < 1 && Math.hypot(x - t * dx, z - t * dz) < 0.696 && h > 1.04 && h < 3.34)
            blocked = true;
        }
      }
      g.visible =
        !editing && !high && !blocked && (wide || stack || Math.abs(target.z - g.position.z) < 2.63);
    }
  }
  return {
    fixed,
    slab,
    wall,
    solidWall,
    mountWall,
    glazing,
    suspended,
    partition,
    complete,
    cutaway,
    casters,
    sections: walls,
    drapes,
    overhead,
    screens,
  };
}
