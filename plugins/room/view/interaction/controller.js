import { serving } from '../life/contact.js';
import { inOpenCabin, liftReading } from '../life/lift.js';
import { lightTouch, curtainGrip, recordCue } from '../life/action-timing.js';
import { hero } from '../life/roster.js';
import { smooth } from '../life/movement.js';
import { tours, footbridges, visitorHeight } from '../city/visit-paths.js';
import { moveStroke, sampleReaction, strokeAt } from './motion.js';
import { bearing, facing } from './facing.js';

const transit = new Set(['return', 'greet', 'stepBack', 'aside', 'visitEntry', 'visitRing', 'leave',
  'liftOut', 'homeEntry', 'departShop', 'reception', 'receptionEnd']);
const restful = new Set(['sit', 'relax', 'sunbathe']);
const pausable = new Set([...restful, 'play', 'sip', 'coffee', 'read', 'readSeat', 'watch']);
const equipment = new Set(['press', 'cycle', 'run', 'liftPair', 'curl', 'reach', 'billiards', 'shower']);

// 只约束通行段。公园桥上已到固定观景位时可以近景，步行过桥时不能拦路。
function shopPassage(p, place) {
  const tour = tours[place];
  const door = tour ?? (place === 'ramen' ? { x: -1.976, z: 3.701 } : { x: 3.017, z: 4.668 });
  if (Math.hypot(p.x - door.x, p.z - door.z) < 0.93) return true;
  if (!tour) return false;
  if (footbridges[place] && visitorHeight(place, p.x, p.z) > 0.02) return true;
  const dx = Math.sin(p.yaw) * 0.24, dz = Math.cos(p.yaw) * 0.24;
  return Math.abs(visitorHeight(place, p.x + dx, p.z + dz) -
    visitorHeight(place, p.x - dx, p.z - dz)) > 0.05;
}

// 上下楼、通行和交接班时优先保证原有路线畅通。
function passing(p, state, shifts, place) {
  if (!p || p.hidden || p.step || p.leg?.target?.stair || p.mode === 'greeting') return true;
  if (shifts?.commute(p.id) || shifts?.busy(p.id)) return true;
  const { leaving, homecoming, visit, store, party } = state;
  const host = party?.[0] === p;
  if (homecoming || store?.leaving || (leaving && (leaving.group || !host))) return true;
  if (visit?.stage === 'ring' || (visit?.stage === 'inside' && (host || !p.welcomed))) return true;
  if ([p.job, p.job?.next, p.next].some((job) => job && (transit.has(job.kind) || job.shift))) return true;
  if (p.mode !== 'walk') return false;
  if (p.job?.commute || p.job?.yielding || p.job?.cross || p.job?.kind === 'detour') return true;
  if (p.job?.kind === 'shop') return shopPassage(p, place);
  return !!(!p.leg && p.route?.[0]?.stair);
}

// 判断停步后是否会挡住同层走来的角色。
function roomToStand(p, state) {
  return state.party.every((q) => {
    if (q === p || q.hidden || p.level !== q.level || q.mode !== 'walk') return true;
    const dx = p.x - q.x, dz = p.z - q.z;
    return Math.hypot(dx, dz) > 1.03 || dx * Math.sin(q.yaw) + dz * Math.cos(q.yaw) < 0;
  });
}

// 使用家具时只放行空手观察和已经收手的动作，其他操作保留接触与朝向。
function handsFreeAt(action, t) {
  switch (action) {
    case 'art': case 'watch': case 'mirror': case 'smell': return true;
    case 'lamp': case 'light': return !lightTouch(t);
    case 'curtain': return !curtainGrip(t);
    case 'listen': return t > 0 && !recordCue(t);
    default: return false;
  }
}

