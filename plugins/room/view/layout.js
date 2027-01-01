// 三层共用米制坐标，楼板、镜头、楼梯洞口和家具边界均从这里读取。
export const STORE_VERSION = 3;
// 组合只约束同层或同收纳状态，旧版自定义间距由布局原样保留。
export const furniturePairs = [['desk', 'officeSeat'], ['studyTable', 'studyChair'], ['grand', 'stoolGrand']];
export const RISE = 3.36;
export const LEFT = -7.9,
  RIGHT = 9.2,
  REAR = -5.65;
// 扩建范围独立于原有家具坐标。朋友由电梯到门外等候，屋内接待点避开门扇和楼梯。
export const entrance = {
  right: 12.06,
  front: 2.118,
  doorX: 10.57,
  doorZ: -0.432,
  width: 1.266,
  passage: [-0.293, 1.108],
  lift: [10.57, -4.774],
  waiting: [10.57, -1.591],
  // 室内和室外各有一枚与 Q 版手掌齐高的轻触开关，按键坐标和动作共用。
  host: [9.676, 0.741],
  unlock: [9.725, 0.125],
  caller: [9.725, -0.989],
  keypad: [9.622, 0.57, 0.399],
  threshold: [10.57, -0.432],
  inside: [10.57, 0.736],
  landing: [7.882, 0.743],
};
export const levels = [
  {
    id: 1,
    edge: 7.65,
    glass: 3.65,
    center: [1.6, 1],
    rooms: ['bed', 'bath', 'office', 'dining', 'lounge', 'terrace', 'entrance'],
  },
  { id: 2, edge: 3.65, glass: 3.65, center: [0.65, -1], rooms: ['gym', 'guest', 'billiards', 'bar'] },
  { id: 3, edge: 3.65, glass: -0.29, center: [0.65, -1], rooms: ['library', 'music', 'garden'] },
];

// 两跑楼梯在二层后方的平台折返。洞口与实际踏步共用边沿，最后一级与楼面齐平。
export const flights = [
  { from: 1, to: 2, x: 7.15, width: 1.25, start: 0.3, end: -4.38, count: 18 },
  { from: 2, to: 3, x: 8.5, width: 1.25, start: -4.38, end: 0.3, count: 18 },
];

// 顶部选层、点击楼梯和拉近分区都使用相同坐标，不依赖画布尺寸。
export const views = {
  entrance: [10.523, -1.29, 3.546, 2.828, 0.562],
  dining: [-4.22, 1.05, 2.28, 0.29, 0.55],
  lounge: [4.12, 1.25, 2.13, -0.23, 0.51],
  office: [4, -3.34, 2.82, -0.21, 0.48],
  bed: [-4.87, -3.48, 2.76, 0.31, 0.54],
  bath: [-0.06, -3.27, 3.23, 0.17, 0.68],
  terrace: [0.28, 5.76, 1.51, 0.32, 0.56],
  gym: [-4.72, -0.93, 1.77, 0.49, 0.61],
  guest: [1.63, -3.27, 2.35, -0.22, 0.52],
  billiards: [1.8, 1.58, 2.34, 0.33, 0.62],
  bar: [6.6, 2.18, 2.5, -0.55, 0.57],
  library: [-4.55, -3, 2.18, 0.42, 0.5],
  music: [2.75, -3.01, 2.22, -0.29, 0.52],
  garden: [0.21, 1.84, 1.65, 0.32, 0.49],
};

