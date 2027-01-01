import { smooth } from './movement.js';

// 软握把和卧推横杆的实体半径，模型与手掌测量共用。
export const handleRadius = { cycle: 0.029, press: 0.026 };
// 杯壁的下、上截面 [半径, 高度]，握持和旋制陶器由同一段轮廓确定。
export const cupWall = [[0.05, -0.061], [0.065, 0.05]];

// 家具正面到最后站定位置的距离。树与球可从各侧操作，唱机和床头柜取前沿。
export const controls = {
  globe: { distance: 0.465, x: -0.224, step: 0.51, y: 1.137, radius: 0.305 },
  citrus: { distance: 0.645, x: -0.11 },
  record: { distance: 0.449, x: 0.14 },
  bedside: { distance: 0.531 },
};

// 原本摆在桌面上的杯子和角色手部共用局部坐标。杯子高度取杯身中点，人物朝向桌面负 Z。
export const cups = {
  console: { x: -0.021, z: 0.155, y: 0.974, stand: 0.36, reach: 0.219, pull: 0.179 },
  tea: { x: -0.217, z: 0.323, y: 0.535, stand: 0, reach: 0.273, pull: 0 },
  deckTable: { x: 0.091, z: 0.221, y: 0.569, stand: 0, reach: 0.273, pull: 0 },
  roundTable: { x: 0.178, z: 0.417, y: 0.543, stand: 0, reach: 0.273, pull: 0 },
};
// 一轮端杯共用同一角速度，液面与手腕同步。
export const sipRate = 1.816;
// 咖啡机先出液再送杯。每次都从同一个杯座接杯，举起、轻抿和放下沿连续轨迹进行。
export function serving(cup, phase, time = 0) {
  const ready = smooth((phase - 0.557) / 0.189);
  const lift = smooth((phase - 0.782) / 0.218);
  const high = smooth((0.5 - 0.5 * Math.cos(time * sipRate) - 0.119) / 0.767);
  const z = cup.reach + cup.pull * (1 - ready);
  const distance = z + (0.198 + 0.018 * high - z) * lift;
  const height = cup.y + (0.477 + cup.stand + 0.102 * high - cup.y) * lift + 0.032 * Math.sin(lift * Math.PI);
  return {
    slide: cup.pull * ready,
    y: height,
    z: cup.z + cup.pull + cup.reach - distance,
    distance,
    tilt: 0.348 * high * lift,
    grip: smooth((phase - 0.56) / 0.218),
    lift,
    high,
  };
}

// 画布支架、笔毛与手臂共用画面倾角，实体笔触在落笔位置逐渐展开。
export const artStand = { x: -0.096, z: 0.585, rise: 0.258, tilt: -0.205, brush: 0.419 };
// 每笔在画布上的中心、宽度和高度同时用于手腕定位和实际着色。
export function paintLine(i) {
  return { x: 0.197 * Math.sin(i * 2.41), y: -0.215 - i * 0.0106, width: 0.042 + i * 0.003 };
}
// 落笔由左向右，提笔后平滑移向下一行，笔触累积在真实的画板上。
export function brushStroke(time) {
  const tick = time * 0.98,
    index = Math.floor(tick) % 19;
  const stroke = tick - Math.floor(tick);
  const start = paintLine(index),
    end = paintLine((index + 1) % 19);
  const advance = smooth(stroke / 0.762),
    move = smooth((stroke - 0.762) / 0.238);
  const x = (start.x + start.width * (advance - 0.5)) * (1 - move) + (end.x - end.width * 0.5) * move;
  const y = start.y + (end.y - start.y) * move;
  const c = Math.cos(artStand.tilt),
    s = Math.sin(artStand.tilt);
  const z = 0.045 + 0.034 * Math.sin(move * Math.PI);
  // 转入面朝画架的角色局部空间，手臂跟着笔尖横移，腕部不固定在空中。
  return {
    index,
    advance,
    x: artStand.x - x,
    y: 1.37 + c * y - s * z - artStand.rise,
    z: artStand.z - (0.053 + s * y + c * z),
  };
}
