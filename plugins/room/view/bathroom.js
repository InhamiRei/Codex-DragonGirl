import * as T from './vendor/three.module.min.js';

import { REAR } from './layout.js';

// 卫浴设施与洗衣区使用固定水路，升级时保留原来的物件组合。
export function bathroom(kit, decor, { solidWall: wall, fixed, partition }) {
  const {
    wood,
    walnut,
    brass,
    bulb,
    glass,
    ink,
    cream,
    mesh,
    group,
    block,
    tube,
    oval,
    rod,
    ring,
    shade,
    marble,
  } = kit;
  const { plant } = decor;
  const half = Math.PI / 2;
  // 卫生间设置悬浮洗手台、坐便器和淋浴隔断，不额外占用生活区。
  const bath = wall('bath-back', -0.06, REAR, 3.115, 0, 'back', '#b6c6c6');
  for (let i = 0; i < 10; i++) block(bath, 0, i * 0.29 + 0.14, 0.066, 3.093, 0.006, 0.007, '#8b9b9f');
  for (let i = 1; i < 8; i++) block(bath, i * 0.39 - 1.56, 1.44, 0.067, 0.008, 2.88, 0.007, '#91a5a4');
  ring(bath, -0.831, 1.817, 0.118, 0.48, 0.026, bulb, false);
  // 镜面采用与健身房相同的实景反射通道。
  mesh(bath, new T.CircleGeometry(0.454, 56), kit.mirror, -0.831, 1.817, 0.111);
  const wet = group(fixed, -0.06, 0.012, REAR);
  block(wet, -0.854, 0.521, 0.412, 1.167, 0.519, 0.663, wood, 0.043);
  block(wet, -0.854, 0.812, 0.412, 1.204, 0.081, 0.69, cream, 0.028);
  oval(wet, -0.854, 0.9, 0.442, 0.415, 0.115, 0.257, '#f8f8f2');
  oval(wet, -0.854, 0.989, 0.442, 0.333, 0.038, 0.18, '#bebeb3');
  rod(wet, [-0.854, 0.834, 0.144], [-0.854, 1.146, 0.144], 0.021, brass);
  rod(wet, [-0.854, 1.146, 0.144], [-0.854, 1.146, 0.33], 0.021, brass);
  plant(wet, -1.285, 0.864, 0.254, 0.209);
  block(wet, 0.452, 0.042, 0.798, 1.816, 0.081, 1.446, '#dadeda', 0.016);
  // 侧面观察办公室或主卧时剖开前景玻璃、框架与花洒，避免透过两层卫浴隔断看人物。
  const shower=partition(-.06,.012,REAR,(camera,target)=>{
    if(target.z>-1.15||camera.x===target.x)return false;
    const t=(.69-target.x)/(camera.x-target.x);
    if(t<0||t>1|| (target.x<1.54&&target.x>-1.63))return false;
    const z=target.z+(camera.z-target.z)*t;
    return z<REAR+2.31&&z>REAR-.81&&target.y+(camera.y-target.y)*t<3.36;
  });
  block(shower, -0.155, 1.117, 0.813, 0.022, 2.211, 1.39, glass);
  block(shower, 1.057, 1.094, 1.553, 0.799, 2.151, 0.018, glass);
  for (const x of [0.675, 1.44]) tube(shower, x, 1.103, 1.55, 0.017, 2.199, ink);
  block(shower, 1.057, 2.181, 1.553, 0.833, 0.04, 0.067, ink);
  rod(shower, [1.016, 0.667, 0.165], [1.016, 2.271, 0.165], 0.021, brass);
  rod(shower, [1.016, 2.271, 0.165], [1.016, 2.271, 0.761], 0.02, brass);
  tube(shower, 1.016, 2.243, 0.761, 0.21, 0.046, brass);
  const wc = group(wet, -1.073, 0, 2.876, half);
  block(wc, 0, 0.464, -0.242, 0.475, 0.831, 0.214, '#f4f4ed', 0.047);
  block(wc, 0, 0.352, -0.118, 0.302, 0.229, 0.234, cream, 0.052);
  tube(wc, 0, 0.892, -0.224, 0.038, 0.018, brass);
  tube(wc, 0, 0.193, 0.096, 0.212, 0.359, cream, 0.166);
  oval(wc, 0, 0.391, 0.081, 0.263, 0.144, 0.33, '#fefaf3');
  oval(wc, 0, 0.484, 0.124, 0.218, 0.074, 0.253, '#ccd7d5');
  ring(wc, 0, 0.514, 0.113, 0.215, 0.038, '#fffef7').scale.y = 1.22;
  block(wet, 0.313, 0.028, 2.764, 1.096, 0.031, 0.722, '#728e8c', 0.015);
  shade(wet, -1.055, 0.017, 2.876, 0.99, 0.95);
  // 湿区细节，悬空柜下方收光，拾取视线不会穿过镜子。
  block(wet, -0.854, 0.255, 0.491, 1.08, 0.022, 0.05, bulb);
  block(wet, -0.854, 0.543, 0.751, 1.134, 0.023, 0.017, brass);
  for (const x of [-1.1, -0.61]) block(wet, x, 0.642, 0.756, 0.19, 0.017, 0.02, brass);
  for (let i = 0; i < 3; i++) {
    const x = 0.113 + i * 0.182;
    block(wet, x, 0.842, 0.227, 0.118, 0.327, 0.101, [cream, '#417973', walnut][i], 0.021);
    tube(wet, x, 1.046, 0.227, 0.025, 0.086, brass);
    block(wet, x + 0.022, 1.086, 0.227, 0.081, 0.018, 0.027, ink, 0.007);
  }
  block(wet, 0.323, 0.658, 0.215, 0.708, 0.062, 0.245, wood, 0.018);
  for (const y of [1.106, 1.324]) {
    rod(shower, [0.877, y, 0.054], [0.877, y, 0.19], 0.052, brass);
    rod(shower, [0.877, y, 0.186], [1.089, y, 0.186], 0.023, brass);
  }
  // 窄体洗衣机带内凹的玻璃舱门，顶面放置叠好的毛巾。
  const wash = group(wet, 1.002, 0, 3.27, -half);
  block(wash, 0, 0.469, 0, 0.858, 0.936, 0.764, '#eeeae5', 0.048);
  block(wash, 0, 0.82, 0.385, 0.793, 0.173, 0.038, '#ddd9cd', 0.016);
  block(wash, 0.183, 0.819, 0.405, 0.294, 0.074, 0.014, ink, 0.006);
  rod(wash, [-0.081, 0.825, 0.395], [-0.081, 0.825, 0.441], 0.056, brass);
  rod(wash, [0, 0.434, 0.346], [0, 0.434, 0.403], 0.292, '#41454d');
  rod(wash, [0, 0.434, 0.404], [0, 0.434, 0.428], 0.211, '#5c7c8a');
  ring(wash, 0, 0.434, 0.428, 0.247, 0.023, '#c3c6c1', false);
  for (let i = 0; i < 3; i++) {
    block(wash, 0.086, 0.993 + 0.096 * i, 0, 0.519, 0.09, 0.398, i === 1 ? '#739493' : cream, 0.041);
    block(wash, 0.086, 0.99 + 0.096 * i, 0.19, 0.311, 0.022, 0.031, '#d9af7b');
  }
  // 壁挂毛巾、置物台与收纳篮在房间剖面上保留完整侧影。
  const rail = group(fixed, -1.467, 0.076, -3.68, half);
  rod(rail, [-0.458, 0.872, 0], [0.458, 0.872, 0], 0.021, brass);
  for (const s of [-1, 1]) {
    rod(rail, [s * 0.408, 0.872, 0], [s * 0.408, 0.872, -0.116], 0.015, brass);
    block(rail, s * 0.204, 0.608, 0.032, 0.347, 0.553, 0.085, s === 1 ? '#83a69c' : cream, 0.036);
    block(rail, s * 0.204, 0.391, 0.076, 0.344, 0.022, 0.009, '#ceb491');
  }

  // 石材置物台、喷头出水孔、挂钩与卷纸。
  for (const side of [-1, 1]) {
    const lampX = -0.823 + side * 0.592;
    block(bath, lampX, 1.809, 0.097, 0.059, 0.726, 0.044, brass, 0.014);
    block(bath, lampX, 1.809, 0.129, 0.031, 0.659, 0.029, bulb, 0.013);
  }
  block(wet, 0.443, 0.091, 0.299, 1.744, 0.038, 0.333, marble, 0.012);
  block(wet, 0.772, 0.086, 1.247, 0.644, 0.014, 0.073, ink, 0.005);
  for (let j = 0; j < 7; j++) block(wet, 0.522 + j * 0.084, 0.096, 1.247, 0.019, 0.009, 0.071, brass);
  for (let j = 0; j < 16; j++)
    tube(
      shower,
      1.016 + 0.159 * Math.cos(j * 0.393),
      2.214,
      0.761 + 0.159 * Math.sin(j * 0.393),
      0.009,
      0.014,
      ink,
      0.009,
      6,
    );
  rod(wet, [-1.423, 0.75, 3.349], [-1.423, 0.75, 3.665], 0.014, brass);
  rod(wet, [-1.423, 0.75, 3.398], [-1.423, 0.75, 3.579], 0.083, cream);
  block(wet, -1.349, 0.701, 3.49, 0.016, 0.153, 0.169, cream);
  for (const x of [-1.31, -0.38]) {
    tube(wet, x, 0.95, 0.591, 0.045, 0.195, '#dfd0b6');
    tube(wet, x, 1.061, 0.591, 0.021, 0.047, brass);
  }
}
