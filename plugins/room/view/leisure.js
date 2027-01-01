import { mechanism } from './life/mechanisms.js';
import { bench, benchTop } from './life/support.js';
import { bike as dimensions, beltSpeed, pedal, press } from './life/poses.js';
import * as T from './vendor/three.module.min.js';
import { texture, random, fabric } from './materials.js';
import { curve, pottery, throwCloth } from './craft.js';

// 健身器材使用统一的拉丝钢、橡胶、皮面与橙色调节件。休闲区使用胡桃木与孔雀蓝绒面。
export function leisure(kit, decor) {
  const { surface, block, tube, oval, rod, ring, mesh, group, wood, marble, brass, darkWood, cream, bulb } =
    kit;
  const steel = surface('#c7d0d1', { metalness: 0.79, roughness: 0.25 });
  const soft = surface('#30343b', { roughness: 0.54 }),
    vinyl = surface('#443f43', { roughness: 0.49 });
  const coal = '#212631',
    accent = '#e7814a',
    sea = '#2f6967',
    aqua = fabric('#759d97'),
    towel = fabric('#e8dfca');
  const screens = {};
  // 让圆柱的轴向与横杠一致，轮毂、配重片和握把中心共线。
  function across(g, x, y, z, r, len, color, n = 24) {
    const disk = tube(g, x, y, z, r, len, color, r, n);
    disk.rotation.z = Math.PI / 2;
    return disk;
  }
  // 仪表整合节奏曲线、时间、坡度和距离刻度，不涉及联网或计时。
  function dashboard(g, y, z, width) {
    screens.run ??= new T.MeshBasicMaterial({
      map: texture(512, 288, (c, w, h) => {
        c.fillStyle = '#162334';
        c.fillRect(0, 0, w, h);
        c.fillStyle = '#7adcc8';
        c.font = '600 22px sans-serif';
        c.fillText('RUN    /    03', 28, 37);
        c.fillStyle = '#f6fdff';
        c.font = '600 58px monospace';
        c.fillText('24:16', 31, 117);
        c.font = '26px monospace';
        c.fillText('5.2 KM', 326, 83);
        c.fillText('8.2 KM/H', 326, 126);
        for (let i = 0; i < 32; i++) {
          c.fillStyle = i > 21 ? '#ec9957' : '#64c9ba';
          const v = 40 + 21 * Math.cos(i * 0.41) + i * 1.32;
          c.fillRect(i * 14 + 32, 251 - v, 9, v);
        }
      }),
    });
    const f = group(g, 0, y, z);
    f.rotation.x = -0.47;
    block(f, 0, 0, 0, width, 0.61 * width, 0.05, coal, 0.026);
    mesh(f, new T.PlaneGeometry(width * 0.914, width * 0.516), screens.run, 0, 0, 0.026);
    block(f, 0, -0.31 * width, 0.02, 0.113, 0.021, 0.04, accent, 0.009);
  }
  // 橡胶包头的六角哑铃，轻重两层的宽度与端盖颜色不同。
  function dumbbells(g) {
    for (const x of [-1.086, 1.086]) {
      block(g, x, 0.081, 0, 0.115, 0.085, 0.632, soft, 0.024);
      for (const s of [-1, 1]) rod(g, [x, 0.112, s * 0.264], [x, 0.938, s * 0.116], 0.035, steel);
    }
    for (const level of [0, 1]) {
      const y = level ? 0.87 : 0.423,
        z = level ? -0.114 : 0.116;
      for (const s of [-1, 1]) {
        block(g, 0, y - 0.024, z + s * 0.089, 2.423, 0.063, 0.071, coal, 0.007);
        block(g, 0, y + 0.008, z + s * 0.104, 2.423, 0.014, 0.029, steel);
      }
      for (let i = 0; i < 6; i++) {
        const x = (i - 2.5) * 0.387,
          r = (level ? 0.072 : 0.088) + i * 0.0055;
        const dumb =
          level && (i === 2 || i === 3)
            ? mechanism(g, group(g), (part, { weight }) => {
                part.visible = weight < 0.35;
              })
            : g;
        across(dumb, x, y + r - 0.01, z, 0.024, 0.243, steel);
        for (const s of [-1, 1]) {
          across(dumb, x + s * 0.114, y + r - 0.01, z, r, 0.079, soft, 6);
          across(dumb, x + s * 0.155, y + r - 0.01, z, r * 0.66, 0.008, level ? sea : accent, 6);
          across(dumb, x + s * 0.161, y + r - 0.01, z, r * 0.41, 0.005, coal, 6);
        }
      }
    }
  }
  // 深蹲架、可调节卧推凳和杠铃片依靠真实的安全托钩与立柱支撑。
  function weights(g) {
    // 横杠和所有配重片作为一个刚体，双手按同一行程使用它。
    const bar = mechanism(g, group(g), (part, { lift }) => {
      part.position.y = -press.drop * lift;
    });

    for (const s of [-1, 1]) {
      const x = s * 0.626;
      block(g, x, 0.075, -0.361, 0.11, 0.109, 1.693, coal, 0.022);
      for (const z of [-1.103, 0.398]) block(g, x, 0.045, z, 0.14, 0.083, 0.153, soft, 0.02);
      for (const z of [-1.016, -0.341]) {
        block(g, x, 1.135, z, 0.088, 2.168, 0.093, soft, 0.013);
        for (let j = 0; j < 12; j++) oval(g, x, 0.412 + j * 0.141, z + 0.046, 0.014, 0.014, 0.004, '#9ba2a0');
        block(g, x, 2.216, z, 0.091, 0.034, 0.092, accent);
      }
      block(g, x, 2.143, -0.674, 0.086, 0.089, 0.783, coal, 0.011);
      block(g, x, 0.841, -0.616, 0.061, 0.072, 0.849, steel);
      // 双侧滑轨托住较低的训练杆，杠铃上下移动时不会穿过托架。
      rod(g, [x, 0.77, -0.34], [x, 0.81, press.z], 0.031, coal);
      rod(g, [x, 0.81, press.z], [x, 1.159, press.z], 0.019, steel);
      across(bar, x, press.start, press.z, 0.047, 0.096, accent);
      block(g, x, 0.821, press.z, 0.097, 0.044, 0.112, soft, 0.014);
      for (const z of [-0.839, 0.892]) block(g, s * 0.195, 0.047, z, 0.226, 0.071, 0.132, soft, 0.014);
      // 配重盘还原橡胶外圈、金属衬套和快拆卡扣。
      for (const [u, r, c] of [
        [0.784, 0.236, '#293e52'],
        [0.854, 0.207, '#943e33'],
        [0.919, 0.181, '#41554f'],
      ]) {
        across(bar, s * u, press.start, press.z, r, 0.057, c, 38);
        across(bar, s * (u + 0.029), press.start, press.z, r * 0.773, 0.007, vinyl);
        ring(bar, s * (u + 0.034), press.start, press.z, r * 0.636, 0.005, c, false).rotation.y = Math.PI / 2;
      }
      across(bar, s * 0.988, press.start, press.z, 0.048, 0.063, accent);
      across(bar, s * 0.489, press.start, press.z, 0.021, 0.083, soft);
    }
    across(g, 0, 2.092, -0.348, 0.036, 1.294, steel);
    across(bar, 0, press.start, press.z, press.radius, 2.181, steel);
    block(g, 0, 0.184, 0.051, 0.085, 0.082, 2, coal, 0.021);
    // 背板调到能托住后脑与腰背的浅坡。两根斜撑分别接在背板和短垫的下表面。
    const thickness = 0.136 / Math.cos(bench.angle);
    for (const z of [-0.839, 0.892]) {
      block(g, 0, 0.071, z, 0.517, 0.081, 0.114, coal, 0.012);
      const underside = z < 0 ? benchTop(z * 0.73) - thickness : bench.foot - 0.135;
      rod(g, [0, 0.071, z], [0, underside + 0.01, z * 0.73], 0.039, steel);
    }
    const back = group(g, 0, benchTop(-0.236) - thickness / 2, -0.236);
    back.rotation.x = bench.angle;
    block(back, 0, 0, 0, 0.432, 0.136, 1.332, vinyl, 0.051);
    block(back, 0, -0.061, 0, 0.394, 0.036, 1.319, accent, 0.014);
    block(g, 0, bench.foot - 0.0675, 0.741, 0.443, 0.135, 0.58, vinyl, 0.055);
    for (const x of [-0.148, 0.148]) block(back, x, 0.068, 0, 0.005, 0.006, 1.18, '#9d8b81');
  }
  // 跑带和脚踏侧条的纹理密度不同，弯曲的双扶手与仪表一起转动。
  function treadmill(g) {
    block(g, 0, 0.092, 0, 0.971, 0.174, 2.037, soft, 0.079);
    block(g, 0, 0.161, 0.11, 0.737, 0.065, 1.811, '#444855', 0.021);
    // 跑带由重复的橡胶纹和节距标记构成，按实际步速无缝回绕。
    const belt = mechanism(g, group(g), (part, { t }) => {
      part.position.z = (t * beltSpeed) % 0.104;
    });
    for (let i = 0; i < 48; i++) {
      const z = 0.839 - (i * 0.104) / 3;
      block(belt, 0, 0.195, z, 0.688, 0.003, 0.008, '#555864');
      if (i % 3 === 0)
        for (const sign of [-1, 1]) block(belt, sign * 0.318, 0.197, z, 0.034, 0.004, 0.011, '#b4aba0');
    }
    for (const s of [-1, 1]) {
      const x = 0.427 * s;
      block(g, x, 0.186, 0.087, 0.113, 0.059, 1.873, steel, 0.017);
      block(g, x, 0.222, -0.231, 0.032, 0.009, 1.203, accent);
      rod(g, [x, 0.158, -0.655], [x, 1.197, -0.86], 0.046, coal);
      curve(
        kit,
        g,
        [
          [x, 1.227, -0.848],
          [x, 1.199, -0.676],
          [x, 1.061, -0.427],
          [x, 0.961, -0.19],
        ],
        0.037,
        soft,
      );
      rod(g, [x, 1.034, -0.361], [x, 0.975, -0.221], 0.041, steel);
      block(g, x, 0.222, 0.865, 0.098, 0.011, 0.102, accent, 0.005);
    }
    block(g, 0, 0.228, -0.862, 0.955, 0.218, 0.327, soft, 0.076);
    block(g, 0, 1.193, -0.824, 0.983, 0.113, 0.227, coal, 0.045);
    dashboard(g, 1.403, -0.849, 0.714);
    for (const s of [-1, 1]) tube(g, s * 0.356, 1.25, -0.793, 0.056, 0.009, steel);
    block(g, 0, 1.241, -0.718, 0.132, 0.041, 0.067, '#df5549', 0.016);
  }
  // 飞轮、踏板、驱动皮带、坐垫和折弯车把均保留立体轮廓。
  function bike(g) {
    for (const z of [-0.532, 0.582]) {
      across(g, 0, 0.071, z, 0.046, 0.711, steel);
      for (const x of [-0.327, 0.327]) across(g, x, 0.064, z, 0.065, 0.105, soft);
    }
    block(g, 0, 0.136, 0.022, 0.143, 0.102, 1.221, coal, 0.035);
    across(g, 0, 0.431, -0.421, 0.313, 0.113, vinyl, 48);
    for (const s of [-1, 1]) {
      across(g, s * 0.059, 0.431, -0.421, 0.278, 0.015, steel, 48);
      across(g, s * 0.069, 0.431, -0.421, 0.245, 0.012, '#455056', 48);
      ring(g, s * 0.076, 0.431, -0.421, 0.203, 0.011, accent, false).rotation.y = Math.PI / 2;
      across(g, s * 0.093, 0.431, -0.421, 0.069, 0.069, steel);
      rod(g, [s * 0.102, 0.146, -0.493], [s * 0.102, 0.699, -0.346], 0.03, coal);
      rod(g, [s * 0.062, 0.384, 0.124], [s * 0.062, 0.434, -0.426], 0.037, coal);
      // 独立转动的曲柄和始终保持水平的脚踏。车把向坐垫弯回，适配短手臂。
      const crank = mechanism(g, group(g, 0, dimensions.axis, dimensions.axle), (part, { angle }) => {
        part.rotation.x = angle;
      });
      rod(crank, [s * 0.071, 0, 0], [s * 0.071, s * dimensions.lever, 0], 0.014, steel);
      across(crank, s * 0.091, s * dimensions.lever, 0, 0.012, 0.057, soft);
      const tread = mechanism(g, group(g), (part, { angle }) => part.position.set(...pedal(s, angle)));
      block(tread, 0, 0, 0, 0.094, 0.034, 0.113, soft, 0.012);
      for (const u of [-1, 0, 1])
        block(tread, 0, dimensions.tread - 0.0025, u * 0.031, 0.087, 0.005, 0.009, '#858585');
      block(tread, s * 0.046, 0.004, 0, 0.006, 0.019, 0.069, accent, 0.002);
      const dot = mechanism(g, group(g, 0, 0.431, -0.421), (part, { angle }) => {
        part.rotation.x = angle * 2;
      });
      for (let n = 0; n < 5; n++) {
        const a = n * Math.PI * 0.4;
        rod(
          dot,
          [s * 0.076, 0.098 * Math.sin(a), 0.098 * Math.cos(a)],
          [s * 0.076, 0.178 * Math.sin(a), 0.178 * Math.cos(a)],
          0.009,
          steel,
        );
      }
      const end = dimensions.z - dimensions.reach;
      curve(
        kit,
        g,
        [
          [0, 0.849, -0.317],
          [s * 0.159, 0.875, -0.259],
          [s * dimensions.grip, dimensions.bar, -0.053],
          [s * dimensions.grip, dimensions.bar, end + 0.058],
        ],
        0.021,
        coal,
      );
      rod(
        g,
        [s * dimensions.grip, dimensions.bar, end - 0.067],
        [s * dimensions.grip, dimensions.bar, end + 0.047],
        dimensions.radius,
        soft,
      );
      rod(
        g,
        [s * dimensions.grip, dimensions.bar, end + 0.046],
        [s * dimensions.grip, dimensions.bar, end + 0.056],
        dimensions.radius,
        accent,
      );
    }
    across(g, 0, dimensions.axis, dimensions.axle, 0.071, 0.153, soft);
    rod(g, [0, 0.211, 0.289], [0, 0.792, -0.36], 0.053, coal);
    rod(g, [0, 0.611, -0.338], [0, 0.859, -0.315], 0.042, steel);
    rod(g, [0, 0.233, 0.076], [0, 0.578, dimensions.z], 0.033, steel);
    oval(g, 0, dimensions.seat - 0.049, dimensions.z, 0.116, 0.049, 0.148, vinyl);
    rod(g, [0, 0.719, -0.366], [0, 0.921, -0.398], 0.021, coal);
    dashboard(g, 0.977, -0.415, 0.284);
  }
  // 训练角随垫放置瑜伽砖、水壶和带束带的泡沫轴。
  function yoga(g) {
    block(g, 0, 0.031, -0.038, 2.173, 0.033, 0.95, aqua, 0.016);
    for (const x of [-0.968, 0.968]) block(g, x, 0.048, -0.038, 0.025, 0.004, 0.922, cream);
    for (let i = 0; i < 5; i++) ring(g, 0, 0.051, -0.038, 0.161 + i * 0.042, 0.0035, '#dbe6d4');
    for (const s of [-1, 1]) block(g, s * 0.57, 0.049, -0.038, 0.509, 0.004, 0.011, '#dbe6d4');
    across(g, 0.546, 0.127, 0.481, 0.099, 0.79, '#b9856c');
    for (const x of [0.266, 0.811]) across(g, x, 0.127, 0.481, 0.104, 0.041, cream);
    block(g, -0.679, 0.117, 0.489, 0.317, 0.193, 0.206, '#cda174', 0.024);
    tube(g, -0.962, 0.164, 0.483, 0.07, 0.301, sea);
    tube(g, -0.962, 0.344, 0.483, 0.055, 0.064, steel);
  }
  // 用铝制柜门和开孔格栅区别健身房储物柜与客房衣柜。
  function locker(g) {
    block(g, 0, 1.05, -0.219, 1.816, 2.032, 0.071, coal, 0.024);
    for (let i = -2; i <= 2; i++) block(g, i * 0.447, 1.05, 0.019, 0.027, 2.032, 0.466, soft, 0.008);
    for (const h of [0.065, 1.05, 2.046]) block(g, 0, h, 0.011, 1.817, 0.039, 0.481, soft, 0.008);
    for (let i = 0; i < 4; i++)
      for (const j of [0, 1]) {
        const x = (i - 1.5) * 0.45,
          y = 0.55 + j * 1.012;
        const door = group(g, x + 0.207, y, 0.259);
        block(door, -0.207, 0, 0, 0.432, 0.985, 0.029, '#71817f', 0.013);
        for (let k = 0; k < 4; k++) block(door, -0.207, 0.293 + 0.031 * k, 0.016, 0.251, 0.014, 0.013, coal);
        block(door, -0.337, 0, 0.023, 0.066, 0.176, 0.042, soft, 0.011);
        oval(door, -0.337, 0.04, 0.043, 0.011, 0.011, 0.008, accent);
        block(door, -0.091, -0.372, 0.023, 0.125, 0.048, 0.014, steel);
        if (i === 2 && !j) {
          mechanism(g, door, (leaf, { weight }) => {
            leaf.rotation.y = weight * 1.296;
          });
          for (let k = 0; k < 3; k++)
            block(g, x, 0.153 + 0.114 * k, 0.048, 0.359, 0.11, 0.253, k === 1 ? aqua : towel, 0.038);
          block(g, x, 0.465, 0.017, 0.419, 0.026, 0.355, steel);
          tube(g, x, 0.646, 0.042, 0.073, 0.337, sea);
          tube(g, x, 0.822, 0.042, 0.058, 0.047, steel);
        }
      }
  }
  // 长凳上的卷毛巾保留圆形织纹，展开的一条从木条间自然垂下。
  function gymBench(g) {
    decor.legs(g, 0.678, 0.243, 0.368, coal);
    for (let i = -2; i <= 2; i++) block(g, 0, 0.407, 0.112 * i, 1.579, 0.074, 0.098, wood, 0.021);
    throwCloth(kit, g, 0.371, 0.473, -0.199, 0.321, 0.432, 0.198, towel, sea);
    for (let j = 0; j < 2; j++) {
      across(g, -0.423, 0.533, j * 0.204 - 0.115, 0.091, 0.44, towel);
      for (const r of [0.033, 0.063])
        ring(g, -0.201, 0.533, j * 0.204 - 0.115, r, 0.006, '#cbbdad', false).rotation.y = Math.PI / 2;
    }
  }
  // 客房行李箱带有分体提手、滚轮和包边。
  function suitcase(g) {
    for (const x of [-0.273, 0.273]) for (const z of [-0.156, 0.156]) across(g, x, 0.065, z, 0.057, 0.05, coal);
    block(g, 0, 0.536, 0, 0.721, 0.863, 0.415, '#877673', 0.093);
    for (const s of [-1, 1]) {
      block(g, 0.152 * s, 1.151, -0.102, 0.027, 0.403, 0.026, steel);
      block(g, 0.243 * s, 0.542, 0, 0.047, 0.865, 0.419, darkWood, 0.022);
      block(g, 0.243 * s, 0.621, 0.212, 0.069, 0.092, 0.025, brass, 0.01);
      for (let j = -2; j <= 2; j++)
        block(g, j * 0.082, 0.524, 0.206 * s, 0.024, 0.656, 0.026, '#a59991', 0.012);
    }
    block(g, 0, 1.359, -0.102, 0.351, 0.047, 0.059, coal, 0.022);
    block(g, 0.128, 1.226, -0.057, 0.103, 0.158, 0.012, cream).rotation.z = 0.179;
  }
  // 几何花纹平织地毯使用独立的织物底图，边缘搭配短穗。
  function guestMat(g) {
    screens.mat ??= surface('#fff8f5', {
      roughness: 0.97,
      map: texture(768, 640, (c, w, h) => {
        const rand = random(581);
        c.fillStyle = '#c6b39a';
        c.fillRect(0, 0, w, h);
        for (let x = 0; x < w + 40; x += 64)
          for (let y = 0; y < h + 20; y += 64) {
            c.save();
            c.translate(x, y);
            c.rotate(Math.PI / 4);
            c.fillStyle = ['#dac9ac', '#ad9589', '#607270', '#984e395e'][Math.floor(rand() * 4)];
            c.fillRect(-21, -21, 42, 42);
            c.fillStyle = '#ddcdb3';
            c.fillRect(-13, -13, 26, 26);
            c.fillStyle = '#928677';
            c.fillRect(-5, -5, 10, 10);
            c.restore();
          }
        for (const [offset, line, color] of [
          [9, 19, '#bcb09a'],
          [26, 14, '#72564c'],
          [30, 2, '#e9c992'],
          [38, 5, '#83605a'],
        ]) {
          c.lineWidth = line;
          c.strokeStyle = color;
          c.strokeRect(offset, offset, w - 2 * offset, h - 2 * offset);
        }
        for (let j = 0; j < 60000; j++) {
          c.fillStyle = j % 2 ? '#47321d1c' : '#fff8ec4a';
          c.fillRect(rand() * w, rand() * h, 1, 2);
        }
      }),
    });
    block(g, 0, 0.021, 0, 3.782, 0.024, 3.213, screens.mat);
    for (const s of [-1, 1])
      for (let j = 0; j < 87; j++)
        block(g, s * 1.908, 0.016, 1.556 - j * 0.036, 0.049, 0.012, 0.019, '#cbbcaa');
  }

  // 球桌有六个袋口、木质库边与菱形瞄点，球杆斜放在近侧的库边。
  function poolTable(g) {
    for (const x of [-1.296, 1.296])
      for (const z of [-0.647, 0.647]) {
        tube(g, x, 0.356, z, 0.158, 0.686, darkWood, 0.114);
        tube(g, x, 0.081, z, 0.121, 0.056, brass);
        ring(g, x, 0.49, z, 0.147, 0.014, brass);
      }
    block(g, 0, 0.645, 0, 3.241, 0.34, 1.748, darkWood, 0.082);
    block(g, 0, 0.511, 0, 3.253, 0.026, 1.759, brass, 0.012);
    block(g, 0, 0.809, 0, 3.144, 0.044, 1.631, fabric('#176555'), 0.022);
    for (const s of [-1, 1]) {
      block(g, s * 1.641, 0.808, 0, 0.156, 0.161, 1.79, wood, 0.032);
      block(g, s * 1.543, 0.843, 0, 0.095, 0.073, 1.43, sea, 0.027);
      for (const dir of [-1, 1]) {
        block(g, dir * 0.788, 0.808, s * 0.864, 1.47, 0.161, 0.161, wood, 0.03);
        block(g, dir * 0.788, 0.845, s * 0.781, 1.393, 0.073, 0.076, sea, 0.022);
        block(g, dir * 1.601, 0.803, s * 0.825, 0.241, 0.157, 0.241, brass, 0.042);
        for (let i = 1; i < 4; i++)
          block(g, dir * 0.387 * i, 0.891, s * 0.855, 0.031, 0.006, 0.031, cream).rotation.y = 0.785;
      }
      for (const x of [-1.51, 0, 1.51]) {
        tube(g, x, 0.877, s * 0.782, 0.086, 0.042, coal);
        ring(g, x, 0.897, s * 0.782, 0.084, 0.008, brass);
      }
    }
    // 开球点、杆尖和球堆在同一条入射线上。撞击后依次散开，靠近袋口的球落入台面下方。
    const colors = ['#e9aa20', '#3957bd', '#bc483a', '#53356b', '#db6432', '#418654', '#87272d', '#181624'];
    for (let j = 0; j < 5; j++)
      for (let k = 0; k <= j; k++) {
        const x = 0.447 + j * 0.073,
          z = (k - j * 0.5) * 0.085,
          id = (j * (j + 1)) / 2 + k;
        const ball = group(g, x, 0.874, z);
        oval(ball, 0, 0, 0, 0.041, 0.041, 0.041, colors[id % 8]);
        if (id > 7) oval(ball, 0, 0.021, 0, 0.034, 0.021, 0.034, cream);
        oval(ball, 0, 0.04, 0, 0.013, 0.003, 0.013, cream);
        mechanism(g, ball, (part, { t, weight }) => {
          const q = Math.min(1, Math.max(0, ((t % 7.1) - 1.33 - j * 0.031) / 1.74));
          const drift = q * (2 - q) * weight;
          const dx = id === 10 ? 1.522 - x : 0.727 * Math.cos(id * 1.63);
          const dz = id === 10 ? -0.769 - z : 0.533 * Math.sin(id * 1.63);
          part.position.set(
            x + dx * drift,
            0.874 - (id === 10 ? Math.max(0, drift - 0.916) * 1.56 : 0),
            z + dz * drift,
          );
          part.rotation.z = (-drift * dx) / 0.041;
        });
      }
    const cueBall = oval(g, -0.403, 0.874, 0.594, 0.041, 0.041, 0.041, '#f7eddf');
    mechanism(g, cueBall, (part, { t, weight }) => {
      const hit = Math.max(0, Math.min(1, ((t % 7.1) - 0.957) / 0.382)) * weight;
      const drift = Math.max(0, Math.min(1, ((t % 7.1) - 1.339) / 1.166)) * weight;
      part.position.x = -0.403 + 0.776 * hit - 0.106 * drift;
      part.position.z = 0.594 - 0.552 * hit + 0.174 * drift;
    });
    // 备用杆挂在长边外侧的铜托上，开球时不会横穿白球与活动球杆的路线。
    for (const y of [0.574, 0.667]) {
      rod(g, [-1.277, y, -0.932], [0.371, y, -0.932], 0.016, cream, 0.006);
      rod(g, [-1.277, y, -0.932], [-0.807, y, -0.932], 0.016, coal, 0.014);
      for (const x of [-1.04, -0.16]) rod(g, [x, y - 0.027, -0.868], [x, y - 0.027, -0.958], 0.014, brass);
    }
    block(g, 1.186, 0.907, 0.856, 0.046, 0.041, 0.049, '#5682bd', 0.005);
  }
  // 落地球杆架背板悬挂三角框，六根球杆各有握把和铜箍。
  function cues(g) {
    block(g, 0, 0.734, -0.129, 1.091, 1.444, 0.085, darkWood, 0.022);
    for (const y of [0.09, 1.158]) block(g, 0, y, 0, 1.092, 0.076, 0.336, wood, 0.022);
    for (let i = 0; i < 6; i++) {
      const x = -0.457 + i * 0.086;
      tube(g, x, 0.876, 0.043, 0.008, 1.502, cream, 0.019);
      tube(g, x, 0.357, 0.043, 0.019, 0.456, i % 2 ? coal : sea, 0.02);
      tube(g, x, 0.598, 0.043, 0.016, 0.039, brass);
    }
    const tri = [
      [0.281, 1.068, 0],
      [0.049, 0.633, 0],
      [0.496, 0.633, 0],
    ];
    for (let i = 0; i < 3; i++) rod(g, tri[i], tri[(i + 1) % 3], 0.022, wood);
  }
  // 石材吧台采用竖向细木条、嵌灯和悬挑脚踏。
  function bar(g) {
    block(g, 0, 0.528, -0.058, 2.622, 1.01, 0.519, darkWood, 0.029);
    for (let j = 0; j < 42; j++) block(g, (j - 20.5) * 0.062, 0.556, 0.209, 0.039, 0.856, 0.043, wood, 0.011);
    block(g, 0, 1.046, 0, 2.845, 0.093, 0.751, marble, 0.032);
    block(g, 0, 0.991, 0.243, 2.677, 0.017, 0.024, bulb);
    across(g, 0, 0.196, 0.361, 0.025, 2.717, brass);
    for (const x of [-1.183, 0, 1.183]) rod(g, [x, 0.196, 0.196], [x, 0.196, 0.365], 0.021, brass);
    // 水晶醒酒器与高脚杯使用薄壁旋转截面。
    const tint = surface('#9cd8c8', { roughness: 0.22, metalness: 0.27 });
    for (let i = 0; i < 3; i++) {
      const x = -1.133 + i * 0.182,
        z = i % 2 ? 0.057 : -0.102;
      const h = 0.368 + i * 0.057;
      pottery(
        kit,
        g,
        x,
        1.097,
        z,
        [
          [0.008, 0],
          [0.064, 0],
          [0.074, 0.02],
          [0.072, h - 0.158],
          [0.025, h - 0.103],
          [0.023, h],
          [0.016, h],
        ],
        ['#2d4b43', '#673d40', tint][i],
      );
      tube(g, x, 1.229, z, 0.074, 0.139, i % 2 ? '#f1e3bf' : '#c59b71');
      tube(g, x, 1.098 + h, z, 0.025, 0.039, brass);
    }
    tube(g, 0.428, 1.111, 0.035, 0.292, 0.037, wood);
    for (let j = 0; j < 3; j++) {
      const x = 0.418 + 0.131 * Math.cos(j * 2.095),
        z = 0.052 + 0.131 * Math.sin(j * 2.095);
      pottery(
        kit,
        g,
        x,
        1.132,
        z,
        [
          [0.001, 0],
          [0.058, 0.003],
          [0.057, 0.011],
          [0.009, 0.021],
          [0.006, 0.114],
          [0.046, 0.151],
          [0.062, 0.207],
          [0.052, 0.257],
          [0.048, 0.257],
          [0.05, 0.195],
        ],
        kit.glass,
      );
      tube(g, x, 1.307, z, 0.06, 0.067, '#a8444a', 0.033);
      ring(g, x, 1.388, z, 0.052, 0.003, brass);
    }
    decor.plant(g, 1.126, 1.095, -0.045, 0.346, true);
    block(g, -0.253, 1.109, 0.042, 0.475, 0.032, 0.294, darkWood, 0.012);
    for (let i = 0; i < 4; i++)
      oval(g, -0.4 + i * 0.088, 1.162, 0.064 * Math.sin(i), 0.048, 0.046, 0.049, i % 2 ? '#efb53f' : '#d88525');
  }
  // 高脚椅用圆脚踏和带弧度的小靠背。
  function barSeat(parent) {
    // 椅背朝远离吧台的方向，在旧档原有旋转之上再转半圈。
    const g = group(parent, 0, 0, 0, Math.PI);
    tube(g, 0, 0.036, 0, 0.189, 0.069, brass, 0.227);
    tube(g, 0, 0.361, 0, 0.049, 0.621, soft);
    ring(g, 0, 0.272, 0, 0.181, 0.014, brass);
    for (const x of [-0.164, 0.164]) {
      rod(g, [0, 0.272, 0], [x, 0.272, 0], 0.011, brass);
      rod(g, [x, 0.573, 0], [x, 0.966, -0.161], 0.016, brass);
    }
    tube(g, 0, 0.649, 0, 0.219, 0.092, brass);
    oval(g, 0, 0.746, 0, 0.253, 0.091, 0.251, sea);
    curve(
      kit,
      g,
      [
        [-0.187, 0.946, -0.125],
        [0, 0.946, -0.187],
        [0.187, 0.946, -0.125],
      ],
      0.063,
      sea,
    );
  }
  // 梯厅的釉面落地瓶与干花枝。
  function vessel(g) {
    pottery(
      kit,
      g,
      0,
      0,
      0,
      [
        [0.01, 0.02],
        [0.167, 0.02],
        [0.263, 0.362],
        [0.278, 0.536],
        [0.239, 0.633],
        [0.112, 0.726],
        [0.105, 0.919],
        [0.124, 0.956],
        [0.094, 0.956],
        [0.084, 0.726],
      ],
      surface('#597f7d', { roughness: 0.29 }),
    );
    ring(g, 0, 0.912, 0, 0.109, 0.012, brass);
    for (let j = 0; j < 9; j++) {
      const x = Math.sin(j * 2.46) * 0.289,
        z = Math.cos(j * 2.46) * 0.265,
        y = 1.442 + Math.cos(j) * 0.283;
      rod(g, [0, 0.711, 0], [x, y, z], 0.006, '#784339');
      rod(g, [x * 0.89, y - 0.13, z * 0.89], [x * 1.21, y + 0.157, z * 1.21], 0.043, '#d0b489', 0.009);
    }
  }
  return {
    dumbbells,
    weights,
    treadmill,
    bike,
    yoga,
    gymBench,
    locker,
    suitcase,
    guestMat,
    poolTable,
    cues,
    bar,
    barSeat,
    vessel,
  };
}