// 大地图始终由街区模拟决定何时走、何时停。只有住宅和独立地点可申请互动暂停。
function pauseKind(p, place, site, state) {
  if (place === 'map') return null;
  if (p.next || p.delay || p.carry || p.chore || p.blocked > 0) return null;
  if (p.mode === 'idle' || p.mode === 'walk') {
    if (p.mode === 'walk' && (!p.job || p.job.next)) return null;
    if (!roomToStand(p, state)) return null;
    return p.mode;
  }
  if (p.mode !== 'use' || !site || p.phase !== 1 || p.site !== site.id ||
      p.job?.kind !== (place === 'home' ? 'activity' : 'shop') ||
      p.walking || site.hall) return null;
  // 站在家具旁看画、收手后驻足，生活状态仍是 use。只允许在平地空手回身。
  if (place === 'home' && site.clip === 'Idle' && !site.height && !site.cup &&
      handsFreeAt(site.action, p.time)) return 'stand';
  if (!pausable.has(site.action)) return null;
  if (site.cup && serving(site.cup, p.phase, p.time).high > 0.6) return null;
  return 'use';
}

// 近景资格与暂停资格独立。例如咖啡馆里可以观察饮用动作，但不冻结手里的道具。
export function interactionContext({ id, p, site, place, staff = false, state, shifts, generation, rig, camera }) {
  const restricted = !!(staff || passing(p, state, shifts, place));
  // 乘客暂时退出行走队列，门开时仍有实际站位。出厢前的 mode 也是 walk。
  const passenger = place === 'home' && !staff && p?.hidden && inOpenCabin(p, liftReading(state));
  const closeup = place !== 'map' && !restricted;
  const action = site?.action;
  const pause = restricted ? null : pauseKind(p, place, site, state);
  const walking = p?.mode === 'walk';
  const free = !!pause && (pause !== 'use' || restful.has(action) || action === 'watch');
  const t = p?.mode === 'use' ? p.time : p?.heldFor ?? 0;
  const cup = site?.cup ? serving(site.cup, p.phase, t) : null;
  const head = cup ? 0.58 * (1 - cup.high * cup.lift) : free ? 1 : restricted ? 0.59 : 0.76;
  const busy = !!(p?.carry || p?.chore || equipment.has(action) || cup?.high > 0.6 ||
    (walking && !pause) || p?.mode === 'enter' || p?.mode === 'exit');
  return {
    id, p, site, place, staff, generation, rig, camera, restricted, closeup, passenger,
    pause, canPause: !!pause, brief: restricted || place === 'map' || busy,
    focused: ['type', 'read', 'readSeat', 'play', 'write', 'paint'].includes(action),
    limits: { free, head, walking, seated: site?.clip === 'Sofa' || site?.clip === 'Bench',
      sleep: action === 'sleep', camera },
  };
}

// 共用动作按上次回应轮换。龙娘只有额外的动作选择，不另建性格表或日程。
export function resolveReaction(intent, context, mood, index = 0) {
  const { limits, focused, brief } = context;
  const pet = intent.kind === 'stroke';
  const startled = ['horn', 'ear', 'tail', 'wing', 'ornament'].includes(intent.part);
  const repeat = intent.count > 1;
  const tired = (mood?.irritation ?? 0) >= 0.42 || intent.count >= 5;
  const warm = (mood?.pleasure ?? 0.5) > 0.55;
  const energy = (mood?.energy ?? 0.5) - 0.5;
  const previous = mood?.lastReaction;
  const dragon = intent.id === hero;
  let motion = 'nod', icon = 'happy';
  if (limits.sleep) {
    motion = 'rest';
    icon = 'sleep';
  } else if (pet) {
    motion = 'stroke';
    icon = 'love';
  } else if (brief) {
    icon = repeat ? 'excited' : 'happy';
  } else if (tired || (focused && repeat)) {
    motion = 'glance';
    icon = 'think';
  } else if (startled || repeat) {
    motion = dragon && limits.free ? 'peek' : 'wonder';
    icon = 'excited';
  } else if (intent.part === 'cheek' || intent.part === 'head') {
    motion = dragon && limits.free && intent.part === 'cheek' ? 'cup' : 'tilt';
    icon = intent.part === 'cheek' ? 'love' : 'calm';
  } else if (focused) {
    motion = previous === 'tilt' ? 'nod' : 'tilt';
    icon = context.site.action === 'play' ? 'music' : 'think';
  } else if (limits.free) {
    const options = ['wave', 'tilt', 'bow', 'wonder'];
    const preferred = warm ? (dragon ? 'cup' : 'bow') : null;
    if (preferred && preferred !== previous) motion = preferred;
    else if (previous) motion = options[(options.indexOf(previous) + 1) % options.length];
    else motion = options[index % options.length];
    if (dragon && motion === 'wonder') motion = 'peek';
    icon = warm ? 'love' : motion === 'wonder' || motion === 'peek' ? 'excited' : 'happy';
  } else if (previous === 'nod') motion = 'tilt';
  return {
    motion, icon, dragon, tired, part: intent.part,
    soundKey: limits.sleep ? null : pet ? 'pet' : startled || repeat ? 'surprise' : 'greet',
    pause: context.canPause,
    brief,
    tempo: (1 + energy * 0.44) * (tired ? 0.87 : 1),
    amplitude: (1 + energy * 0.53) * (tired ? 0.78 : 1),
  };
}

