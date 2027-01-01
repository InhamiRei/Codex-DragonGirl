import * as T from '../vendor/three.module.min.js';
import { RISE } from '../layout.js';
import { fitsFace, mountWalls, mountWorld, mountById } from './mounts.js';

// 挂件只在墙的可见面显示。局部 X 与墙体一致，背面仅反转朝向。
export function facing(wall, camera) {
  return Math.sign((camera.x - wall.x) * wall.nx + (camera.z - wall.z) * wall.nz);
}
function top({ camera, target }) {
  const p = camera.position;
  return Math.hypot(p.x - target.x, p.z - target.z) < 0.18 * (p.y - target.y);
}
export function wallHint(lens, level, faces) {
  if (top(lens)) return 'top';
  for (const wall of mountWalls.values())
    if (wall.level === level && faces.has(wall.id + ':' + facing(wall, lens.camera.position))) return null;
  return 'noWall';
}

// 首抓只投影已抓住的那一面。跨墙用完整墙段，并给靠近墙端的红影留一小段余量。
export function projectWall(lens, level, x, y, id, lock) {
  if (!level || top(lens)) return null;
  const { origin, direction } = lens.cast(x, y).ray;
  const piece = mountById.get(id);
  let hit = null, near = Infinity;
  for (const wall of mountWalls.values()) {
    if (level !== wall.level || (lock && wall.id !== lock.wall)) continue;
    const { nx, nz, width } = wall, side = facing(wall, origin);
    if ((lock && side !== lock.side) || !fitsFace(piece, wall, side)) continue;
    const depth = side > 0 ? wall.front : -wall.back;
    const dot = direction.x * nx + direction.z * nz;
    if (dot * side > -0.035) continue;
    const ox = origin.x - wall.x, oz = origin.z - wall.z;
    const t = (depth - ox * nx - oz * nz) / dot;
    if (t < 0 || t >= near) continue;
    const u = (ox + t * direction.x) * nz - (oz + t * direction.z) * nx;
    const h = origin.y + t * direction.y - (level - 1) * RISE;
    if (!lock && (Math.abs(u) > width / 2 + 0.18 || h < -0.12 || h > 3.12)) continue;
    near = t;
    hit = { wall: wall.id, side, u, y: h };
  }
  return hit;
}

// 三个固定线缓冲：本层候选墙的边线、当前面的辅助线与落位轮廓。平时均隐藏。
function lines(root, color) {
  const geometry = new T.BufferGeometry();
  const points = new T.BufferAttribute(new Float32Array(720), 3);
  geometry.setAttribute('position', points);
  const material = new T.LineBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false });
  const mesh = new T.LineSegments(geometry, material);
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 6;
  root.add(mesh);
  let count = 0;
  function line(x, y, u, v, a = 0, b = 0) {
    points.setXYZ(count++, x, y, a);
    points.setXYZ(count++, u, v, b);
  }
  function rectangle(w, h) {
    const a = w / 2, b = h / 2;
    line(-a, -b, a, -b);
    line(a, -b, a, b);
    line(a, b, -a, b);
    line(-a, b, -a, -b);
  }
  function finish() {
    geometry.setDrawRange(0, count);
    points.needsUpdate = true;
    mesh.visible = count > 0;
    count = 0;
  }
  return { mesh, line, rectangle, finish };
}

// 辅助线和标记独立于渲染中的模型。换楼层、俯视、预览或退出时无需重新组装墙面。
export function wallGuides(root, canvas, board, candidates) {
  const outline = lines(root, '#77e9ef'), edges = lines(root, '#ffffff'), frame = lines(root, '#60f8ce');
  outline.mesh.material.opacity = 0.73;
  edges.mesh.material.opacity = 0.38;
  let choice = null, active = false, hover = null;
  function select(piece, pose, valid, warning) {
    choice = piece?.mount ? { piece, pose, valid, warning } : null;
    hover = null;
  }
  function point(lens, level, x, y) {
    if (!choice) return false;
    const id = choice.piece.id;
    const pose = x == null ? null : projectWall(lens, level, x, y, id);
    const next = pose && candidates(id).has(pose.wall + ':' + pose.side) ? pose : null;
    if (next?.wall === hover?.wall && next?.side === hover?.side) return false;
    hover = next;
    return true;
  }
  function update(lens, level) {
    const visible = choice && level && !top(lens);
    if (!visible && !active) return;
    const pose = hover ?? choice?.pose;
    const selected = visible && pose && mountWalls.get(pose.wall);
    const plane = selected && selected.level === level &&
      facing(selected, lens.camera.position) === pose.side ? selected : null;
    board.focus(plane?.id);
    if (visible) canvas.dataset.mount = choice.piece.id;
    else delete canvas.dataset.mount;
    if (plane) {
      canvas.dataset.wall = plane.id;
      canvas.dataset.wallSide = String(pose.side);
    } else {
      delete canvas.dataset.wall;
      delete canvas.dataset.wallSide;
    }
    active = !!visible;
    outline.mesh.visible = frame.mesh.visible = edges.mesh.visible = false;
    if (!visible) return;
    const base = (level - 1) * RISE;
    const faces = candidates(choice.piece.id);
    for (const wall of mountWalls.values()) {
      if (wall.level !== level) continue;
      const side = facing(wall, lens.camera.position);
      if (!faces.has(wall.id + ':' + side)) continue;
      const half = wall.width * 0.5, d = side > 0 ? wall.front : -wall.back;
      const a = wall.x + d * wall.nx, b = wall.z + d * wall.nz;
      const dx = half * wall.nz, dz = -half * wall.nx;
      for (const h of [base + 0.12, base + 2.92]) outline.line(a - dx, h, a + dx, h, b - dz, b + dz);
      for (const s of [-1, 1])
        outline.line(a + s * dx, base + 0.12, a + s * dx, base + 2.92, b + s * dz, b + s * dz);
      if (wall !== plane) continue;
      edges.mesh.position.set(a, base + 1.52, b);
      edges.mesh.rotation.y = wall.yaw;
      for (let i = -Math.floor(half * 4); i <= half * 4; i++) edges.line(i / 4, -1.4, i / 4, 1.4);
      for (let i = 1; i <= 11; i++) edges.line(-half, i / 4 - 1.52, half, i / 4 - 1.52);
      edges.finish();
      if (hover && (hover.wall !== choice.pose?.wall || hover.side !== choice.pose.side)) continue;
      const { x, y, z: depth } = mountWorld(choice.pose);
      frame.mesh.position.set(x, base + y, depth);
      frame.mesh.rotation.y = wall.yaw;
      frame.mesh.material.color.set(!choice.valid ? '#ff594e' : choice.warning ? '#ffae43' : '#60f8ce');
      frame.rectangle(choice.piece.w + 0.045, choice.piece.h + 0.045);
      frame.finish();
    }
    outline.finish();
  }
  return { select, point, update };
}
