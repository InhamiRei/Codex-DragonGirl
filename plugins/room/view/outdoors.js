import { teaService } from './life/tea.js';
import { mechanism } from './life/mechanisms.js';
import { cradle, swingPose } from './life/support.js';
import { texture, fabric, random } from './materials.js';
import { cushion, curve, glimmer, pottery, throwCloth } from './craft.js';

// 两层露台共用柚木骨架、黄铜和耐候布，植物与坐垫各有独立的几何细节。
export function outdoors(kit, decor) {
  const { group, block, tube, rod, oval, ring, wood, brass, ink, marble, bulb, glass, darkWood, cream } = kit;
  const tan = fabric('#dfcea9'),
    linen = fabric('#f5e6cb'),
    ochre = fabric('#cf7e52'),
    sea = fabric('#477b78');
  const cane = '#bd8c5b';
  // 悬吊蛋椅由弯管、链环和藤条编成，藤条在相邻纬线位置交替穿插。
  function swing(g) {
    ring(g, 0, 0.059, 0, 0.74, 0.034, ink);
    for (const x of [-0.384, 0.384]) rod(g, [x, 0.058, -0.634], [0, 0.124, -0.658], 0.036, ink);
    curve(
      kit,
      g,
      [
        [0, 0.079, -0.681],
        [0, 0.81, -0.737],
        [0, 1.719, -0.669],
        [0, 2.182, -0.412],
        [0, 2.326, -0.143],
        [0, 2.347, 0.047],
      ],
      0.044,
      ink,
    );
    for (let i = 0; i < 5; i++)
      ring(g, 0, 2.31 - 0.046 * i, 0.034, 0.036, 0.009, brass, false).rotation.y = ((i % 2) * Math.PI) / 2;
    const seat = group(g, 0, cradle.y, cradle.z);
    // 摇篮和角色共用摆幅，细链上端保持在吊钩下。
    mechanism(g, seat, (part, { t, weight }) => {
      const { pitch, y, z } = swingPose(t, weight);
      part.rotation.x = pitch;
      part.position.set(0, y, z);
    });
    // 球壳的开口朝外，顶部比底部略收，后侧有足够的座深。
    function shell(a, v, wobble = 0) {
      const y = Math.cos(v),
        r = Math.sin(v) * (0.659 - 0.092 * y) + wobble;
      return [r * Math.sin(a), 0.903 * y, -r * Math.cos(a) + 0.047 * (1 - y)];
    }
    for (let i = -11; i <= 11; i++) {
      const a = i * 0.176,
        points = [];
      for (let k = 0; k <= 22; k++)
        points.push(shell(a, (Math.PI * k) / 22, 0.006 * Math.cos(k * Math.PI + i * Math.PI)));
      curve(kit, seat, points, i % 4 ? 0.012 : 0.019, i % 2 ? cane : wood);
    }
    for (let j = 1; j <= 21; j++) {
      const pts = [];
      for (let i = -11; i <= 11; i++)
        pts.push(shell(i * 0.176, (Math.PI * j) / 22, -0.007 * Math.cos((i + j) * Math.PI)));
      curve(kit, seat, pts, j % 6 ? 0.009 : 0.015, j % 2 ? '#cc9d69' : '#a47750');
    }
    for (const s of [-1, 1]) {
      const points = Array.from({ length: 19 }, (_, i) => shell(s * 1.936, (Math.PI * i) / 18));
      curve(kit, seat, points, 0.031, cane);
    }
    oval(seat, 0, -0.513, 0.033, 0.549, 0.166, 0.457, linen);
    cushion(kit, seat, 0, -0.049, -0.235, 0.86, 0.743, 0.191, tan, 0.072);
    cushion(kit, seat, -0.147, -0.132, 0.021, 0.513, 0.469, 0.156, ochre, -0.19, 0.287);
    cushion(kit, seat, 0.236, -0.203, 0.123, 0.372, 0.35, 0.138, sea, 0.13, -0.334);
  }
  // 手提灯的金属框、蜡烛、火焰和可折叠提环都跟着灯体移动。
  function lantern(g) {
    block(g, 0, 0.048, 0, 0.357, 0.093, 0.356, ink, 0.022);
    block(g, 0, 0.544, 0, 0.366, 0.061, 0.364, ink, 0.019);
    for (const x of [-0.153, 0.153])
      for (const z of [-0.153, 0.153]) block(g, x, 0.31, z, 0.021, 0.484, 0.021, brass, 0.006);
    block(g, 0, 0.319, 0, 0.304, 0.468, 0.304, glass);
    tube(g, 0, 0.223, 0, 0.103, 0.264, cream);
    oval(g, 0, 0.382, 0, 0.034, 0.079, 0.034, bulb);
    glimmer(kit, g, 0, 0.414, 0.074, 0.777);
    tube(g, 0, 0.591, 0, 0.071, 0.061, brass, 0.134, 4).rotation.y = Math.PI / 4;
    ring(g, 0, 0.683, 0, 0.091, 0.013, ink, false);
    g.userData.lamp = [0, 0.419, 0];
  }
  // 织带沙发的木框下方留出通风层，侧后方也能看见绳编结构。
  function outdoorSofa(g) {
    for (const x of [-1.321, 1.321])
      for (const z of [-0.433, 0.412]) {
        tube(g, x, 0.357, z, 0.042, 0.704, wood);
        tube(g, x, 0.046, z, 0.044, 0.084, brass);
      }
    for (let j = 0; j <= 9; j++) block(g, 0, 0.322, 0.42 - j * 0.096, 2.704, 0.076, 0.086, wood, 0.011);
    for (const x of [-1.323, 1.323]) {
      block(g, x, 0.703, 0, 0.098, 0.071, 0.989, wood, 0.025);
      for (let i = 0; i < 16; i++)
        rod(g, [x, 0.329, -0.396 + i * 0.053], [x, 0.699, -0.396 + i * 0.053], 0.013, cane);
    }
    block(g, 0, 0.92, -0.442, 2.704, 0.086, 0.099, wood, 0.027);
    for (let i = 0; i < 48; i++)
      rod(g, [i * 0.056 - 1.316, 0.321, -0.446], [i * 0.056 - 1.316, 0.922, -0.446], 0.014, cane);
    for (let i = -1; i <= 1; i++) {
      block(g, i * 0.841, 0.466, 0.032, 0.834, 0.219, 0.881, tan, 0.077);
      cushion(kit, g, i * 0.848, 0.803, -0.248, 0.863, 0.708, 0.164, linen, i * 0.037);
    }
    for (const s of [-1, 1])
      cushion(
        kit,
        g,
        s * 0.961,
        0.776,
        0.021,
        0.496,
        0.505,
        0.14,
        s === 1 ? sea : ochre,
        0.155 * s,
        s * -0.279,
      );
    throwCloth(kit, g, 0.326, 0.608, -0.062, 0.581, 0.524, 0.413, sea, cream);
  }
  // 圆桌的洞石台面下排列细木格栅，桌上的小茶具保留壶嘴与把手。
  function roundTable(g) {
    tube(g, 0, 0.221, 0, 0.326, 0.417, darkWood, 0.374, 40);
    for (let i = 0; i < 32; i++) {
      const a = (i * Math.PI) / 16;
      rod(
        g,
        [Math.sin(a) * 0.372, 0.056, Math.cos(a) * 0.372],
        [Math.sin(a) * 0.328, 0.41, Math.cos(a) * 0.328],
        0.014,
        wood,
      );
    }
    tube(g, 0, 0.439, 0, 0.548, 0.068, marble, 0.548, 56);
    ring(g, 0, 0.406, 0, 0.537, 0.009, brass);
    tube(g, 0.067, 0.494, 0.071, 0.328, 0.036, wood);
    const teapot = group(g, 0.083, 0.514, 0.001, 0.313);
    oval(teapot, 0, 0.095, 0, 0.132, 0.105, 0.127, sea);
    ring(teapot, -0.121, 0.109, 0, 0.067, 0.012, sea, false);
    rod(teapot, [0.079, 0.066, 0], [0.182, 0.175, 0], 0.053, sea, 0.024);
    tube(teapot, 0, 0.183, 0, 0.076, 0.029, sea);
    oval(teapot, 0, 0.213, 0, 0.024, 0.018, 0.024, brass);
    teaService(kit, g, 'roundTable');
    for (const x of [-0.114]) {
      pottery(
        kit,
        g,
        x,
        0.515,
        0.21,
        [
          [0.037, 0],
          [0.052, 0.013],
          [0.067, 0.094],
          [0.058, 0.094],
          [0.054, 0.024],
        ],
        cream,
      );
      tube(g, x, 0.586, 0.21, 0.059, 0.012, '#894427');
    }
    decor.plant(g, -0.278, 0.475, -0.231, 0.264, true);
  }
  // 户外躺椅由铰接靠背、调节杆和可拆护颈枕组成，两张使用不同配色。
  function chaise(g) {
    const tone = g.name === 'skyA' ? sea : ochre;
    for (const x of [-0.431, 0.431]) {
      block(g, x, 0.24, 0, 0.083, 0.087, 2.178, wood, 0.016);
      for (const z of [-0.86, 0.886]) rod(g, [x, 0.019, z], [x, 0.241, z * 0.903], 0.042, wood);
      rod(g, [x, 0.275, -0.873], [x, 0.753, -0.833], 0.018, brass);
      tube(g, x, 0.291, -0.162, 0.064, 0.105, brass).rotation.z = Math.PI / 2;
    }
    for (let i = 0; i <= 12; i++) block(g, 0, 0.278, 1.013 - i * 0.091, 0.987, 0.058, 0.081, wood, 0.009);
    block(g, 0, 0.408, 0.497, 0.964, 0.185, 1.223, linen, 0.081);
    const back = group(g, 0, 0.294, -0.12);
    back.rotation.x = 0.592;
    for (let i = 0; i < 10; i++) block(back, 0, 0, -0.046 - i * 0.099, 0.993, 0.062, 0.09, wood, 0.011);
    block(back, 0, 0.112, -0.499, 0.959, 0.174, 0.954, linen, 0.073);
    for (const x of [-0.276, 0.276]) block(back, x, 0.207, -0.748, 0.076, 0.016, 0.458, tone, 0.006);
    tube(back, 0, 0.289, -0.791, 0.107, 0.833, tone).rotation.z = Math.PI / 2;
    for (const x of [-0.373, 0.373]) tube(back, x, 0.289, -0.791, 0.108, 0.013, cream).rotation.z = Math.PI / 2;
    const wrap = group(g, -0.46, 0.53, 0.732, Math.PI / 2);
    throwCloth(kit, wrap, 0, 0, 0, 0.39, 0.944, 0.278, tone, cream);
  }
  // 黄麻地毯以同心编绳和错列针脚组成，外圈用植物染色作分段收口。
  function patioMat(g) {
    const weave = texture(768, 512, (c, w, h) => {
      const rng = random(17341);
      c.fillStyle = '#b28c62';
      c.fillRect(0, 0, w, h);
      for (let j = 0; j < 86; j++) {
        const radius = 3 + j * 4.5;
        c.beginPath();
        c.arc(w * 0.5, h * 0.5, radius, 0, Math.PI * 2);
        c.strokeStyle = j > 63 && j < 75 ? '#60756a' : j % 6 === 0 ? '#ad8064' : '#d9b98b';
        c.lineWidth = 3.72;
        c.stroke();
        for (let i = 0; i < radius * 1.1; i++) {
          const a = (i * 5.71) / radius;
          c.fillStyle = rng() > 0.5 ? '#64503970' : '#fff6d47c';
          c.fillRect(w * 0.5 + radius * Math.sin(a), h * 0.5 + radius * Math.cos(a), 1.91, 1.56);
        }
      }
    });
    const mat = kit.surface('#f5e4cc', { map: weave, bumpMap: weave, bumpScale: 0.007, roughness: 0.97 });
    const base = tube(g, 0, 0.022, 0, 1.364, 0.022, mat, 1.364, 96);
    base.scale.x = 1.588;
    for (const [r, color] of [
      [1.341, '#c9b392'],
      [1.311, '#315959'],
      [1.248, '#315959'],
      [1.151, '#6c5341'],
    ])
      ring(g, 0, 0.033, 0, r, 0.011, color).scale.x = 1.588;
  }
  // 屋顶石槽中的卵石、观赏草、花枝和嵌灯按同一局部坐标移动。
  function planter(g) {
    const rng = random(716);
    block(g, 0, 0.149, 0, 1.037, 0.283, 2.514, marble, 0.079);
    block(g, 0, 0.289, 0, 0.947, 0.039, 2.419, '#756963', 0.018);
    for (const s of [-1, 1]) block(g, s * 0.509, 0.146, 0, 0.024, 0.013, 2.353, brass);
    for (let j = 0; j < 117; j++) {
      const x = rng() * 0.856 - 0.428,
        z = rng() * 2.285 - 1.142;
      const r = 0.042 + rng() * 0.074;
      oval(
        g,
        x,
        0.312,
        z,
        r,
        r * 0.54,
        r * 0.711,
        ['#af9c88', '#ebe0c9', '#c4bfb3', '#8d8a84'][j % 4],
      ).rotation.y = 6 * rng();
    }
    const moss = ['#3b6142', '#627d3c', '#859f58', '#4e7051'];
    for (let i = 0; i < 15; i++) {
      const x = 0.298 * Math.cos(i * 2.31),
        z = i * 0.141 - 1.008;
      const size = 0.117 + rng() * 0.134;
      oval(g, x, 0.349, z, size, 0.112, size, moss[i % 4]);
      for (let j = 0; j < 21; j++) {
        const a = j * 2.399,
          height = 0.149 + rng() * 0.488;
        decor.plants.leaf(g, x, 0.371, z, a, 0.627 + rng() * 0.582, height, moss[(i + j) % 4], 0.364);
      }
      for (let k = 0; k < 3; k++) {
        const at = [x + 0.143 * (rng() - 0.5), 0.739 + rng() * 0.345, z + 0.165 * (rng() - 0.5)];
        rod(g, [x, 0.329, z], at, 0.005, '#717d42', 0.003);
        for (let j = 0; j < 6; j++)
          decor.plants.leaf(g, ...at, j * 1.047, 0.359, 0.073, i % 2 ? '#c08ba4' : '#fbdec0', 1.815);
        oval(g, at[0], at[1] + 0.032, at[2], 0.017, 0.023, 0.019, '#f0b134');
      }
    }
    for (const sign of [-1, 1]) {
      const z = sign * 1.067;
      tube(g, 0, 0.539, z, 0.073, 0.351, ink);
      tube(g, 0, 0.79, z, 0.082, 0.184, bulb);
      tube(g, 0, 0.893, z, 0.087, 0.051, brass);
      glimmer(kit, g, 0, 0.791, z, 0.545);
    }
    g.userData.lamp = [0, 0.897, 0];
  }
  return {
    planter,
    patioMat,
    swing,
    lantern,
    outdoorSofa,
    roundTable,
    chaise,
    fern: decor.plants.fern,
    // 柠檬树的果实和红枫的分枝由同一植物工坊构建。
    citrus(g) {
      decor.plants.tree(g);
    },
    // 枫树冠幅更大，只占空中花园预留的位置。
    maple(g) {
      decor.plants.tree(g, true);
    },
  };
}
