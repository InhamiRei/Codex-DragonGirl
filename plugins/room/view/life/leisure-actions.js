import { smooth } from './movement.js';
import { beat } from './action-timing.js';
import { RISE } from '../layout.js';

// 只让挂件改变仰俯基线，左右扫视、凑近和看表的节拍仍由原动作控制。
function gaze(rig, site, fallback) {
  if (!site.mount) return fallback;
  const eyes = rig.root.localToWorld(rig.sight());
  const { x, y, z, level } = site.center;
  const pitch = Math.atan2(eyes.y - (level - 1) * RISE - y, Math.hypot(eyes.x - x, eyes.z - z));
  return Math.max(-0.29, Math.min(0.34, 0.66 * pitch));
}

// 先摊开手，叶子停稳后才把手放低。道具和姿态按同一段进度取样。
export function mapleMotion(t) {
  const u = t % 11.7;
  return {
    palm: beat(u, 0.18, 0.97, 2.77, 3.56),
    lower: smooth((u - 1.12) / 0.96),
    approach: 1 - smooth(u / 1.09),
    depart: smooth((u - 2.66) / 1.11),
    visible: beat(u, 0, 0.24, 3.18, 3.78),
  };
}

// 只处理住宅物件的上身动作。软垫、滚轮与吊椅的位移已经在 sitting 中完成。
export function leisureGesture(rig, site, t, w) {
  const look = (pitch, yaw = 0, tilt = 0) => rig.bend('Head', pitch * w, yaw * w, tilt * w);
  const lean = (pitch, yaw = 0, tilt = 0) => rig.bend('Spine', pitch * w, yaw * w, tilt * w);
  let chest;
  function reach(sign, x, y, z, weight = 1) {
    if (!weight || !w) return;
    chest ??= rig.joint('Chest');
    rig.hand(sign, x, chest.y + y, chest.z + z, w * weight);
  }
  const u = t % 13.5;
  switch (site.action) {
    case 'relax': {
      // 松肩靠下，单侧舒展后把手重新放回腿上，骨盆留在原坐垫。
      const settle = smooth(t / 0.83), ease = beat(u, 1.57, 2.52, 3.04, 4.31);
      const shift = beat(u, 6.12, 7.07, 8.1, 9.35);
      const side = site.kind === 'outdoorSofa' ? 1 : -1;
      lean(-0.14 * settle + 0.101 * ease, side * (0.125 * ease - 0.18 * shift), side * (0.14 * ease - 0.087 * shift));
      rig.bend('ArmL', 0.15 * settle * w);
      rig.bend('ArmR', 0.15 * settle * w);
      reach(side, side * 0.248, 0.112, 0.066, ease);
      reach(-side, -side * 0.194, -0.125, 0.07, ease + shift);
      look(-0.061 - 0.137 * ease, side * (0.207 * shift - 0.172 * ease), -side * 0.091 * settle);
      rig.rest((0.65 * beat(u, 0.24, 0.71, 1.06, 1.55) + 0.44 * ease) * w);
      break;
    }
    case 'sit':
    case 'waitSeat': {
      const peer = beat(u, 0.24, 1.13, 1.89, 2.72) - beat(u, 2.81, 3.57, 4.08, 5.28);
      if (site.kind === 'bench' || site.action === 'waitSeat') {
        const wait = site.action === 'waitSeat';
        const brace = 1 - 0.66 * beat(u, 2.37, 3.27, 4.23, 5.34);
        // 手撑在髋侧稍后方，向后靠的同时收下巴。肩膀随躯干降低，不拉长手臂。
        lean(-0.84 * brace, 0.017 * peer);
        rig.bend('Neck', 0.421 * brace * w);
        for (const sign of [-1, 1]) rig.touch(sign, sign * 0.121, site.height, -0.074, w * brace);
        look(0.311 * brace, (wait ? -0.42 : 0.286) * peer, 0.044 * peer);
      } else if (site.kind === 'pouf') {
        // 软墩上收拢双手，向前俯身歇一会儿，再抬头。
        const fold = beat(u, 0.14, 1.07, 2.82, 3.93);
        lean(0.254 * fold, 0.087 * peer);
        for (const sign of [-1, 1]) reach(sign, sign * (0.121 - 0.069 * fold), -0.144, 0.096);
        look(0.089 * fold, 0.16 * peer, 0.097 * fold);
      } else if (site.kind === 'stool') {
        // 圆凳上单手撑住一侧，转身张望，另一手轻搭膝上。
        lean(0.09, 0.294 * peer, 0.101 * peer);
        rig.touch(1, 0.149, site.height, 0.037, w);
        reach(-1, -0.084, -0.144, 0.119);
        look(-0.095, 0.283 * peer, -0.071 * peer);
      } else {
        lean(0.036, 0.134 * peer);
        if (site.kind === 'chair' || site.kind === 'barSeat') {
          // 没有配桌时才悠闲晃脚。只摆小腿，不拉长腿去够地板。
          const kick = Math.sin(4.62 * t) * (beat(u, 0, 0.58, 2.76, 3.96) + 0.62 * beat(u, 6, 6.51, 7.72, 8.83));
          for (const sign of [-1, 1]) {
            rig.bend(sign === 1 ? 'ShinL' : 'ShinR', sign * 0.25 * kick * w);
            reach(sign, sign * 0.116, -0.147, 0.126);
          }
        }
        look(-0.061 + 0.042 * Math.sin(1.51 * t), 0.294 * peer, 0.069 * peer);
      }
      break;
    }
    case 'sunbathe': {
      const shade = beat(u, 0.07, 0.84, 2.41, 3.47);
      lean(-0.118, 0.133 * shade);
      reach(-1, -0.213, 0.155, 0.121, shade);
      rig.bend('HandR', -0.64 * w * shade);
      look(-0.148 - 0.097 * shade, 0.247 * shade - 0.083 * Math.sin(t * 0.93), 0.116 * shade);
      rig.rest((0.36 * shade + 0.76 * beat(u, 3.21, 3.91, 5.17, 5.9)) * w);
      break;
    }
    case 'sway': {
      const settle = beat(u, 0.44, 1.07, 2.37, 3.94);
      look(-0.101 * settle, 0.217 * Math.sin(t * 0.92), 0.085 * settle);
      rig.rest(0.55 * w * settle);
      break;
    }
    case 'read':
    case 'readSeat': {
      // 书脊由两手中点驱动。手不离书，右指掠过页边，视线换行后停一下。
      const page = t % 8.17;
      const turn = beat(page, 1.57, 2.08, 2.2, 2.78);
      const pause = beat(page, 3.1, 3.73, 4.02, 4.88);
      const seated = site.action === 'readSeat';
      const height = (seated ? -0.043 : -0.063) + 0.044 * turn - 0.035 * pause;
      lean((seated ? -0.071 : 0.041) + 0.083 * turn);
      reach(1, 0.121, height, 0.152);
      reach(-1, -0.121 + 0.052 * turn, height + 0.029 * turn, 0.152);
      look(0.228 - 0.218 * pause + 0.078 * turn, Math.sin(t * 2.47) * 0.109, (seated ? 0.087 : -0.051) * pause);
      break;
    }
    case 'mix':
    case 'barDrink': {
      const mix = site.action === 'mix';
      const lift = beat(t % 7.4, 0.16, 0.92, 2.67, 3.63);
      const shake = mix ? Math.sin(t * 9.2) * lift : 0;
      const x = (mix ? 0.088 : -0.02) * lift + 0.034 * shake;
      lean(0.081 - 0.114 * lift, 0.12 * lift);
      for (const sign of [-1, 1]) reach(sign, x + sign * 0.071, -0.079 + 0.153 * lift + 0.054 * shake, 0.147);
      look(0.155 - (mix ? 0.081 : 0.243) * lift, 0.145 * lift, 0.078 * shake);
      break;
    }
    case 'yoga':
    case 'stretch': {
      const yoga = site.action === 'yoga', phase = t % (yoga ? 11.4 : 8.4);
      const up = beat(phase, 0, 1.03, 4.76, 5.92);
      const side = beat(phase, 0.73, 1.72, 2.03, 2.71) - beat(phase, 2.81, 3.68, 4.09, 4.95);
      lean(0.067 - 0.116 * up, 0, side * (yoga ? 0.35 : 0.17));
      for (const sign of [-1, 1])
        reach(sign, sign * (0.191 + (yoga ? 0 : 0.088 * up)), -0.1 + 0.246 * up + sign * side * 0.089, 0.065);
      look(-0.109 * up, 0, -0.151 * side);
      break;
    }
    case 'dance': {
      const beatTime = t * 3.47;
      const accent = beat(t % 6.5, 0, 0.41, 2.14, 3.17);
      const wave = Math.sin(beatTime) * (0.37 + 0.63 * accent);
      lean(0.051, 0.223 * wave, 0.112 * Math.cos(beatTime));
      for (const sign of [-1, 1]) reach(sign, sign * (0.224 + 0.042 * accent), -0.037 + sign * 0.154 * wave, 0.079);
      look(-0.064, 0.218 * wave, -0.116 * Math.cos(beatTime));
      break;
    }
    default:
      return observe(rig, site, t, w, look, lean, reach);
  }
  return true;
}

