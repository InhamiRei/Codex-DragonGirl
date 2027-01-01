import { artStand, brushStroke, paintLine, controls } from './life/contact.js';
import { globeAngle, rotationFromRest } from './life/object-actions.js';
import { smooth } from './life/movement.js';
import { grand, writing as journal, workspace, keystroke, scriptPoint, journalStroke } from './life/keys.js';
import { mechanism } from './life/mechanisms.js';
import * as T from './vendor/three.module.min.js';
import { random, fabric, texture } from './materials.js';
import { curve, cushion, glimmer } from './craft.js';

// 书房的地球仪采用手绘经纬网和简化的各洲轮廓，地图不需要下载切片。
function chart() {
  return texture(768, 384, (c, w, h) => {
    c.fillStyle = '#2e545b';
    c.fillRect(0, 0, w, h);
    const lands = [
      [
        [-168, 65],
        [-158, 71],
        [-128, 70],
        [-102, 72],
        [-79, 68],
        [-91, 57],
        [-76, 51],
        [-61, 59],
        [-52, 45],
        [-80, 32],
        [-82, 25],
        [-94, 29],
        [-96, 20],
        [-80, 9],
        [-87, 8],
        [-105, 19],
        [-125, 45],
        [-127, 56],
        [-148, 60],
      ],
      [
        [-74, 59],
        [-58, 60],
        [-28, 70],
        [-21, 82],
        [-47, 84],
        [-69, 76],
      ],
      [
        [-80, 11],
        [-63, 10],
        [-53, 3],
        [-38, -4],
        [-35, -11],
        [-42, -21],
        [-53, -26],
        [-61, -39],
        [-66, -54],
        [-73, -52],
        [-76, -23],
        [-81, -6],
      ],
      [
        [-17, 15],
        [-17, 27],
        [-9, 35],
        [9, 37],
        [23, 33],
        [32, 31],
        [42, 12],
        [51, 11],
        [44, -2],
        [39, -11],
        [34, -28],
        [25, -35],
        [17, -34],
        [10, -12],
        [9, 4],
        [-4, 5],
      ],
      [
        [-10, 36],
        [-9, 44],
        [2, 48],
        [8, 55],
        [5, 59],
        [25, 71],
        [43, 68],
        [56, 73],
        [71, 68],
        [100, 76],
        [149, 71],
        [176, 65],
        [160, 57],
        [136, 50],
        [127, 41],
        [120, 29],
        [109, 21],
        [106, 11],
        [105, 1],
        [93, 17],
        [83, 20],
        [77, 7],
        [68, 23],
        [56, 26],
        [51, 16],
        [45, 13],
        [34, 31],
        [30, 38],
        [20, 39],
        [13, 45],
        [7, 42],
      ],
      [
        [112, -13],
        [129, -11],
        [135, -17],
        [142, -10],
        [153, -25],
        [148, -37],
        [133, -33],
        [116, -36],
        [112, -26],
      ],
      [
        [47, -13],
        [50, -18],
        [46, -26],
        [44, -24],
      ],
      [
        [130, 30],
        [140, 33],
        [144, 44],
        [139, 40],
      ],
      [
        [167, -47],
        [176, -40],
        [178, -35],
        [172, -39],
      ],
    ];
    const rng = random(72);
    for (const pts of lands) {
      c.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const [x, y] = pts[i],
          [a, b] = pts[(i + 1) % pts.length];
        for (let j = 0; j < 10; j++)
          c.lineTo(
            ((x + ((a - x) * j) / 10 + 180) * w) / 360 + rng() * 3,
            ((90 - y - ((b - y) * j) / 10) * h) / 180 + rng() * 3,
          );
      }
      c.closePath();
      c.fillStyle = '#cea875';
      c.fill();
      c.strokeStyle = '#ecd7a5';
      c.lineWidth = 1.2;
      c.stroke();
    }
    c.strokeStyle = '#fcf1cc68';
    c.lineWidth = 0.75;
    for (let i = 0; i <= 24; i++) {
      c.beginPath();
      c.moveTo(i * 32, 0);
      c.lineTo(i * 32, h);
      c.moveTo(0, i * 32);
      c.lineTo(w, i * 32);
      c.stroke();
    }
  });
}

