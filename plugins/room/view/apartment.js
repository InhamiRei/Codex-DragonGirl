import { lampCircuit } from './life/switches.js';
import * as T from './vendor/three.module.min.js';
import { shell } from './shell.js';
import { buildEntrance } from './entrance.js';
import { bathroom } from './bathroom.js';
import { LEFT, REAR, RIGHT } from './layout.js';

const half = Math.PI / 2;

// 细金属边框、木质护墙板和漫反射灯槽形成连续的卧室背景。
function headboard(kit, parent, width, guest) {
  const { block, wood, darkWood, marble, bulb, brass } = kit;
  const center = guest ? -0.277 : -0.119;
  for (const s of [-1, 1]) {
    const span = width * 0.5 - 1.86;
    const n = Math.ceil(span / 0.103);
    for (let j = 0; j < n; j++) {
      const x = s * (1.855 + (span * (j + 0.5)) / n);
      block(parent, x, 1.491, 0.092, span / n - 0.023, 2.916, 0.067, guest ? wood : darkWood);
    }
    block(parent, center + 1.829 * s, 1.475, 0.169, 0.024, 2.814, 0.04, brass);
  }
  block(parent, center, 1.427, 0.108, 3.589, 2.767, 0.12, marble, 0.031);
  block(parent, center, 2.825, 0.154, 3.645, 0.024, 0.047, bulb);
  block(parent, center, 1.183, 0.164, 3.537, 0.022, 0.018, brass);
}

// 推拉门固定在两侧，正中间留出净宽，露台没有楼板遮顶。
function slidingDoors(kit, house, z, start, end) {
  for (const [l, r, s] of [
    [LEFT, start, 1],
    [end, RIGHT, -1],
  ]) {
    const width = r - l;
    const g = house.glazing((l + r) * 0.5, z, width, Math.PI, 'front', Math.round(width / 1.44));
    kit.block(g, -s * (width / 2 - 0.106), 1.207, 0.067, 0.031, 0.473, 0.049, kit.brass, 0.012);
  }
}

// 靠窗的矮花槽使用不同叶型和花色，固定在各层的不可放置区域内。
function planters(kit, decor, parent, x, z, w, warm) {
  const { block, group, wood, ink, brass } = kit;
  const box = group(parent, x, 0, z);
  block(box, 0, 0.216, 0, w, 0.434, 0.491, ink, 0.038);
  block(box, 0, 0.43, 0, w + 0.014, 0.042, 0.504, brass, 0.01);
  for (let j = 0; j < Math.floor(w / 0.062); j++)
    block(box, 0.043 - w / 2 + j * 0.062, 0.223, 0.251, 0.042, 0.37, 0.024, wood);
  const n = Math.floor(w / 0.261);
  for (let i = 0; i < n; i++)
    decor.plant(
      box,
      ((i + 0.5) / n - 0.5) * w,
      0.394,
      0,
      0.41 + 0.092 * Math.cos(i * 2.3),
      i % 3 === 0,
      warm ? 'pink' : 'lavender',
    );
}

