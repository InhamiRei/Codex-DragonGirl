import { DURATIONS } from '../../shared/status-cycle.js';
import { beat, ease } from './drawing.js';
import { choreography, DANCE_TIMING } from './choreography.js';

// 真实任务仍由 StatusCycle 决定起止。这里只约定手动表演、结果和预览的时长。
export const TIMING = Object.freeze({
  ...DURATIONS, ...DANCE_TIMING, tap: 1460, success: 1760, failure: 3100, waiting: 4400, prayer: 2400,
  drowsy: 3100, peek: 2350, flushed: 2550, dazed: 2500, pout: 2700,
  nap: 4700, ear: 3100, bow: 2900, polish: 5100, sway: 4500,
});

// 唯一的道具坐标系。每一拍都有蓄力和缓停，双手的位置由同一时刻反算。
export function shaker(t) {
  const u = t % 1530;
  const swing = beat(u, 47, 221, 228, 432) - .54 * beat(u, 257, 434, 469, 620)
    + .92 * beat(u, 466, 643, 657, 914) - .26 * beat(u, 705, 910, 935, 1250);
  return { x: 541 - 115 * swing, y: 1009 - 40 * swing, angle: -.83 + .087 * swing, swing };
}

// 由眼睑、耳尖和局部转角组成微醺回应。连点沿当前值接入，无须把手里的姿势清零。
export function tapPose(age, from = {}) {
  // 眼皮先回应，头部再轻轻偏向一侧。到顶后卸掉少许倾角，耳尖晚半拍落下。
  const head = ease(24, 408, age), ear = ease(114, 543, age);
  const lean = (1 - .085 * ease(408, 682, age)) * (1 - ease(725, 1190, age));
  return {
    tilt: ((from.tilt || 0) * (1 - head) + head) * lean,
    ear: ((from.ear || 0) * (1 - ear) + ear) * (1 - ease(940, 1410, age)),
    lid: ((from.lid || 0) * (1 - head) + head + .30 * beat(age, 0, 170, 183, 355)) * (1 - ease(628, 1050, age)),
    flush: ((from.flush || 0) * (1 - head) + head) * (1 - ease(839, 1380, age)),
  };
}