// 书房、练琴和绘画角分别使用独立木作、漆面与布艺。
export function studio(kit, decor) {
  const {
    block,
    tube,
    oval,
    ring,
    rod,
    group,
    mesh,
    surface,
    darkWood,
    wood,
    brass,
    cream,
    ink,
    marble,
    bulb,
  } = kit;
  const satin = fabric('#b97459'),
    linen = fabric('#e4caaa');
  const lacquer = surface('#201e26', { roughness: 0.19, metalness: 0.25 });
  const leather = surface('#714438', { roughness: 0.54 });
  const gilt = surface('#deae67', { roughness: 0.41, metalness: 0.53 });
  const pages = ['#efe2c6', '#e0d4be', '#f9e6c9', '#b8ad8f'];
  const bindings = [
    '#365448',
    '#95594a',
    '#33394d',
    '#b2a88d',
    '#4c625c',
    '#793d37',
    '#dfb278',
    '#403638',
    '#b48872',
    '#705763',
    '#57707a',
  ];
  // 薄书的封皮略高于纸芯，平摊与合起的书都以底面作为基准。
  function book(g, x, y, z, w, d, h, color, yaw = 0) {
    const b = group(g, x, y, z, yaw);
    block(b, 0, h / 2, 0, w * 0.951, h * 0.92, d * 0.95, pages[0]);
    block(b, 0, 0.006, 0, w, 0.012, d, color);
    block(b, 0, h - 0.006, 0, w, 0.012, d, color);
    block(b, -w / 2 + 0.006, h * 0.5, 0, 0.013, h, d, color);
    block(b, 0, h + 0.002, 0.044, w * 0.59, 0.003, 0.012, brass);
  }
  // 书脊的烫金分隔和标签采用固定种子错开，两面书柜不会重复同一排。
  function shelfBooks(g, x, y, span, seed) {
    const rng = random(seed);
    let u = 0,
      series = 0;
    while (u < span - 0.071) {
      const w = 0.041 + rng() * 0.051,
        h = 0.223 + 0.126 * rng(),
        d = 0.183 + 0.058 * rng();
      if (rng() > 0.49) series = Math.floor(rng() * bindings.length);
      const color = bindings[series],
        z = 0.076 + rng() * 0.021;
      block(g, x + u + w / 2, y + h / 2, z, w - 0.003, h, d, color);
      for (const offset of [0.035, h - 0.036])
        block(g, x + u + w / 2, y + offset, z + d / 2, w * 0.88, 0.007, 0.003, brass);
      if (rng() > 0.27)
        block(g, x + u + w / 2, y + h * 0.618, z + d / 2, w * 0.45, h * 0.278, 0.004, pages[series % 4]);
      u += w;
    }
  }
  // 矮柜上方布置五层开放格，低位阅读灯和垂藤跟随整柜移动。
  function library(g) {
    const side = g.name === 'libraryB' ? 1 : 0;
    block(g, 0, 1.301, -0.268, 3.079, 2.56, 0.062, darkWood);
    for (let i = 0; i <= 3; i++) {
      const x = (i - 1.5) * 1.011;
      block(g, x, 1.297, 0, 0.053, 2.554, 0.574, wood);
      block(g, x, 1.317, 0.288, 0.012, 2.431, 0.012, brass);
    }
    block(g, 0, 0.241, 0, 3.077, 0.374, 0.561, darkWood, 0.016);
    for (let i = -1; i <= 1; i++) {
      const x = 1.011 * i;
      block(g, x, 0.242, 0.274, 0.967, 0.345, 0.044, wood, 0.013);
      block(g, x, 0.272, 0.304, 0.249, 0.023, 0.034, brass, 0.01);
      for (let j = 0; j < 5; j++) {
        const y = 0.469 + j * 0.411,
          id = j * 3 + i + 1 + 4 * side;
        block(g, x, y - 0.026, 0, 0.982, 0.052, 0.521, wood, 0.011);
        block(g, x, y + 0.341, 0.193, 0.904, 0.012, 0.06, bulb);
        if (id % 7 === 2) {
          decor.vase(g, x - 0.206, y, 0.065, id % 3 === 0 ? '#cfac82' : '#b9aa91');
          shelfBooks(g, x + 0.025, y, 0.42, 511 + id);
        } else if (id % 6 === 0) {
          for (let k = 0; k < 4; k++)
            book(
              g,
              x - 0.174,
              y + k * 0.062,
              0.069,
              0.403,
              0.299,
              0.061,
              bindings[(k + id) % bindings.length],
              k * 0.039,
            );
          if (j > 0) {
            decor.plant(g, x + 0.256, y, 0.126, 0.246);
            decor.hanging(g, x + 0.261, y, 0.218, id);
          } else decor.vase(g, x + 0.239, y, 0.012);
        } else if (id % 5 === 0) {
          ring(g, x - 0.242, y + 0.147, 0.071, 0.121, 0.026, brass, false);
          block(g, x - 0.242, y + 0.032, 0.071, 0.282, 0.052, 0.151, marble);
          shelfBooks(g, x - 0.037, y, 0.481, id + 1234);
        } else shelfBooks(g, x - 0.46, y, 0.927, id * 13 + 27);
      }
    }
    block(g, 0, 2.539, 0, 3.09, 0.095, 0.607, wood, 0.017);
    for (const x of [-1.441, 1.441]) rod(g, [x, 2.484, 0.214], [x, 2.484, 0.296], 0.025, brass);
    rod(g, [-1.495, 2.484, 0.3], [1.495, 2.484, 0.3], 0.018, brass);
  }
  // 梯脚带滚轮，顶端以两个铜钩靠住书架前缘。
  function ladder(g) {
    for (const x of [-0.253, 0.253]) {
      rod(g, [x, 0.07, 0.334], [x, 2.431, -0.359], 0.033, wood);
      curve(
        kit,
        g,
        [
          [x, 2.379, -0.334],
          [x, 2.486, -0.369],
          [x, 2.517, -0.401],
          [x, 2.481, -0.421],
        ],
        0.014,
        brass,
      );
      tube(g, x, 0.074, 0.332, 0.073, 0.051, ink).rotation.z = Math.PI / 2;
      tube(g, x, 0.074, 0.332, 0.031, 0.061, brass).rotation.z = Math.PI / 2;
    }
    for (let i = 0; i < 8; i++) {
      const y = 0.254 + i * 0.28;
      block(g, 0, y, 0.334 - (y - 0.07) * 0.293, 0.504, 0.041, 0.101, wood, 0.011);
      rod(g, [-0.276, y, 0.334 - (y - 0.07) * 0.293], [0.276, y, 0.334 - (y - 0.07) * 0.293], 0.009, brass);
    }
  }
  // 一本笔记只建一条墨迹网格。每帧推进索引范围，笔尖离纸换行时上一行留在原位。
  function notes(owner, leaf) {
    const { lines, samples, book } = journal;
    const meshData = new T.BufferGeometry();
    const points = [],
      indices = [];
    for (let row = 0; row < lines; row++) {
      for (let n = 0; n <= samples; n++) {
        const { x, z } = scriptPoint(row, n / samples);
        const i = points.length / 3;
        points.push(x, book.paper, z - 0.0016, x, book.paper, z + 0.0016);
        if (n) indices.push(i - 2, i - 1, i, i, i - 1, i + 1);
      }
    }
    meshData.setAttribute('position', new T.Float32BufferAttribute(points, 3));
    meshData.setIndex(indices);
    meshData.setDrawRange(0, 0);
    const strokes = new T.Mesh(meshData, new T.MeshBasicMaterial({ color: '#3a435f', side: T.DoubleSide }));
    leaf.add(strokes);
    mechanism(
      owner,
      strokes,
      (m, { t, weight }) => {
        const count = weight > 0.99 ? journalStroke(t).count : 0;
        m.visible = count > 0;
        if (m.visible) m.geometry.setDrawRange(0, 6 * count);
      },
      false,
    );
  }
  // 书页朝中缝微微下沉，细行文字由不等长笔画表现。
  function openBook(g, x, y, z, angle, owner) {
    const stand = group(g, x, y, z, angle);
    for (const s of [-1, 1]) {
      const leaf = group(stand, 0, 0, 0);
      leaf.rotation.z = s * journal.book.tilt;
      block(leaf, s * 0.139, 0.009, 0, 0.278, 0.015, 0.372, '#6f3735');
      block(leaf, s * 0.136, 0.032, 0, 0.27, 0.034, 0.359, cream, 0.01);
      const active = owner && s > 0;
      if (active) notes(owner, leaf);
      for (let i = 0; i < (active ? 11 : 16); i++)
        block(
          leaf,
          s * 0.139,
          0.05,
          i * 0.017 - 0.122,
          0.183 + 0.036 * Math.sin(i * 2.6),
          0.002,
          0.003,
          '#857363',
        );
      block(leaf, s * 0.139, 0.05, -0.149, 0.094, 0.002, 0.01, '#a25d43');
    }
  }
  // 书桌上的绿色玻璃灯罩围绕横向灯管旋转，右侧留有搁笔与纸镇。
  function writing(owner) {
    // 降低书桌支撑面，纸张移向近侧，台灯仍按桌面的实际高度发光。
    const g = group(owner);
    g.scale.y = journal.top;
    for (const x of [-0.977, 0.977]) {
      for (const z of [-0.378, 0.378])
        rod(g, [x, 0.053, z], [x * 0.967, 0.851, z * 0.93], 0.036, darkWood, 0.062);
      block(g, x, 0.074, 0, 0.09, 0.081, 0.857, brass, 0.016);
    }
    block(g, 0, 0.752, 0, 2.326, 0.163, 0.872, darkWood, 0.032);
    for (let j = -1; j <= 1; j++) {
      block(g, j * 0.745, 0.754, 0.44, 0.732, 0.144, 0.036, wood, 0.011);
      block(g, j * 0.745, 0.761, 0.469, 0.186, 0.022, 0.037, brass, 0.011);
    }
    block(g, 0, 0.876, 0, 2.556, 0.094, 1.053, wood, 0.039);
    block(g, 0, 0.927, 0.077, 1.377, 0.014, 0.748, '#355346', 0.007);
    openBook(g, journal.book.x, journal.book.y, journal.book.z, 0, owner);
    for (let j = 0; j < 3; j++)
      book(g, 0.869, 0.924 + j * 0.06, 0.162, 0.414, 0.31, 0.06, bindings[j], -0.16 + j * 0.211);
    for (let i = 0; i < 3; i++)
      rod(
        g,
        [0.293, 0.946, 0.207 + i * 0.029],
        [0.523, 0.946, 0.029 + i * 0.029],
        0.009,
        i === 2 ? brass : ink,
      );
    tube(g, -0.922, 0.955, -0.191, 0.177, 0.057, brass);
    for (const x of [-1.09, -0.754])
      curve(
        kit,
        g,
        [
          [-0.922, 0.955, -0.191],
          [x, 1.045, -0.191],
          [x, 1.369, -0.191],
        ],
        0.018,
        brass,
      );
    const shade = mesh(
      g,
      new T.CylinderGeometry(0.147, 0.147, 0.411, 36, 1, false, -0.234, Math.PI + 0.43),
      surface('#247058', { roughness: 0.21 }),
      -0.922,
      1.332,
      -0.191,
    );
    shade.rotation.z = Math.PI / 2;
    tube(g, -0.922, 1.333, -0.191, 0.041, 0.392, bulb).rotation.z = Math.PI / 2;
    glimmer(kit, g, -0.922, 1.245, -0.112, 0.62);
    rod(g, [-0.754, 1.324, -0.098], [-0.754, 1.139, -0.098], 0.005, brass);
    oval(g, -0.754, 1.126, -0.098, 0.012, 0.021, 0.012, brass);
    owner.userData.lamp = [-0.922, 1.224 * journal.top, -0.143];
    decor.plant(g, 1.01, 0.927, -0.237, 0.283);
    for (let j = 0; j < 2; j++)
      book(g, 0.416, 0.937 + j * 0.049, -0.259, 0.342, 0.22, 0.049, bindings[3 + j], 0.106 * j);
  }
  // 阅读椅用多段弧形后背包裹靠垫。
  function studyChair(owner) {
    const g = mechanism(owner, group(owner), (chair, _timing, p) => {
      chair.position.z = journal.roll * workspace(p?.phase ?? 0).seated;
    });
    decor.legs(g, 0.286, 0.296, 0.455);
    block(g, 0, 0.461, 0, 0.719, 0.162, 0.591, leather, 0.08);
    block(g, 0, 0.59, -0.039, 0.61, 0.118, 0.531, satin, 0.057);
    for (const x of [-0.314, 0.314]) {
      rod(g, [x, 0.486, 0.21], [x, 0.721, 0.127], 0.024, wood);
      rod(g, [x, 0.483, -0.248], [x, 0.954, -0.281], 0.025, wood);
    }
    curve(
      kit,
      g,
      [
        [-0.332, 0.733, 0.177],
        [-0.329, 0.817, -0.228],
        [0, 0.874, -0.324],
        [0.329, 0.817, -0.228],
        [0.332, 0.733, 0.177],
      ],
      0.05,
      wood,
    );
    cushion(kit, g, 0, 0.796, -0.199, 0.591, 0.479, 0.106, satin);
  }
  // 阅读角的弧形灯罩有拉丝内沿与实心底座。
  function arcLamp(g) {
    tube(g, 0, 0.043, 0, 0.244, 0.083, marble);
    curve(
      kit,
      g,
      [
        [0, 0.041, 0],
        [0, 1.032, 0],
        [0.025, 1.589, 0],
        [0.276, 1.979, 0.027],
        [0.696, 2.021, 0.195],
        [0.872, 1.781, 0.316],
      ],
      0.024,
      brass,
    );
    const shade = mesh(
      g,
      new T.SphereGeometry(0.273, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2),
      ink,
      0.872,
      1.581,
      0.316,
    );
    shade.material = surface('#3d4140', { roughness: 0.43, metalness: 0.27, side: T.DoubleSide });
    tube(g, 0.872, 1.582, 0.316, 0.239, 0.021, bulb);
    ring(g, 0.872, 1.581, 0.316, 0.271, 0.009, brass);
    glimmer(kit, g, 0.872, 1.524, 0.316, 0.81);
    g.userData.lamp = [0.872, 1.447, 0.316];
  }
  // 铜制子午圈与倾斜的地轴同心，地球表面使用球面贴图。
  function globe(g) {
    for (let j = 0; j < 3; j++) {
      const a = j * 2.094;
      rod(g, [Math.sin(a) * 0.291, 0.032, Math.cos(a) * 0.291], [0, 0.751, 0], 0.024, wood, 0.04);
    }
    tube(g, 0, 0.506, 0, 0.041, 0.617, brass);
    const frame = group(g, 0, controls.globe.y, 0);
    frame.rotation.z = -0.407;
    ring(frame, 0, 0, 0, 0.356, 0.017, brass, false);
    rod(frame, [0, -0.363, 0], [0, 0.386, 0], 0.019, brass);
    const world = mesh(
      frame,
      new T.SphereGeometry(controls.globe.radius, 56, 36),
      surface('#fff8ec', { map: chart(), roughness: 0.33 }),
      0,
      0,
      0,
    );
    mechanism(g, world, rotationFromRest(t => -globeAngle(t), 0.184));
    ring(frame, 0, 0, 0, 0.318, 0.008, brass);
  }

  // 三角钢琴的琴身、音板和翻盖共用连续的弯边截面，铰链设在长直边上。
  function piano(g) {
    const outline = new T.Shape();
    outline.moveTo(-0.937, -0.724);
    outline.lineTo(-0.937, 0.786);
    outline.bezierCurveTo(-0.931, 1.226, -0.374, 1.216, -0.142, 1.123);
    outline.bezierCurveTo(0.202, 1.015, 0.116, 0.316, 0.656, 0.226);
    outline.bezierCurveTo(0.969, 0.172, 0.943, -0.008, 0.943, -0.278);
    outline.lineTo(0.943, -0.724);
    outline.closePath();
    // 挤出后的局部 Z 轴朝上，盖板转动时不会脱离侧边的合页。
    function profile(parent, x, y, depth, color, scale) {
      const geo = new T.ExtrudeGeometry(outline, {
        depth,
        bevelSize: 0.014,
        bevelThickness: 0.011,
        bevelSegments: 3,
        curveSegments: 24,
      });
      const body = mesh(parent, geo, color, x, y, 0);
      body.rotation.x = -Math.PI / 2;
      body.scale.set(scale, scale, 1);
      return body;
    }
    for (const [x, z] of [
      [-0.797, 0.792],
      [0.797, 0.792],
      [-0.568, -0.883],
    ]) {
      tube(g, x, 0.393, z, 0.082, 0.63, lacquer, 0.039, 8);
      tube(g, x, 0.126, z, 0.046, 0.094, gilt);
      tube(g, x, 0.058, z, 0.053, 0.047, brass).rotation.z = Math.PI / 2;
      block(g, x, 0.735, z, 0.196, 0.216, 0.184, lacquer, 0.021);
    }
    profile(g, 0, 0.681, 0.316, lacquer, 1);
    profile(g, 0, 1.006, 0.018, gilt, 0.931);
    profile(g, 0, 1.033, 0.01, wood, 0.842);
    // 铸铁骨架、弦列和制音器均与弧形琴尾相适配。
    for (let j = 0; j < 67; j++) {
      const x = -0.743 + j * 0.0224,
        z = 0.039 + 0.823 / (1 + Math.exp(11 * (x - 0.023)));
      rod(g, [x, 1.065, 0.58], [x, 1.07, -z], j < 18 ? 0.004 : 0.0026, j < 18 ? '#da9560' : '#e6c988');
    }
    for (const [x, a] of [
      [-0.715, 0.791],
      [-0.428, 0.839],
      [-0.016, 0.433],
      [0.332, 0.046],
      [0.723, 0.012],
    ])
      rod(g, [x, 1.092, 0.593], [x + 0.086, 1.095, -a], 0.028, gilt);
    block(g, 0, 1.081, 0.593, 1.609, 0.091, 0.073, gilt, 0.024);
    block(g, 0, 1.134, 0.538, 1.553, 0.023, 0.056, '#83312f');
    // 打开的大盖与短盖分别处理，留下键盘上方的琴谱台。
    const lid = group(g, -0.937, 1.039, 0);
    lid.rotation.z = 0.417;
    profile(lid, 0.937, 0, 0.043, lacquer, 1.009);
    rod(g, [0.624, 1.032, 0.398], [0.462, 1.654, 0.398], 0.017, lacquer);
    for (const z of [-0.843, -0.21, 0.366])
      rod(g, [-0.932, 1.032, z], [-0.932, 1.032, z + 0.147], 0.018, brass);
    block(g, 0, 0.741, 0.936, 1.888, 0.141, 0.542, lacquer, 0.034);
    for (const x of [-0.893, 0.893]) block(g, x, 0.864, 0.962, 0.102, 0.201, 0.489, lacquer, 0.024);
    block(g, 0, 0.965, 0.815, 1.687, 0.178, 0.097, lacquer, 0.022);
    block(g, 0, 0.892, 0.871, 1.661, 0.022, 0.038, '#a33b3b');
    // 从 A 到高音 C 排列 52 个白键和 36 个黑键，保留半音空档。
    for (let i = 0; i < 52; i++) {
      const x = (i - 25.5) * 0.032;
      const white = block(g, x, 0.843, 1.037, 0.0305, 0.057, 0.343, '#f6ecd9', 0.004);
      // 随手指节拍压下中音区的白键。空闲时所有键位回到同一个基准面。
      if (i >= 18 && i <= 33)
        mechanism(g, white, (key, { t, weight }) => {
          const hit = keystroke(x > 0 ? -1 : 1, t, true);
          const down = (hit.id === i ? hit.down : 0) * weight;
          key.rotation.x = 0.083 * down;
          key.position.y = 0.843 - 0.014 * down;
        });
      if (i < 51 && ![1, 4].includes(i % 7))
        block(g, x + 0.016, 0.899, 0.962, 0.019, 0.049, 0.198, lacquer, 0.004);
    }
    for (const x of [-0.111, 0.111]) rod(g, [x, 0.664, 0.728], [x, 0.139, 0.823], 0.022, lacquer);
    block(g, 0, 0.147, 0.837, 0.356, 0.092, 0.171, lacquer, 0.019);
    for (const x of [-0.092, 0, 0.092])
      block(g, x, 0.117, 0.958, 0.054, 0.037, 0.221, brass, 0.017).rotation.x = 0.13;
    const stand = group(g, 0, 1.267, 0.841);
    stand.rotation.x = 1.248;
    for (const x of [-0.285, 0.285]) rod(g, [x, 1.033, 0.786], [x, 1.285, 0.814], 0.012, gilt);
    block(stand, 0, 0, 0, 0.802, 0.031, 0.388, lacquer, 0.011);
    block(stand, 0, 0.032, 0.177, 0.837, 0.062, 0.047, gilt, 0.008);
    openBook(stand, 0, 0.024, 0, 0);
  }
  // 琴凳表面的压扣与侧面的高度旋钮。
  function pianoSeat(owner) {
    // 琴凳向键盘平移，支撑腿、坐面与坐姿保持同一位移量。
    const g = mechanism(owner, group(owner), (seat, _timing, p) => {
      seat.position.z = -grand.roll * workspace(p?.phase ?? 0).seated;
    });
    decor.legs(g, 0.501, 0.184, 0.502, lacquer);
    block(g, 0, 0.431, 0, 1.095, 0.123, 0.493, lacquer, 0.019);
    block(g, 0, 0.549, 0, 1.141, 0.15, 0.515, ink, 0.068);
    for (const x of [-0.56, 0.56]) tube(g, x, 0.445, 0, 0.046, 0.034, brass).rotation.z = Math.PI / 2;
    for (let i = 0; i < 5; i++)
      for (const z of [-0.103, 0.103]) oval(g, (i - 2) * 0.21, 0.625, z, 0.017, 0.005, 0.017, '#554546');
  }
  // 琴毯用同心织边和小段刺绣构成环形花结。
  function musicRug(g) {
    tube(g, 0, 0.016, 0, 1.931, 0.023, linen, 1.931, 96);
    for (let i = 0; i < 7; i++) ring(g, 0, 0.028, 0, 1.901 - 0.042 * i, 0.009, i % 2 ? '#927163' : '#b79374');
    for (let j = 0; j < 72; j++) {
      const a = (j * Math.PI) / 36;
      const p = group(g, Math.sin(a) * 1.527, 0.029, Math.cos(a) * 1.527, a);
      for (const s of [-1, 1]) rod(p, [0, 0, 0.091], [s * 0.056, 0, -0.08], 0.009, '#8f8271');
    }
  }
  // 三脚画架上的画框与置物托盘随画架一并移动。
  function easel(g) {
    for (const x of [-0.486, 0.486]) rod(g, [x, 0.035, 0.29], [x * 0.346, 1.872, -0.105], 0.032, wood);
    rod(g, [0, 0.02, -0.437], [0, 1.872, -0.105], 0.037, wood);
    const canvas = group(g, 0, 1.37, 0.053);
    canvas.rotation.x = artStand.tilt;
    decor.picture(canvas, 0, 0, 0, 0.971, 1.063, 'port');
    // 逐笔点亮海湾倒影，颜料停留到下一轮绘画。
    const paint = group(canvas, 0, 0, 0.045);
    for (let i = 0; i < 19; i++) {
      const m = paintLine(i);
      block(paint, m.x, m.y, 0, m.width, 0.009, 0.002, i % 3 ? '#ffcf83' : '#faf2c8', 0.001);
    }
    mechanism(
      g,
      paint,
      (strokes, { t, weight }) => {
        const { index, advance } = brushStroke(t);
        // 笔尖停在画线终点，提笔移向下一个位置时不再延长上一笔。
        strokes.children.forEach((line, i) => {
          const m = paintLine(i);
          const portion = i < index || t * 0.98 > 19 ? 1 : i === index ? advance : 0;
          line.visible = weight > 0.93 && portion > 0.001;
          line.scale.x = Math.max(0.001, portion);
          line.position.x = m.x - 0.5 * m.width * (1 - portion);
        });
      },
      false,
    );
    // 画架底部折叠脚踏在角色走近时翻下，支撑双脚。
    const deck = group(g, artStand.x, artStand.rise - 0.019, 0.343);
    block(deck, 0, 0, 0.239, 0.598, 0.038, 0.487, wood, 0.011);
    for (const side of [-1, 1]) {
      rod(deck, [side * 0.211, -0.022, 0.38], [side * 0.211, -artStand.rise + 0.019, 0.38], 0.015, brass);
      block(deck, side * 0.211, 0.021, 0.237, 0.009, 0.006, 0.403, brass);
    }
    mechanism(g, deck, (part, _timing, p) => {
      const open = smooth((p?.phase ?? 0) / 0.24);
      part.visible = open > 0.001;
      part.scale.z = Math.max(0.01, open);
    });
    block(canvas, 0, -0.596, 0.056, 1.181, 0.054, 0.271, wood, 0.013);
    rod(g, [0, 0.721, 0.196], [0, 2.11, -0.183], 0.033, wood);
    block(canvas, 0, 0.591, 0.039, 0.229, 0.047, 0.115, wood, 0.016);
    block(g, 0, 0.293, 0.224, 0.833, 0.054, 0.05, wood);
    for (let j = 0; j < 4; j++) tube(canvas, -0.396 + j * 0.091, -0.511, 0.136, 0.039, 0.116, bindings[j + 2]);
  }
  return { library, ladder, writing, studyChair, arcLamp, globe, piano, pianoSeat, musicRug, easel };
}