// 首层外墙、主卧、办公室和客餐厅，保留老户型的三个通道和卫浴位置。
function firstFloor(kit, decor, house) {
  const { mountWall: wall, glazing, suspended, fixed } = house;
  const { wood, darkWood, brass, bulb, ink, cream, group, block, tube, rod, oval, ring } = kit;
  const panel = wall('bed-back', 'back', '#95745f');
  headboard(kit, panel, 6.28, false);
  glazing(LEFT, -3.408, 4.486, half, 'left', 3, true);
  glazing(3.99, REAR, 4.98, 0, 'back', 4, true);
  const dining = wall('dining-side', 'left', '#d3bea8');
  for (let i = 0; i < 25; i++) block(dining, -2.274 + i * 0.19, 0.567, 0.081, 0.155, 1.074, 0.034, wood);
  block(dining, 0, 1.111, 0.1, 4.784, 0.044, 0.071, brass);
  // 侧墙上的物件跟随墙体一起剖切，背面视角不会看见漂浮的灯和画。
  const stairSide = wall('office-stairs', 'divider', '#bea588', 2.99, 1.01);
  for (let i = 0; i < 32; i++) block(stairSide, -2.129 + i * 0.135, 1.5, 0.073, 0.077, 2.939, 0.03, darkWood);
  for (const x of [-1.62, 1.5]) {
    const divider = wall(x < 0 ? 'bath-bed' : 'bath-office', 'divider', '#dbd3c6', 2.995, 1.091);
    block(divider, 0, 2.97, 0, 4.48, 0.064, 0.146, darkWood);
    if (x < 0) continue;
    const board = group(divider, 0.228, 0.031, 0.067);
    block(board, 0, 1.746, 0, 1.785, 0.972, 0.072, '#584637', 0.03);
    block(board, 0, 1.713, 0.045, 1.708, 0.818, 0.03, '#af8362', 0.014);
    block(board, 0, 1.218, 0.075, 1.983, 0.067, 0.28, wood);
    for (let i = 0; i < 5; i++) {
      const note = group(board, -0.644 + i * 0.32, 1.79 + Math.cos(i * 3) * 0.134, 0.072);
      note.rotation.z = 0.145 * Math.cos(i * 4);
      block(note, 0, 0, 0, 0.248, 0.263, 0.013, ['#ebe2c3', '#eca19d', '#b8b8da', '#ece2c2', '#bbd9cc'][i]);
      oval(note, 0, 0.098, 0.015, 0.013, 0.014, 0.009, ink);
      for (let j = 0; j < 3; j++) block(note, 0, 0.037 - j * 0.042, 0.009, 0.152, 0.009, 0.005, '#8c7773');
    }
    decor.plant(board, 0.726, 1.257, 0.091, 0.283);
    decor.books(board, -0.818, 1.257, 0.1, 6);
  }
  wall('bed-dining', 'inside', '#dbc8b4');
  wall('bath-entry-left', 'inside', '#c1cfc6');
  wall('bath-entry-right', 'inside', '#c1cfc6');
  const tv = wall('lounge-tv', 'inside', '#b4987f');
  // 客厅近景在石膏板两侧收细木格栅，窗外亮度变化时仍保留柔和的轮廓光。
  block(tv, 0, 1.934, 0.064, 2.203, 2.015, 0.071, kit.marble, 0.031);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 6; i++)
      block(tv, s * (1.178 + i * 0.071), 1.483, 0.084, 0.044, 2.936, 0.049, darkWood, 0.009);
    block(tv, s * 1.13, 1.973, 0.105, 0.023, 1.97, 0.027, bulb);
  }
  block(tv, 0, 2.417, 0.163, 0.839, 0.027, 0.053, brass, 0.012);
  block(tv, 0, 2.398, 0.174, 0.777, 0.016, 0.027, bulb);
  glazing(6.138, -1.17, 0.68, 0, 'inside', 1);
  slidingDoors(kit, house, 3.65, -1.362, 1.948);
  bathroom(kit, decor, house);
  // 卧室和餐桌各自的照明组可在布置或俯视时隐去。
  const light = suspended(-4.37, 1.18);
  block(light, -1.361, 2.95, 0, 4.35, 0.052, 0.056, ink);
  block(light, -3.432, 2.844, 0, 0.121, 0.286, 0.24, ink, 0.02);
  rod(light, [-3.426, 2.702, 0], [-2.971, 2.95, 0], 0.018, brass);
  for (let i = -1; i <= 1; i++) {
    const x = i * 0.718,
      y = 2.086 + 0.119 * i;
    rod(light, [x, y, 0], [x, 2.944, 0], 0.009, ink);
    tube(light, x, y + 0.134, 0, 0.032, 0.183, brass);
    tube(light, x, y + 0.022, 0, 0.089, 0.094, darkWood, 0.234);
    ring(light, x, y - 0.018, 0, 0.224, 0.012, brass);
    oval(light, x, y - 0.04, 0, 0.151, 0.104, 0.151, bulb);
  }
  lampCircuit(kit, light, 'diningLight');
  // 音响墙的高低石材层次、编织床毯和入口铜条。
  const mat = group(fixed, -4.855, 0.009, -3.341);
  const pad = tube(mat, 0, 0, 0, 1.287, 0.014, '#bd9f81', 1.287, 60);
  pad.scale.x = 1.389;
  for (let i = 0; i < 4; i++)
    ring(mat, 0, 0.012, 0, 1.25 - i * 0.037, 0.009, i % 2 ? cream : '#785341').scale.x = 1.389;
  for (const x of [-2.42, 0.06, 5.237]) block(fixed, x, 0.009, -1.17, 1.074, 0.018, 0.07, brass);
  planters(kit, decor, fixed, -7.2, 7.292, 1.295, true);
  planters(kit, decor, fixed, 8.35, 7.292, 1.566, false);
  // 外挑梁随一楼平台一起显示，不在二层或三层单独露出断头。
  for (const x of [-7.328, -4.711, -1.727, 0.65, 3.424, 6.128, 8.661]) {
    block(fixed, x, -0.492, 5.559, 0.171, 0.271, 4.106, ink);
    rod(fixed, [x, -0.561, 6.024], [x, -1.961, 3.596], 0.082, '#525465');
  }
  // 观景平台两侧有垂挂暖灯，前沿保持通透。
  for (const [x, angle] of [
    [LEFT + 0.065, half],
    [RIGHT - 0.065, -half],
  ]) {
    const rail = group(fixed, x, 0, 5.65, angle);
    for (let j = 0; j <= 24; j++) {
      const along = -1.969 + j * 0.164,
        y = 1 - 0.172 * Math.abs(Math.sin((j * Math.PI) / 8));
      if (j < 24)
        rod(
          rail,
          [along, y, 0],
          [along + 0.164, 1 - 0.172 * Math.abs(Math.sin(((j + 1) * Math.PI) / 8)), 0],
          0.007,
          ink,
        );
      if (j % 2 === 1) {
        tube(rail, along, y - 0.033, 0, 0.021, 0.067, brass);
        oval(rail, along, y - 0.085, 0, 0.039, 0.049, 0.039, bulb);
      }
    }
    lampCircuit(kit, rail, angle === half ? 'lightsWest' : 'lightsEast');
  }
}

