import * as T from './vendor/three.module.min.js';
import { random } from './materials.js';
import { pottery } from './craft.js';
import { mechanism } from './life/mechanisms.js';
import { controls } from './life/contact.js';
import { fruitPose } from './life/object-actions.js';

// 为不同植物建立共享的拱形叶片，叶脉、弯曲和叶尖不会随观察方向消失。
export function botanics(kit) {
  const { group, rod, mesh, tube, ring, oval, surface, brass } = kit;
  const geometry = new T.BufferGeometry();
  const vertices = [],
    faces = [];
  for (let row = 0; row <= 5; row++) {
    const v = row / 5,
      span = Math.pow(Math.sin(Math.PI * v), 0.75);
    const center = 0.31 * Math.sin(v * Math.PI * 0.78) - 0.087 * v;
    for (const side of [-1, 0, 1]) vertices.push(side * 0.26 * span, center - (side === 0 ? 0 : 0.08 * span), v);
    if (row < 5)
      for (let j = 0; j < 2; j++) {
        const k = row * 3 + j;
        faces.push(k, k + 3, k + 1, k + 1, k + 3, k + 4);
      }
  }
  geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(faces);
  geometry.computeVertexNormals();
  const hues = new Map();
  // 叶片顶端向外展开，深浅在同一株植物中变化。
  function leaf(g, x, y, z, angle, pitch, len, color, slender = 1) {
    if (!hues.has(color)) hues.set(color, surface(color, { side: T.DoubleSide, roughness: 0.78 }));
    const m = mesh(g, geometry, hues.get(color), x, y, z);
    m.scale.set(len * slender, len, len);
    m.rotation.order = 'YXZ';
    m.rotation.y = angle;
    m.rotation.x = -pitch;
    return m;
  }
  const greens = ['#255446', '#487953', '#7f9b53', '#4d845d', '#7e9455', '#a2ae70'];
  // 瓷盆底圈、口沿和土壤，尺寸由种植类型统一缩放。
  function pot(g, large = false) {
    const scale = large ? 1.51 : 1;
    const frame = group(g);
    frame.scale.setScalar(scale);
    pottery(
      kit,
      frame,
      0,
      0,
      0,
      [
        [0, 0.013],
        [0.141, 0.013],
        [0.167, 0.033],
        [0.194, 0.149],
        [0.215, 0.37],
        [0.226, 0.382],
        [0.226, 0.417],
        [0.215, 0.426],
        [0.199, 0.422],
        [0.199, 0.388],
      ],
      large ? '#817264' : '#ede2ca',
    );
    ring(frame, 0, 0.393, 0, 0.228, 0.006, brass);
    tube(frame, 0, 0.405, 0, 0.205, 0.012, '#503c31');
    if (large)
      for (let i = 0; i < 32; i++) {
        const a = (i * Math.PI) / 16;
        rod(
          frame,
          [0.167 * Math.sin(a), 0.048, 0.167 * Math.cos(a)],
          [0.219 * Math.sin(a), 0.369, 0.219 * Math.cos(a)],
          0.005,
          '#bfa688',
        );
      }
    kit.shade(frame, 0, 0.006, 0, 0.673, 0.673);
  }
  // 小花由多层弯曲花瓣、花心和花托组成，共用一种基础花瓣几何。
  function flower(g, x, y, z, size, color, seed) {
    const pivot = group(g, x, y, z, seed);
    pivot.rotation.x = Math.sin(seed) * 0.68;
    pivot.rotation.z = Math.cos(seed) * 0.43;
    for (let i = 0; i < 9; i++) {
      const a = i * 2.399,
        r = size * (i < 5 ? 1 : 0.61);
      const p = leaf(pivot, 0, 0, 0, a, i < 5 ? 0.16 : 0.672, r, color, 1.65);
      p.castShadow = false;
    }
    oval(pivot, 0, size * 0.29, 0, size * 0.285, size * 0.208, size * 0.285, '#f2c363').castShadow = false;
  }
  // 小盆栽与主景观叶植物采用高低不齐的茎，叶片向不同角度弯曲。
  function plant(g, x, y, z, size = 1, bloom = false, tone = 'pink') {
    const p = group(g, x, y, z);
    p.scale.setScalar(size);
    pot(p);
    const rng = random(8130 + Math.floor((x + z + size) * 620));
    const tones = tone === 'lavender' ? ['#b79bd5', '#e0cdf4', '#eee9fd'] : ['#f4ada1', '#f48777', '#ffddc9'];
    for (let i = 0; i < (bloom ? 15 : 24); i++) {
      const angle = i * 2.398 + rng() * 0.31;
      const k = 0.057 + rng() * 0.25,
        x1 = Math.sin(angle) * k,
        z1 = Math.cos(angle) * k;
      const h = bloom ? 0.63 + 0.495 * rng() : 0.51 + 0.79 * rng();
      rod(p, [x1 * 0.24, 0.404, z1 * 0.23], [x1, h, z1], bloom ? 0.009 : 0.013, '#526245', 0.006);
      const blade = leaf(
        p,
        x1,
        h,
        z1,
        angle,
        bloom ? 0.07 : 0.11 + 1.1 * rng(),
        (bloom ? 0.189 : 0.24) + rng() * 0.154,
        greens[i % greens.length],
        1.08,
      );
      if (!bloom) {
        const l = blade.scale.z;
        const twig = group(p, x1, h, z1, angle);
        twig.rotation.x = blade.rotation.x;
        rod(twig, [0, 0.012, 0], [0, 0.215 * l, 0.497 * l], 0.004, '#9da764', 0.002);
        rod(twig, [0, 0.215 * l, 0.497 * l], [0, 0.14 * l, 0.86 * l], 0.003, '#b2b969', 0.001);
      } else {
        flower(p, x1, h + 0.065, z1, 0.083 + rng() * 0.041, tones[i % 3], angle);
        leaf(p, x1 * 0.7, h * 0.78, z1 * 0.7, angle + 1, 0.31, 0.222, greens[i % 6]);
      }
    }
  }
  // 蕨叶由细小对生羽片组成，外层叶片自然垂落。
  function fern(g) {
    pot(g);
    const rng = random(1526);
    for (let i = 0; i < 15; i++) {
      const a = i * 2.37,
        len = 0.23 + rng() * 0.253;
      const frond = group(g, 0, 0.395, 0, a);
      for (let j = 1; j <= 9; j++) {
        const q = j / 9,
          tip = frondPoint(q, len, i);
        rod(frond, frondPoint(q - 1 / 9, len, i), tip, 0.006, '#62834a');
        for (const s of [-1, 1])
          leaf(frond, ...tip, s * 1.03, 0.32, 0.091 + 0.078 * Math.sin(q * Math.PI), greens[(i + j) % 6], 0.66);
      }
    }
  }
  // 叶轴使用同一条曲线，防止羽片与茎脱节。
  function frondPoint(q, len, index) {
    return [0, (0.25 + 0.22 * Math.cos(index)) * q + 0.194 * Math.sin(q * Math.PI), q * len];
  }
  // 空中花园的乔木具有分叉枝干，叶丛保留轮廓间隙，远看也有层次。
  function tree(g, maple = false) {
    const rng = random(maple ? 64 : 73);
    const p = group(g);
    if (maple) p.scale.setScalar(1.21);
    pot(p, true);
    const bark = maple ? '#654035' : '#695340';
    rod(p, [0, 0.53, 0], [-0.074, 1.019, 0.007], 0.076, bark, 0.054);
    rod(p, [-0.074, 1.019, 0.007], [0.032, 1.461, 0.06], 0.055, bark, 0.028);
    const tones = maple ? ['#b84c32', '#d36532', '#ad3c30', '#f09b50', '#d67b49', '#943238'] : greens;
    for (let i = 0; i < 14; i++) {
      const a = 2.394 * i,
        r = 0.11 + rng() * (maple ? 0.596 : 0.378);
      const x = Math.sin(a) * r,
        z = Math.cos(a) * r,
        y = 1.43 + rng() * 0.583 - 0.53 * r;
      const joint = [x * 0.64, y - 0.194, z * 0.71];
      rod(p, [-0.074, 1.019, 0.007], joint, 0.027, bark, 0.015);
      rod(p, joint, [x, y, z], 0.017, bark, 0.008);
      for (let k = 0; k < 7; k++) {
        const b = k * 2.398,
          r2 = 0.039 + rng() * (maple ? 0.209 : 0.157);
        const tip = [x + r2 * Math.sin(b), y + (rng() - 0.396) * 0.234, z + r2 * Math.cos(b)];
        rod(p, [x, y, z], tip, 0.008, bark, 0.004);
        for (let n = 0; n < 4; n++) {
          const leafAngle = b + n * 1.725;
          leaf(
            p,
            ...tip,
            leafAngle,
            rng() - 0.39,
            0.129 + rng() * 0.129,
            tones[(k + n + i) % 6],
            maple ? 1.43 : 0.931,
          );
        }
        if (!maple && i >= 4 && k === 2) oval(p, tip[0], tip[1] - 0.056, tip[2], 0.051, 0.076, 0.056, '#e7ad26');
      }
    }
    if (!maple) lowFruit(g, p, bark);
  }
  // 原有十四枚果子中的四枚移至低枝。取最靠近角色的一枚，树上与手里没有两份网格。
  function lowFruit(owner, parent, bark) {
    const quarter = Math.PI / 2, rest = fruitPose(0, 0);
    const { distance: depth, x: stance } = controls.citrus;
    const bunch = mechanism(owner, group(parent), (part, { t, weight }, actor) => {
      const side = actor ? (Math.round((actor.yaw - owner.rotation.y) / quarter) + 6) % 4 : -1;
      const q = weight ? fruitPose(t, weight) : rest;
      part.children.forEach((branch, i) => {
        const pose = i === side ? q : rest;
        const fruit = branch.children[0];
        fruit.position.set(stance - pose.x, pose.y, depth - pose.z);
        fruit.rotation.set(-pose.turn * 0.31, pose.turn, pose.turn * 0.45);
      });
    }, false);
    for (let i = 0; i < 4; i++) {
      const a = i * quarter, branch = group(parent, 0, 0, 0, a);
      const x = stance - rest.x, z = depth - rest.z;
      rod(branch, [0, 0.95, 0], [x, 0.847, z - 0.104], 0.015, bark, 0.008);
      rod(branch, [x, 0.847, z - 0.104], [x, rest.y + 0.064, z], 0.009, bark, 0.004);
      leaf(branch, x, rest.y + 0.076, z, 1.8, 0.34, 0.121, greens[i]);
      const holder = group(bunch, 0, 0, 0, a);
      oval(holder, x, rest.y, z, 0.051, 0.076, 0.056, '#e7ad26');
    }
  }
  // 垂挂绿萝可以沿着书架和窗框下垂。
  function hanging(g, x, y, z, seed = 52) {
    const rng = random(seed);
    const p = group(g, x, y, z);
    for (let i = 0; i < 6; i++) {
      const len = 4 + Math.floor(rng() * 9);
      for (let j = 0; j < len; j++) {
        const k = (i - 2.5) * 0.073 + 0.025 * Math.sin(j * 0.89 + i),
          v = -j * 0.061;
        leaf(
          p,
          k,
          v,
          0.077 + Math.cos(i) * 0.042,
          (j % 2 ? 1 : -1) * 0.814,
          -0.835,
          0.087 + rng() * 0.077,
          greens[(i + j) % 6],
          1.28,
        );
        rod(p, [k, v, 0.088], [k, v - 0.064, 0.09], 0.003, '#5a773f');
      }
    }
  }
  return { plant, fern, hanging, leaf, tree };
}