// 物件以唯一编号持久化。尺寸是各件落地时的宽与深，最后一个数为初始朝向。
const ground = [
  ['bed', 'bed', -4.88, -4.15, 2.24, 2.57],
  ['lampL', 'bedside', -6.48, -4.97, 0.66, 0.65],
  ['lampR', 'bedside', -3.36, -4.97, 0.66, 0.65],
  ['wardrobe', 'wardrobe', -2.12, -3.67, 1.591, 0.65, 3],
  ['bench', 'bench', -4.88, -2.4, 1.55, 0.47],
  ['dracaena', 'plant', -7.23, -1.92, 0.56, 0.55],
  ['desk', 'desk', 3.84, -4.74, 2.72, 0.98],
  ['officeSeat', 'officeSeat', 3.74, -3.56, 0.69, 0.69, 2],
  ['studyPlant', 'plant', 5.97, -4.94, 0.7, 0.7],
  ['shelf', 'shelf', 6.07, -2.87, 1.84, 0.52, 3],
  ['console', 'console', -7.36, 1.05, 2.7, 0.66, 1],
  ['table', 'table', -4.37, 1.18, 2.49, 1.12],
  ['seatA', 'chair', -5.03, 0.22, 0.52, 0.56],
  ['seatB', 'chair', -3.71, 0.22, 0.52, 0.56],
  ['seatC', 'chair', -5.03, 2.16, 0.52, 0.56, 2],
  ['seatD', 'chair', -3.71, 2.16, 0.52, 0.56, 2],
  ['fig', 'plant', -7.26, 2.98, 0.58, 0.58],
  ['carpet', 'rug', 3.12, 1.18, 4.5, 2.94],
  ['sofa', 'sofa', 3.12, -0.26, 3.03, 1.07],
  ['tea', 'tea', 3.31, 1.24, 1.48, 0.83],
  ['stool', 'stool', 4.87, 2.28, 0.77, 0.77],
  ['seatE', 'loungeSeat', 1.11, 1.75, 0.98, 0.98, 1],
  ['light', 'lamp', 5.33, -0.15, 0.48, 0.48],
  ['record', 'record', 8.72, 2.34, 2.34, 0.56, 3],
  ['tree', 'plant', 6.39, 2.97, 0.67, 0.67],
  ['outA', 'deckChair', -5.88, 5.8, 0.92, 0.98, 1],
  ['outB', 'deckChair', -2.77, 5.8, 0.92, 0.98, 3],
  ['deckTea', 'deckTable', -4.34, 5.95, 0.68, 0.68],
  ['potA', 'plant', -7.2, 4.58, 0.65, 0.65],
  ['potB', 'blossom', 5.33, 6.72, 0.89, 0.89],
  ['patioSeat', 'bench', 3.73, 4.43, 1.55, 0.47, 2],
  ['telescope', 'scope', 2.22, 6.56, 0.93, 0.92],
];

// 初版存档只含首层的三十二件家具。扩建区不侵入旧版可放置范围。
const additions = [
  ['swing', 'swing', 7.53, 5.49, 1.74, 1.64, 3],
  ['lemon', 'citrus', -7.21, 6.35, 0.95, 1.06],
  ['outLantern', 'lantern', 6.81, 6.78, 0.38, 0.38],
  ['fern', 'fern', 7.67, 2.95, 0.83, 0.79],
  ['pouf', 'pouf', -6.99, -3.53, 0.73, 0.73],
  ['porchRug', 'patioMat', -4.3, 5.835, 4.398, 2.764],
  ['westGlow', 'lantern', -6.894, 5.246, 0.38, 0.38],
];

// 二层健身、客房与台球休息区，楼梯转角和客房门前留空。
const middle = [
  ['rack', 'dumbbells', -6.19, -5.17, 2.51, 0.68],
  ['station', 'weights', -3.43, -4.03, 2.27, 2.52],
  ['runner', 'treadmill', -6.57, -2.24, 1.1, 2.12, 1],
  ['cycle', 'bike', -6.39, -0.62, 0.8, 1.58, 1],
  ['yoga', 'yoga', -4.39, 1.63, 2.3, 1.28],
  ['gymPlant', 'plant', -7.24, 2.99, 0.7, 0.7],
  ['gymBench', 'gymBench', -6.91, 1.72, 1.62, 0.61, 1],
  ['gymTow', 'locker', -1.79, -3.39, 1.82, 0.58, 3],
  ['guestBed', 'guestBed', 1.48, -4.11, 2.24, 2.57],
  ['guestLamp', 'bedside', -0.06, -4.81, 0.66, 0.65],
  ['guestBook', 'nightBooks', 3.07, -4.81, 0.66, 0.65],
  ['guestCloset', 'wardrobe', 4.32, -4.18, 1.591, 0.65, 3],
  ['case', 'suitcase', -0.814, -2.716, 0.81, 0.58],
  ['guestMat', 'guestMat', 1.48, -3.09, 3.86, 3.26],
  ['guestBench', 'bench', 1.45, -2.19, 1.55, 0.47],
  ['guestTree', 'fern', 4.2, -2.58, 0.76, 0.75],
  ['billiards', 'poolTable', 1.55, 1.39, 3.46, 1.91],
  ['stoolA', 'stool', -0.48, 2.79, 0.77, 0.77],
  ['cue', 'cues', -0.96, 0.22, 1.12, 0.38, 1],
  ['bar', 'bar', 6.74, 2.71, 2.87, 0.78, 2],
  ['barA', 'barSeat', 6.17, 1.83, 0.52, 0.51, 2],
  ['barB', 'barSeat', 7.31, 1.83, 0.52, 0.51, 2],
  ['barFern', 'citrus', 8.61, 2.8, 0.78, 0.82],
  ['landingArt', 'vessel', 5.42, -1.79, 0.69, 0.69],
];