// 健身区的镜面，保留拼缝、深浅倒影和轮廓灯，镜前可自由移动器械。
function gymMirrors(kit, g) {
  const { block, brass, bulb, ink, wood } = kit;
  block(g, 0, 1.543, 0.081, 6.229, 2.582, 0.055, ink);
  for (let i = 0; i < 5; i++) {
    const x = (i - 2) * 1.218;
    block(g, x, 1.546, 0.141, 1.208, 2.445, 0.063, kit.mirror, 0.023);
    block(g, x - 0.607, 1.538, 0.173, 0.011, 2.5, 0.022, brass);
  }
  for (const y of [0.301, 2.808]) block(g, 0, y, 0.155, 6.145, 0.033, 0.041, bulb);
  for (const x of [-2.442, 0, 2.442]) block(g, x, 1.04, 0.229, 0.056, 0.086, 0.221, brass, 0.011);
  block(g, 0, 1.04, 0.314, 6.24, 0.068, 0.071, wood, 0.031);
}

// 二楼有完整的训练带、客房、台球休闲区和连接上下两跑的后平台。
function secondFloor(kit, decor, house) {
  const { mountWall: wall, glazing, suspended } = house;
  const { block, rod, ring, brass, bulb, ink, wood } = kit;
  gymMirrors(kit, house.solidWall('gym-mirror', -4.625, REAR, 6.55, 0, 'back', '#63544f'));
  glazing(LEFT, -1, 9.3, half, 'left', 6);
  glazing(-4.625, 3.65, 6.55, Math.PI, 'front', 4);
  wall('gym-guest', 'divider', '#b9b5aa', 2.99, 0.727);
  glazing(-1.35, 1.35, 4.599, half, 'divider', 4);
  headboard(kit, wall('guest-back', 'back', '#8c7056'), 6.328, true);
  wall('guest-side', 'divider', '#ede1cb');
  const screen = wall('guest-billiards', 'inside', '#987863');
  // 延续客房门套的格栅，用黄铜饰条区分球房的深色胡桃木。
  for (let i = 0; i < 43; i++) block(screen, -2.285 + i * 0.108, 1.481, 0.091, 0.065, 2.9, 0.04, wood);
  house.solidWall('guest-entry', 4.79, -0.91, 0.395, 0, 'inside', '#a18d70');
  glazing(5.718, REAR, 1.48, 0, 'back', 1);
  glazing(3.925, 3.65, 10.55, Math.PI, 'front', 7, true);
  // 球桌上方的三盏珐琅吊灯。
  const lights = suspended(1.55, 1.39);
  block(lights, 0, 2.989, 0, 2.763, 0.04, 0.092, ink);
  for (const x of [-0.951, 0, 0.951]) {
    rod(lights, [x, 2.351, 0], [x, 2.99, 0], 0.011, brass);
    kit.tube(lights, x, 2.29, 0, 0.079, 0.193, '#28483d', 0.289);
    ring(lights, x, 2.194, 0, 0.287, 0.015, brass);
    kit.tube(lights, x, 2.184, 0, 0.248, 0.017, bulb);
  }
  lampCircuit(kit, lights, 'billiardLights');
}