function observe(rig, site, t, w, look, lean, reach) {
  const u = t % 11.7;
  switch (site.action) {
    case 'mirror': {
      if (site.id === 'gymMirror') {
        const open = beat(u, 0.07, 0.86, 2.08, 3.11);
        const inspect = beat(u, 1.04, 1.79, 2.51, 3.61);
        lean(-0.139 * open, 0.257 * inspect);
        for (const sign of [-1, 1]) {
          reach(sign, sign * 0.145, -0.114, 0.044, open);
          rig.bend(sign === 1 ? 'ElbowL' : 'ElbowR', 0, 0, sign * open * w * 0.088);
        }
        look(0.108 * open, -0.23 * inspect, 0.049 * inspect);
        break;
      }
      const left = beat(u, 0, 0.76, 1.39, 1.96);
      const right = beat(u, 1.82, 2.54, 3.06, 3.89);
      const tidy = beat(u, 0.43, 0.99, 1.53, 2.22);
      lean(0.082 + 0.056 * tidy, 0.102 * (left - right));
      reach(1, 0.223, 0.104 + 0.043 * Math.cos(u * 5.45), 0.067, tidy);
      look(0.046 - 0.119 * right, 0.267 * (right - left), 0.228 * (left - right));
      break;
    }
    case 'art': {
      const near = beat(u, 1.1, 2.24, 2.77, 3.8);
      const scan = beat(u, 0, 0.63, 0.95, 1.72) - beat(u, 1.81, 2.59, 3.01, 3.93);
      lean(-0.054 + 0.244 * near, 0.11 * scan);
      reach(-1, -0.134, 0.068, 0.129, near);
      look(gaze(rig, site, -0.17) - 0.133 * near, 0.25 * scan, 0.143 * near);
      break;
    }
    case 'watch': {
      const check = beat(u, 0, 0.47, 1.39, 1.94);
      const startle = beat(u, 1.42, 1.68, 1.87, 2.61);
      lean(-0.151 * check, -0.198 * startle);
      for (const sign of [-1, 1]) reach(sign, sign * 0.144, 0.041, 0.106, startle);
      const pitch = gaze(rig, site, -0.085);
      const dip = !site.mount ? 0.267 : pitch > 0 ? 0.035 : 0.17;
      look(pitch - dip * check + 0.147 * startle, 0.182 * startle);
      break;
    }
    case 'smell': {
      const close = beat(u, 0.12, 0.98, 1.81, 2.98);
      const enjoy = beat(u, 1.7, 2.54, 2.84, 3.76);
      lean(0.318 * close - 0.085 * enjoy);
      for (const sign of [-1, 1]) reach(sign, sign * 0.112, -0.012, 0.19, close);
      look(0.078 * close - 0.214 * enjoy, 0.087 * close, 0.098 * enjoy);
      rig.rest(w * beat(u, 0.94, 1.4, 1.85, 2.68));
      break;
    }
    case 'leaves': {
      const { palm, lower, depart, visible } = mapleMotion(t);
      lean(0.12 * palm, -0.129 * palm);
      reach(-1, -0.172 + 0.073 * lower, 0.119 - 0.161 * lower, 0.158, palm);
      rig.bend('HandR', -0.63 * palm * w);
      look(-0.142 + 0.316 * lower * visible, -0.207 * palm - 0.29 * depart * visible, -0.106 * palm);
      break;
    }
    case 'rake': {
      const pull = beat(t % 4.81, 0, 0.88, 1.24, 2.72);
      lean(0.113 + 0.118 * pull, 0.157 * pull);
      for (const sign of [-1, 1]) reach(sign, sign * 0.082 + 0.049 * pull, -0.055, 0.113 + 0.065 * pull);
      look(0.168, -0.107 + 0.27 * pull);
      break;
    }
    case 'stars': {
      // 沿用镜筒慢转时的贴目姿态。先退开，再抬头确认天空中的方向。
      const away = beat(u, 1.82, 2.6, 4.22, 5.13);
      const sky = beat(u, 2.25, 2.97, 3.91, 4.74);
      lean(0.208 - 0.294 * away);
      reach(-1, -0.061, 0.063, 0.142, 1 - away);
      reach(1, 0.097, 0.053, 0.155, 1 - away);
      look(-0.193 - 0.18 * sky, -0.052 * Math.sin(t * 0.699) + 0.213 * sky);
      rig.rest(0.21 * w * (1 - away));
      break;
    }
    default:
      return false;
  }
  return true;
}