// 三层大书房、钢琴区及不加顶盖的空中花园。
const upper = [
  ['libraryA', 'library', -6.07, -5.22, 3.1, 0.62],
  ['libraryB', 'library', -2.95, -5.22, 3.1, 0.62],
  ['ladder', 'ladder', -5.21, -4.47, 0.67, 0.81],
  ['studyTable', 'writing', -3.46, -2.95, 2.58, 1.1, 2],
  ['studyChair', 'studyChair', -3.55, -3.96, 0.81, 0.76],
  ['reading', 'loungeSeat', -6.43, -2.43, 0.98, 0.98, 1],
  ['footrest', 'pouf', -5.79, -1.43, 0.73, 0.73],
  ['readingLamp', 'arcLamp', -7.29, -3.03, 0.51, 0.51],
  ['globe', 'globe', -1.92, -4.21, 0.76, 0.77],
  ['readingMat', 'guestMat', -4.24, -2.59, 3.86, 3.26],
  ['indoorFern', 'fern', -7.23, -1.02, 0.8, 0.8],
  ['grand', 'piano', 2.44, -3.49, 2.19, 2.46],
  ['stoolGrand', 'pianoSeat', 2.51, -1.77, 1.16, 0.52],
  ['musicRug', 'musicRug', 2.48, -3.23, 3.88, 3.88],
  ['canvas', 'easel', 5.16, -4.52, 1.25, 0.98],
  ['violet', 'blossom', 0.03, -4.96, 0.73, 0.75],
  ['recordShelf', 'record', 5.98, -2.38, 2.34, 0.56, 3],
  ['musicChair', 'loungeSeat', 0.15, -2.42, 0.98, 0.98, 1],
  ['dryGarden', 'planter', -0.34, 1.941, 1.08, 2.557],
  ['gardenTree', 'maple', -6.45, 1.58, 1.88, 1.93],
  ['gardenSofa', 'outdoorSofa', -3.79, 0.64, 2.84, 1.03],
  ['gardenTable', 'roundTable', -3.85, 2.03, 1.15, 1.15],
  ['gardenSeat', 'deckChair', -2.49, 2.39, 0.92, 0.98, 3],
  ['gardenGlow', 'lantern', -5.02, 2.56, 0.38, 0.38],
  ['skyA', 'chaise', 3.33, 1.68, 1.06, 2.26],
  ['skyB', 'chaise', 5.21, 1.68, 1.06, 2.26],
  ['skyTea', 'deckTable', 4.28, 1.69, 0.68, 0.68],
  ['skyLemon', 'citrus', 8.35, 2.28, 0.95, 1.06],
  ['skyLight', 'lantern', 6.05, 2.79, 0.38, 0.38],
];

// 编号在各层之间也必须唯一，避免切层和撤销写错物件。
export const pieces = [ground.concat(additions), middle, upper].flatMap((list, index) =>
  list.map(([id, kind, x, z, w, d, r = 0]) => ({ id, kind, x, z, w, d, r, level: index + 1 })),
);
export const byLevel = levels.map(({ id }) => pieces.filter((piece) => piece.level === id));
export const itemById = new Map(pieces.map((p) => [p.id, p]));
// 固定组合按主件当前姿态还原作者标定的相对距离与朝向。读档时只检查，不自动搬动。
export function pairedPose([root, chair], [x, z, r]) {
  const a = itemById.get(root), b = itemById.get(chair);
  let dx = b.x - a.x, dz = b.z - a.z;
  for (let i = 0; i < (r - a.r + 4) % 4; i++) [dx, dz] = [dz, -dx];
  return [Math.round((x + dx) * 1e9) / 1e9, Math.round((z + dz) * 1e9) / 1e9, (b.r + r - a.r + 4) % 4];
}
export function pairAligned(pair, layout) {
  const [x, z, r] = pairedPose(pair, layout[pair[0]]);
  const [a, b, turn] = layout[pair[1]];
  return turn === r && Math.hypot(a - x, b - z) < 0.001;
}
// 楼层编号从一开始，对应物件数组中的前一项。
export const onFloor = (id) => byLevel[id - 1];

