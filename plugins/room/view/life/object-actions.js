import { rise, beat, lightTouch, curtainGrip, recordCue } from './action-timing.js';
import { controls } from './contact.js';

// 从横拨起点匀加速，松手后逐渐减速，轻按时正好转过一圈。退出时保持已转角。
export function globeAngle(t) {
  const push = 0.41, coast = 2.49;
  const u = Math.max(0, t - 0.47), a = Math.min(push, u), b = Math.min(coast, u - a);
  return 2 * Math.PI * (a * a / push + b * (2 - b / coast)) / (push + coast);
}

// 退出时 activityTiming 固定 t；设备在原地停下。下一轮从上次停住的角度继续，
// 不累加帧时间，也不靠混合权重把累计角度倒放回零。
export function rotationFromRest(angle, initial = 0) {
  let base = initial, last = null;
  return (part, { t }, actor) => {
    if (last && last !== actor) base = part.rotation.y;
    last = actor;
    part.rotation.y = base + (actor ? angle(t) : 0);
  };
}

function spin(rig, p, site, t, w) {
  const lean = beat(t, 0, 0.34, 0.89, 1.45) + 0.72 * beat(t, 2.56, 3.1, 3.44, 4.04);
  const sweep = rise(t, 0.47, 0.41);
  const stop = beat(t, 2.65, 3.2, 3.48, 3.96);
  const follow = Math.sin(globeAngle(t));
  // 球在右肩斜前方，登凳时先让开头部，再转肩沿近侧球面拨动。
  const brace = rise(p.phase, 0.16, 0.38);
  rig.bend('Spine', (-0.132 + 0.063 * lean) * brace, 0.44 * lean * w, -0.119 * brace);
  rig.bend('Head', (0.249 + 0.103 * lean) * brace,
    (-0.38 - 0.414 * lean + 0.164 * follow + 0.053 * Math.sin(t * 1.25)) * brace, 0.078 * brace);
  const touch = beat(t, 0.13, 0.47, 0.88, 1.29) + stop;
  if (!touch) return;
  const { x, y, radius, distance } = controls.globe;
  const dx = 0.036 + 0.082 * sweep - 0.052 * stop;
  const drop = 0.091 - 0.022 * sweep + 0.016 * stop;
  rig.touch(-1, x + dx, y - drop - site.height, distance - Math.sqrt(radius ** 2 - dx ** 2 - drop ** 2), touch * w);
}

// 针尖由停靠位平移到唱片边缘，先抬臂再落针。退场只收唱臂，唱片不反转。
export function tonearm(t, w) {
  const swing = rise(t, 0.24, 0.55) * w;
  return { yaw: 0.52 * (1 - swing), lift: 0.14 * Math.sin(Math.PI * swing) };
}

function listen(rig, t, w) {
  const cue = recordCue(t);
  const ear = beat(t, 0.79, 1.37, 2.03, 2.7);
  const music = rise(t, 1.46, 0.94) * (0.3 + 0.7 * beat(t % 6.8, 0.47, 1.95, 4, 5.39));
  const sway = Math.sin(t * 3.49) * music;
  rig.bend('Spine', 0.206 * cue * w, -0.139 * ear * w, 0.056 * sway * w);
  rig.bend('Head', (0.128 * cue + 0.085 * music * Math.cos(t * 6.98)) * w,
    (0.198 * ear - 0.057 * sway) * w, (-0.18 * ear + 0.059 * sway) * w);
  rig.rest((0.41 * ear + 0.12 * music) * w);
  if (cue) rig.touch(-1, -0.095, 0.641, 0.203, cue * w);
  rig.bend('ElbowL', -0.236 * music * w);
}

// 一枚低果从枝梢转到两手间，再轻放在同侧的叶托上。坐标相对角色，树侧反向换算。
export function fruitPose(t, w) {
  const lift = beat(t, 0.87, 1.68, 2.69, 3.58) * w;
  const twist = beat(t, 0.46, 0.86, 1.07, 1.65) * w;
  const look = Math.sin((t - 1.7) * 4.3) * beat(t, 1.55, 1.85, 2.43, 2.77) * w;
  return {
    x: -0.071 + 0.069 * lift + 0.023 * look,
    y: 0.473 - 0.018 * twist + 0.063 * lift - 0.041 * Math.sin(lift * Math.PI),
    z: 0.217 - 0.031 * lift,
    turn: 0.94 * twist + 0.48 * look,
  };
}

