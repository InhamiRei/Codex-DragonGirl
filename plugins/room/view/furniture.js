import { teaService } from './life/tea.js';
import { keyboard } from './life/keyboard.js';
import { office, workspace } from './life/keys.js';
import { bedding } from './life/bedding.js';
import { virtualDisplay } from './life/computer.js';
import { mechanism } from './life/mechanisms.js';
import { tonearm, rotationFromRest } from './life/object-actions.js';
import * as T from './vendor/three.module.min.js';
import { artwork, fabric, texture } from './materials.js';

import { botanics } from './botanical.js';
import { cushion, curve, glimmer, pottery, throwCloth } from './craft.js';
import { leisure } from './leisure.js';
import { studio } from './studio.js';
import { outdoors } from './outdoors.js';

// 家具各自使用局部原点，落地处为零，旋转不会改变物件的支撑关系。
export function furnish(kit) {
  const {
    wood,
    darkWood,
    marble,
    rug,
    brass,
    bulb,
    ink,
    cream,
    walnut,
    mesh,
    group,
    block,
    tube,
    oval,
    rod,
    ring,
  } = kit;
  const mauve = '#aa87a5',
    linen = '#f0dfc7',
    green = '#527b70';
  const weave = fabric('#f2dfc5'),
    indigo = fabric('#476775'),
    amber = fabric('#cc855c');
  const wool = fabric('#a87a63'),
    percale = fabric('#fbf4e8', 0.12),
    guest = fabric('#a47675');
  const plants = botanics(kit);
  const { plant, hanging } = plants;
  const colors = ['#a05f47', '#4d7078', '#bba98e', '#e8c88c', '#65798d', '#ad7b62', '#494258'];
  const images = {};
  // 画面独立于墙框，发光屏幕不受灯光亮度影响。
  function picture(g, x, y, z, w, h, type = 'print') {
    images[type] ??=
      type === 'screen' || type === 'hills'
        ? new T.MeshBasicMaterial({ map: artwork(type) })
        : kit.surface('#ffffff', { map: artwork(type), roughness: 0.72 });
    block(g, x, y, z, w + 0.09, h + 0.09, 0.052, ink, 0.014);
    if (type === 'print') block(g, x, y, z + 0.03, w + 0.043, h + 0.043, 0.012, cream);
    mesh(g, new T.PlaneGeometry(w, h), images[type], x, y, z + 0.042);
  }
  // 错落的书脊带有烫金标线，同一组书始终随书柜移动。
  function books(g, x, y, z, n) {
    for (let i = 0; i < n; i++) {
      const h = 0.22 + ((i * 59) % 13) / 100;
      block(g, x + i * 0.079, y + h / 2, z, 0.071, h, 0.174, colors[i % colors.length], 0.008);
      block(g, x + i * 0.079, y + 0.067, z + 0.088, 0.055, 0.012, 0.004, brass);
    }
  }
  // 上下两段带有细边的陶瓷器皿。
  function vase(g, x, y, z, color = green) {
    pottery(
      kit,
      g,
      x,
      y,
      z,
      [
        [0.004, 0.006],
        [0.078, 0.006],
        [0.084, 0.022],
        [0.118, 0.131],
        [0.109, 0.196],
        [0.085, 0.239],
        [0.046, 0.275],
        [0.047, 0.319],
        [0.038, 0.319],
        [0.034, 0.286],
        [0.08, 0.209],
      ],
      color,
    );
    ring(g, x, y + 0.314, z, 0.049, 0.008, brass);
  }
  // 四条略微外撇的木腿，近处可以看到脚底的金属包角。
  function legs(g, w, d, h, color = walnut) {
    for (const x of [-w, w])
      for (const z of [-d, d]) {
        rod(g, [x, 0.025, z], [x * 0.87, h, z * 0.87], 0.024, color, 0.045);
        tube(g, x, 0.035, z, 0.026, 0.065, brass);
      }
  }
  // 抱枕的边缘带有滚绳，正反都保留褶皱。
  function pillow(g, x, y, z, w, h, color, turn = 0) {
    return cushion(kit, g, x, y, z, w, h, Math.min(0.154, h * 0.329), color, turn);
  }
  // 床架、软包和被褥使用不同材质，客房采用另一套配色。
  function bed(g, spare = false) {
    block(g, 0, 0.146, 0.018, 2.043, 0.256, 2.34, darkWood, 0.05);
    block(g, 0, 0.276, 0.018, 2.153, 0.133, 2.442, wood, 0.034);
    block(g, 0, 0.774, -1.179, 2.216, 1.517, 0.151, darkWood, 0.064);
    for (let i = 0; i < 12; i++)
      block(g, (i - 5.5) * 0.179, 0.92, -1.074, 0.177, 1.128, 0.132, spare ? '#a09596' : '#b5826c', 0.06);
    block(g, 0, 0.435, 0.012, 2.033, 0.291, 2.214, percale, 0.118);
    const cover = spare ? guest : indigo;
    // 两张床使用各自原有的面料和靠枕。
    bedding(kit, g, cover, percale, pillow, spare);
    // 整条床尾搭毯在长边自然垂下，保留卷边与流苏。
    const runner = group(g, -1.102, 0.808, 0.758, Math.PI / 2);
    throwCloth(kit, runner, 0, 0, 0, 0.542, 2.151, 0.321, spare ? indigo : weave, '#f0d8b2');
  }
  // 柜门和拉手均与柜体一起搬动。
  function cabinet(g, w, h, d, n) {
    block(g, 0, h / 2 + 0.1, 0, w, h, d, walnut, 0.032);
    for (let i = 0; i < n; i++) {
      const x = ((i - (n - 1) / 2) * w) / n;
      block(g, x, h * 0.5 + 0.1, d * 0.5, w / n - 0.018, h - 0.034, 0.038, wood, 0.013);
      block(g, x, h * 0.74 + 0.1, d * 0.5 + 0.033, Math.min(0.21, w * 0.34), 0.023, 0.032, brass, 0.01);
    }
    block(g, 0, h + 0.118, 0, w + 0.015, 0.047, d + 0.025, wood, 0.021);
    for (const x of [-1, 1])
      for (const z of [-1, 1]) tube(g, x * (w / 2 - 0.062), 0.055, z * (d / 2 - 0.06), 0.032, 0.11, ink);
    return h + 0.142;
  }
  // 台灯和落地灯使用同一灯罩结构。
  function lamp(g, x, y, z, h, r) {
    tube(g, x, y + 0.024, z, r * 0.66, 0.046, brass);
    tube(g, x, y + h / 2, z, 0.022, h, brass);
    tube(g, x, y + h, z, r * 0.706, r * 1.25, bulb, r);
    ring(g, x, y + h - r * 0.61, z, r, 0.011, brass);
    tube(g, x, y + h + r * 0.637, z, r * 0.71, 0.013, brass);
    for (let i = 0; i < 28; i++) {
      const a = (i * Math.PI) / 14;
      rod(
        g,
        [x + r * Math.cos(a), y + h - 0.62 * r, z + r * Math.sin(a)],
        [x + 0.707 * r * Math.cos(a), y + h + 0.62 * r, z + 0.707 * r * Math.sin(a)],
        0.0025,
        '#e1b980',
      );
    }
    glimmer(kit, g, x, y + h, z + r * 0.85, r * 5.4);
    g.userData.lamp = [x, y + h, z];
  }
  // 用圆角坐垫、扶手和靠垫拼成三人沙发或休闲椅。
  function sofa(g, chair = false) {
    const w = chair ? 0.974 : 3,
      n = chair ? 1 : 3;
    const cloth = chair ? amber : weave;
    const base = group(g);
    if (chair) base.scale.z = 0.89;
    block(base, 0, 0.113, 0, w - 0.19, 0.181, 0.86, walnut, 0.055);
    block(base, 0, 0.286, 0, w, 0.303, 1.05, cloth, 0.116);
    block(base, 0, 0.649, -0.38, w - 0.08, 0.71, 0.286, cloth, 0.12);
    for (let i = 0; i < n; i++) {
      const width = (w - 0.354) / n,
        x = (i - (n - 1) / 2) * width;
      block(base, x, 0.487, 0.11, width - 0.013, 0.224, 0.788, cloth, 0.103);
      // 宽滚边沿坐面四周贯通，扶手不会单独漂浮。
      const edge = width / 2 - 0.013;
      curve(
        kit,
        base,
        [
          [x - edge, 0.515, -0.164],
          [x - edge, 0.515, 0.39],
          [x - edge + 0.067, 0.515, 0.494],
          [x, 0.515, 0.501],
          [x + edge - 0.067, 0.515, 0.494],
          [x + edge, 0.515, 0.39],
          [x + edge, 0.515, -0.164],
        ],
        0.009,
        chair ? '#a05b40' : '#d1bca6',
      );

      block(base, x, 0.789, -0.248, width - 0.014, 0.598, 0.29, cloth, 0.122).rotation.x = -0.138;
    }
    for (const s of [-1, 1])
      block(base, s * (w * 0.5 - 0.101), 0.568, 0.026, 0.203, 0.472, 0.991, cloth, 0.097);
    // 扶手和靠背的明线使用细滚边收口，靠背后方也包覆同色面料。
    for (const s of [-1, 1]) {
      const x = s * (w * 0.5 - 0.042);
      const trim = chair ? '#a26247' : '#bca990';
      curve(
        kit,
        base,
        [
          [x, 0.398, 0.488],
          [x, 0.679, 0.496],
          [x, 0.782, 0.443],
          [x, 0.797, 0.301],
          [x, 0.801, -0.204],
          [x, 0.788, -0.354],
        ],
        0.006,
        trim,
      );
      if (chair) {
        const strap = block(base, x * 0.83, 0.181, 0, 0.046, 0.068, 0.926, darkWood, 0.019);
        strap.rotation.y = s * 0.035;
        block(base, x, 0.166, 0.305, 0.038, 0.097, 0.103, brass, 0.009);
      }
    }
    if (chair) pillow(base, 0.035, 0.775, 0.022, 0.511, 0.411, linen, 0.085);
    else {
      pillow(g, -1.04, 0.802, 0.065, 0.496, 0.502, mauve, 0.17);
      pillow(g, -0.564, 0.738, 0.088, 0.41, 0.389, '#d8945f', -0.14);
      pillow(g, 1, 0.771, 0.082, 0.513, 0.456, green, -0.17);
      throwCloth(kit, g, 0.578, 0.636, -0.017, 0.554, 0.523, 0.272, wool, linen);
    }
  }
  // 餐桌可移动，碟子、杯子和餐垫与桌面保持一致。
  function table(g) {
    for (const x of [-0.82, 0.82]) {
      tube(g, x, 0.37, 0, 0.17, 0.73, walnut, 0.22);
      tube(g, x, 0.045, 0, 0.226, 0.045, brass);
    }
    block(g, 0, 0.776, 0, 2.46, 0.111, 1.095, marble, 0.053);
    block(g, 0, 0.715, 0, 2.376, 0.033, 1.027, brass, 0.014);
    for (const d of [-1, 1])
      for (let j = 0; j < 24; j++) {
        const a = (j * Math.PI) / 12;
        rod(
          g,
          [d * 0.82 + 0.219 * Math.sin(a), 0.058, 0.219 * Math.cos(a)],
          [d * 0.82 + 0.172 * Math.sin(a), 0.709, 0.172 * Math.cos(a)],
          0.014,
          wood,
        );
      }
    for (const x of [-0.66, 0.66])
      for (const z of [-0.29, 0.29]) {
        block(g, x, 0.836, z, 0.618, 0.009, 0.414, '#a77b59', 0.004);
        tube(g, x, 0.859, z, 0.157, 0.038, cream, 0.111);
        ring(g, x, 0.879, z, 0.15, 0.005, brass);
        block(g, x + 0.217, 0.851, z, 0.026, 0.013, 0.223, brass, 0.006);
        tube(g, x, 0.881, z, 0.113, 0.015, '#fffbf2');
        block(g, x, 0.901, z, 0.092, 0.02, 0.171, '#657d72', 0.008);
        block(g, x, 0.918, z, 0.099, 0.013, 0.029, brass, 0.005);
        ring(g, x - 0.166, 0.913, z * 0.65, 0.037, 0.007, green, false);
        tube(g, x - 0.224, 0.949, z * 0.65, 0.042, 0.008, '#643c27');
        tube(g, x - 0.224, 0.894, z * 0.65, 0.048, 0.106, green, 0.042);
      }
    // 水果瓷盘、醒酒瓶、杯脚与杯口保留各自轮廓。
    tube(g, 0, 0.901, 0.11, 0.221, 0.124, cream, 0.118);
    for (let i = 0; i < 5; i++) {
      const a = i * 1.257;
      oval(
        g,
        0.117 * Math.cos(a),
        0.998,
        0.11 + 0.11 * Math.sin(a),
        0.079,
        0.086,
        0.079,
        ['#df5328', '#ed9a33', '#a73632', '#7e963c', '#dfa828'][i],
      );
    }
    rod(g, [0, 0.993, 0.12], [0.02, 1.095, 0.12], 0.009, walnut);
    oval(g, 0.036, 1.065, 0.127, 0.062, 0.012, 0.022, green);
    vase(g, -0.113, 0.834, -0.27, '#274646');
    for (const sign of [-1, 1]) {
      const x = sign * 1.038;
      tube(g, x, 0.849, 0.013, 0.06, 0.012, brass);
      tube(g, x, 0.922, 0.013, 0.009, 0.145, brass);
      tube(g, x, 1.036, 0.013, 0.064, 0.123, '#93434a', 0.04);
      ring(g, x, 1.098, 0.013, 0.064, 0.005, cream);
    }
  }
  // 带滚轮脚的办公椅和木质餐椅采用不同骨架。
  function chair(g, office = false) {
    if (office) {
      for (let i = 0; i < 5; i++) {
        const a = i * 1.2566,
          x = Math.sin(a) * 0.29,
          z = Math.cos(a) * 0.29;
        rod(g, [0, 0.17, 0], [x, 0.112, z], 0.022, ink);
        oval(g, x, 0.068, z, 0.048, 0.063, 0.05, ink);
      }
      tube(g, 0, 0.28, 0, 0.05, 0.334, ink);
    } else legs(g, 0.208, 0.22, 0.45);
    const w = office ? 0.607 : 0.497;
    block(g, 0, 0.461, 0, w, 0.114, office ? 0.504 : w, office ? ink : green, 0.05);
    block(
      g,
      0,
      office ? 0.82 : 0.718,
      office ? -0.235 : -w / 2 + 0.029,
      w,
      office ? 0.686 : 0.4,
      0.098,
      office ? '#494456' : green,
      0.045,
    ).rotation.x = -0.112;
    if (office) {
      block(g, 0, 1.191, -0.338, 0.447, 0.145, 0.134, '#473d4b', 0.065);
      block(g, 0, 0.82, -0.354, 0.064, 0.715, 0.06, ink, 0.023);
      for (let i = 0; i < 8; i++) block(g, 0, 0.632 + i * 0.059, -0.335, 0.481, 0.011, 0.011, '#8f8186');
    }
    // 扶手向前留出头发和尾巴的位置，托垫下方用独立支杆。
    if(office)for(const s of [-1,1]){
      rod(g,[s*.266,.461,.104],[s*.306,.542,.126],.018,ink);
      rod(g,[s*.306,.532,.126],[s*.306,.676,.162],.014,ink);
      block(g,s*.306,.684,.167,.057,.037,.156,'#494456',.017);
    }
    else block(g, 0, 0.84, -0.241, w + 0.011, 0.061, 0.08, wood, 0.021);
  }
  // 工作区包括双屏、键盘、机箱、书立和收线背板。
  function desk(g) {
    block(g, 0, 0.785, 0, 2.69, 0.082, 0.924, wood, 0.036);
    for (const x of [-1.218, 1.218]) {
      block(g, x, 0.389, 0, 0.078, 0.748, 0.74, ink, 0.023);
      block(g, x, 0.035, 0, 0.142, 0.062, 0.812, ink, 0.018);
    }
    block(g, 0, 0.589, -0.367, 2.42, 0.206, 0.038, walnut, 0.015);
    for (const s of [-1, 1]) {
      const screen = group(g, s * 0.505, 0.832, -0.157, -s * (s < 0 ? 0.155 : 0.44));
      block(screen, 0, 0.022, 0, 0.421, 0.043, 0.241, ink, 0.015);
      block(screen, 0, 0.216, 0, 0.067, 0.427, 0.055, ink, 0.02);
      block(screen, 0, 0.51, 0, 0.966, 0.577, 0.052, ink, 0.014);
      virtualDisplay(kit, g, screen, s);
    }
    // 手指和键帽共享输入节奏，托盘移动时也保留机械支撑。
    keyboard(kit, g);
    plant(g, -1.16, 0.828, -0.06, 0.39);
    // 桌边笔筒、笔记和弯臂小灯。
    tube(g, -0.824, 0.931, 0.229, 0.073, 0.202, green, 0.067);
    for (let i = 0; i < 4; i++)
      rod(g, [-0.836, 0.944, 0.236], [-0.871 + i * 0.036, 1.134 + i * 0.02, 0.252], 0.009, colors[i]);
    block(g, 0.853, 0.862, 0.26, 0.264, 0.055, 0.296, cream, 0.012).rotation.y = 0.267;
    for (let i = 0; i < 12; i++)
      block(
        g,
        0.489 + (i % 4) * 0.075,
        0.9 + Math.floor(i / 4) * 0.072,
        -0.397,
        0.054,
        0.048,
        0.034,
        colors[i % 7],
        0.007,
      );
    tube(g, -1.077, 0.857, -0.322, 0.132, 0.046, ink);
    rod(g, [-1.077, 0.863, -0.322], [-1.279, 1.344, -0.259], 0.018, ink);
    rod(g, [-1.279, 1.344, -0.259], [-1.117, 1.585, -0.197], 0.018, brass);
    tube(g, -1.117, 1.546, -0.197, 0.065, 0.149, ink, 0.127).rotation.z = 0.352;
    oval(g, -1.095, 1.479, -0.197, 0.071, 0.056, 0.077, bulb);
    block(g, 1.126, 1.04, -0.048, 0.195, 0.45, 0.375, ink, 0.024);
    for (const h of [0.94, 1.15]) ring(g, 1.126, h, 0.145, 0.07, 0.009, mauve, false);
  }
  // 阅读柜包含分格、展示品和暖色灯条。
  function shelf(g) {
    block(g, 0, 1.062, -0.234, 1.82, 2.123, 0.042, walnut);
    for (const x of [-0.886, 0.886]) block(g, x, 1.061, 0, 0.062, 2.122, 0.502, wood, 0.016);
    for (let i = 0; i < 6; i++) {
      const y = 0.086 + i * 0.405;
      block(g, 0, y, 0, 1.802, 0.055, 0.49, wood, 0.013);
      if (i > 0) block(g, 0, y - 0.034, 0.152, 1.72, 0.013, 0.022, bulb);
      if (i % 2 === 0) books(g, -0.759, y + 0.028, 0.033, 9);
      else if (i < 5) books(g, -0.077, y + 0.028, -0.021, 11);
      if (i === 1 || i === 3) vase(g, -0.474, y + 0.028, 0.027, i === 1 ? cream : mauve);
      if (i === 2) plant(g, 0.51, y + 0.028, 0.02, 0.27);
      if (i === 4) block(g, 0.482, y + 0.149, 0, 0.623, 0.233, 0.286, '#bd9e84', 0.021);
    }
  }
  // 小茶几与书本、托盘一起旋转。
  function coffee(g) {
    for (const x of [-0.46, 0.46]) tube(g, x, 0.211, 0, 0.169, 0.36, walnut, 0.194);
    block(g, 0, 0.413, 0, 1.469, 0.103, 0.815, wood, 0.051);
    block(g, 0.296, 0.502, 0.042, 0.478, 0.071, 0.336, '#526775', 0.014).rotation.y = 0.174;
    const book = group(g, 0.276, 0.551, 0.035, -0.064);
    block(book, 0, 0, 0, 0.427, 0.041, 0.301, cream, 0.006);
    block(book, 0, 0.024, 0, 0.432, 0.008, 0.303, '#d4c4a2', 0.003);
    block(book, -0.212, -0.003, 0, 0.018, 0.056, 0.303, '#5e7463', 0.008);
    // 画册封面与内页分开，近看能看到金色题签和套色插图。
    const cover = texture(384, 256, (c, w, h) => {
      c.fillStyle = '#ded1b5';
      c.fillRect(0, 0, w, h);
      c.fillStyle = '#35504a';
      c.fillRect(21, 19, 135, 217);
      for (let i = 0; i < 7; i++) {
        c.beginPath();
        c.ellipse(45 + i * 14, 132 + (i % 2) * 27, 43, 21, i * 0.83, 0, Math.PI * 2);
        c.fillStyle = i % 2 ? '#ebb46c' : '#b16b47';
        c.fill();
      }
      c.fillStyle = '#554838';
      c.font = '900 39px serif';
      c.fillText('FORM', 190, 88);
      c.font = '16px sans-serif';
      c.fillText('OBJECTS    /    02', 190, 121);
      c.fillRect(190, 193, 139, 3);
      c.fillRect(190, 203, 71, 2);
    });
    mesh(
      book,
      new T.PlaneGeometry(0.412, 0.291),
      kit.surface('#ffffff', { map: cover }),
      0.005,
      0.029,
      0,
    ).rotation.x = -Math.PI / 2;
    tube(g, -0.344, 0.493, 0, 0.223, 0.053, brass);
    vase(g, -0.391, 0.519, 0, green);
    teaService(kit, g, 'tea');
    // 两三枝山茶从束口陶瓶伸出，花梗随叶片方向略微弯曲。
    for (let j = 0; j < 3; j++) {
      const x = -0.39 + (j - 1) * 0.118,
        y = 1.072 + Math.sin(j * 3.7) * 0.089,
        z = 0.064 * Math.cos(j * 4);
      curve(
        kit,
        g,
        [
          [-0.392, 0.732, 0],
          [-0.39, 0.847, 0.001],
          [x, y, z],
        ],
        0.004,
        '#526b3c',
      );
      plants.leaf(g, x, y - 0.035, z, 3.64 + j, 0.5, 0.134, '#526c42');
      for (let n = 0; n < 7; n++)
        plants.leaf(g, x, y, z, n * 0.897, 0.457, n % 2 ? 0.065 : 0.052, j % 2 ? '#efb289' : '#fae6d8', 1.67);
      oval(g, x, y + 0.028, z, 0.018, 0.014, 0.019, '#d0a143');
    }
    for (const x of [-0.46, 0.46]) {
      ring(g, x, 0.064, 0, 0.191, 0.009, brass);
      for (let i = 0; i < 20; i++) {
        const a = (i * Math.PI) / 10;
        rod(
          g,
          [x + 0.191 * Math.sin(a), 0.072, 0.191 * Math.cos(a)],
          [x + 0.171 * Math.sin(a), 0.37, 0.171 * Math.cos(a)],
          0.007,
          darkWood,
        );
      }
    }
  }
  // 休闲区留声机，两只音箱和存放唱片的矮柜。
  function record(g) {
    const y = cabinet(g, 2.27, 0.497, 0.509, 4);
    for (const s of [-1, 1]) {
      block(g, 0.847 * s, y + 0.264, 0, 0.346, 0.527, 0.371, ink, 0.03);
      ring(g, 0.847 * s, y + 0.2, 0.19, 0.126, 0.019, brass, false);
      ring(g, 0.847 * s, y + 0.413, 0.19, 0.043, 0.011, brass, false);
    }
    block(g, 0, y + 0.043, 0, 0.727, 0.085, 0.424, '#4b4042', 0.019);
    // 柜台前沿的启奏钮。唱臂由机座自行抬落，手不碰唱针。
    tube(g, 0.235, y - 0.001, 0.246, 0.018, 0.006, brass);
    tube(g, -0.073, y + 0.099, 0, 0.191, 0.034, ink);
    const vinyl = mechanism(g, group(g, -0.073, y + 0.123, 0),
      rotationFromRest(t => Math.max(0, t - 0.24) * 3.49));
    tube(vinyl, 0, 0, 0, 0.054, 0.013, mauve);
    block(vinyl, 0.029, 0.008, 0, 0.026, 0.002, 0.017, cream);
    for (let j = 0; j < 4; j++) block(vinyl, 0.112 + j * 0.013, -0.004, 0, 0.01, 0.001, 0.023, '#747385');
    // 唱臂绕原铜座抬起和落针，回架时不拖着唱片一起倒转。
    const arm = mechanism(g, group(g, 0.262, y + 0.164, -0.155), (part, { t, weight }) => {
      const { yaw, lift } = tonearm(t, weight);
      part.rotation.set(-lift, yaw, 0, 'YXZ');
    });
    arm.rotation.y = tonearm(0, 0).yaw;
    rod(arm, [0, 0, 0], [-0.178, -0.021, 0.225], 0.009, brass);
    tube(g, 0.262, y + 0.13, -0.155, 0.045, 0.086, brass);
    block(arm, -0.178, -0.023, 0.225, 0.024, 0.027, 0.041, ink, 0.005).rotation.y = -0.514;
    for (let i = 0; i < 9; i++) ring(g, -0.073, y + 0.118, 0, 0.065 + i * 0.014, 0.0027, '#3c3944');
    tube(g, -0.073, y + 0.135, 0, 0.007, 0.019, brass);
    for (const s of [-1, 1]) {
      for (const [v, r] of [
        [0.2, 0.105],
        [0.413, 0.038],
      ]) {
        oval(g, s * 0.847, y + v, 0.187, r, r, 0.023, '#171922');
        oval(g, s * 0.847, y + v, 0.209, r * 0.456, r * 0.456, 0.017, '#414253');
      }
      for (const x of [-0.143, 0.143])
        for (const z of [0.041, 0.486]) oval(g, s * 0.847 + x, y + z, 0.187, 0.009, 0.008, 0.004, '#95948c');
    }
  }
  // 阳台木质休闲椅的靠背用独立木条拼接。
  function outdoor(g) {
    legs(g, 0.373, 0.393, 0.348);
    block(g, 0, 0.393, 0, 0.87, 0.154, 0.879, linen, 0.065);
    for (const s of [-1, 1]) {
      block(g, s * 0.419, 0.609, 0.003, 0.07, 0.075, 0.834, wood, 0.027);
      rod(g, [s * 0.418, 0.309, 0.31], [s * 0.418, 0.612, 0.312], 0.034, walnut);
    }
    for (let i = -4; i <= 4; i++)
      block(g, i * 0.095, 0.689, -0.366, 0.078, 0.716, 0.065, wood, 0.024).rotation.x = -0.205;
    block(g, 0, 0.696, -0.266, 0.758, 0.57, 0.186, '#bdc5ae', 0.084).rotation.x = -0.199;
    pillow(g, 0.104, 0.621, -0.063, 0.429, 0.286, '#f9dab6', -0.065);
  }
  // 阳台上的观星镜有三脚支架、调焦筒和斜置的寻星镜。
  function scope(g) {
    for (let i = 0; i < 3; i++) {
      const a = i * 2.094,
        x = 0.414 * Math.cos(a),
        z = 0.414 * Math.sin(a);
      rod(g, [x, 0.016, z], [0, .912, 0], 0.024, walnut, 0.046);
      rod(g, [x * 0.62, 0.417, z * 0.62], [0, 0.411, 0], 0.012, brass);
    }
    tube(g,0,.892,0,.103,.098,ink);
    // 升降杆跟着镜筒缩回底座，转轴不会顶穿镜身。
    const sleeve=group(g,0,.904,0);
    tube(sleeve,0,.095,0,.04,.19,brass);
    mechanism(g,sleeve,(part,{weight})=>{part.scale.y=1-.768*weight;});
    // 目镜随观测动作降低到眼睛附近，微调时镜筒和准星一起缓慢偏转。
    const mount = mechanism(g, group(g, 0, 1.202, 0, 0.43), (head, { t, weight }) => {
      head.position.y = 1.202 - 0.152 * weight;
      head.rotation.y = 0.43 + 0.038 * Math.sin(t * 0.699) * weight;
    });
    mount.rotation.x = -0.442;
    rod(mount, [0, 0, -0.419], [0, 0, 0.452], 0.11, cream, 0.142);
    rod(mount, [0, 0, 0.336], [0, 0, 0.487], 0.155, ink);
    rod(mount, [0, 0, 0.487], [0, 0, 0.497], 0.119, '#6398a3');
    for (const z of [-0.36, -0.09, 0.105, 0.325]) rod(mount, [0, 0, z], [0, 0, z + 0.027], 0.148, brass);
    rod(mount, [0, 0, -0.502], [0, 0, -0.391], 0.051, ink);
    rod(mount, [0, 0.154, -0.3], [0, 0.154, 0.04], 0.035, ink);
    for (const z of [-0.26, -0.029]) rod(mount, [0, 0.091, z], [0, 0.155, z], 0.012, brass);
    ring(mount, 0, 0, 0.498, 0.127, 0.009, brass, false);
    oval(mount, 0, 0, 0.498, 0.111, 0.111, 0.015, kit.surface('#498593', { roughness: 0.08, metalness: 0.42 }));
    oval(mount, -0.033, 0.039, 0.515, 0.036, 0.009, 0.002, '#b8ebea').rotation.z = 0.431;
    for (const x of [-0.096, 0.096]) rod(mount, [x, 0, -0.419], [x, 0, -0.434], 0.025, ink);
  }
  // 餐边柜上的咖啡机和杯子成组，移动后不留悬空摆件。
  function sideboard(g) {
    const y = cabinet(g, 2.61, 0.704, 0.584, 4);
    plant(g, -0.967, y, 0, 0.471, true);
    vase(g, 1.003, y, 0.01);
    vase(g, 0.788, y, -0.012, cream);
    block(g, -0.191, y + 0.298, -0.129, 0.775, 0.586, 0.259, green, 0.051);
    block(g, -0.191, y + 0.501, 0.024, 0.79, 0.204, 0.411, green, 0.047);
    block(g, -0.191, y + 0.032, 0.064, 0.772, 0.053, 0.412, ink, 0.014);
    for (const x of [-0.361, -0.021]) {
      rod(g, [x, y + 0.376, 0.144], [x, y + 0.394, 0.144], 0.067, brass);
      if (x === -0.021) teaService(kit, g, 'console');
      else {
        tube(g, x, y + 0.131, 0.155, 0.086, 0.137, cream, 0.071);
        ring(g, x + 0.086, y + 0.139, 0.155, 0.05, 0.012, cream, false);
      }
      ring(g, x, y + 0.506, 0.229, 0.048, 0.011, brass, false);
    }
    for (let i = 0; i < 5; i++) tube(g, 0.486, y + i * 0.036 + 0.023, 0.051, 0.131, 0.031, cream, 0.108);
  }
  // 卧室收纳柜包含双门、黄铜把手、开放层架和叠放的床品。
  function wardrobe(g) {
    block(g, 0, 1.097, -0.185, 1.57, 2.185, 0.219, walnut, 0.035);
    for (const x of [-0.742, 0.257, 0.743]) block(g, x, 1.055, 0, 0.068, 2.112, 0.61, wood, 0.021);
    // 靠内的一扇平移到侧边，露出叠放的换洗衣物。滑门不侵入过道。
    for (const y of [0.38, 0.82, 1.26, 1.7]) {
      block(g, -0.238, y, -0.013, 0.912, 0.034, 0.191, wood, 0.009);
      for (let i = 0; i < 3; i++)
        block(
          g,
          -0.437,
          y + 0.062 + i * 0.067,
          0.093,
          0.343,
          0.064,
          0.213,
          [cream, '#8aa5a8', '#bd8868'][i],
          0.023,
        );
    }
    for (const x of [-0.481, -0.011]) {
      const leaf = group(g, x, 0, x < -0.3 ? 0.053 : 0);
      block(leaf, 0, 1.073, 0.269, 0.459, 2.091, 0.028, wood, 0.009);
      for (let j = 0; j < 7; j++)
        block(leaf, -0.195 + 0.064 * j, 1.067, 0.293, 0.017, 2.019, 0.017, darkWood, 0.005);
      block(leaf, x < -0.3 ? 0.175 : 0.182, 1.026, 0.311, 0.025, 0.396, 0.019, brass, 0.008);
      if (x < -0.3)
        mechanism(g, leaf, (part, { weight, t }) => {
          part.position.x = x + weight * (0.416 + 0.029 * Math.sin(2.64 * t));
        });
    }
    for (let i = 0; i <= 5; i++) {
      const h = i * 0.409 + 0.052;
      block(g, 0.507, h, 0.099, 0.454, 0.048, 0.416, wood, 0.013);
      if (i > 0) block(g, 0.51, h - 0.033, 0.245, 0.398, 0.019, 0.034, bulb);
      if (i === 3) plant(g, 0.48, h + 0.024, 0.108, 0.286);
      else if (i < 5)
        for (let k = 0; k < 2; k++)
          block(g, 0.514, h + 0.084 + k * 0.106, 0.094, 0.387, 0.099, 0.336, i % 2 ? mauve : linen, 0.043);
    }
    block(g, 0, 2.159, 0, 1.579, 0.088, 0.646, wood, 0.027);
  }
  // 每个品类独立生成模型，可通过稳定编号重建和恢复。
  const makers = {
    bed,
    // 客房使用亚麻色床品和深色床尾毯。
    guestBed(g) {
      bed(g, true);
    },
    // 客房侧柜放置书籍和一枝花。
    nightBooks(g) {
      const y = cabinet(g, 0.625, 0.432, 0.592, 1);
      block(g, 0.057, y + 0.036, 0.02, 0.379, 0.072, 0.211, green, 0.01);
      plant(g, -0.156, y, -0.107, 0.297, true);
    },
    // 带穗针织脚凳。
    pouf(g) {
      tube(g, 0, 0.193, 0, 0.339, 0.332, wool, 0.321, 44);
      oval(g, 0, 0.366, 0, 0.344, 0.082, 0.344, wool);
      ring(g, 0, 0.33, 0, 0.334, 0.011, cream);
    },
    sofa,
    desk,
    table,
    shelf,
    record,
    chair,
    scope,
    wardrobe,
    // 床头柜上的灯跟随柜面高度。
    bedside(g) {
      lamp(g, 0, cabinet(g, 0.625, 0.432, 0.592, 1), 0, 0.403, 0.18);
    },
    // 长凳共用四足结构。
    bench(g) {
      legs(g, 0.663, 0.163, 0.338);
      block(g, 0, 0.397, 0, 1.518, 0.185, 0.461, '#cf976b', 0.083);
    },
    // 办公椅单独增加滚轮和靠背。
    officeSeat(g) {
      const rolling = mechanism(g, group(g), (part, _timing, p) => {
        part.position.z = office.roll * workspace(p?.phase ?? 0).seated;
      });
      chair(rolling, true);
      // 座垫前的脚托随椅子共同滚动，矮个角色也有落脚处。
      for (const x of [-0.158, 0.158]) rod(rolling, [x, 0.423, 0.19], [x, 0.366, 0.352], 0.014, ink);
      block(rolling, 0, 0.374, 0.363, 0.396, 0.038, 0.192, '#4f4a5a', 0.014);
      for (let i = -1; i <= 1; i++) block(rolling, 0, 0.394, 0.363 + i * 0.038, 0.348, 0.004, 0.009, '#776d7a');
    },
    console: sideboard,
    // 整张铺设保留完整纹样。
    rug(g) {
      block(g, 0, 0.016, 0, 4.48, 0.027, 2.925, rug);
    },
    tea: coffee,
    // 软凳采用黄铜脚圈。
    stool(g) {
      tube(g, 0, 0.201, 0, 0.357, 0.326, green, 0.34, 52);
      tube(g, 0, 0.068, 0, 0.348, 0.037, brass, 0.348, 52);
      pottery(
        kit,
        g,
        0,
        0,
        0,
        [
          [0.049, 0.359],
          [0.351, 0.357],
          [0.369, 0.386],
          [0.366, 0.418],
          [0.352, 0.46],
          [0.328, 0.472],
          [0.201, 0.489],
          [0.01, 0.49],
          [0, 0.484],
        ],
        fabric('#79968a'),
        52,
      );
      ring(g, 0, 0.386, 0, 0.369, 0.007, cream);
      for (let j = 0; j < 22; j++) {
        const a = (j * Math.PI) / 11;
        rod(
          g,
          [0.342 * Math.cos(a), 0.092, 0.342 * Math.sin(a)],
          [0.358 * Math.cos(a), 0.362, 0.358 * Math.sin(a)],
          0.007,
          '#487465',
        );
      }
    },
    // 单人沙发沿用相同的软包结构。
    loungeSeat(g) {
      sofa(g, true);
    },
    // 落地灯保留灯杆和独立底盘。
    lamp(g) {
      lamp(g, 0, 0, 0, 1.621, 0.237);
    },
    // 大盆绿植采用统一比例。
    plant(g) {
      plant(g, 0, 0, 0, 1.086);
    },
    // 阳台花盆带有独立花朵。
    blossom(g) {
      plant(g, 0, 0, 0, 1.027, true);
    },
    deckChair: outdoor,
    // 露台花束固定在圆桌上。
    deckTable(g) {
      tube(g, 0, 0.224, 0, 0.105, 0.45, walnut, 0.174);
      tube(g, 0, 0.471, 0, 0.333, 0.057, wood);
      plant(g, -0.068, 0.504, -0.027, 0.243, true);
      teaService(kit, g, 'deckTable');
    },
  };
  const decor = { makers, plant, books, picture, hanging, vase, lamp, cabinet, sofa, legs, plants };
  Object.assign(makers, leisure(kit, decor), studio(kit, decor), outdoors(kit, decor));
  return decor;
}
