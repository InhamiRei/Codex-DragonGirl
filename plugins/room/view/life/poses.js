import { express } from './emotion.js';
import { turnFeet } from '../interaction/facing.js';
import { basketWeight } from './linen.js';
import { brewing } from './routines.js';
import { outingGesture } from './outing-poses.js';
import { heldQuilt } from './quilt.js';
import { artStand, serving, brushStroke } from './contact.js';
import { office, grand, writing, workspace, computerHands, keyContact, journalStroke } from './keys.js';
import { altitude } from './home.js';
import { entrance } from '../layout.js';
import { stairFeet, strideFeet } from './rig.js';
import { activityPoint, bedSide, clipClock, smooth } from './movement.js';

// 器械与人体共用形状和时钟。坐垫、曲柄、踏面、握把和杠铃均以米为单位。
export const bike = {
  seat: 0.632,
  z: 0.262,
  axis: 0.477,
  axle: 0.193,
  lever: 0.054,
  grip: 0.166,
  reach: 0.169,
  bar: 0.907,
};
export const press = { z: 0.272, start: 0.995, drop: 0.103, grip: 0.164 };
export const cycleRate = 4.62;
export const beltSpeed = 1.735;
// 进入和离开时只在器械上发力，不能一接近就拿起器械。
export function activityTiming(p) {
  const t = p.mode === 'use' ? p.time : p.mode === 'exit' ? (p.heldFor ?? 0) : 0;
  const weight = smooth((p.phase - 0.73) / 0.27);
  return { t, weight, angle: t * cycleRate, lift: (1 - Math.cos(t * 2.41)) * 0.5 * weight };
}
// 脚踏在自行车局部坐标中绕 X 轴旋转，脚掌始终踩在水平的橡胶面。
export function pedal(sign, angle) {
  return [
    sign * 0.114,
    bike.axis + sign * bike.lever * Math.cos(angle),
    bike.axle + sign * bike.lever * Math.sin(angle),
  ];
}
// 室内行为和商铺停留共用手部动作。水平为肩宽，纵深为离躯干的前向距离。
function gestures(rig, p, site, t, w) {
  const s = Math.sin(t * 3.47),
    c = Math.cos(t * 3.47),
    a = site.action;
  if (site.outing) return outingGesture(rig, site, t, w);
  const chest = rig.joint('Chest');
  // 根据当前角色胸口的位置调整触点，不按某一位邻居的身高硬套。
  function reach(sign, x, y, z) {
    rig.hand(sign, x, chest.y + y, chest.z + z, w);
  }
  // 端起杯子、翻书和整理双手时使用同一握持宽度。
  function both(width, y, z) {
    reach(1, width, y, z);
    reach(-1, -width, y, z);
  }
  // 让视线随互动强度转移，起身时回正。
  const glance = (pitch = 0.11, yaw = 0, tilt = 0) => rig.bend('Head', pitch * w, yaw * w, tilt * w);
  switch (a) {
    case 'play':
    case 'type': {
      const piano = a === 'play';
      const ready = smooth((p.phase - (piano ? 0.765 : 0.823)) / (piano ? 0.235 : 0.177));
      const { mouse, video } = computerHands(t);
      const period = t % 21;
      // 人先落座再抬腕。看向右屏编辑器，浏览时转向左屏，琴凳前则在谱架与琴键间微微抬头。
      rig.bend('Spine', (piano ? 0.074 : 0.017) * w, 0, 0.012 * Math.sin(t * 2.76) * w);
      const glanceDown = smooth((period - 2.16) / 0.32) * (1 - smooth((period - 2.79) / 0.28));
      // 编程时在注释与终端间扫视，放松的侧发随肩略向后拨，让袖口和打字动作都可见。
      const check = smooth((period - 0.821) / 0.636) * (1 - smooth((period - 2.113) / 0.439));
      const look = piano
        ? 0.086 * Math.cos(1.76 * t)
        : -0.151 + 0.427 * check + 0.468 * (mouse + video) + 0.062 * Math.sin(t * 2.02);
      for (const side of ['L', 'R']) {
        rig.bend('Hair' + side, 0.29 * ready);
        rig.bend('HairMid' + side, -0.117 * ready);
        rig.bend('SideLock' + side, 0.24 * ready);
      }
      glance(
        piano ? 0.079 + 0.068 * Math.sin(t * 1.69) : -0.076 + 0.188 * glanceDown + 0.021 * s,
        look,
        0.013 * c,
      );
      for (const sign of [-1, 1]) {
        const target = keyContact(sign, t, piano);
        const rest = piano ? 0 : video * 0.86;
        rig.touch(sign, target.x, target.y, target.z + rig.joint('Pelvis').z, ready * (1 - rest));
      }
      break;
    }
    case 'write': {
      // 右手执笔，左手压纸，笔尖和打开的笔记本共享纸面高度。
      rig.bend('Spine', 0.065 * w);
      const pen = journalStroke(t);
      rig.hand(-1, pen.x, pen.y, pen.z, w);
      rig.touch(1, 0.105, 0.881, rig.joint('Pelvis').z + 0.164, w);
      glance(0.135, pen.x * 0.76);
      break;
    }
    case 'curl':
      for (const sign of [-1, 1]) {
        const lift = (1 + Math.sin(t * 3.1 + (sign * Math.PI) / 2)) * 0.5;
        reach(sign, sign * 0.224, -0.132 + 0.227 * lift, 0.072 + 0.051 * Math.sin(Math.PI * lift));
      }
      glance(-0.03, 0, 0.026 * c);
      break;
    case 'yoga':
    case 'stretch':
      for (const sign of [-1, 1]) reach(sign, sign * (0.219 + 0.08 * c), 0.069 - 0.147 * c, 0.048);
      rig.bend('Spine', 0.047 * w, 0, Math.sin(t * 1.63) * 0.228 * w);
      glance(-0.045, 0, -0.124 * Math.sin(t * 1.63));
      break;
    case 'dance':
    case 'listen':
      rig.bend('Spine', 0.046 * w, s * 0.157 * w, 0.098 * c * w);
      for (const sign of [-1, 1]) reach(sign, sign * (0.227 + 0.035 * c), -0.028 + sign * 0.142 * s, 0.061);
      glance(-0.027, 0.171 * s, -0.096 * c);
      break;
    case 'read':
    case 'readSeat':
      both(0.128, -0.052, 0.154);
      reach(-1, -0.085 + 0.052 * c, -0.056 + 0.055 * s, 0.161);
      glance(0.19, 0.107 * Math.sin(t * 1.49));
      break;
    case 'dine':
    case 'noodles':
    case 'sip':
    case 'coffee':
    case 'barDrink':
    case 'mix': {
      if (site.cup) {
        if (!site.cup.stand && brewing(p) && p.phase < 0.604) {
          const power = smooth((p.phase - 0.094) / 0.129) * (1 - smooth((p.phase - 0.506) / 0.107));
          rig.bend('Head', power * 0.14, power * 0.09);
          rig.hand(1, 0.112, site.cup.y + 0.173, 0.201, power);
          break;
        }
        const q = serving(site.cup, p.phase, t);
        const lean = (1 - q.lift) * q.grip;
        rig.bend('Spine', 0.309 * lean);
        for (const sign of [-1, 1]) {
          rig.hand(sign, 0.071 * sign, q.y - site.cup.stand, q.distance - 0.042, q.grip);
        }
        glance(0.143 - 0.157 * q.high, 0.026 * s);
        break;
      }
      const high = (1 + Math.sin(t * 2.51)) * 0.5;
      const meal = a === 'dine' || a === 'noodles';
      if (meal) {
        reach(1, 0.097, -0.042, 0.155);
        reach(-1, -0.11 + 0.023 * c, -0.079 + 0.172 * high, 0.16);
      } else if (a === 'mix') {
        reach(-1, -0.072 + 0.04 * s, 0.023 + 0.061 * c, 0.153);
        reach(1, 0.082 + 0.04 * s, 0.021 + 0.061 * c, 0.149);
      } else {
        reach(-1, -0.092 + 0.048 * high, -0.07 + 0.151 * high, 0.161);
        reach(1, 0.079, -0.061 + 0.112 * high, 0.143);
      }
      glance(0.135 - 0.098 * high, 0, meal ? 0.042 * c : 0);
      break;
    }
    case 'paint': {
      const stroke = brushStroke(t);
      // 从画布上的落点向实际肩关节退回一整支画笔的长度，换笔触时笔杆不伸缩。
      const arm = rig.joint('ArmR');
      const dx = stroke.x - arm.x,
        dy = stroke.y - arm.y,
        dz = stroke.z - arm.z;
      const ratio = artStand.brush / Math.hypot(dx, dy, dz);
      rig.hand(-1, stroke.x - dx * ratio, stroke.y - dy * ratio, stroke.z - dz * ratio, w);
      rig.hand(1, 0.176, 0.481, 0.144, w);
      glance(-0.053, stroke.x * 0.643);
      break;
    }
    case 'notes':
      reach(-1, -0.104 + 0.087 * s, 0.039 + 0.098 * c, 0.146);
      reach(1, 0.156, -0.083, 0.126);
      glance(0.023, 0.125 * s, 0.051 * c);
      break;
    case 'water': {
      const lift = 0.056 + 0.048 * Math.sin(t * 2.357);
      for (const sign of [-1, 1]) reach(sign, 0.08 * sign, lift, 0.143);
      glance(0.175, 0.053 * s);
      rig.bend('Spine', 0.074 * w);
      break;
    }
    case 'rake':
    case 'leaves':
      reach(-1, -0.099 + 0.056 * s, -0.062 + 0.046 * c, 0.164);
      reach(1, 0.073 + 0.033 * s, -0.049 + 0.018 * c, 0.15);
      glance(0.156, 0.177 * s);
      rig.bend('Spine', 0.122 * w);
      break;
    case 'stars':
    case 'mirror':
    case 'smell':
    case 'art':
    case 'watch':
      glance(
        a === 'smell' ? 0.182 : a === 'stars' ? -0.193 : -0.117,
        a === 'stars' ? -0.052 * Math.sin(t * 0.699) : 0.168 * Math.sin(t * 1.1),
        a === 'stars' ? 0 : 0.037 * s,
      );
      if (a === 'stars') rig.rest(0.21 * w);
      reach(-1, -0.061, 0.063, 0.142);
      if (a === 'stars' || a === 'smell') reach(1, 0.097, 0.053, 0.155);
      if (a === 'stars') rig.bend('Spine', 0.208 * w);
      break;
    case 'billiards': {
      const thrust =
        Math.max(0, Math.min(1, ((t % 7.1) - 0.724) / 0.233)) - smooth(((t % 7.1) - 1.04) / 1.42);
      rig.bend('Spine', 0.218 * w, -0.11 * w);
      rig.hand(-1, -0.061, 0.544, -0.051 + 0.152 * thrust, w);
      rig.hand(1, -0.031, 0.512, 0.157, w);
      glance(0.176, 0.156);
      break;
    }
    case 'chalk':
      reach(-1, -0.084, 0.012, 0.125);
      reach(1, 0.05, 0.079, 0.14);
      glance(0.124, 0.162);
      break;
    case 'lamp':
    case 'light':
    case 'spin':
    case 'pick':
    case 'curtain':
    case 'reach':
    case 'flush':
    case 'keys':
      reach(-1, -0.124 + 0.088 * s, (a === 'reach' || a === 'curtain' ? 0.126 : -0.002) + 0.033 * c, 0.145);
      glance(a === 'keys' || a === 'flush' ? 0.134 : -0.12, 0.094 * s);
      if (a === 'reach') reach(1, 0.141, 0.094, 0.126);
      break;
    case 'shower':
    case 'wash':
    case 'towel':
    case 'polish':
      both(0.048, 0.002, 0.168);
      for (const sign of [-1, 1])
        reach(
          sign,
          0.049 * sign + 0.037 * s,
          (a === 'shower' || a === 'towel' ? 0.093 : 0) + sign * 0.031 * c,
          0.162,
        );
      glance(0.106, 0.051 * s);
      break;
    case 'airClothes': {
      const pick = p.chore ? Math.sin(Math.PI * smooth((t - 1) / 2)) : 0;
      for (const sign of [-1, 1])
        reach(sign, 0.108 * sign + 0.047 * s, 0.029 + 0.158 * pick + 0.047 * c, 0.18);
      glance(-0.034 - 0.103 * pick, 0.115 * s);
      break;
    }
    case 'pack':
    case 'laundry':
    case 'fold':
    case 'shoes':
    case 'umbrella':
    case 'browse':
      rig.bend('Spine', (0.135 + 0.093 * s) * w);
      for (const sign of [-1, 1]) reach(sign, sign * (0.091 + 0.043 * c), -0.046 + 0.083 * s, 0.154);
      glance(0.143, 0.056 * c);
      break;
    case 'sway':
    case 'sunbathe':
    case 'relax':
    case 'sit':
    case 'waitSeat':
      glance(-0.041, 0.119 * Math.sin(t * 1.12), s * 0.033);
      break;
  }
}
// 以真实座高和近侧通过点修正各演员片段中约六十厘米的固定后退位移。
function sitting(rig, p, site, t, w) {
  const clip = site.clip,
    info = rig.sample(clip, t, p.phase);
  const hip = rig.joint('Pelvis');
  const shift = smooth((p.phase - 0.285) / 0.46);
  const seat = site.height - (info.seat ?? 0);
  rig.model.position.z -= hip.z;
  rig.model.position.y += seat * shift;
  if (clip === 'Floor') rig.model.position.y = 0;
  if (site.action === 'sway') {
    const swing = Math.sin(t * 1.84) * 0.086 * w;
    rig.model.position.z += swing;
    rig.model.position.y += swing * swing * 0.31;
    rig.bend('Spine', swing * 0.73);
  }
  // 滚轮或琴凳只前移一次，骨盆不再额外滑向屏幕。
  const roll =
    site.kind === 'officeSeat'
      ? office.roll
      : site.kind === 'pianoSeat'
        ? grand.roll
        : site.kind === 'studyChair'
          ? writing.roll
          : 0;
  if (roll) rig.model.position.z += roll * workspace(p.phase).seated;
  gestures(rig, p, site, t, w);
}
// 把被面的抓点从床架局部空间转换到角色朝向，手在被角下方轻托而不穿到被面上方。
function holdQuilt(rig, p, site, side, sign) {
  const u = p.phase,
    near = side === sign;
  const grip =
    smooth((u - 0.018) / 0.094) * (1 - smooth((u - (near ? 0.261 : 0.155)) / (near ? 0.074 : 0.072)));
  const pull = smooth((u - 0.467) / 0.132) * (1 - smooth((u - 0.798) / 0.106));
  if (!grip && !pull) return;
  const [x, y, z] = heldQuilt(u, side, sign, pull > 0);
  const center = site.center,
    ca = Math.cos(center.yaw),
    sa = Math.sin(center.yaw);
  const dx = center.x + ca * x + sa * z - rig.root.position.x;
  const dz = center.z - sa * x + ca * z - rig.root.position.z;
  const c = Math.cos(rig.root.rotation.y),
    s = Math.sin(rig.root.rotation.y);
  // 夹住滚边的是手掌，手腕向身体退回约两厘米，给较短的手臂也留出自然的肘弯。
  rig.hand(
    sign,
    c * dx - s * dz,
    y - (pull ? 0.043 : 0.011),
    s * dx + c * dz - (pull ? 0.024 : 0),
    grip + pull,
  );
}
// 从床边撑手、收腿坐上床，再枕着靠垫躺下。与被角共用进出进度，可在任意阶段起身。
function bedtime(rig, p, site, t) {
  const u = p.phase,
    side = bedSide(p, site.center);
  const turn = smooth(u / 0.114) * (1 - smooth((u - 0.262) / 0.301));
  const rise = smooth((u - 0.201) / 0.307);
  const lie = smooth((u - 0.427) / 0.342);
  const rest = smooth((u - 0.714) / 0.214);
  const breath = 0.006 * Math.sin(t * 1.63) * rest;
  rig.root.rotation.y = p.yaw - side * turn * Math.PI * 0.5;
  rig.sample('Idle', t);
  rig.pelvis(
    0,
    0.328 + (site.height + 0.171 - 0.328) * rise + 0.149 * Math.sin(rise * Math.PI) + breath,
    0,
    -1.43 * lie,
  );
  rig.bend('Spine', 0.134 * turn);
  rig.bend('Neck', 0.175 * lie);
  rig.bend('Head', 0.126 * turn + 0.026 * lie, Math.sin(t * 0.67) * 0.088 * rest, 0.038 * side * rest);
  for (const sign of [-1, 1]) {
    const suffix = sign > 0 ? 'L' : 'R';
    const knee = smooth((u - (sign === side ? 0.29 : 0.224)) / 0.191) * (1 - smooth((u - 0.48) / 0.235));
    rig.bend('Thigh' + suffix, -1.17 * knee, 0, sign * 0.165 * knee);
    rig.bend('Shin' + suffix, 0.97 * knee);
    rig.bend('Arm' + suffix, -0.305 * lie, 0, -sign * 0.061 * lie);
    holdQuilt(rig, p, site, side, sign);
  }
  rig.rest(rest);
}
// 卧推与休息的背部都从踏足位置平滑转到软垫。杠铃位于胸口前方，避开大头模型。
function recumbent(rig, p, site, t, w, lift) {
  if (site.action === 'sleep') return bedtime(rig, p, site, t);
  const weight = site.action === 'press';
  const shift = smooth((p.phase - 0.18) / 0.6),
    tilt = smooth((p.phase - 0.43) / 0.55);
  const angle = weight ? -1.065 : -0.934;
  rig.sample('Idle', t);
  const stop = site.height + (weight ? 0.129 : 0.125);
  rig.pelvis(0, 0.328 + (stop - 0.328) * shift + 0.13 * Math.sin(Math.PI * shift), 0, angle * tilt);
  rig.bend('Neck', 0.24 * tilt);
  if (weight) {
    for (const sign of [-1, 1]) {
      rig.hand(sign, press.grip * sign, press.start - press.drop * lift, press.z - 0.37, w);
      rig.bend(sign > 0 ? 'ThighL' : 'ThighR', -0.767 * tilt, 0, 0.217 * sign * tilt);
      rig.bend(sign > 0 ? 'ShinL' : 'ShinR', 1.122 * tilt);
    }
  } else {
    rig.bend('Head', 0.028, Math.sin(t * 0.7) * 0.1 * w, 0);
    for (const sign of [-1, 1]) rig.bend(sign > 0 ? 'ArmL' : 'ArmR', -0.354 * tilt, 0, -0.084 * sign * tilt);
  }
}
// 曲柄、车把使用完全相同的世界参照，不按照播放器索引猜测角色腿长。
function cycling(rig, p, t, w, angle) {
  // 沿用原模型入座时收拢衣摆和尾巴的动作，踩踏时不会整条垂到车架下面。
  rig.sample('Bench', t, p.phase);
  const shift = smooth((p.phase - 0.28) / 0.467);
  const target = bike.seat + 0.091;
  rig.pelvis(0, 0.33 + (target - 0.33) * shift + 0.105 * Math.sin(Math.PI * shift), 0);
  rig.bend('Spine', 0.087 * w, 0, 0.022 * Math.sin(angle) * w);
  rig.bend('Head', -0.048 * w);
  for (const sign of [-1, 1]) {
    const [x, y, z] = pedal(-sign, angle);
    rig.foot(sign, -x, y + 0.078, bike.z - z, w);
    rig.hand(sign, sign * bike.grip, bike.bar, bike.reach, w);
  }
}
// 将模拟的人渲染到所属场景。相机移动、视图返回、预览切换都不能改写动画时间。
export function poseActor(rig, p, site, clock, scale = 1, emotion) {
  const { t, weight: w, angle, lift } = activityTiming(p);
  const pos = activityPoint(p, site);
  const { root } = rig;
  root.scale.setScalar(scale);
  root.position.set(pos.x, altitude(pos), pos.z);
  root.rotation.y = p.yaw + (emotion?.facing?.yaw ?? emotion?.releaseYaw ?? 0);
  root.updateMatrixWorld(true);
  if (site && p.phase > 0) {
    const shift = smooth((p.phase - 0.26) / 0.59);
    switch (site.clip) {
      case 'Bench':
      case 'Sofa':
      case 'Floor':
        sitting(rig, p, site, t, w);
        break;
      case 'Lie':
        recumbent(rig, p, site, t, w, lift);
        break;
      case 'Bike':
        cycling(rig, p, t, w, angle);
        break;
      case 'Walk': {
        const f = (p.mode === 'use' ? (t * beltSpeed) / 0.493 : Math.abs(p.phase * 2.59)) % 1;
        rig.sample('Walk', f * 1.08);
        strideFeet(rig, f, p.mode === 'use');
        root.position.y += site.height * smooth(p.phase * 3.67);
        break;
      }
      default:
        rig.sample('Idle', clipClock(p, clock));
        if (site.cup || site.kind === 'easel')
          root.position.y += site.height * smooth((p.phase - 0.156) / 0.376);
        if (site.action === 'reach') root.position.y += 0.275 * shift;
        if (site.action === 'billiards') root.position.y += 0.384 * shift;
        // 回身时先把望向家具的动作淡出，转回后从同一帧继续。
        gestures(rig, p, site, t, w * (1 - (emotion?.facing?.gaze ?? 0)));
    }
  } else if (p.walking || p.step) {
    rig.sample('Walk', p.gait * 1.08);
    if (p.step) stairFeet(rig, p);
    else strideFeet(rig, p.gait, false, emotion?.planted);
  } else {
    rig.sample('Idle', clock);
    const kind = p.job?.kind;
    if (p.mode === 'wait' && p.job?.aligned && (kind === 'visitRing' || kind === 'greet')) {
      // 走廊一侧用右手，室内一侧转身用左手。指尖按住后收回，邻居在门外安静等候。
      const sign = kind === 'visitRing' ? -1 : 1;
      const sec = p.time;
      const motion = smooth(sec / 0.339) * (1 - smooth((sec - 0.459) / 0.332));
      const [x, y, z] = entrance.keypad;
      rig.hand(sign, sign * (p.x - x), y - p.y, Math.abs(p.z - entrance.doorZ) - z - 0.023, motion);
      rig.bend('Head', 0.093 * motion, -sign * 0.116 * motion);
    } else if (p.mode === 'greeting') {
      const n = Math.sin(p.time * 6.71);
      rig.hand(-1, -0.18, 0.59 + n * 0.079, 0.114);
      rig.bend('Head', 0, 0.092 * n, 0.043 * n);
    }
  }
  if (emotion?.facing) turnFeet(rig, emotion.facing);
  // 走动和取放衣篮时，双手扶着篮沿，不沿用空手行走的大幅摆臂。
  const basket = basketWeight(p);
  if (basket > 0) {
    const center = rig.joint('Chest');
    for (const sign of [-1, 1]) rig.hand(sign, sign * 0.129, center.y - 0.061, center.z + 0.186, basket);
    rig.bend('Head', 0.057 * basket);
  }
  // 全场景共用同一条生活时钟，不能用行走的步幅或当前动作的局部时间驱动表情。
  express(rig, site, emotion);
  rig.expression(p.id, clock, emotion?.headTurn != null ? null : emotion);
  root.updateMatrixWorld(true);
  return pos;
}
