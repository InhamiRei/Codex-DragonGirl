import { LEFT, REAR, footprint, pieces } from '../layout.js';

// 沿作者墙段的局部 X 记录 u。side=1 是局部 +Z 一面，背面翻转朝向，u 的原点和方向不变。
// 两面分别给出画框中心到墙芯的距离，含木饰面、护墙板或格栅。0 表示外墙、楼梯或固定卫浴侧。
const walls = [
  ['bed-back', 1, -4.76, REAR, 6.28, 0, 0.195],
  ['dining-side', 1, LEFT, 1.24, 4.824, 1, 0.11],
  ['office-stairs', 1, 6.48, -3.402, 4.48, 1, 0, 0.087],
  ['bath-bed', 1, -1.62, -3.409, 4.482, 1, 0, 0.087],
  ['bath-office', 1, 1.5, -3.409, 4.482, 1, 0.087],
  ['bed-dining', 1, -5.45, -1.17, 4.9, 2, 0.087, 0.087],
  ['bath-entry-left', 1, -1.045, -1.17, 1.13, 2, 0, 0.087],
  ['bath-entry-right', 1, 1.045, -1.17, 0.902, 2, 0, 0.087],
  ['lounge-tv', 1, 3.078, -1.17, 3.156, 0, 0.125, 0.087],
  ['gym-guest', 2, -1.35, -3.912, 3.475, 1, 0.109, 0.154],
  ['guest-back', 2, 1.813, REAR, 6.328, 0, 0.183],
  ['guest-side', 2, 4.98, -3.28, 4.727, 1, 0.087, 0.087],
  ['guest-billiards', 2, 1.04, -0.91, 4.784, 0, 0.167, 0.087],
  ['library-back', 3, -4.505, REAR, 6.79, 0, 0.087],
  ['library-music', 3, -1.11, -3.59, 4.125, 1, 0.091, 0.087],
];
export const mountWalls = new Map(walls.map(([id, level, x, z, width, turn, front, back]) =>
  [id, { id, level, x, z, width, yaw: turn * Math.PI / 2, nx: Number(turn === 1), nz: 1 - turn, front, back }]));

// 画芯尺寸沿用原画，外框各加 45 mm。双画保留两块画框在组中心两侧的原始偏移。
const originals = [
  ['bedArt', 'bed-back', 1, -0.119, 2.135, [[-0.471, 0, 0.801, 0.938, 'fern'], [0.471, 0, 0.801, 0.938, 'crane']]],
  ['diningArt', 'dining-side', 1, 0.06175, 1.956,
    [[-0.61375, 0, 0.935, 1.219, 'terrace'], [0.60525, -0.006, 0.952, 1.212, 'still']]],
  ['guestArt', 'guest-back', 1, -0.277, 2.111, [[0, 0, 1.713, 0.823, 'hills']]],
  ['loungeArt', 'lounge-tv', 1, 0, 1.826, [[0, 0, 1.789, 0.823, 'coast']]],
  ['gymArt', 'gym-guest', 1, 0, 1.712, [[0, 0, 1.52, 0.95, 'coast']]],
  ['billiardArt', 'guest-billiards', 1, 0.312, 1.721, [[0, 0, 1.896, 0.969, 'poster']]],
  ['libraryArt', 'library-music', 1, -0.333, 1.774, [[0, 0, 1.319, 1.287, 'terrace']]],
  ['guestClock', 'gym-guest', -1, 1.11, 2.385, []],
];
export const mountIds = originals.map(([id]) => id);
export const mountById = new Map(originals.map(([id, wall, , , , frames]) => {
  const w = Math.max(0.66, ...frames.map(([x, , width]) => 2 * Math.abs(x) + width + 0.09));
  const h = Math.max(0.66, ...frames.map(([, y, , height]) => 2 * Math.abs(y) + height + 0.09));
  return [id, { id, kind: id, level: mountWalls.get(wall).level, mount: true, frames, w, h, d: 0.069 }];
}));

export function defaultMounts() {
  return Object.fromEntries(originals.map(([id, wall, side, u, y]) => [id, { wall, side, u, y }]));
}

export const mountLevel = pose => mountWalls.get(pose?.wall)?.level ?? 0;
export function mountWorld(pose) {
  const wall = mountWalls.get(pose?.wall);
  if (!wall) return null;
  const { side, u, y } = pose;
  const depth = side === 1 ? wall.front : side === -1 ? -wall.back : 0;
  if (!depth || !Number.isFinite(u) || !Number.isFinite(y)) return null;
  const { x, z, nx, nz, yaw, level } = wall;
  return { x: x + u * nz + depth * nx, z: z - u * nx + depth * nz, y, level,
    yaw: yaw + (side === -1 ? Math.PI : 0) };
}

// [左、右、底、顶]，仅登记不可拆除的饰条、灯具、留言板。门窗分段本身不在墙段表中。
const reserved = {
  'bed-back': [[-2, 1.75, 2.8, 2.86], [-1.9, 1.66, 1.17, 1.2]],
  'guest-back': [[-2.16, 1.6, 2.8, 2.86], [-2.06, 1.5, 1.17, 1.2]],
  'dining-side': [[-2.4, 2.4, 1.08, 1.14]],
  'bath-office': [[-0.81, 1.27, 1.18, 2.31]],
  'lounge-tv': [[-0.43, 0.43, 2.38, 2.44], ...[-1.13, 1.13].map(x => [x - 0.015, x + 0.015, 0.97, 2.96])],
  'library-back': [[-3.3, 3.3, 2.69, 2.96]],
};
export function fitsFace(piece, wall, side) {
  return !!(side === 1 ? wall.front : side === -1 && wall.back) && piece.w + 0.14 <= wall.width;
}

