import { artStand, cups, controls } from './contact.js';
import { defaultMounts, furnitureHeight, mountById, mountWorld } from '../decoration/mounts.js';
import { pieces, itemById, entrance } from '../layout.js';
import { office, grand, writing } from './keys.js';
import { bench, cradle } from './support.js';
import { sleeper, bedSide } from './movement.js';
import { point, offset } from './routes.js';
import {
  approach, billiardPoint, facesSurface, matPoint, openSegment, roomDistance, workspacePair,
} from './activity-space.js';

// 每一类都对应具体动作。主物和附属小件一起响应，例如餐边柜的咖啡机、床头灯和桌面的键盘。
const gestures = {
  bed: 'sleep',
  bedside: 'lamp',
  wardrobe: 'fold',
  bench: 'sit',
  plant: 'water',
  desk: 'type',
  officeSeat: 'type',
  shelf: 'read',
  console: 'coffee',
  table: 'dine',
  chair: 'dine',
  rug: 'stretch',
  sofa: 'relax',
  tea: 'sip',
  stool: 'sit',
  loungeSeat: 'readSeat',
  lamp: 'lamp',
  record: 'listen',
  deckChair: 'sunbathe',
  deckTable: 'sip',
  blossom: 'smell',
  scope: 'stars',
  swing: 'sway',
  citrus: 'pick',
  lantern: 'light',
  fern: 'water',
  pouf: 'sit',
  patioMat: 'stretch',
  dumbbells: 'curl',
  weights: 'press',
  treadmill: 'run',
  bike: 'cycle',
  yoga: 'yoga',
  gymBench: 'towel',
  locker: 'fold',
  guestBed: 'sleep',
  nightBooks: 'read',
  suitcase: 'pack',
  guestMat: 'stretch',
  poolTable: 'billiards',
  cues: 'chalk',
  bar: 'mix',
  barSeat: 'barDrink',
  vessel: 'polish',
  library: 'read',
  ladder: 'reach',
  writing: 'write',
  studyChair: 'write',
  arcLamp: 'lamp',
  globe: 'spin',
  piano: 'play',
  pianoSeat: 'play',
  musicRug: 'dance',
  easel: 'paint',
  planter: 'rake',
  maple: 'leaves',
  outdoorSofa: 'relax',
  roundTable: 'sip',
  chaise: 'recline',
};
// 固定物也能点。尺寸对应实体的拾取盒；最后两个坐标是人能站的位置，避免把角色放在画框或玻璃内。
const fixed = [
  ['basin', 1, 'wash', -0.91, 0.68, -5.23, 1.18, 0.89, 0.69, -0.91, -4.52],
  ['bathMirror', 1, 'mirror', -0.89, 1.82, -5.53, 1.22, 1.04, 0.15, -0.91, -4.48],
  ['shower', 1, 'shower', 0.72, 1.17, -4.87, 1.39, 2.24, 1.45, 0.199, -3.77],
  ['toilet', 1, 'flush', -1.1, 0.47, -2.77, 0.84, 0.95, 0.56, -0.38, -2.8],
  ['washer', 1, 'laundry', 0.93, 0.61, -2.37, 0.83, 1.24, 0.85, 0.14, -2.36],
  // 落在露台原有栏杆的内侧，夹具不占旧布局可摆放的地面。
  ['clothesline', 1, 'airClothes', -0.734, 0.722, 7.499, 1.364, 0.481, 0.154, -0.734, 7.161],
  ['dryTowels', 1, 'towel', -1.44, 0.72, -3.68, 0.18, 0.79, 0.99, -1.06, -3.68],
  ['bathMat', 1, 'stretch', 0.22, 0.054, -2.96, 1.06, 0.075, 0.7, 0.04, -3.05],
  ['hallCabinet', 1, 'keys', 10.68, 0.38, 1.8, 1.74, 0.87, 0.51, 10.68, 1.15],
  ['slippers', 1, 'shoes', 10.5, 0.07, 1.37, 0.82, 0.12, 0.32, 10.39, 1.03],
  ['umbrella', 1, 'umbrella', 9.47, 0.51, 1.75, 0.39, 1.06, 0.41, 9.77, 1.23],
  ['foyerSeat', 1, 'waitSeat', 11.72, 0.28, -2.91, 0.47, 0.59, 1.49, 11.077, -2.84],
  ['liftPlant', 1, 'water', 9.54, 0.48, -4.43, 0.57, 0.94, 0.55, 10.1, -4.33],
  ['lift', 1, 'out', 10.63, 1.29, -5.476, 2.46, 2.6, 0.19, 10.57, -4.78],
  ['corridorLightL', 1, 'lamp', 11.85, 1.62, -4.31, 0.31, 0.97, 0.24, 11.27, -4.21],
  ['corridorLightR', 1, 'lamp', 11.85, 1.62, -1.53, 0.31, 0.97, 0.24, 11.28, -1.55],
  ['frontDesk', 1, 'notes', 1.69, 1.67, -3.64, 0.33, 1.07, 1.96, 2.12, -3.64],
  ['bedArt', 1, 'art', -4.88, 2.13, -5.42, 1.84, 0.98, 0.14, -3.08, -4.12],
  ['bedMat', 1, 'stretch', -4.86, 0.031, -3.34, 3.41, 0.046, 2.49, -6.27, -2.7],
  ['loungeArt', 1, 'art', 3.08, 1.98, -1.02, 1.84, 1.14, 0.193, 1.1, -0.13],
  ['diningArt', 1, 'art', -7.75, 1.98, 1.2, 0.19, 1.29, 2.28, -6.47, 1.21],
  ['diningLight', 1, 'lamp', -4.37, 2.28, 1.18, 1.98, 0.73, 0.51, -2.73, 1.18],
  ['potWest', 1, 'water', -7.2, 0.45, 7.29, 1.35, 0.96, 0.54, -6.11, 7.04],
  ['potEast', 1, 'water', 8.35, 0.46, 7.29, 1.65, 0.98, 0.54, 8.63, 6.61],
  ['lightsWest', 1, 'light', -7.83, 0.92, 5.65, 0.115, 0.5, 3.95, -7.37, 5.16],
  ['lightsEast', 1, 'light', 9.13, 0.92, 5.65, 0.115, 0.5, 3.95, 8.71, 5.12],
  ['guestArt', 2, 'art', 1.54, 2.11, -5.43, 1.78, 0.91, 0.18, 2.99, -3.68],
  ['gymMirror', 2, 'mirror', -4.64, 1.55, -5.49, 6.27, 2.68, 0.18, -5.67, -4.42],
  ['guestClock', 2, 'watch', -1.518, 2.38, -5.025, 0.112, 0.72, 0.72, -1.985, -4.928],
  ['gymArt', 2, 'art', -1.23, 1.7, -3.92, 0.13, 0.99, 1.59, -0.64, -3.69],
  ['billiardArt', 2, 'art', 1.35, 1.71, -0.75, 1.95, 1.02, 0.16, 1.42, -0.19],
  ['billiardLights', 2, 'lamp', 1.54, 2.43, 1.39, 2.54, 0.81, 0.62, 3.78, 1.12],
  ['libraryArt', 3, 'art', -0.98, 1.76, -3.25, 0.16, 1.33, 1.38, -0.65, -3.59],
  ['libraryLight', 3, 'lamp', -4.52, 2.74, -5.41, 6.5, 0.35, 0.22, -4.45, -4.51],
  ['planterWest', 3, 'water', -7.31, 0.49, 3.24, 1, 0.96, 0.52, -7.31, 2.55],
  ['planterEast', 3, 'water', 8.13, 0.49, 3.28, 1.89, 0.99, 0.52, 7.61, 2.56],
];
// 窗帘与玻璃按各自所在的墙识别，剖开近墙后不再拦截点击。
for (const [level, x, z, w, turn] of [
  [1, -7.9, -3.408, 4.486, 1],
  [1, 3.99, -5.65, 4.98, 0],
  [2, 3.925, 3.65, 10.55, 2],
  [3, -7.9, -2.97, 5.36, 1],
  [3, 2.684, -5.65, 7.588, 0],
]) {
  const origin = { x, z, yaw: (turn * Math.PI) / 2 };
  for (const side of [-1, 1]) {
    const c = offset(origin, (w / 2 - 0.31) * side, 0.155);
    const stance = offset(origin, (w / 2 - 0.59) * side, 0.78);
    fixed.push([
      'curtain' + level + turn + side,
      level,
      'curtain',
      c.x,
      1.53,
      c.z,
      turn === 1 ? 0.33 : 0.71,
      2.95,
      turn === 1 ? 0.71 : 0.33,
      stance.x,
      stance.z,
    ]);
  }
}
// 独立可拾取范围与正常家具列表并列，不在存档中伪造新家具。
export const fittings = fixed.map(([id, level, action, x, y, z, w, h, d, a, b]) => ({
  id,
  level,
  action,
  x,
  y,
  z,
  w,
  h,
  d,
  a,
  b,
}));
const fitted = new Map(fittings.map((f) => [f.id, f]));
const hall = new Set(['foyerSeat', 'liftPlant', 'lift', 'corridorLightL', 'corridorLightR']);
export const allStations = [...pieces.map((p) => p.id), ...fitted.keys()];
// 只在同类候选中选座。顺序使默认布局的第一轮聚餐仍保留原先座次。
const seating = { table: ['seatB', 'seatD', 'seatC', 'seatA'], bar: ['barA', 'barB'] };
const frontOnly = new Set(['shelf', 'nightBooks', 'library', 'wardrobe', 'locker', 'record', 'cues']);
const fixedContact = new Set(['airClothes', 'laundry', 'shower', 'wash', 'notes', 'stretch', 'water']);
const heights = {
  bench: 0.4895,
  pouf: 0.442,
  chair: 0.518,
  officeSeat: 0.518,
  stool: 0.451,
  sofa: 0.599,
  loungeSeat: 0.599,
  deckChair: 0.47,
  swing: cradle.seat,
  gymBench: 0.445,
  barSeat: 0.827,
  studyChair: 0.649,
  pianoSeat: 0.625,
  outdoorSofa: 0.574,
};
// 缓存仅属于一份布局。收纳和跨层后由新的布局与通行网共同生成站点。
const originals = defaultMounts();
export function stations(layout, navigator, floors, mounts = originals) {
  const cache = new Map(), seats = new Map();
  const levelOf = (id) => floors?.[id] ?? itemById.get(id)?.level;
  // 在站姿落脚点和坐姿目标之间保留完整入座动作，不能瞬间吸附至坐垫。
  function build(id) {
    const fixed = fitted.get(id);
    const source = itemById.get(id);
    if (!fixed && !source) return null;
    const hanging = mountById.has(id);
    const location = hanging && mountWorld(mounts[id]);
    if (hanging && !location) return null;
    const level = location?.level ?? fixed?.level ?? levelOf(id);
    if (!level) return null;
    const slot = fixed ? id : workspacePair(id, layout, levelOf);
    if (!slot) return null;
    const grid = navigator.grid(level);
    const p = itemById.get(slot);
    const [x, z, r] = p ? layout[slot] : [fixed.x, fixed.z, 0];
    const yaw = (r * Math.PI) / 2;
    const center = location || { ...point(x, z, level), yaw };
    const action = fixed?.action ?? gestures[source.kind];
    if (!action) throw Error('未登记的互动 ' + id);
    const kind = p?.kind ?? id;
    const s = { id, slot, center, kind, level, action, yaw, clip: 'Idle', height: 0 };
    // 物件自身坐标下的偏移。
    const at = (right, forward) => offset(center, right, forward);
    // 站在家具旁，转向实际触点。
    function stand(access, look = center) {
      if (!access) return;
      s.access = access;
      s.goal = access;
      s.yaw = Math.atan2(look.x - access.x, look.z - access.z);
    }
    // 调整入口，不改变椅子实际位置。
    function settle(access, goal, height, angle = yaw, clip = 'Bench') {
      Object.assign(s, { access, goal, height, yaw: angle, clip });
    }
    // 站立操作检查通往物件的接触线，坐卧检查整个进出动作，连通网格以外不回退。
    function pick(locations, target = center) {
      return approach(grid, locations, (q) => openSegment(grid, q, target, slot));
    }
    if (hanging) {
      // 原位沿用作者选好的观赏区域；改变墙面后，以挂件正前方为首选。
      // 视线可以越过矮桌，但不能穿过实体墙或门窗在另一间房观看。
      const original = originals[id], at = mounts[id];
      const unchanged = original.wall === at.wall && original.side === at.side && original.u === at.u;
      const target = unchanged ? point(fixed.a, fixed.b, level) : offset(center, 0, 1.26);
      // 同一层的高柜即便没有碰到画框也可能挡住它。按站立视线高度裁掉柜顶上方的那段。
      const sight = { barriers: [] };
      for (const obstacle of grid.barriers) {
        if (!obstacle.id) sight.barriers.push(obstacle);
        else {
          const h = furnitureHeight(itemById.get(obstacle.id));
          if (h > 1.48) sight.barriers.push({ ...obstacle, until: h < center.y ? (h - 0.84) / (center.y - 0.84) : 1 });
        }
      }
      const dx = Math.sin(center.yaw), dz = Math.cos(center.yaw);
      stand(grid.nearest(target, 3.35, q => {
        const depth = (q.x - center.x) * dx + (q.z - center.z) * dz;
        return depth > 0.36 && roomDistance(q, center, level) < 4 &&
          openSegment(sight, q, center, null, null, 0);
      }));
      if (!s.access) return null;
      s.mount = true;
    } else if (fixed) {
      const target = point(fixed.a, fixed.b, level);
      s.hall = hall.has(id);
      if (s.hall) stand(target);
      else {
        // 固定挂画和灯可以隔着矮桌看。地面家务和接触动作则要能走到实际操作面。
        const touch = fixedContact.has(action);
        stand(grid.nearest(target, touch ? 0.58 : 0.91, (q) =>
          Number.isFinite(roomDistance(q, target, level)) &&
          (!touch || openSegment(grid, q, target, id, undefined, 0.085))));
      }
      if (!s.access) return null;
      if (id === 'foyerSeat') settle(target, center, 0.55, -Math.PI / 2);
      if (id === 'shower') {
        s.goal = point(0.78, -4.8, 1, 0.096);
        s.yaw = Math.PI;
        s.via = point(0.199, -4.65, 1, 0.096);
      }
    } else if (heights[kind]) {
      const sofa = ['sofa', 'loungeSeat', 'outdoorSofa', 'swing'].includes(kind);
      const front = p.d / 2 + 0.365,
        side = p.w / 2 + 0.348;
      let goals = [at(0, front), at(side, 0.11), at(-side, 0.11), at(0, -front)];
      let sit = at(0, sofa ? 0.298 : 0.082),
        angle = yaw;
      if (kind === 'sofa') {
        // 起坐从靠左的空位进入，避开茶几与右侧披毯。
        goals = [at(-0.8, 0.825), at(-1.06, 0.935), at(0.44, 0.816)];
        sit = at(-0.58, 0.351);
      } else if (kind === 'outdoorSofa') {
        goals = [at(0.93, 0.87), at(-0.89, 0.855), at(0.04, 0.786)];
        sit = at(0.755, 0.305);
      } else if (kind === 'studyChair' || kind === 'officeSeat' || kind === 'chair' || kind === 'pianoSeat') {
        goals = [at(side, 0.061), at(-side, 0.061), at(0, front), at(0, -front)];
        if (kind === 'officeSeat') sit = at(0, office.seat);
        if (kind === 'pianoSeat') {
          angle = yaw + Math.PI;
          sit = at(-0.07, -grand.seat);
        }
        if (kind === 'studyChair') sit = at(0, writing.seat);
      } else if (kind === 'barSeat') {
        // 凳面和小靠背在模型内部又转了半圈，优先从两侧上凳。
        angle = yaw + Math.PI;
        goals = [at(side, -0.061), at(-side, -0.061), at(0, -front)];
        sit = at(0, -0.055);
      } else if (kind === 'deckChair') sit = at(0, 0.306);
      else if (kind === 'swing') sit = at(0, cradle.hipZ);
      else if (kind === 'gymBench') sit = at(0.036, 0.143);
      if (['chair', 'officeSeat', 'studyChair', 'deckChair', 'loungeSeat', 'swing'].includes(kind))
        goals.pop(); // 有靠背的座椅只从侧面或正面进入。
      const access = pick(goals, sit);
      if (!access) return null;
      if (kind === 'stool' || kind === 'pouf') angle = Math.atan2(access.x - x, access.z - z);
      settle(access, sit, heights[kind], angle, sofa ? 'Sofa' : 'Bench');
      if (kind === 'barSeat' || kind === 'chair') {
        const match = kind === 'barSeat' ? 'bar' : 'table';
        if (facesSurface(s, match, layout, levelOf, grid)) s.match = match;
        else s.action = 'sit';
      }
    } else if (action === 'run') {
      const goal = at(0, 0.17);
      settle(pick([at(0, 1.415), at(0.86, 0.74)], goal), goal, 0.196, yaw + Math.PI, 'Walk');
    } else if (action === 'press') {
      settle(
        pick([at(0, 1.403), at(0.65, 1.114), at(-0.65, 1.114)], at(0, bench.hipZ)),
        at(0, bench.hipZ),
        bench.seat,
        yaw,
        'Lie',
      );
    } else if (action === 'cycle') {
      settle(
        pick([at(0.756, 0.29), at(-0.756, 0.29), at(0, 1.125)], at(0, 0.262)),
        at(0, 0.262),
        0.632,
        yaw + Math.PI,
        'Bike',
      );
    } else if (action === 'curl') {
      stand(pick([at(0.1, 0.88), at(-0.48, 0.86)]));
      s.yaw = yaw;
    } else if (action === 'sleep' || action === 'recline') {
      const side = p.w / 2 + 0.362;
      const bed = action === 'sleep';
      const entry = bed
        ? approach(grid, [at(side, 0.094), at(-side, 0.094)], (q) => {
            const edge = bedSide(q, center) * 1.222;
            return openSegment(grid, q, at(edge, -0.077), slot) &&
              openSegment(grid, at(edge, -0.077), at(edge, 0.317), slot);
          })
        : pick([at(side, 0.094), at(-side, 0.094), at(0, p.d * 0.5 + 0.31)], at(0, 0.212));
      if (!entry) return null;
      settle(
        entry,
        bed ? at(bedSide(entry, center) * sleeper.x, sleeper.z) : at(0, 0.212),
        bed ? sleeper.height : 0.5005,
        yaw,
        'Lie',
      );
    } else if (action === 'reach') {
      stand(pick([at(0, 0.753)], at(0, 0.286)));
      s.goal = at(0, 0.286);
      s.yaw = yaw + Math.PI;
      s.match = ['libraryA', 'libraryB'].find((key) => facesSurface(s, key, layout, levelOf, grid));
      if (!s.match) return null;
    } else if (action === 'stars') {
      stand(pick([offset(center, 0, -0.771, yaw + 0.43)], offset(center, 0.103, -0.705, yaw + 0.43)));
      // 镜筒偏向露台外侧，目镜对准角色右眼，双脚仍落在三脚架外。
      s.yaw = yaw + 0.43;
      s.goal = offset(center, 0.103, -0.705, s.yaw);
    } else if (action === 'billiards') {
      const shot = billiardPoint(grid, center, slot, p.d);
      if (!shot) return null;
      s.goal = s.access = shot.access;
      s.yaw = shot.yaw;
    } else if (['yoga', 'stretch', 'dance'].includes(action)) {
      stand(matPoint(grid, center, p));
      s.yaw = yaw;
      if (action !== 'dance') s.clip = 'Floor';
    } else {
      const d = p.d / 2 + 0.361,
        w = p.w / 2 + 0.361;
      const locations = [at(0, d), at(-p.w * 0.306, d), at(p.w * 0.306, d)];
      if (!frontOnly.has(kind)) locations.push(at(w, 0), at(-w, 0), at(0, -d));
      if (kind === 'easel') locations.unshift(at(0, 0.576));
      if (kind === 'cues') locations.unshift(at(0.04, d));
      const control = controls[kind];
      // 踏凳半宽 0.228m，沿本件轴线留 0.25m。候选格点同时验证最后半步，
      // 正面被占时树和地球仪可从其它三侧操作。床头柜够不到时仍可远控灯。
      function operation(q) {
        const side = Math.round((Math.atan2(q.x - x, q.z - z) - yaw) / (Math.PI / 2));
        if (side % 4 && kind !== 'globe' && kind !== 'citrus') return null;
        const angle = yaw + side * Math.PI / 2;
        const goal = offset(center, control.x ?? 0, control.distance, angle);
        if (Math.hypot(goal.x - q.x, goal.z - q.z) > 0.55 ||
            !openSegment(grid, q, goal, slot, undefined, control.step ? 0.25 : 0.19)) return null;
        return { goal, yaw: angle + Math.PI, height: control.step ?? 0 };
      }
      const cup = cups[kind];
      const target = cup ? at(cup.x, cup.z + cup.reach + cup.pull) :
        kind === 'easel' ? at(artStand.x, artStand.z) : center;
      const contact = approach(grid, locations, (q) => {
        if (frontOnly.has(kind) && (q.z - z) * Math.cos(yaw) + (q.x - x) * Math.sin(yaw) < p.d / 2) return false;
        if (target !== center && (Math.hypot(q.x - target.x, q.z - target.z) > 0.68 ||
            !openSegment(grid, q, target, slot))) return false;
        if (control && kind !== 'bedside' && !operation(q)) return false;
        return openSegment(grid, q, center, slot, undefined, 0.09);
      });
      if (!contact) return null;
      const rx = (contact.x - x) * Math.cos(yaw) - (contact.z - z) * Math.sin(yaw),
        rz = (contact.z - z) * Math.cos(yaw) + (contact.x - x) * Math.sin(yaw);
      stand(
        contact,
        at(Math.max(-p.w * 0.47, Math.min(p.w * 0.47, rx)), Math.max(-p.d * 0.47, Math.min(p.d * 0.47, rz))),
      );
      if (control) Object.assign(s, operation(contact));
    }
    if (!s.access) return null;
    // 保留原本可达的接近点，站定后的精细动作则对准实际的机器、桌沿或颜料。
    if (Object.hasOwn(cups, kind)) {
      const cup = cups[kind];
      s.cup = cup;
      s.goal = at(cup.x, cup.z + cup.reach + cup.pull);
      s.height = cup.stand;
      s.yaw = yaw + Math.PI;
    }
    if (kind === 'easel') {
      s.goal = at(artStand.x, artStand.z);
      s.height = artStand.rise;
      s.yaw = yaw + Math.PI;
    }
    // 公开走廊先经过门外中轴，存档中只记录站点编号。
    if (s.hall) s.outside = point(...entrance.waiting);
    return s;
  }
  // 路线与动作各引用一份只读站点，避免重复生成路径网。
  function find(id, request) {
    if (!id) return null;
    if (Object.hasOwn(seating, id)) {
      if (!seats.has(id)) {
        const choices = seating[id].map((key) => find(key)).filter((s) => s?.match === id);
        seats.set(id, choices.map((s) => ({ ...s, id, action: id === 'bar' ? 'mix' : 'dine' })));
      }
      const choices = seats.get(id);
      return (typeof request === 'function' ? choices.find(request) : choices[0]) ?? null;
    }
    if (!cache.has(id)) {
      const site = build(id);
      if (site?.match === 'bar') site.mixing = { ...site, action: 'mix' };
      cache.set(id, site);
    }
    const site = cache.get(id);
    return request?.service === 'bar' && site?.mixing ? site.mixing : site;
  }
  return find;
}