function pick(rig, t, w) {
  const grip = beat(t, 0.14, 0.54, 3.55, 3.99);
  const q = fruitPose(t, w);
  rig.bend('Spine', (0.054 - 0.132 * beat(t, 1.05, 1.54, 2.76, 3.39)) * grip * w, q.turn * 0.056);
  rig.bend('Head', (0.083 + 0.185 * grip) * w,
    (0.91 * q.x + 0.074 * Math.sin(t * 1.4)) * w, q.turn * 0.145);
  if (!grip) return;
  // 果实略窄于茶杯。右掌先收拢转动，左手再托住另一侧。
  rig.grip(-1, 'cup', q.x + 0.007, q.y, q.z, grip * w, -q.turn * 0.31);
  rig.grip(1, 'cup', q.x - 0.007, q.y, q.z, beat(t, 0.86, 1.44, 2.85, 3.48) * w);
}

// 灯光和窗帘由原生活系统在入位结束时切换一次。角色只在该时刻触碰、侧脸和眨眼。
function switchLight(rig, p, site, t, w) {
  const bedside = site.kind === 'bedside' && site.goal !== site.access;
  const high = site.kind !== 'bedside' && site.kind !== 'lantern';
  const touch = rise(p.phase, 0.48, 0.52) * lightTouch(t);
  const turn = beat(t, 0, 0.3, 0.72, 1.42);
  rig.bend('Spine', (bedside ? 0.18 : 0.06) * touch, -0.08 * touch);
  if (bedside) rig.touch(-1, -0.09, 0.577, controls.bedside.distance - 0.299, touch);
  else rig.hand(-1, -0.09, high ? 0.558 : 0.492, high ? 0.13 : 0.166, touch);
  rig.rest(beat(t, 0, 0.09, 0.12, 0.24) * w);
  rig.bend('Head', ((high ? -0.18 : 0.04) - 0.083 * turn) * w, (0.21 * turn + 0.04 * Math.sin(t)) * w);
}

// 第一壶抬起、倾斜、回正。停一会儿查看泥土，再向另一边浇一小阵。
export function watering(t) {
  const u = t % 8.7;
  return beat(u, 0.24, 0.84, 1.86, 2.59) + 0.83 * beat(u, 3.1, 3.64, 4.22, 4.84);
}

// 取用的小物先从手边拿起，结束后收回。真正的衣篮、衣架和水路沿用原家务时序。
export function propAmount(action, t) {
  switch (action) {
    case 'keys': return beat(t, 0.04, 0.34, 2.82, 3.27);
    case 'pack': return beat(t, 0.43, 0.73, 2.63, 3.14);
    case 'notes': return beat(t, 0.11, 0.45, 3.02, 3.49);
    case 'umbrella': return beat(t, 0.17, 0.56, 3, 3.48);
    default: return 1;
  }
}