// 根据角色当前面向选择离玩家较近的一只手。只在开场取一次角度，避免转镜时左右手交换。
function attention({ camera, p }, serial) {
  const angle = bearing(p, camera);
  const side = Math.abs(angle) > 0.075 ? Math.sign(angle) : serial % 2 ? 1 : -1;
  return { side, turn: Math.min(1, Math.abs(angle) / 1.55) };
}

// 只存切换瞬间的两种眼神强度。星光未熄时改为摸头，沿用原相位并交叉淡化。
function eyeFrame(eyes, now) {
  if (!eyes || now >= eyes.end) return;
  const { kind, start, end, release, from } = eyes;
  const span = end - start, pet = kind === 'heart';
  // 临近回应截止的抚摸按剩余时间压缩起落，不能把退场拖到下一轮。
  const enter = smooth((now - start) / (pet ? Math.min(180, span * 0.3) : 180));
  const fade = smooth((end - now) / (pet ? Math.min(500, span * 0.45) : 500));
  const settle = release == null ? 1 : smooth(1 - (now - release) / 320);
  const target = enter * fade * settle;
  const star = (from?.star ?? 0) * (1 - enter) + (pet ? 0 : target);
  const heart = (from?.heart ?? 0) * (1 - enter) + (pet ? target : 0);
  const weight = star + heart;
  if (weight > 0) return {
    kind, weight, star, heart, age: Math.max(0, (now - eyes.phase) / 1000),
    heartAge: heart > 0 ? Math.max(0, (now - eyes.heartPhase) / 1000) : 0,
  };
}