// 挂件单独合批，迁移时连同画芯、框线或钟针一并移动，不留旧墙投影。
export function buildMount(root, kit, decor, piece) {
  if (piece.frames.length) {
    for (const [x, y, w, h, style] of piece.frames) decor.picture(root, x, y, 0, w, h, style);
    return;
  }
  const clock = root, { marble, ring, brass, rod, ink } = kit;
  kit.mesh(clock, new T.CircleGeometry(0.306, 40), marble, 0, 0, 0);
  ring(clock, 0, 0, 0.023, 0.311, 0.019, brass, false);
  for (let j = 0; j < 12; j++) {
    const a = (j * Math.PI) / 6;
    rod(
      clock,
      [Math.sin(a) * 0.237, Math.cos(a) * 0.237, 0.039],
      [Math.sin(a) * 0.271, Math.cos(a) * 0.271, 0.039],
      0.009,
      ink,
    );
  }
  rod(clock, [0, 0, 0.044], [0.162, 0.113, 0.044], 0.012, ink);
  rod(clock, [0, 0, 0.055], [-0.091, 0.124, 0.055], 0.014, ink);
}

// 三楼书墙和琴房共享城市落地窗，南侧挑出一块无顶的空中花园。
function thirdFloor(kit, decor, house) {
  const { mountWall: wall, glazing, fixed } = house;
  const { block, wood, brass, bulb } = kit;
  const back = wall('library-back', 'back', '#624535');
  block(back, 0, 2.824, 0.17, 6.592, 0.216, 0.355, wood);
  block(back, 0, 2.709, 0.259, 6.338, 0.023, 0.107, bulb);
  lampCircuit(kit, back, 'libraryLight');
  glazing(LEFT, -2.97, 5.36, half, 'left', 4, true);
  wall('library-music', 'divider', '#ded2be', 2.995, 0.754);
  glazing(2.684, REAR, 7.588, 0, 'back', 5, true);
  // 琴房外墙与书房各有一组推拉门，走廊可从两侧通向露台。
  glazing(-4.99, -0.29, 5.82, Math.PI, 'front', 4);
  glazing(3.8, -0.29, 4.16, Math.PI, 'front', 3);
  for (let i = 0; i < 6; i++)
    block(fixed, 1.612, 0.011, 0.08 + i * 0.56, 1.17, 0.017, 0.486, kit.marble, 0.008);
  for (let i = 0; i < 2; i++) block(fixed, [0.9, 2.135][i], 0.013, 1.68, 0.023, 0.018, 3.79, brass);
  planters(kit, decor, fixed, 8.134, 3.286, 1.875, true);
  planters(kit, decor, fixed, -7.311, 3.247, 0.96, false);
}

// 只在首次访问时构建楼层，后续切换复用材质、模型和已提交的布局。
export function architecture(parent, kit, decor, level, finish) {
  const house = shell(parent, kit, level, finish);
  [firstFloor, secondFloor, thirdFloor][level - 1](kit, decor, house);
  if (level === 1) house.door = buildEntrance(parent, kit, decor, house);
  house.complete();
  return house;
}
