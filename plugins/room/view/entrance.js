import * as T from './vendor/three.module.min.js';
import { lampCircuit } from './life/switches.js';
import { entrance, REAR, RIGHT } from './layout.js';
import { batchDetails, texture, fabric } from './materials.js';
import { glimmer, curve, pottery } from './craft.js';
import { transition, reducedMotion } from './motion.js';

// 电梯、等候点、门槛、玄关和楼梯平台均在一楼局部坐标中，后续来访可以按此顺序行走。
export const visitorRoute = [
  entrance.lift,
  entrance.waiting,
  entrance.threshold,
  entrance.inside,
  entrance.landing,
];
export const maxDoorAngle = Math.PI * 0.536;

// 门扇以右侧铰链为轴向玄关内旋转。用同一几何关系检查开门路径是否经过等候人。
export function doorEdge(angle) {
  const { doorX, doorZ, width } = entrance;
  return [doorX + width / 2 - width * Math.cos(angle), doorZ + width * Math.sin(angle)];
}

// 楼层显示器和黄铜门牌有各自的发光底色，所有文字均为本地绘制。
function plaque(kit, parent, x, y, z, w, h, label) {
  const map = texture(288, 128, (c, width, height) => {
    c.fillStyle = '#2e292b';
    c.fillRect(0, 0, width, height);
    c.fillStyle = '#ffe5a8';
    c.font = '600 86px sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, width / 2, height * 0.52);
  });
  kit.block(parent, x, y, z, w + 0.033, h + 0.033, 0.037, kit.brass, 0.013);
  kit.mesh(parent, new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map }), x, y, z + 0.02);
}

// 公共走廊尽头的电梯与带灯呼叫面板，迎着门口留出完整的等候空间。
function lift(kit, house) {
  const { block, group, brass, darkWood, marble, ink, bulb, surface, ring, tube } = kit;
  const { right } = entrance;
  const g = house.wall((right + RIGHT) / 2, REAR, right - RIGHT, 0, 'back', null);
  // 井口留空，角色可以穿过实际门槛进入有深度的轿厢。剖开后墙时仍保留脚下的底板。
  house.liftWall = g;
  const steel = surface('#c4b7ad', { metalness: 0.65, roughness: 0.34 });
  const stone = surface('#b7aea3', { roughness: 0.38 });
  block(house.fixed, 10.63, -0.051, REAR - 0.899, 2.028, 0.178, 2.032, '#393946', 0.019);
  block(house.fixed, 10.63, 0.038, REAR - 0.841, 1.82, 0.022, 1.841, stone);
  block(g, 0, 2.639, 0, 2.854, 0.711, 0.132, '#65504b');
  block(g, 0, 2.981, 0, 2.866, 0.065, 0.153, '#443d42');
  block(g, 0, 1.175, -1.827, 1.993, 2.348, 0.084, '#594943');
  block(g, 0, 1.428, -1.778, 1.462, 1.429, 0.035, '#b39c80', 0.016);
  block(g, 0, 1.424, -1.753, 1.391, 1.36, 0.027, '#716760', 0.011);
  block(g, 0, 0.941, -1.666, 1.829, 0.045, 0.053, brass, 0.013);
  block(g, 0, 2.341, -0.869, 1.991, 0.064, 1.869, ink);
  block(g, 0, 2.289, -0.909, 1.456, 0.047, 1.497, bulb, 0.011);
  for (const s of [-1, 1]) {
    block(g, s * 1.175, 1.149, -0.033, 0.5, 2.292, 0.141, '#65504b');
    block(g, s * 0.949, 1.173, -0.851, 0.086, 2.358, 1.879, steel);
    block(g, s * 0.884, 1.141, -1.698, 0.022, 2.15, 0.034, bulb);
    block(g, s * 0.871, 0.94, -0.934, 0.047, 0.043, 1.503, brass, 0.014);
    block(g, s * 1.205, 1.479, 0.164, 0.521, 2.901, 0.073, marble);
    block(g, s * 0.937, 1.173, 0.197, 0.131, 2.352, 0.167, brass, 0.011);
    block(g, s * 1.379, 1.48, 0.205, 0.021, 2.859, 0.057, bulb);
    for (let j = 0; j < 4; j++)
      block(g, s * (0.989 + 0.084 * j), 2.651, 0.219, 0.064, 0.393, 0.033, darkWood);
  }
  block(g, 0, 2.372, 0.17, 2.002, 0.111, 0.223, brass, 0.015);
  block(g, 0, 0.029, 0.25, 1.993, 0.061, 0.341, steel, 0.016);
  block(g, 0, 2.656, 0.107, 0.701, 0.284, 0.06, brass, 0.018);
  block(g, 0, 2.656, 0.138, 0.666, 0.247, 0.024, '#261f24', 0.016);
  for (const z of [0.089, 0.135, 0.231]) block(g, 0, 0.061, z, 1.708, 0.009, 0.014, ink);
  const buttons = group(g, 1.179, 1.19, 0.226);
  block(buttons, 0, 0, 0, 0.157, 0.418, 0.061, ink, 0.026);
  for (const y of [-0.083, 0.083]) {
    tube(buttons, 0, y, 0.033, 0.042, 0.022, steel).rotation.x = Math.PI / 2;
    ring(buttons, 0, y, 0.046, 0.041, 0.006, y > 0 ? bulb : brass, false);
  }
}