function tasks(rig, p, site, t, w) {
  const chest = rig.joint('Chest');
  const hand = (side, x, y, z, amount = 1) =>
    rig.hand(side, x, chest.y + y, chest.z + z, w * amount);
  const look = (pitch, yaw = 0, tilt = 0) => rig.bend('Head', pitch * w, yaw * w, tilt * w);
  const lean = amount => rig.bend('Spine', amount * w);
  const slow = Math.sin(t * 1.17);
  const f = t % 6.9;
  const busy = beat(f, 0, 0.33, 2.69, 3.32);
  const side = Math.sin(t * 5.61) * busy;
  switch (site.action) {
    case 'curtain': {
      // 帘布在入位时切换，手抓近侧帘边再横向牵开，随后转头望向窗外。
      const dir = site.id.endsWith('-1') ? -1 : 1;
      const draw = rise(t, 0, 0.67);
      hand(dir, dir * (0.166 - 0.195 * draw), 0.106 - 0.041 * draw, 0.143, curtainGrip(t));
      look(-0.109, dir * (0.148 - 0.353 * draw + 0.065 * slow));
      break;
    }
    case 'water': {
      const pour = watering(t), shift = 0.041 * Math.sin(t * 1.19);
      lean(0.044 + 0.08 * pour);
      for (const sign of [-1, 1]) hand(sign, 0.08 * sign + shift, 0.009 + 0.094 * pour, 0.139);
      look(0.118 + 0.094 * pour, shift * 2.8);
      break;
    }
    case 'reach': {
      const pull = beat(f, 0.22, 0.99, 1.71, 2.59);
      hand(1, 0.15, 0.038, 0.122);
      hand(-1, -0.096 - 0.064 * pull, -0.048 + 0.207 * pull, 0.128);
      look(-0.192 * pull, -0.077 + 0.11 * slow);
      break;
    }
    case 'fold': {
      const fold = beat(t, 0.39, 0.89, 1.22, 1.6);
      const put = beat(t, 1.38, 1.93, 2.25, 2.79);
      for (const sign of [-1, 1])
        hand(sign, sign * (0.142 - 0.109 * fold), -0.097 + 0.111 * put, 0.104 + 0.081 * put, busy);
      lean(0.17 * put); look(0.14 - 0.075 * put, 0.05 * slow);
      break;
    }
    case 'pack':
    case 'notes':
    case 'keys':
    case 'umbrella': {
      const a = site.action, held = propAmount(a, t);
      const lift = beat(t, 0.43, 1, 2.51, 3.08);
      const umbrella = a === 'umbrella', keys = a === 'keys';
      const x = umbrella ? -0.151 : keys ? -0.102 + 0.036 * Math.sin(9 * t) * lift : -0.055;
      const height = (a === 'pack' ? -0.122 : -0.047) + (umbrella ? 0.071 : 0.127) * lift;
      hand(-1, x, height, 0.15, held);
      if (!keys) hand(1, umbrella ? -0.026 : 0.056, height - 0.036, 0.146, held);
      lean((a === 'pack' ? 0.29 : 0.142) * (held - lift * 0.86));
      look(a === 'notes' ? 0.178 * held - 0.134 : 0.153 - 0.093 * lift, x * lift, 0.06 * slow);
      break;
    }
    case 'shoes': {
      const check = beat(t, 0, 0.63, 2.12, 2.86);
      lean(0.377 * check);
      for (const sign of [-1, 1]) hand(sign, sign * 0.082, -0.143, 0.089, check);
      rig.bend('FootL', -0.183 * beat(t, 0.7, 0.91, 1.04, 1.2) * w);
      look(0.196 * check, 0.119 * side);
      break;
    }
    case 'polish':
    case 'towel':
    case 'wash':
    case 'shower': {
      const wipe = site.action === 'polish', high = site.action === 'towel' || site.action === 'shower';
      const h = high ? 0.079 : -0.014;
      const across = (wipe ? 0.061 : 0.018) * side;
      for (const sign of [-1, 1]) {
        const stroke = Math.cos(t * 5.61) * busy * (wipe ? 0.046 : 0.024 * sign);
        hand(sign, sign * (wipe ? 0.091 : 0.05) + across, h + stroke, high ? 0.132 : 0.162);
      }
      lean(high ? 0 : 0.123 * busy);
      look(high ? 0.024 : 0.173, 1.5 * across, high ? 0.098 * side : 0);
      if (site.action === 'shower') rig.rest(0.64 * busy * w);
      break;
    }
    case 'flush': {
      const tap = beat(t, 0, 0.229, 0.419, 0.893);
      hand(-1, -0.096, -0.073, 0.176, tap);
      lean(0.15 * tap); look(0.184, 0.131 * busy);
      break;
    }
    case 'laundry':
    case 'airClothes': {
      const hanging = site.action === 'airClothes';
      if (hanging && p.chore !== 'hang' && p.chore !== 'gather') {
        // 未干的衣物只查看，挂取和衣篮交接都由原家务流程驱动。
        lean(0.065 * busy);
        look(-0.133 * busy, 0.124 * slow, 0.072 * busy);
        break;
      }
      const transfer = beat(t, 0.55, 1.71, 2.31, 2.94);
      for (const sign of [-1, 1])
        hand(sign, 0.097 * sign + side * 0.04, hanging ? 0.029 + 0.129 * transfer : -0.111 + 0.082 * transfer, 0.158);
      lean(hanging ? 0.051 : 0.246 * busy);
      look(hanging ? -0.108 * transfer : 0.164, 0.119 * slow);
      break;
    }
    default: return false;
  }
  return true;
}

export function objectGesture(rig, p, site, t, w) {
  switch (site.action) {
    case 'spin': spin(rig, p, site, t, w); return true;
    case 'listen': listen(rig, t, w); return true;
    case 'pick': pick(rig, t, w); return true;
    case 'lamp':
    case 'light':
      switchLight(rig, p, site, t, w);
      return true;
    case 'curtain': case 'water': case 'reach': case 'fold': case 'pack': case 'notes':
    case 'keys': case 'umbrella': case 'shoes': case 'polish': case 'towel': case 'wash':
    case 'shower': case 'flush': case 'airClothes': case 'laundry':
      return tasks(rig, p, site, t, w);
    default: return false;
  }
}
