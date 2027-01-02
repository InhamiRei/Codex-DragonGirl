import { beat, ease } from './drawing.js';

// 三段参考分别是 15fps 点头、13 帧单侧打拍和 10 帧左右摇摆。首尾用同一套进退场过渡。
const LEAD = 210;
export const DANCE_TIMING = Object.freeze({
  bounce: LEAD + 3790, groove: LEAD + 5 * 540, reel: LEAD + 3 * 1000,
});

// 每行的第一个数为毫秒。用前后两次落点插值，保留连帧停顿，屏幕刷新率不影响节拍。
function sample(t, keys) {
  const end = keys.at(-1)[0];
  const at = Math.max(0, t - LEAD) % end;
  const next = keys.findIndex(row => row[0] > at);
  const a = keys[next-1], b = keys[next];
  const u = ease(a[0], b[0], at);
  return a.slice(1).map((v,i) => v + (b[i+1] - v) * u);
}

// 原动图的八帧循环。耳尖保留连帧停顿，点头在同一拍内平滑起落。
const BOUNCE = [
  [0, -56], [72, -110], [126, -110], [211, 67],
  [278, 23], [335, 23], [410, -43], [468, -65], [1600/3, -56],
];

// 同一只拳头先收低再抬起，手停在高处的几帧里，头和两耳仍在回弹。
const GROOVE = [
  [0, .47, -29], [52, .09, -65], [95, 0, -95], [132, 0, -95],
  [186, .71, -27], [248, .72, -17], [309, .96, 38], [381, .96, 47],
  [436, 1, 64], [497, 1, 52], [540, .47, -29],
];

// 左右各五拍。低头收拳、睁大眼、歪头、短停、耳尖甩出；第二个半拍在对侧重复。
const REEL = [
  [0, .93, 48, 0], [95, 0, -15, .35], [208, .15, -36, .78],
  [296, .15, -36, .78], [403, .55, -80, 1], [500, .93, 48, 0],
];

// 单独安排头部的起落。用相邻两次落拍之间的时间，避开循环接缝处突然反向。
function headBeat(time, period, bottom, rise, release) {
  const phase = (Math.max(0, time - LEAD) + period - bottom) % period;
  return beat(phase, 0, rise, release, period);
}

// 甩耳过中线时保持角速度连续。前 208ms 减速到短停，最后 104ms 接回对侧的起速。
function sideLean(phase) {
  if (phase < 208) return .88 * (1 - (1 - phase / 208) ** 2);
  if (phase <= 396) return .88 + .12 * ease(296,396,phase);
  const u = (500 - phase) / 104;
  return ease(0,1,u) + .88 * u * (1 - u) ** 2;
}

// 工作成功只做两下幅度不同的小小顿首，完整的舞步留给待机和菜单。
function finishBeat(t) {
  const first = beat(t, 88, 315, 390, 665);
  const second = beat(t, 582, 764, 830, 1120);
  const lift = first + .62 * second;
  return { lift, tilt: -.029*first + .025*second, nod: -14*lift + 13*beat(t, 348, 538, 567, 795),
    ear: -57*beat(t, 206, 431, 505, 769) - 31*beat(t, 708, 923, 956, 1250),
    close: ease(0,180,t) * (1-ease(1300,1640,t)), smile: 1, blush: .85 };
}

// 视线先走，小金镜和耳朵晚半拍。两处短停便于分辨是在左右找线索。
function scan(t) {
  const phase = t % 3000;
  return -beat(phase, 32, 354, 858, 1398) + beat(phase, 1112, 1740, 2260, 2886);
}

// 工作与舞步共用一个取样结果，手套、眉眼和耳朵不会各自错开一帧。
export function choreography(name, t) {
  switch (name) {
    case 'success': return finishBeat(t);
    case 'search': {
      const direction = scan(t), follow = scan(Math.max(0, t - 151));
      const focus = Math.abs(follow);
      return { tilt: .044*follow, nod: 7*focus, ear: -16*focus, drag: -36*follow,
        x: direction, y: -.24, look: .97, brow: .65*direction, close: .09+.15*focus,
        lens: { x: 1018 + 47*follow, y: 906 - 21*focus, angle: .49 + .12*follow } };
    }
    case 'sweat': {
      const u = t % 2420;
      const flinch = beat(u, 274, 494, 578, 905);
      const breath = beat(u, 112, 774, 1335, 2133);
      return { tilt: -.036*breath, nod: 13*breath + 6*flinch, ear: 36*breath + 13*flinch,
        drag: 9*breath, x: .82, y: -.45, look: .78*breath, brow: -.87*breath,
        close: .23*breath + .72*flinch, blush: .42*breath };
    }
    case 'bounce': {
      const [ear] = sample(t, BOUNCE);
      const nod = 24 - 46 * headBeat(t, 1600/3, 100, 202, 305);
      return { tilt: 0, nod, ear, close: 1, smile: 1, blush: .87 };
    }
    case 'groove': {
      const [lift,ear] = sample(t, GROOVE);
      // 拳头仍在高处时开始回头，避免把整次回正挤在收拳的最后 43ms 里。
      const tilt = .046 - .122 * headBeat(t,540,62,258,321);
      const nod = 21 - 44 * headBeat(t,540,105,248,304);
      return { lift, tilt, nod, ear, drag: -13*lift, close: 1, flat: 1, blush: .81, brow: .24 };
    }
    case 'reel': {
      const [close,ear,lift] = sample(t, REEL);
      const phase = Math.max(0,t-LEAD) % 1000;
      const side = phase >= 500 ? 1 : -1;
      const nod = 28 - 47 * beat(phase%500,0,187,361,500);
      return { lift, tilt: .125*side*sideLean(phase%500), nod, close, ear, drag: side*lift*41,
        x: side, y: -.63, look: lift*.86, flat: .84, blush: .96, brow: .83*lift, side };
    }
    default: return null;
  }
}