// 室内走廊地面与旧客厅齐平，室外铺石材并嵌一圈金属压边。
function hall(kit, decor, root, house) {
  const { group, block, tube, rod, ring, wood, ink, bulb, brass, darkWood, marble, cream } = kit;
  const { right, front, doorX, doorZ } = entrance;
  const g = group(root),
    w = right - RIGHT,
    x = (right + RIGHT) / 2,
    d = front - REAR;
  block(g, x, -0.184, (front + REAR) / 2, w + 0.12, 0.35, d + 0.128, '#393946');
  for (const z of [front + 0.075, REAR - 0.071]) block(g, x, -0.148, z, w + 0.137, 0.036, 0.024, brass);
  block(g, right + 0.068, -0.148, (front + REAR) / 2, 0.024, 0.036, d + 0.142, brass);
  // 外墙向下接到大楼，玻璃分格和原有塔楼采用一致的层高。
  block(g, x, -27.969, (front + REAR) / 2, w - 0.167, 55.216, d - 0.143, '#53667d');
  for (let j = 0; j < 17; j++) {
    const y = -0.527 - 3.24 * j;
    block(g, x, y, (front + REAR) / 2, w - 0.041, 0.329, d - 0.017, '#484d59');
    block(g, x, y - 0.202, front, 0.94 * w, 0.059, 0.052, brass);
    for (let k = 0; k < 4; k++)
      block(
        g,
        right - 0.078,
        y - 1.725,
        REAR + 0.965 + k * 1.876,
        0.035,
        2.68,
        1.744,
        (k + j) % 4 ? '#546979' : '#8498a6',
      );
  }
  for (let j = 0; j < 4; j++)
    block(g, RIGHT + 0.115 + j * 0.875, -28, front - 0.059, 0.072, 55, 0.127, '#35475a');
  block(g, x, 0.005, (doorZ + REAR) / 2, w, 0.019, doorZ - REAR, marble);
  for (let k = 1; k < 6; k++) block(g, x, 0.016, REAR + (k * (doorZ - REAR)) / 6, w, 0.002, 0.008, '#927e71');
  for (const s of [-1, 1]) {
    block(g, x + s * 1.337, 0.019, (doorZ + REAR) / 2, 0.033, 0.008, doorZ - REAR, brass);
    block(g, x + s * 1.261, 0.017, (doorZ + REAR) / 2, 0.011, 0.004, doorZ - REAR, '#78665b');
    block(g, x + s * 0.451, 0.015, (doorZ + REAR) / 2, 0.009, 0.003, doorZ - REAR, '#a69683');
  }
  block(g, x, 0.002, (front + doorZ) / 2, w, 0.018, front - doorZ, wood);
  for (let i = 1; i < 11; i++)
    block(g, x, 0.012, doorZ + (i * (front - doorZ)) / 11, w, 0.003, 0.009, '#725342');
  // 外侧有两盏阅读灯和矮凳，主通道净空始终不与等候点相交。
  const sideGlass = house.glazing(right, (REAR + front) / 2, d, -Math.PI / 2, 'right', 5);
  house.lampWall = sideGlass;
  const posts = group(g);
  house.glazing(x, front, w, Math.PI, 'front', 2);
  for (const z of [-4.311, -1.531]) {
    block(posts, right - 0.071, 1.52, z, 0.15, 3.031, 0.159, darkWood, 0.012);
    block(posts, right - 0.169, 1.659, z, 0.066, 0.834, 0.119, brass, 0.018);
    const lamp = group(posts);
    block(lamp, right - 0.21, 1.656, z, 0.029, 0.719, 0.083, bulb, 0.013);
    glimmer(kit, lamp, right - 0.248, 1.652, z, 0.884);
    lampCircuit(kit, lamp, z < -3 ? 'corridorLightL' : 'corridorLightR');
  }
  // 靠近电梯时，走廊立柱与其所在玻璃一起剖开，避免从人脸前穿过。
  sideGlass.attach(posts);
  const bench = group(g, right - 0.338, 0, -2.904, -Math.PI / 2);
  decor.legs(bench, 0.59, 0.161, 0.382);
  block(bench, 0, 0.404, 0, 1.49, 0.102, 0.413, darkWood, 0.03);
  block(bench, 0, 0.501, 0, 1.427, 0.101, 0.414, '#8e9e89', 0.046);
  decor.plant(g, RIGHT + 0.339, 0.019, -4.427, 0.687);
  // 玄关矮柜、钥匙托盘、棉拖与雨伞筒贴近前窗，不占用开门区域。
  const storage = group(g, doorX + 0.068, 0, front - 0.29, Math.PI);
  const y = decor.cabinet(storage, 1.717, 0.612, 0.446, 3);
  decor.plant(storage, 0.541, y, 0, 0.36, true);
  tube(storage, -0.291, y + 0.024, 0.037, 0.15, 0.047, brass, 0.112);
  ring(storage, -0.279, y + 0.051, 0.026, 0.049, 0.008, ink);
  block(storage, -0.355, y + 0.051, 0.031, 0.092, 0.008, 0.018, ink);
  for (const x0 of [-0.228, -0.081, 0.19, 0.339]) {
    kit.oval(storage, x0, 0.036, 0.459, 0.061, 0.023, 0.144, '#a38262');
    kit.oval(storage, x0, 0.069, 0.407, 0.067, 0.046, 0.089, x0 > 0 ? '#9ba794' : cream);
  }
  const umbrella = group(g, RIGHT + 0.292, 0.025, front - 0.358);
  pottery(
    kit,
    umbrella,
    0,
    0,
    0,
    [
      [0, 0.01],
      [0.146, 0.01],
      [0.164, 0.457],
      [0.141, 0.469],
      [0.118, 0.439],
      [0.1, 0.103],
    ],
    ink,
  );
  ring(umbrella, 0, 0.442, 0, 0.159, 0.008, brass);
  for (const side of [-1, 1]) {
    const p = group(umbrella, 0.057 * side, 0.125, 0);
    p.rotation.z = side * -0.135;
    rod(p, [0, 0, 0], [0, 0.617, 0], 0.028, side > 0 ? '#a4623a' : '#3f7375', 0.084);
    curve(
      kit,
      p,
      [
        [0, 0.578, 0],
        [0, 0.806, 0],
        [side * 0.066, 0.841, 0],
        [side * 0.102, 0.772, 0],
      ],
      0.019,
      wood,
    );
  }
  batchDetails(g);
}

