import { distance, offset } from './routes.js';
import { furniturePairs, pairAligned, itemById, levels, LEFT, RIGHT, REAR } from '../layout.js';

export function roomDistance(ap, bp, level) {
  // 卧室与洗手间、健身房与客房、琴房与书房都在分隔墙的不同一侧。
  if (level === 1) {
    if (ap.z < -1.17 !== bp.z < -1.17 || ap.z > 3.65 !== bp.z > 3.65) return Infinity;
    if (ap.z < -1.17 && [-1.62, 1.5].some((x) => ap.x < x !== bp.x < x)) return Infinity;
  }
  if (level === 2 && (ap.x < -1.35 !== bp.x < -1.35 || (ap.x > -1.35 && ap.z < -0.91 !== bp.z < -0.91)))
    return Infinity;
  if (level === 3 && (ap.z < -0.29 !== bp.z < -0.29 || (ap.z < -0.29 && ap.x < -1.11 !== bp.x < -1.11)))
    return Infinity;
  return distance(ap, bp);
}

// 步道网只覆盖可行走的地面。坐下、伸手或爬上器械时可以进入本件，不能跨过别的家具和墙。
// 对整段轨迹裁剪，窄玻璃与细立柱也不能从两个采样点之间漏掉。
export function openSegment(grid, a, b, self, other, radius = 0.17) {
  // 外墙由地板边界表示，不会出现在室内隔墙列表中。
  if (b.x < LEFT + radius || b.x > RIGHT - radius ||
      b.z < REAR + radius || b.z > levels[b.level - 1].edge - radius) return false;
  const deltaX = b.x - a.x, deltaZ = b.z - a.z;
  for (const { id, rect, until = 1 } of grid.barriers) {
    if (id != null && (id === self || id === other)) continue;
    const [x, z, w, d] = rect;
    const rx = w / 2 + radius, rz = d / 2 + radius;
    const dx = deltaX * until, dz = deltaZ * until;
    if (Math.min(a.x, a.x + dx) > x + rx || Math.max(a.x, a.x + dx) < x - rx ||
        Math.min(a.z, a.z + dz) > z + rz || Math.max(a.z, a.z + dz) < z - rz) continue;
    if (!dx || !dz) return false;
    const x1 = (x - rx - a.x) / dx, x2 = (x + rx - a.x) / dx;
    const z1 = (z - rz - a.z) / dz, z2 = (z + rz - a.z) / dz;
    if (Math.max(Math.min(x1, x2), Math.min(z1, z2)) <= Math.min(Math.max(x1, x2), Math.max(z1, z2)))
      return false;
  }
  return true;
}

// 优先保留原始接近点，附近有障碍时只在同侧短距离内寻找替代落脚点。
export function approach(grid, locations, accepts, limit = 0.49) {
  let best, score = Infinity;
  for (const [i, target] of locations.entries()) {
    const canUse = (q) => accepts(q, target);
    const p = grid.nearest(target, limit, canUse);
    if (!p) continue;
    const diff = distance(target, p) + i * 0.041 + Math.min(1.4, grid.costAt(p) - 1) * 0.027;
    if (diff < score) {
      best = p;
      score = diff;
    }
    // 其余候选即便完全贴合，顺序代价也已不低于当前解。
    if (score <= (i + 1) * 0.041) break;
  }
  return best;
}

// 开球时白球的起点和手持杆头相距约一米。角色身后还要留出回抽球杆的空间。
export function billiardPoint(grid, center, slot, depth) {
  const white = offset(center, -0.403, 0.594);
  const targets = [-1.276, -1.067, 0.364].map((x) => offset(center, x, depth / 2 + 0.361));
  const access = approach(grid, targets, (q) => {
    const reach = distance(q, white);
    if (reach < 1 || reach > 1.15) return false;
    const yaw = Math.atan2(white.x - q.x, white.z - q.z);
    return openSegment(grid, q, white, slot, undefined, 0.08) &&
      openSegment(grid, q, offset(q, 0, -0.52, yaw), slot, undefined, 0.065);
  });
  return access && { access, yaw: Math.atan2(white.x - access.x, white.z - access.z) };
}

// 只在实际露出的垫面找站位，圆毯的包围矩形四角不算毯面。
export function matPoint(grid, center, p) {
  const round = p.kind === 'musicRug';
  const limit = Math.hypot(p.w, p.d) / 2;
  function inside(q) {
    const dx = q.x - center.x, dz = q.z - center.z;
    const u = dx * Math.cos(center.yaw) - dz * Math.sin(center.yaw);
    const v = dz * Math.cos(center.yaw) + dx * Math.sin(center.yaw);
    const a = u / (p.w / 2 - 0.21), b = v / (p.d / 2 - 0.21);
    return round ? a * a + b * b <= 1 : Math.max(Math.abs(a), Math.abs(b)) <= 1;
  }
  const target = offset(center, 0, p.kind === 'yoga' ? -0.052 : 0.048);
  return grid.nearest(target, limit, (q) => inside(q) && grid.costAt(q) < 1.27) ??
    grid.nearest(target, limit, inside);
}

// 三套设备沿用原始校准。旧档的散件不静默移回原位，也不隔空打字或弹琴。
export function workspacePair(id, layout, levelOf) {
  const pair = furniturePairs.find((ids) => ids.includes(id));
  if (!pair) return id;
  const [root, chair] = pair;
  return levelOf(root) === levelOf(chair) && pairAligned(pair, layout) ? chair : null;
}

// 实际坐姿的正前方必须对准桌边。高脚凳的模型正面与坐姿相反，由调用方传入坐姿角。
// 餐桌四边均可用，吧台和书梯只允许接近对应的操作面。
export function facesSurface(site, id, layout, levelOf, grid) {
  if (levelOf(id) !== site.level) return false;
  const item = itemById.get(id), [x, z, r] = layout[id], yaw = r * Math.PI / 2;
  const angle = site.yaw - yaw;
  const dx = site.goal.x - x, dz = site.goal.z - z;
  const side = Math.abs(Math.sin(angle)) > 0.5;
  const lateral = dx * Math.cos(site.yaw) - dz * Math.sin(site.yaw);
  const edge = -dx * Math.sin(site.yaw) - dz * Math.cos(site.yaw) - (side ? item.w : item.d) / 2;
  if (id !== 'table' && Math.cos(angle) > -0.99) return false;
  if (Math.abs(lateral) > (side ? item.d : item.w) / 2 - 0.17) return false;
  // 默认入座后到桌沿约 32cm，吧台 44cm，书梯登高后约 73cm。
  if (id === 'table' ? edge < 0.14 || edge > 0.54 :
    id === 'bar' ? edge < 0.16 || edge > 0.59 : edge < 0.50 || edge > 0.88) return false;
  return openSegment(grid, site.goal, offset(site.goal, 0, edge, site.yaw), site.slot, id, 0.085);
}