// 旧单层的墙体和门洞只用于验证旧存档，真实迁移后由新边界负责。
const oldWalls = [
  [-1.62, -3.1, 0.16, 3.8],
  [1.5, -3.1, 0.16, 3.8],
  [-0.06, -3.1, 2.97, 3.61],
  [0, -1.17, 13, 0.13],
  [0, 2.9, 13, 0.09],
  [0.17, 2.62, 1.18, 0.53],
  [0.17, 3.21, 1.18, 0.53],
  [-2.42, -0.83, 1.18, 0.62],
  [0.09, -0.77, 1.06, 0.72],
  [5.26, -0.95, 1.08, 0.52],
  [-5.91, 4.79, 0.84, 0.51],
  [5.78, 4.91, 1.12, 0.47],
];

// 楼梯、楼板开口、玻璃门和固定卫浴不允许摆放家具；出口有独立缓冲区。
const stairs = [7.825, -2.04, 2.66, 4.83];
const landing = [7.83, 0.7, 2.65, 0.76];
const eastHall = [7.83, -4.99, 2.65, 1.12];
export const fixtures = [
  [
    stairs,
    landing,
    [6.48, -3.37, 0.13, 4.44],
    [-0.06, -3.41, 3.26, 4.42],
    [-0.7, -1.17, 14.6, 0.13],
    [-2.42, -0.83, 1.18, 0.62],
    [0.09, -0.77, 1.06, 0.72],
    [5.26, -0.95, 1.08, 0.52],
    [0.65, 3.65, 17.1, 0.09],
    [0.17, 3.37, 1.18, 0.53],
    [0.17, 3.96, 1.18, 0.53],
    [-7.2, 7.29, 1.34, 0.57],
    [8.35, 7.29, 1.6, 0.57],
  ],
  [
    stairs,
    eastHall,
    landing,
    [-1.35, -1, 0.14, 9.3],
    [1.8, -0.91, 6.3, 0.14],
    [4.98, -3.32, 0.14, 4.7],
    [4, 0.02, 1.11, 1.76],
    [-1.36, -1.55, 1.54, 1.1],
    [5.7, -4.99, 1.38, 1.12],
  ],
  [
    stairs,
    landing,
    [0.65, -0.29, 17.1, 0.12],
    [-1.11, -2.95, 0.14, 5.35],
    [-0.75, -0.36, 1.38, 1.12],
    [1.04, -0.33, 1.12, 1.22],
    [8.13, 3.25, 1.94, 0.68],
    [-7.34, 3.25, 1.05, 0.68],
  ],
];

// 每次返回全新布局，保存和撤销不与默认房间共享可变引用。
export function defaults() {
  return Object.fromEntries(pieces.map(({ id, x, z, r }) => [id, [x, z, r]]));
}

// 旋转后交换长宽，供碰撞、落点轮廓和指针微调共用。
export function footprint(piece, [x, z, r]) {
  return r % 2 ? [x, z, piece.d, piece.w] : [x, z, piece.w, piece.d];
}

// 同一块地板只能铺一层地毯，普通家具可压在地毯上。
function overlaps([x, z, w, d], [a, b, c, e]) {
  return 2 * Math.abs(x - a) < w + c - 0.006 && 2 * Math.abs(z - b) < d + e - 0.006;
}

// 位置必须完整包含在本层的楼板中，拒绝非数值、非整圈方向和异常坐标。
function poseValid(p) {
  return (
    Array.isArray(p) &&
    p.length === 3 &&
    p.every(Number.isFinite) &&
    Number.isInteger(p[2]) &&
    p[2] >= 0 &&
    p[2] < 4
  );
}

// 地毯使用不同类型的织物，判断占地时统一放在底层。
export function isMat(p) {
  return ['rug', 'guestMat', 'musicRug', 'patioMat'].includes(p.kind);
}

// 高版本与旧版本的家具均按自身所在楼层校验，不跨层判断重叠。
export function fits(layout, piece, candidate, legacy = false, occupants = onFloor(piece.level)) {
  if (!poseValid(candidate)) return false;
  const box = footprint(piece, candidate);
  const [x, z, w, d] = box;
  const left = legacy ? -6.41 : LEFT + 0.09,
    right = legacy ? 6.41 : RIGHT - 0.09;
  const back = legacy ? -4.91 : REAR + 0.09,
    edge = legacy ? 5.16 : levels[piece.level - 1].edge - 0.09;
  if (x - w * 0.5 < left || x + w * 0.5 > right || z - d * 0.5 < back || z + d * 0.5 > edge) return false;
  const fixed = legacy ? oldWalls : fixtures[piece.level - 1];
  if (fixed.some((f) => overlaps(box, f))) return false;
  return !occupants.some(
    (other) =>
      other.id !== piece.id &&
      layout[other.id] &&
      isMat(piece) === isMat(other) &&
      overlaps(box, footprint(other, layout[other.id])),
  );
}