// 门套两侧都有门牌和对讲机。固定件、门扇、执手分别合批，始终保留转轴。
export function buildEntrance(parent, kit, decor, house) {
  const { block, group, rod, ring, oval, tube, brass, ink, bulb, wood, darkWood } = kit;
  const { right, front, doorX, doorZ, width } = entrance;
  const root = group(parent);
  hall(kit, decor, root, house);
  lift(kit, house);
  // 门套会遮挡低处的脚垫，但它本身属于固定墙体，不能把走廊上的点击变成开门。
  const jamb = group(root, doorX, 0, doorZ),
    switches = group(root, doorX, 0, doorZ);
  const half = width / 2;
  for (const s of [-1, 1]) {
    const span = (s === 1 ? right - doorX : doorX - RIGHT) - half;
    block(jamb, s * (half + span * 0.5), 1.499, 0, span, 2.999, 0.146, '#bcaa94', 0.012);
    const n = Math.floor(span / 0.068);
    for (let j = 0; j < n; j++)
      block(jamb, s * (half + 0.019 + ((j + 0.5) * span) / n), 1.461, 0, 0.041, 2.918, 0.191, wood, 0.006);
    block(jamb, s * (half + 0.044), 1.241, 0, 0.089, 2.476, 0.252, darkWood, 0.011);
    block(jamb, s * (half + 0.098), 1.226, 0, 0.011, 2.438, 0.271, brass);
    for (const face of [-1, 1]) {
      block(jamb, s * (half + span * 0.831), 1.569, face * 0.128, 0.089, 0.818, 0.073, brass, 0.011);
      block(jamb, s * (half + span * 0.831), 1.572, face * 0.176, 0.051, 0.716, 0.045, bulb, 0.02);
      glimmer(kit, jamb, s * (half + span * 0.831), 1.589, face * 0.206, 0.762);
    }
  }
  block(jamb, 0, 2.725, 0, width + 0.036, 0.551, 0.179, wood);
  block(jamb, 0, 2.478, 0, width + 0.188, 0.122, 0.267, darkWood, 0.011);
  block(jamb, (right + RIGHT) / 2 - doorX, 2.994, 0, right - RIGHT, 0.062, 0.235, ink);
  block(jamb, 0, 0.026, 0, width, 0.03, 0.237, brass);
  for (const s of [-1, 1]) {
    const controls = group(switches, -0.961, 1.485, s * 0.128, s < 0 ? Math.PI : 0);
    block(controls, 0, 0, 0, 0.209, 0.391, 0.071, ink, 0.03);
    block(controls, 0, 0.066, 0.039, 0.151, 0.128, 0.019, '#507383', 0.011);
    ring(controls, 0, -0.091, 0.04, 0.037, 0.009, bulb, false);
    plaque(kit, controls, 0, 0.489, 0, 0.448, 0.164, '3001');
    // 低位呼叫和开锁按键。把对讲屏、金属托臂和按钮做成同一套门禁设备。
    const [x, y, reach] = entrance.keypad;
    const pad = group(switches, x - doorX, y, 0, s < 0 ? Math.PI : 0);
    block(pad, 0, 0.342, 0.125, 0.032, 0.838, 0.021, brass, 0.008);
    block(pad, 0, 0, 0.139, 0.169, 0.258, 0.048, ink, 0.018);
    block(pad, 0, -0.039, 0.239, 0.076, 0.079, 0.214, brass, 0.018);
    block(pad, 0, 0, reach - 0.069, 0.196, 0.171, 0.101, darkWood, 0.028);
    block(pad, 0, 0, reach - 0.019, 0.166, 0.146, 0.014, ink, 0.014);
    tube(pad, 0, 0, reach - 0.007, 0.047, 0.021, brass).rotation.x = Math.PI / 2;
    ring(pad, 0, 0, reach + 0.004, 0.051, 0.007, bulb, false);
    oval(pad, 0, 0, reach + 0.004, 0.028, 0.028, 0.004, s < 0 ? '#fff2db' : '#79d4ad');
  }
  const mat = group(switches, 0, 0, -0.783);
  block(mat, 0, 0.032, 0, 1.539, 0.033, 0.896, fabric('#3e5758'), 0.013);
  for (const s of [-1, 1]) {
    block(mat, s * 0.694, 0.05, 0, 0.012, 0.004, 0.776, '#c7a67a');
    block(mat, 0, 0.05, s * 0.386, 1.397, 0.004, 0.012, '#c7a67a');
  }
  for (let j = -2; j <= 2; j++)
    block(mat, j * 0.096, 0.053, 0, 0.115, 0.006, 0.115, brass).rotation.y = Math.PI / 4;
  const pivot = group(root, doorX + half, 0, doorZ);
  const leaf = group(pivot, -half, 0, 0);
  block(leaf, 0, 1.234, 0, width - 0.024, 2.351, 0.094, darkWood, 0.009);
  const levers = [];
  for (const face of [-1, 1]) {
    const side = group(leaf, 0, 0, face * 0.058, face < 0 ? Math.PI : 0);
    for (let i = -2; i <= 2; i++) {
      block(side, face * (i * 0.218 + 0.052), 1.231, 0, 0.211, 2.267, 0.021, wood, 0.005);
    }
    block(side, face * -0.521, 1.225, 0.019, 0.068, 2.293, 0.018, ink);
    for (const y of [0.276, 1.929, 2.26]) block(side, face * 0.064, y, 0.015, 1.051, 0.012, 0.014, brass);
    const lock = group(side, -face * 0.456, 1.114, 0.023);
    block(lock, 0, 0, 0, 0.144, 0.431, 0.031, ink, 0.017);
    oval(lock, 0, 0.138, 0.021, 0.014, 0.016, 0.005, '#7ed8ba');
    tube(lock, 0, -0.036, 0.061, 0.039, 0.097, brass).rotation.x = Math.PI / 2;
    const lever = group(lock, 0, -0.039, 0.108);
    block(lever, face * 0.088, 0, 0, 0.219, 0.044, 0.051, brass, 0.018);
    levers.push({ lever, face });
    ring(side, 0, 1.632, 0.026, 0.026, 0.009, brass, false);
    oval(side, 0, 1.632, 0.029, 0.019, 0.019, 0.009, ink);
  }
  for (const y of [0.239, 1.256, 2.124]) rod(jamb, [half, y, 0.06], [half, y + 0.104, 0.06], 0.024, brass);
  // 分离执手后合并门扇的静态网格，保持其父组坐标不变。
  const holders = levers.map(({ lever }) => lever.parent);
  for (const { lever } of levers) lever.removeFromParent();
  batchDetails(leaf);
  batchDetails(jamb);
  batchDetails(switches);
  levers.forEach(({ lever }, i) => holders[i].add(lever));
  const objects = [];
  for (const part of [jamb, leaf, switches])
    part.traverse((m) => {
      if (!m.isMesh || m.material.transparent) return;
      m.userData.doorAction = part !== jamb;
      objects.push(m);
    });
  let angle = 0,
    open = false,
    motion = null;
  // 门扇改变时同步更新拾取矩阵和压把手的幅度。
  function pose(value, handle) {
    angle = value;
    pivot.rotation.y = angle;
    for (const { lever, face } of levers) lever.rotation.z = -face * handle;
    pivot.updateWorldMatrix(true, true);
  }
  // 开合过程中再次点击会从当前角度反向，不需要先跳到开门或关门位置。
  function toggle() {
    open = !open;
    const start = angle,
      finish = open ? maxDoorAngle : 0;
    if (reducedMotion()) {
      pose(finish, 0);
      motion = null;
    } else
      motion = transition(298 + (351 * Math.abs(finish - start)) / maxDoorAngle, (t) => {
        pose(start + (finish - start) * t, 0.231 * Math.sin(Math.PI * Math.min(1, t * 3.26)));
      });
    return open;
  }
  // 在切层、切换场景或后台挂起时安放门扇，不额外保存用户布局。
  function settle() {
    if (motion) pose(open ? maxDoorAngle : 0, 0);
    motion = null;
  }
  return {
    jamb,
    toggle,
    settle,
    // 门扇、门铃和门垫可以开门，先命中墙板时禁止穿透。
    hit(ray) {
      return ray.intersectObjects(objects, false)[0]?.object.userData.doorAction;
    },
    // 只在有开合动作时请求下一帧。
    advance(now) {
      if (motion && !motion(now)) motion = null;
      return !!motion;
    },
    // 场景只在门扇转动期间持续刷新阴影。
    get moving() {
      return Boolean(motion);
    },
    // 交互锁与开关提示读取同一个开门状态。
    get open() {
      return open;
    },
  };
}