// 手势、回应和暂停有各自的结束时刻。只有模拟子步可以消耗暂停，跨过截止点的慢帧仍按子步分摊。
export function createController({ emotion, sound } = {}) {
  let round, track, hold, lastPause, serial = 0, volume = 0;
  let enabled = true, moods = true, audible = true;
  // 按开关联动处理正在进行的回应、情绪记录和音量。
  function configure(prefs) {
    enabled = prefs.interactionEnabled !== false;
    moods = enabled && prefs.interactionEmotion !== false;
    audible = enabled && prefs.interactionSound !== false;
    if (!enabled) cancel();
    if (!moods) emotion?.clear();
    setVolume(volume);
  }
  // 保留宿主音量，关闭互动音效时单独静音。
  function setVolume(value) {
    volume = value;
    sound?.set(audible ? value : 0);
  }
  // 只将当前会话的生活事件送入已启用的情绪模拟。
  function event({ id, event }, now) {
    if (moods) emotion?.apply(id, event, now);
  }
  // 解除局部暂停，提前中断转身时同步终止姿态。
  function releaseHold(interrupted = true) {
    if (!hold) return;
    if (interrupted && hold.angle != null && hold.round === round) cancel();
    else hold = null;
  }
  // 每个模拟子步重新确认人物、路线和可暂停状态。
  function shouldHold(p, { state, shifts, at }) {
    if (!hold || p.id !== hold.id) return false;
    const { place, site, pause } = hold;
    if (at >= hold.end || p !== hold.p || p.job !== hold.job || state.place !== place ||
        (pause === 'walk' && hold.route !== p.route) ||
        passing(p, state, shifts, place) || pauseKind(p, place, site, state) !== pause) {
      releaseHold(at < hold.end);
      return false;
    }
    if (at < hold.start) return false;
    // 每个半步的两端两脚同时落地。先走完这一步，保持路点、朝向和已经走过的真实距离。
    if (pause === 'walk' && p.walking && hold.stopped == null) {
      const phase = p.gait % 0.5;
      if (phase > 0.03 && phase < 0.47) return false;
    }
    if (hold.stopped == null) {
      hold.stopped = at;
      if (pause !== 'use' && hold.round === round)
        hold.angle = bearing(p, hold.camera);
      lastPause = { p, job: p.job, time: p.time };
    }
    return true;
  }
  shouldHold.release = (p) => {
    if (!p || hold?.p === p) releaseHold();
  };
  // 记录原任务和截止时间，防止连点反复暂停同一个动作。
  function pauseActor(ctx, count) {
    const { id, p, site, place } = ctx;
    if (!ctx.pause || count > 1 ||
        (lastPause?.p === p && lastPause.job === p.job && lastPause.time === p.time)) return;
    hold = { id, p, job: p.job, route: p.route, pause: ctx.pause, site, place,
      start: round.start, end: round.end, camera: ctx.camera, round };
  }
  // 比较角色实例、工作身份和场景代次，防止回应串到另一人。
  function matches(ctx) {
    return !!round && !!ctx && ctx.id === round.id && ctx.p === round.p && ctx.staff === round.staff &&
      ctx.place === round.place && ctx.generation === round.generation;
  }
  // 一起结束动作、抚摸、暂停和当前声音。
  function cancel() {
    round = track = hold = null;
    sound?.stop();
  }
  // 按人物和时限合并连点，新一轮才允许暂停和播放提示音。
  function accept(intent, ctx) {
    if (!enabled || !ctx || intent.id !== ctx.id || (intent.kind !== 'tap' && !ctx.closeup)) return null;
    const { id, kind, at, count = 1 } = intent;
    const same = matches(ctx) && at < round.end;
    if (!same) cancel();
    // 在更新动作前记住原来的眼神。第二下点击不能让眼睛先突然睁圆再缩回。
    const pet = kind === 'stroke' && intent.part === 'head';
    const mark = id === hero && !ctx.brief && !ctx.limits.sleep && (pet || (same && kind === 'tap' && count === 2));
    const prior = same && mark ? { icon: round.icon, motion: round.motion } : null;
    const mood = moods ? emotion?.apply(id, kind, at, { count, focused: ctx.focused }) : null;
    const response = resolveReaction(intent, ctx, mood, moods && emotion ? 0 : serial);
    if (moods) emotion?.remember?.(id, response.motion, at);
    if (same) {
      const from = sampleReaction(round, at, null, ctx.limits).pose;
      // 快速连点保留第一拍，后续用惊讶、收手或侧目回应。不能把新的动作排到本轮之后。
      const continueWave = round.motion === 'wave' && kind === 'tap' && at - round.start < 1350;
      const motion = continueWave ? 'wave' : response.motion;
      const follow = continueWave ? response.motion : null;
      const brief = round.brief;
      Object.assign(round, response, { motion, follow, brief, changed: at, count, from });
    } else {
      const { p, staff, place, generation } = ctx;
      round = {
        ...response, id, p, staff, place, generation, start: at, changed: at, count,
        roundId: ++serial, end: at + (response.brief ? 1100 : 4000), ...attention(ctx, serial),
      };
      pauseActor(ctx, count);
      if (audible && response.soundKey) sound?.play(serial, response.soundKey);
    }
    // 只借用转身动画，不向生活模拟申请暂停，避免乘客阻塞电梯或被隐藏分支撤销暂停。
    if (ctx.passenger && !round.passenger) {
      const { p, camera } = ctx;
      round.passenger = { p, stopped: at, end: round.end, base: p.yaw, angle: bearing(p, camera) };
    }
    track = kind === 'stroke' ? moveStroke(null, at, intent.dx ?? 0, intent.dy ?? 0) : null;
    // 连点间隔与同人判定沿用画布手势。星光和摸头只占本轮剩余时间，不延长回应或暂停。
    if (mark && !round.brief) {
      const from = eyeFrame(round.eyes, at);
      round.eyes = {
        kind: pet ? 'heart' : 'star', start: at, end: pet ? round.end : Math.min(round.end, at + 2000),
        phase: from ? round.eyes.phase : at, from, prior,
        // 爱心从首次摸头起跳。收势未完又摸到时接着原来的一拍。
        heartPhase: from?.heart > 0 ? round.eyes.heartPhase : at,
      };
    }
    return round;
  }
  // 更新抚摸轨迹，忽略松手后的迟到事件。
  function stroke(dx, dy, now) {
    if (track && !track.released) track = moveStroke(track, now, dx, dy);
  }
  // 松手后延续短暂的回正动作。
  function endStroke(now) {
    if (!track || track.released) return;
    track = moveStroke(track, now, 0, 0, true);
    // 快速划过也让爱心完整亮起并稍作停留。手部与头部的回正仍从松手当帧开始。
    if (round.eyes?.kind === 'heart') round.eyes.release = Math.max(now, round.eyes.start + 300);
  }
  // 回收已结束的回应，角色换场或换班时立即取消。
  function tick(now, ctx) {
    if (!round) return;
    if (!matches(ctx) || (!round.brief && ctx.restricted)) return cancel();
    if (track?.released && now - track.at >= 320) track = null;
    if (!track && now >= round.end) round = null;
  }
  // 逐帧计算眼神与转身权重，地图行进中只叠加回眸。
  function sample(id, now, ctx) {
    if (!matches(ctx) || id !== round.id || (!round.brief && ctx.restricted)) return null;
    if (!track && now >= round.end) return null;
    const sample = sampleReaction(round, now, track && strokeAt(track, now), ctx.limits);
    if (ctx.place === 'map') {
      if (ctx.limits.walking || ctx.p?.walking) {
        // 转弯时跟随镜头，接近正后方时保留初次回望的方向，连点不重启。
        const angle = bearing(ctx.p, ctx.camera);
        const rear = smooth((Math.abs(angle) - 2.61) / 0.48);
        const yaw = Math.max(-0.68, Math.min(0.68, angle));
        sample.headTurn = (yaw * (1 - rear) + round.side * 0.68 * rear) *
          smooth(sample.age / 0.22) * smooth(sample.left / 0.31);
      }
      return sample;
    }
    if (round.eyes && !ctx.brief && !ctx.limits.sleep) {
      sample.specialEyes = eyeFrame(round.eyes, now);
      if (now < round.eyes.start + 180) sample.priorEyes = round.eyes.prior;
    }
    const rider = round.passenger;
    if (rider) {
      if (ctx.passenger) {
        // 刚进厢时原模拟还在转向轿门，按新的脚下朝向修正剩余转角。
        if (rider.base !== ctx.p.yaw) {
          rider.base = ctx.p.yaw;
          rider.angle = bearing(ctx.p, ctx.camera, rider.angle);
        }
        sample.facing = facing(rider, ctx.camera, now, 1);
        rider.yaw = sample.facing?.yaw ?? 0;
      } else if (rider.yaw) {
        // 轮到本人出厢时立即交回双脚，只把上帧的朝向平滑收回。
        rider.released ??= now;
        const span = Math.min(220, rider.end - rider.released);
        sample.releaseYaw = rider.yaw * smooth(1 - (now - rider.released) / span);
      }
      return sample;
    }
    const stopped = hold?.round === round && hold.stopped != null &&
      hold.pause === ctx.pause && hold.angle != null;
    if (ctx.limits.walking || stopped) {
      const stop = stopped ? hold.stopped : null;
      sample.planted = stop == null ? 0 :
        smooth((now - stop) / 120) * smooth((round.end - now) / 130);
      sample.limits = { ...ctx.limits, free: ctx.limits.free && sample.planted > 0 };
      if (stopped && sample.limits.free)
        sample.facing = facing(hold, ctx.camera, now, sample.planted);
    }
    return sample;
  }
  // 视图关闭时释放音频并清空本轮互动记忆。
  function close() {
    enabled = audible = moods = false;
    cancel();
    lastPause = null;
    emotion?.clear();
    sound?.close();
  }
  return {
    accept, tick, sample, stroke, endStroke, cancel, shouldHold, event, configure, setVolume, close,
    prime: () => { if (audible) sound?.prime(); },
    get activeId() { return round?.id; },
  };
}