// 旧版所有家具若仍在首发位置，升级为重新设计的家具组合，手工布局则优先保留。
function migrate(old) {
  const changed = ground.some(([id]) => old[id].some((n, i) => n !== legacyStart[id][i]));
  if (!changed) return defaults();
  const result = defaults();
  // 老阳台外移 1.25 米，保留原朝向与相对位置，中央门洞留空。
  for (const [id] of ground) {
    const [x, z, r] = old[id];
    result[id] = [x, z > 2.9 ? z + 1.25 : z, r];
  }
  return result;
}

// 初代户型的数据只做对照，不参与新版初始渲染。
const legacyStart = {
  bed: [-4.14, -3.58, 0],
  lampL: [-5.72, -4.3, 0],
  lampR: [-2.57, -4.3, 0],
  wardrobe: [-2.071, -3.048, 3],
  bench: [-4.12, -1.91, 0],
  dracaena: [-6, -1.78, 0],
  desk: [3.75, -4.09, 0],
  officeSeat: [3.67, -3.02, 2],
  studyPlant: [5.89, -4.33, 0],
  shelf: [6.1, -2.45, 3],
  console: [-6.02, 0.65, 1],
  table: [-3.49, 0.74, 0],
  seatA: [-4.15, -0.18, 0],
  seatB: [-2.83, -0.18, 0],
  seatC: [-4.15, 1.66, 2],
  seatD: [-2.83, 1.66, 2],
  fig: [-5.99, 2.29, 0],
  carpet: [3.11, 1.02, 0],
  sofa: [3.11, -0.24, 0],
  tea: [3.13, 1.14, 0],
  stool: [4.61, 1.87, 0],
  seatE: [1.09, 1.52, 1],
  light: [5.22, -0.29, 0],
  record: [6.03, 0.69, 3],
  tree: [5.88, 2.36, 0],
  outA: [-4.66, 4.05, 1],
  outB: [-2.05, 4.05, 3],
  deckTea: [-3.35, 4.13, 0],
  potA: [-5.94, 3.62, 0],
  potB: [5.7, 3.68, 0],
  patioSeat: [3.24, 3.49, 2],
  telescope: [1.48, 4.39, 0],
};

// 只接收声明版本的精确编号集合，迁移前后都独立复核，失败不覆盖用户存档。
export function readLayout(save) {
  if (save == null) return defaults();
  const legacy = save.version === 1;
  const list = legacy ? pieces.slice(0, ground.length) : pieces;
  if (
    (!legacy && save.version !== 2 && save.version !== STORE_VERSION) ||
    !save.layout ||
    typeof save.layout !== 'object' ||
    Object.keys(save.layout).length !== list.length
  )
    throw Error('无效的小屋版本');
  const result = {};
  for (const { id } of list) {
    if (!Object.hasOwn(save.layout, id) || !poseValid(save.layout[id])) throw Error('无效的家具位置');
    result[id] = save.layout[id].slice();
  }
  if (save.version === STORE_VERSION && Object.hasOwn(save, 'floors')) {
    const floors = save.floors;
    if (!floors || typeof floors !== 'object' || Array.isArray(floors) ||
        Object.keys(floors).length !== list.length) throw Error('无效的家具楼层');
    const byFloor = [[], [], [], []];
    for (const p of list) {
      const level = floors[p.id], [x, z] = result[p.id];
      if (!Object.hasOwn(floors, p.id) || ![0, 1, 2, 3].includes(level) ||
          x < LEFT || x > RIGHT || z < REAR || z > levels[0].edge) throw Error('无效的家具楼层');
      if (level) byFloor[level].push({ ...p, level });
    }
    if (furniturePairs.some(([a, b]) => floors[a] !== floors[b])) throw Error('组合家具不在同一层');
    for (const occupants of byFloor)
      if (occupants.some((p) => !fits(result, p, result[p.id], false, occupants))) throw Error('家具占地冲突');
    return result;
  }
  if (!list.every((p) => fits(result, p, result[p.id], legacy))) throw Error('家具占地冲突');
  if (legacy) return readLayout({ version: STORE_VERSION, layout: migrate(result) });
  // 旧版原位的行李箱和书房脚凳堵住两条过道。只调整仍用原始摆放且旁边没有自定义家具的一间。
  for (const [id, x, z] of [
    ['case', -0.46, -2.63],
    ['footrest', -5.38, -2.17],
  ]) {
    const p = itemById.get(id);
    const [a, b, r] = result[id];
    if (a !== x || b !== z || r !== 0) continue;
    const next = [p.x, p.z, p.r];
    if (fits(result, p, next)) result[id] = next;
  }
  return result;
}
