import { entrance, flights, RISE, levels, LEFT, RIGHT, REAR, footprint, pieces } from '../layout.js';
import { steps } from '../stairs.js';
import { distance, point, walkGrid } from './routes.js';

// 保留真实门洞，不能复用禁止摆放的整块房间包围盒。四元组为中心与宽深。
const walls = [
  [
    [-1.62, -3.41, 0.15, 4.48],
    [1.5, -3.41, 0.15, 4.48],
    [6.48, -3.4, 0.18, 4.48],
    [-5.45, -1.17, 4.9, 0.14],
    [-1.045, -1.17, 1.13, 0.14],
    [1.045, -1.17, 0.902, 0.14],
    [3.078, -1.17, 3.156, 0.14],
    [6.138, -1.17, 0.68, 0.1],
    [-4.631, 3.65, 6.538, 0.1],
    [5.574, 3.65, 7.252, 0.1],
    [-7.2, 7.29, 1.3, 0.5],
    [8.35, 7.29, 1.57, 0.5],
    [-0.914, -5.238, 1.21, 0.7],
    [-1.12, -2.775, 0.77, 0.515],
    [0.942, -2.38, 0.81, 0.86],
    [-0.215, -4.84, 0.03, 1.39],
    [0.997, -4.097, 0.799, 0.036],
    [-1.46, -3.68, 0.12, 0.89],
    [RIGHT, (REAR + entrance.passage[0]) / 2, 0.12, entrance.passage[0] - REAR],
    [RIGHT, (entrance.front + entrance.passage[1]) / 2, 0.12, entrance.front - entrance.passage[1]],
    [10.638, 1.828, 1.727, 0.46],
    [9.492, 1.76, 0.32, 0.32],
    [10.63, entrance.doorZ, 2.86, 0.16],
  ],
  [
    [-1.35, -3.912, 0.15, 3.475],
    [-1.35, 1.35, 0.12, 4.599],
    [4.98, -3.28, 0.15, 4.727],
    [1.04, -0.91, 4.784, 0.15],
    [4.79, -0.91, 0.395, 0.15],
  ],
  [
    [-1.11, -3.59, 0.15, 4.125],
    [-4.99, -0.29, 5.82, 0.12],
    [3.8, -0.29, 4.16, 0.12],
    [8.134, 3.286, 1.875, 0.5],
    [-7.311, 3.247, 0.96, 0.5],
  ],
];
const flat = new Set(['rug', 'guestMat', 'patioMat', 'musicRug', 'yoga']);
export const homeStart = point(-0.69, 1.32);
// 根部比冠幅小的盆栽、斜放梯和器械按真实通行轮廓收边，保留头身净空。
export function furnitureBarriers(item, pose) {
  if (flat.has(item.kind)) return [];
  const [x, z, w, d] = footprint(item, pose);
  if (['plant', 'citrus', 'maple', 'fern', 'blossom', 'arcLamp', 'lamp'].includes(item.kind)) {
    return [[x, z, Math.min(w * 0.84, 0.68), Math.min(d * 0.84, 0.68)]];
  }
  if (item.kind === 'weights') {
    const turn = pose[2], sign = turn < 2 ? 1 : -1;
    const part = (dz, a, b) => turn % 2 ? [x + sign * dz, z, b, a] : [x, z + sign * dz, a, b];
    return [part(-0.37, 1.41, 1.62), part(0.68, 0.56, 0.71), part(-0.251, 2.13, 0.46)];
  }
  const margin = ['loungeSeat', 'deckChair', 'sofa', 'swing', 'wardrobe', 'guestBed', 'bed'].includes(item.kind)
    ? 0.022
    : 0.048;
  return [[x, z, w - margin, d - margin]];
}
// 一米方格仅作粗筛。代价只受 53 厘米内的障碍影响，桶内仍按原顺序精算每个轮廓。
const clearance = 0.53;
function obstacleBins(obstacles, right, edge) {
  const width = Math.ceil(right - LEFT), height = Math.ceil(edge - REAR);
  const bins = Array.from({ length: width * height }, () => []);
  for (const rect of obstacles) {
    const [x, z, w, d] = rect;
    const first = Math.max(0, Math.floor(x - LEFT - w / 2 - clearance));
    const last = Math.min(width - 1, Math.floor(x - LEFT + w / 2 + clearance));
    const top = Math.max(0, Math.floor(z - REAR - d / 2 - clearance));
    const bottom = Math.min(height - 1, Math.floor(z - REAR + d / 2 + clearance));
    for (let j = top; j <= bottom; j++)
      for (let i = first; i <= last; i++) bins[j * width + i].push(rect);
  }
  return (x, z) => bins[Math.floor(z - REAR) * width + Math.floor(x - LEFT)];
}
// 按地板材质计算鞋底标高，地毯和瑜伽垫可踩，卡在玻璃后的墙角不作为目的地。
export function homeGrid(layout, level, floors) {
  const obstacles = walls[level - 1].slice();
  const rugs = [];
  const upper = level > 1,
    edge = levels[level - 1].edge;
  for (const f of flights)
    if (f.from === level || f.to === level) {
      obstacles.push([f.x, (f.start + f.end) / 2, f.width + 0.065, Math.abs(f.end - f.start) + 0.082]);
    }
  // 楼梯背面与电梯走廊之间的角落没有通往室内的出口。
  if (level === 1) obstacles.push([8.48, -2.15, 1.39, 4.68]);
  const barriers = obstacles.map((rect) => ({ id: null, rect }));
  for (const p of pieces) {
    if ((floors?.[p.id] ?? p.level) !== level) continue;
    const pose = layout[p.id];
    for (const rect of furnitureBarriers(p, pose)) {
      obstacles.push(rect);
      barriers.push({ id: p.id, rect });
    }
    if (flat.has(p.kind)) {
      const [x, z, w, d] = footprint(p, pose);
      rugs.push({ x, z, w, d, y: p.kind === 'yoga' ? 0.052 : 0.033 });
    }
  }
  const nearby = obstacleBins(obstacles, upper ? RIGHT : entrance.right, edge);
  // 路线通过成本随净空变化，使墙体拐角留有转身空间。
  function cost(x, z) {
    if (x < LEFT + 0.34 || x > (upper ? RIGHT : entrance.right) - 0.34 || z < REAR + 0.34 || z > edge - 0.34)
      return 0;
    if (!upper && x > RIGHT - 0.31 && (z < entrance.doorZ + 0.308 || z > entrance.front - 0.31)) return 0;
    const boxes = nearby(x, z);
    let gap = clearance;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      const dx = Math.abs(x - box[0]) - box[2] * 0.5,
        dz = Math.abs(z - box[1]) - box[3] * 0.5;
      if (dx > gap || dz > gap) continue;
      const g = dx > 0 && dz > 0 ? Math.sqrt(dx * dx + dz * dz) : Math.max(dx, dz);
      if (g < 0.253) return 0;
      gap = Math.min(gap, g);
    }
    return 1 + (clearance - gap) ** 2 * 8;
  }
  // 颜色和贴图不会影响真实接触面。
  function height(x, z) {
    if (level === 1 && Math.abs(x - 10.61) < 1.38) return 0.014;
    if (level === 1 && x > -0.25 && x < 1.36 && z < -4.11) return 0.096;
    for (const r of rugs) if (2 * Math.abs(x - r.x) < r.w && 2 * Math.abs(z - r.z) < r.d) return r.y;
    return 0.005;
  }
  const grid = walkGrid({
    bounds: [LEFT, REAR, upper ? RIGHT : entrance.right, edge],
    step: 0.075,
    level,
    cost,
    seed: level === 1 ? point(7.15, 0.82) : level === 2 ? point(7.15, -4.98) : point(8.5, 0.81),
  });
  return { ...grid, height, obstacles, barriers };
}
// 回家队伍要在室内留出彼此独立的落脚点。完成装修前也按同一规则检查。
export function returnStops(floor, count) {
  const stops = [];
  for (let i = 0; i < count; i++) {
    const dest = floor.nearest(
      point(3.16 + i * 0.823, 3.01),
      Infinity,
      (v) => v.x < 7.5 && v.z < 3.36 && stops.every((q) => distance(v, q) > 0.767),
    );
    if (!dest) break;
    stops.push(dest);
  }
  return stops;
}
// 上楼和下楼引用同一块实际踏面，每一步对准踏面中心，两个方向的末端都延伸到平台。
export function stairPath(f, up) {
  const sign = Math.sign(f.end - f.start),
    base = point(f.x, f.start - sign * 0.13, f.from),
    top = point(f.x, f.end + sign * 0.13, f.to);
  const treads = steps(f).map(({ y, z }, i) => ({
    ...point(f.x, z, f.from, y),
    stair: f.from,
    tread: i + 1,
    up,
  }));
  const path = [
    { ...base, stair: f.from, tread: 0, up },
    ...treads,
    { ...top, stair: f.from, tread: f.count + 1, up },
  ];
  return up ? path : path.reverse();
}
// 最后一个踏面中心尚未完全走出扶手，平台安全点由寻路、改道和装修校验共用。
export function stairLanding(end) {
  const f = flights[end.stair - 1];
  return point(f.x, end.z + Math.sign(end.z - (f.start + f.end) / 2) * 0.323, end.level);
}
// 跨层搬运同时改变出发层和到达层。收纳中的坐标不占地。
export function changedFloors(layout, floors, previous) {
  const changed = new Set();
  for (const { id, level } of pieces) {
    const before = previous.floors?.[id] ?? level, after = floors?.[id] ?? level;
    if (before !== after || (after && layout[id].some((v, i) => v !== previous.layout[id][i]))) {
      if (before) changed.add(before);
      if (after) changed.add(after);
    }
  }
  return changed;
}
// 跨层路线只能经过指定踏面。临时有人占道时先尝试绕行，窄路留给通行调度排队。
export function homeNavigator(layout, floors, previous) {
  const grids = new Map();
  if (previous) {
    const changed = changedFloors(layout, floors, previous);
    for (const { id } of levels) if (!changed.has(id)) grids.set(id, previous.nav.grid(id));
  }
  return navigation(layout, floors, grids);
}
// 只传本轮需要的网格，不让导航闭包持有整条历史方案。
function navigation(layout, floors, grids) {
  // 延迟建立尚未访问的楼层，避免拉长第一帧。
  function grid(level) {
    if (!grids.has(level)) grids.set(level, homeGrid(layout, level, floors));
    return grids.get(level);
  }
  // 精确楼梯中心和普通地面之间的连接使用同一套坐标。
  function route(from, to, avoid) {
    const result = [];
    let cursor = from;
    // 地面段到达台阶前必须完全走到平台，不能斜穿扶手。
    function walk(end) {
      const floor = grid(cursor.level);
      const blocked = avoid?.(cursor.level);
      const part = (blocked && floor.route(cursor, end, blocked)) || floor.route(cursor, end);
      if (!part) return false;
      for (const p of part) if (distance(result.at(-1) ?? cursor, p) > 0.014) result.push(p);
      return true;
    }
    while (cursor.level !== to.level) {
      const up = cursor.level < to.level;
      const f = flights[cursor.level - (up ? 1 : 2)];
      if (!f) return null;
      const path = stairPath(f, up);
      if (!walk(path[0])) return null;
      if (result.length && distance(result.at(-1), path[0]) < 0.095) result.pop();
      result.push(...path);
      cursor = stairLanding(path.at(-1));
      result.push(cursor);
    }
    if (!walk(to)) return null;
    return result;
  }
  return { grid, route };
}
// 地面与踏步之间的世界高度，楼层切换不改变这个值。
export function altitude(p) {
  return (p.level - 1) * RISE + p.y;
}
