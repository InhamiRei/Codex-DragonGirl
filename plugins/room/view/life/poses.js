import { express } from './emotion.js';
import { turnFeet } from '../interaction/facing.js';
import { basketWeight } from './linen.js';
import { brewing } from './routines.js';
import { outingGesture } from './outing-poses.js';
import { objectGesture } from './object-actions.js';
import { leisureGesture } from './leisure-actions.js';
import { beat, rise } from './action-timing.js';
import { heldQuilt } from './quilt.js';
import { bench, cradle, swingPose } from './support.js';
import { artStand, serving, brushStroke, handleRadius } from './contact.js';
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
  radius: handleRadius.cycle,
  tread: 0.0205,
};
export const press = { z: 0.272, start: 0.995, drop: 0.103, grip: 0.164, radius: handleRadius.press };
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
  if (site.outing) return outingGesture(rig, site, t, w);
  // 只有住宅站点含家具中心。别墅的参观同样叫 watch，保留原场所动作。
  if (site.center) {
    if (objectGesture(rig, p, site, t, w)) return;
    if (leisureGesture(rig, site, t, w)) return;
  }
  const s = Math.sin(t * 3.47),
    c = Math.cos(t * 3.47),
    a = site.action;
  let chest;
  // 根据当前角色胸口的位置调整触点，不按某一位邻居的身高硬套。
  function reach(sign, x, y, z) {
    chest ??= rig.joint('Chest');
    rig.hand(sign, x, chest.y + y, chest.z + z, w);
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
      const reread = beat(t % 10.87, 4.89, 5.46, 5.7, 6.25);
      glance(0.135 - 0.094 * reread, pen.x * 0.76, 0.091 * reread);
      break;
    }
    case 'curl':
      for (const sign of [-1, 1]) {
        const lift = (1 + Math.sin(t * 3.1 + (sign * Math.PI) / 2)) * 0.5;
        reach(sign, sign * 0.224, -0.132 + 0.227 * lift, 0.072 + 0.051 * Math.sin(Math.PI * lift));
      }
      glance(-0.03, 0.143 * Math.cos(t * 3.1) * beat(t % 9.4, 0, 0.38, 2.08, 2.81), 0.026 * c);
      break;
    case 'dine':
    case 'noodles':
    case 'sip':
    case 'coffee': {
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
          rig.grip(sign, 'cup', 0, q.y - site.cup.stand, q.distance, q.grip, -q.tilt);
        }
        // 只在放低杯子时点头品味，握杯姿势、杯沿和倾斜角仍由 serving 管。
        const taste = beat(t % 9.92, 1.53, 1.99, 2.24, 2.78) * (1 - q.high);
        glance(0.143 - 0.157 * q.high + 0.095 * taste, 0.026 * s, (a === 'coffee' ? 0.107 : -0.083) * taste);
        rig.rest(0.49 * taste * w);
        break;
      }
      const high = (1 + Math.sin(t * 2.51)) * 0.5;
      // 筷子的原节拍也用于拉面店。家中用餐在落筷后略微点头。
      reach(1, 0.097, -0.042, 0.155);
      reach(-1, -0.11 + 0.023 * c, -0.079 + 0.172 * high, 0.16);
      const taste = a === 'dine' ? beat(t % 7.51, 0.97, 1.42, 1.62, 2.03) : 0;
      glance(0.135 - 0.098 * high + 0.128 * taste, -0.069 * taste, 0.042 * c);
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
      glance(-0.053, stroke.x * 0.643, 0.143 * beat(t % 9.3, 1.61, 2.38, 2.96, 3.81));
      break;
    }
    case 'watch':
      // 无住宅家具中心的参观站点。
      glance(-0.117, 0.168 * Math.sin(t * 1.1), 0.037 * s);
      reach(-1, -0.061, 0.063, 0.142);
      break;
    case 'billiards': {
      const thrust =
        Math.max(0, Math.min(1, ((t % 7.1) - 0.724) / 0.233)) - smooth(((t % 7.1) - 1.04) / 1.42);
      rig.bend('Spine', 0.218 * w, -0.11 * w);
      rig.hand(-1, -0.061, 0.544, -0.051 + 0.152 * thrust, w);
      rig.hand(1, -0.031, 0.512, 0.157, w);
      const track = beat(t % 7.1, 1.01, 1.42, 2.44, 3.13);
      glance(0.176 - 0.148 * track, 0.156 - 0.363 * track);
      break;
    }
    case 'chalk': {
      const rub = beat(t % 6.27, 0.08, 0.54, 2.06, 2.62);
      reach(-1, -0.084, 0.012, 0.125);
      reach(1, 0.05 + 0.039 * rub * Math.sin(8.12 * t), 0.079 + 0.035 * rub * Math.cos(8.12 * t), 0.14);
      glance(0.063 + 0.108 * rub, 0.162 * rub);
      break;
    }
    case 'browse':
      // 便利店沿用俯身前的胸口参考点，双手不随脊柱再次前移。
      chest = rig.joint('Chest');
      rig.bend('Spine', (0.135 + 0.093 * s) * w);
      for (const sign of [-1, 1]) reach(sign, sign * (0.091 + 0.043 * c), -0.046 + 0.083 * s, 0.154);
      glance(0.143, 0.056 * c);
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
    // 把坐好的模型先换到椅篮的转轴，再随椅篮俯仰；上身稍稍反向平衡。
    const { pitch, y, z } = swingPose(t, w);
    const c = Math.cos(pitch), s = Math.sin(pitch), pos = rig.model.position;
    const dy = pos.y - cradle.y, dz = pos.z + cradle.hipZ - cradle.z;
    rig.model.rotation.x = pitch;
    pos.y = y + c * dy - s * dz;
    pos.z = z + s * dy + c * dz - cradle.hipZ;
    rig.bend('Spine', -pitch * 0.97);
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
// 躺椅的腿垫是平的。仰起鞋尖，用各自后跟到踝点的高度接住脚，膝盖留一点弯度。
function reclineFeet(rig, site, phase) {
  const weight = smooth((phase - 0.19) / 0.29);
  if (!weight) return;
  const pitch = -1.05;
  for (const sign of [-1, 1]) {
    const side = sign > 0 ? 'L' : 'R';
    const hip = rig.joint('Thigh' + side);
    const reach = (rig.bones['Shin' + side].position.length() + rig.bones['Foot' + side].position.length()) *
      rig.model.scale.x - 0.009;
    const y = site.height + rig.sole(sign, pitch) + 0.068 * Math.sin(phase * Math.PI);
    const z = Math.sqrt(Math.max(0, reach * reach - (y - hip.y) ** 2));
    rig.foot(sign, hip.x, y, hip.z + z, weight, pitch);
  }
}
// 躺下前把龙尾拨到右腿外侧。尾根先转，后段逐节舒开，保留原剪辑的尾尖摆动。
const tailRoll = [-1.66, 0.56, 0.31, 0.17, 0.17];
function restTail(rig, phase, pitch) {
  const tuck = smooth((phase - 0.14) / 0.38);
  if (!tuck) return;
  for (let i = 0; i < tailRoll.length; i++) {
    const bone = i ? 'Tail0' + i : 'TailRoot';
    // 在垫面的坐标系里转向，不让躯干后仰把整条尾巴翻到垫下。
    rig.bend(bone, -pitch, i ? 0 : 0.9 * tuck, tailRoll[i] * tuck);
    rig.bend(bone, pitch);
  }
}
// 卧推与休息的背部都从踏足位置平滑转到软垫。杠铃位于胸口前方，避开大头模型。
function recumbent(rig, p, site, t, w, lift) {
  if (site.action === 'sleep') return bedtime(rig, p, site, t);
  const weight = site.action === 'press';
  const shift = weight ? smooth((p.phase - 0.14) / 0.51) : smooth((p.phase - 0.18) / 0.6),
    tilt = smooth((p.phase - 0.43) / 0.55);
  const angle = weight ? -1.065 : -0.934;
  rig.sample('Idle', t);
  const stop = site.height + (weight ? 0.074 : 0.092);
  rig.pelvis(0, 0.328 + (stop - 0.328) * shift + 0.13 * Math.sin(Math.PI * shift), 0, angle * tilt);
  rig.bend('Neck', 0.24 * tilt);
  if (p.id === 'dragon-girl') {
    restTail(rig, p.phase, angle * tilt);
    // 两绺长发从肩后散到软垫两侧，避免向下穿过窄背板。
    const spread = (weight ? 0.44 : 0.32) * tilt;
    const sweep = (weight ? -0.45 : -0.33) * tilt;
    rig.bend('HairL', sweep, 0, spread);
    rig.bend('HairR', sweep, 0, -spread);
  }
  // 让裙后片跟着收腿铺向脚端，侧缝少折一些。前襟仍沿用原动作。
  const fold = smooth((p.phase - 0.22) / 0.43);
  for (let i = 3; i <= 9; i++) rig.bend('Skirt' + i, -(0.76 - 0.061 * (i - 6) ** 2) * fold);
  if (weight) {
    // 先收膝跨过短垫，再放下背部。扣除躯干已转过的角度，躺平时仍是原来的腿姿。
    const knees = smooth((p.phase - 0.2) / 0.29);
    const thigh = -0.767 * knees + (angle - 0.18) * (knees - tilt);
    for (const sign of [-1, 1]) {
      rig.grip(sign, 'press', press.grip * sign, press.start - press.drop * lift, press.z - bench.hipZ, w);
      rig.bend(sign > 0 ? 'ThighL' : 'ThighR', thigh, 0, 0.217 * sign * knees);
      rig.bend(sign > 0 ? 'ShinL' : 'ShinR', 1.122 * knees);
    }
  } else {
    reclineFeet(rig, site, p.phase);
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
  rig.bend('Head', (-0.048 + 0.139 * beat(t % 9.5, 1.54, 2.06, 2.57, 3.21)) * w);
  for (const sign of [-1, 1]) {
    const [x, y, z] = pedal(-sign, angle);
    rig.foot(sign, -x, y + bike.tread + rig.sole(sign), bike.z - z, w);
    rig.grip(sign, 'cycle', sign * bike.grip, bike.bar, bike.reach, w);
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
        if (site.center && site.action === 'run')
          rig.bend('Head', (0.133 * beat(t % 10.41, 0.48, 0.93, 1.44, 2.07) - 0.082) * w);
        root.position.y += site.height * smooth(p.phase * 3.67);
        break;
      }
      default:
        rig.sample('Idle', clipClock(p, clock));
        if (site.cup || site.kind === 'easel')
          root.position.y += site.height * smooth((p.phase - 0.156) / 0.376);
        if (site.center && site.action === 'spin') root.position.y += site.height * rise(p.phase, 0.22, 0.53);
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