// 使用当前场景的相位驱动表情。表演只控制颈部以上、双耳和手，不修改桌宠矩形和朝向。
export function actingPose({ name, age: t, weight, tap, sweat = 0 }, tracking, cue = choreography(name,t)) {
  let tilt = 0, nod = 0, ear = 0, drag = 0, blush = 0, left = 0, right = 0, smile = 0;
  let x = 0, y = 0, look = 0, brow = 0, tear = 0;
  const sway = Math.sin(t * .0034);
  switch (name) {
    case 'command': {
      const shake = shaker(t).swing;
      tilt = -.021 - .036 * shake;
      nod = -5 * shake;
      ear = -15 * shaker(Math.max(0,t - 112)).swing;
      x = -.58; y = .7; look = .76;
      break;
    }
    case 'wink':
      left = beat(t, 122, 304, 755, 955);
      smile = 1; blush = .38;
      tilt = .047 * left;
      ear = -41 * beat(t, 0, 253, 506, 850) + 11 * beat(t, 643, 900, 930, 1280);
      break;
    case 'think':
      tilt = -.071 - .011 * sway; left = right = .20 + .08 * sway;
      x = .72; y = -.95; look = .92; ear = 12; break;
    case 'idea':
      tilt = .036 * Math.sin(t * .008) * Math.exp(-t / 1270);
      nod = -12 * beat(t, 0, 202, 432, 782); ear = -31 * beat(t, 98, 332, 522, 932);
      x = 1; y = -.97; look = .72; brow = 1; break;
    case 'computer':
      x = .82 * Math.sin(t * .004); y = .87; look = .85; nod = 3 * Math.sin(t * .014); break;
    case 'read': {
      const u = t % 2430;
      x = -.86 * Math.cos(u * Math.PI * 6 / 2430); y = .4 + .59 * beat(u, 0, 1900, 2031, 2430);
      look = .95; tilt = -.06 + .094 * ease(0, 2020, u) - .094 * ease(2030, 2428, u);
      left = right = .11; break;
    }
    case 'write':
      nod = 5 + 4 * Math.sin(t * .011); tilt = -.045;
      x = Math.sin(t * .006) * .62; y = 1; look = .98; break;
    case 'paint': {
      const show = beat(t % 3200, 1620, 2110, 2700, 3200);
      left = show; smile = 1; blush = show * .66; tilt = .05 - .1 * show;
      y = .93; look = .93 * (1 - show); ear = -16 * show; break;
    }
    case 'compact':
      ear = 13 * sway; tilt = .018 * sway; x = -.4 * sway; y = .96; look = .85; break;
    case 'skill':
      tilt = -.062; brow = .84; y = -.24; x = 1; look = .83;
      left = .15; ear = -13; break;
    case 'waiting':
      tilt = -.071 * ease(130, 520, t); right = beat(t, 116, 302, 859, 1100); smile = 1;
      left = .26 * beat(t, 0, 147, 165, 359);
      blush = .58; ear = -23 * beat(t, 210, 524, 741, 1190); break;
    case 'failure':
    case 'pout': {
      const sad = name === 'failure';
      tilt = sad ? .066 : -.055; ear = sad ? 47 : 34;
      nod = (sad ? 17 : 9) * beat(t, 4, 334, 854, 1924);
      blush = .39; left = right = .29 + .5 * beat(t, 0, 332, 439, 848);
      x = -.34; y = .83 - 1.66 * ease(684, 1560, t); look = .9;
      tear = sad ? beat(t, 741, 1177, 1880, 2440) : 0;
      break;
    }
    case 'stopped':
      tilt = -.024; ear = -23 * beat(t, 0, 186, 296, 707);
      left = right = .25; brow = -.8; break;
    case 'summon':
      tilt = .064 * sway; x = .84 * sway; y = .5; look = .85; blush = .3; break;
    case 'prayer':
      left = right = 1; nod = 8; ear = 16; blush = .34; break;
    case 'drowsy':
      left = right = .42 + .58 * beat(t, 282, 1096, 1889, 2539); nod = left * 9;
      tilt = -.045; ear = left * 15; break;
    case 'peek':
      brow = 1; x = .98; y = -.36; look = .93; left = .36; right = .13; tilt = .069; break;
    case 'flushed':
      left = right = 1; smile = 1; blush = .95; tilt = -.051; ear = -12 * sway; break;
    case 'dazed':
      ear = -29 * beat(t, 0, 182, 640, 1080); look = 1; brow = 1;
      left = right = .62 * (beat(t, 601, 719, 746, 864) + beat(t, 916, 1020, 1074, 1215));
      break;
    case 'nap': {
      const sleep = beat(t, 0, 1514, 2948, 3181);
      left = right = sleep; tilt = .09 * sleep;
      nod = 19 * sleep - 12 * beat(t, 3000, 3198, 3219, 3517);
      ear = 33 * sleep - 39 * beat(t, 3097, 3336, 3364, 3840); break;
    }
    case 'ear':
      tilt = -.061; left = .26; blush = .52; drag = 19 * (.5 + .5 * Math.sin(t * .008)); break;
    case 'bow':
      left = right = .17; nod = 10; look = .97; y = 1; tilt = .036 * sway; break;
    case 'polish':
      x = .54; y = 1; look = .82; tilt = .032 * sway; break;
    case 'sway':
      tilt = .085 * sway; left = right = .4; blush = .8; drag = 15 * Math.cos(t * .0034); break;
  }
  // 真实的忙碌反馈可以单独出现，也能与工作叠加。叠加时原来的视线和持物姿势优先。
  if (cue) {
    ({ tilt = 0, nod = 0, ear = 0, drag = 0, blush = 0, x = 0, y = 0,
      look = 0, brow = 0, smile = 0 } = cue);
    left = right = cue.close;
  }
  const turn = tap?.tilt || 0, lag = tap?.ear || 0, close = tap?.lid || 0;
  const k = weight * (1 - turn);
  // 头带动耳根，耳尖晚约 140 毫秒落回。垂耳与原图边界保留安全距离。
  const ears = ear * k + 10 * lag + (tracking?.ears || 0) * (1 - lag);
  const offset = drag * k + (lag - turn) * 58;
  return {
    tilt: tilt * k + .111 * turn, nod: nod * k + 6 * turn,
    earL: ears - offset, earR: ears + offset, blush: blush * k + .97 * (tap?.flush || 0),
    left: left * k + .40 * close, right: right * k + .34 * close, smile: smile * k,
    x, y, look: look * k, brow: brow * k, tear: tear * k, flat: (cue?.flat || 0) * k, sweat,
  };
}