// 高柜按柜体高度，灯具、植物等按其占地保守估算。挂件只参与实体相交判断，不投影为通行障碍。
const heights = {
  wardrobe: 2.2, shelf: 2.15, library: 2.615, locker: 2.07, ladder: 2.4, cues: 1.8,
  arcLamp: 2.23, lamp: 1.92, plant: 1.64, fern: 1.14, maple: 2.67, citrus: 2.14, blossom: 1.58,
  swing: 2.36, easel: 1.92, piano: 1.85, scope: 1.78, globe: 1.53, vessel: 1.35,
  bed: 1.36, guestBed: 1.36, bedside: 1.12, desk: 1.51, writing: 1.25, console: 1.31,
  bar: 1.34, record: 1.17, weights: 1.62, treadmill: 1.45, bike: 1.09, yoga: 0, guestMat: 0,
  musicRug: 0, patioMat: 0, rug: 0, sofa: 1.04, bench: 0.46, pouf: 0.54, stool: 0.53,
};
export const furnitureHeight = piece => heights[piece.kind] ?? 1;
function box(piece, pose) {
  const { x, z, y } = mountWorld(pose);
  const { nx, nz } = mountWalls.get(pose.wall);
  const shift = pose.side * (piece.frames.length ? 0.008 : 0.0345);
  return [x + nx * shift, z + nz * shift, nx ? piece.d : piece.w, nx ? piece.w : piece.d, y, piece.h];
}
const overlaps = ([x, z, w, d], [a, b, c, e]) =>
  2 * Math.abs(x - a) < w + c && 2 * Math.abs(z - b) < d + e;
function touches(piece, pose, frame) {
  return frame[4] - frame[5] / 2 < furnitureHeight(piece) && overlaps(footprint(piece, pose), frame);
}
export function blocksMount(piece, pose, mounts) {
  return mountIds.some(id => {
    const m = mounts?.[id];
    return mountLevel(m) === piece.level && !!mountWorld(m) && touches(piece, pose, box(mountById.get(id), m));
  });
}

export function validMount(id, pose, mounts, layout, floors) {
  const piece = mountById.get(id), wall = mountWalls.get(pose?.wall);
  if (!piece || !mountWorld(pose) || !fitsFace(piece, wall, pose.side)) return false;
  const { u, y, side } = pose, a = piece.w / 2, b = piece.h / 2;
  if (Math.abs(u) + a > wall.width / 2 - 0.07 || y - b < 0.24 || y + b > 2.91) return false;
  if (side === 1 && reserved[wall.id]?.some(([l, r, bottom, top]) =>
    u + a > l && u - a < r && y + b > bottom && y - b < top)) return false;
  const frame = box(piece, pose);
  for (const key of mountIds) {
    const other = mounts?.[key];
    if (key === id || mountLevel(other) !== wall.level || !mountWorld(other)) continue;
    const q = mountById.get(key);
    if (Math.abs(y - other.y) < b + q.h / 2 && overlaps(frame, box(q, other))) return false;
  }
  return !pieces.some(p => (floors?.[p.id] ?? p.level) === wall.level && layout?.[p.id] && touches(p, layout[p.id], frame));
}

// 只在换件、换层或布局提交时求一次可用面。把占区按半个画框向外扩，再从中心可达矩形中裁掉。
// 不按网格试点，关吸附后只剩几厘米的狭缝也能识别。
export function availableFaces(id, level, mounts, layout, floors) {
  const piece = mountById.get(id), faces = new Set();
  const a = piece.w / 2, b = piece.h / 2;
  for (const wall of mountWalls.values()) {
    if (wall.level !== level) continue;
    for (const side of [1, -1]) {
      if (!fitsFace(piece, wall, side)) continue;
      const u = wall.width / 2 - 0.07 - a;
      let free = [[-u, u, 0.24 + b, 2.91 - b]];
      function exclude(left, right, bottom, top) {
        const x0 = left - a, x1 = right + a, y0 = bottom - b, y1 = top + b;
        const next = [];
        for (const region of free) {
          const [l, r, lo, hi] = region;
          if (x0 >= r || x1 <= l || y0 >= hi || y1 <= lo) {
            next.push(region);
            continue;
          }
          if (x0 >= l) next.push([l, x0, lo, hi]);
          if (x1 <= r) next.push([x1, r, lo, hi]);
          const start = Math.max(l, x0), end = Math.min(r, x1);
          if (y0 >= lo) next.push([start, end, lo, y0]);
          if (y1 <= hi) next.push([start, end, y1, hi]);
        }
        free = next;
      }
      const [cx, cz, w, d] = box(piece, { wall: wall.id, side, u: 0, y: 0 });
      function project([x, z, width, depth], bottom, top) {
        if (wall.nx ? 2 * Math.abs(x - cx) >= width + w : 2 * Math.abs(z - cz) >= depth + d) return;
        const at = (x - cx) * wall.nz - (z - cz) * wall.nx;
        const half = (wall.nx ? depth : width) / 2;
        exclude(at - half, at + half, bottom, top);
      }
      if (side === 1) for (const area of reserved[wall.id] ?? []) exclude(...area);
      for (const other of mountIds) {
        const at = mounts[other];
        if (other === id || mountLevel(at) !== level) continue;
        const q = mountById.get(other);
        project(box(q, at), at.y - q.h / 2, at.y + q.h / 2);
      }
      for (const p of pieces) {
        if (!free.length) break;
        if ((floors?.[p.id] ?? p.level) === level) project(footprint(p, layout[p.id]), 0, furnitureHeight(p));
      }
      if (free.length) faces.add(wall.id + ':' + side);
    }
  }
  return faces;
}
