import { entrance, itemById } from '../layout.js';
import { hero, neighbors } from './roster.js';
import { point, distance, clearFirstStep } from './routes.js';
import { homeStart, returnStops } from './home.js';
import { meetingPlace, shareActivity, conversations } from './gathering.js';
import { advanceLift, canBoard, comeUp, toLobby, requestLift, cabinSpot } from './lift.js';
import { beginRoutine, pourDrink, sips, endRoutine, handleClothes, isChore, choreStation } from './routines.js';
import { allStations } from './stations.js';
import {
  person,
  phase,
  walk,
  advanceWalk,
  finishFlight,
  turn,
  occupied,
  mountTime,
  activityPoint,
} from './movement.js';

const host = point(...entrance.host),
  threshold = point(...entrance.threshold),
  lift = point(...entrance.lift);
const passing = point(10.46, 0.276),
  through = point(9.47, 0.283),
  waiting = point(...entrance.waiting);
const interests = [
  [
    'sofa',
    'desk',
    'shelf',
    'table',
    'console',
    'light',
    'bed',
    'swing',
    'telescope',
    'outA',
    'tea',
    'basin',
    'record',
    'seatE',
    'studyPlant',
  ],
  [
    'runner',
    'cycle',
    'station',
    'yoga',
    'rack',
    'barA',
    'bar',
    'billiards',
    'guestBook',
    'gymBench',
    'guestBed',
  ],
  [
    'grand',
    'studyTable',
    'globe',
    'libraryA',
    'canvas',
    'gardenSofa',
    'skyA',
    'gardenTree',
    'musicRug',
    'gardenTable',
  ],
];
// 入户按门扇的实际旋转半径错开。侧身让门时客人从主人北侧经过。
const aside = point(9.883, 1.071);
// 首层日常行为与邻居共用同一个通行规则。上楼后倾向连续使用同一层的设施。
export function household(state, { nav, find, random, event, depart, shifts, held, release }) {
  // 未占用的家具或灯。坐具和对应设备的编号可以不同，预留的是实际使用的位置。
  function owner(p, site) {
    if (!site) return false;
    return state.party.find((q) => {
      if (q === p || q.hidden) return false;
      const s = find(q.site ?? q.job?.site);
      return s && (s.slot === site.slot || (s.level === site.level && distance(s.goal, site.goal) < 0.694));
    });
  }
  // 桌和吧台只在分配时选座。路上、使用和起身期间固定占用同一把椅子。
  function available(p, id) {
    if (id === 'table' || id === 'bar') return find(id, (s) => !owner(p, s));
    const s = find(id);
    return s && !owner(p, s) ? s : null;
  }
  // 两跑楼梯和二楼回转平台共用通行权。等在原房间，不能站在对面出口堵住正在上楼的人。
  function climbing(other) {
    return (
      other.mode === 'walk' && (other.step || other.leg?.target.stair || other.route.some((v) => v.stair))
    );
  }
  // 临时占用只影响寻路，不改写原始布局或站点可达性。
  function path(p, target, extra) {
    const others = state.party.filter((q) => q !== p && !q.hidden && (q.mode !== 'walk' || q === extra));
    return nav.route(p, target, (level) => {
      const avoid = others
        .flatMap((q) => (q.pose ? [q, q.pose] : [q]))
        .filter((q) => q.level === level && distance(q, p) > 0.539 && distance(q, target) > 0.65);
      if (!avoid.length) return null;
      return (x, z) => avoid.some((q) => (q.x - x) ** 2 + (q.z - z) ** 2 < 0.697 ** 2);
    });
  }
  // 入户和离场时由同一排队流程控制门，用户不能让门在队伍中间关闭。
  function door(open) {
    if (state.door === open) return;
    state.door = open;
    if (open) state.doorReady = state.clock + 0.682;
    else delete state.doorReady;
    event('door', open);
  }
  // 只有要穿过这道门的人走到门禁旁才开门。两侧的停步线都在门扇转动半径之外。
  function approachingDoor(p, dt) {
    const job = p.job;
    if (!job || p.level !== 1 || p.x < 9.3) return false;
    const outward = job.kind === 'liftOut' || (job.kind === 'activity' && job.outside && job.cross);
    const inward = job.kind === 'homeEntry' || job.kind === 'return';
    if (!outward && !inward) return false;
    const near = outward ? distance(p, host) < 0.105 : Math.hypot(p.x - waiting.x, p.z - waiting.z) < 0.134;
    if (near && !state.door) door(true);
    if (!near || state.clock >= (state.doorReady ?? 0)) return false;
    p.walking = false;
    turn(p, outward ? Math.PI : 0, dt);
    return true;
  }
  // 人已经穿过入户门才关门，后方正在排队的队员不被挡在门外。
  function clearDoorway() {
    if (
      !state.door ||
      state.clock < (state.doorReady ?? 0) + 0.5 ||
      ['inside', 'ring'].includes(state.visit?.stage)
    )
      return;
    if (state.party.some((p) => !p.hidden && p.level === 1 && p.x > 9.12 && p.z > -1.5 && p.z < 1.108))
      return;
    if (state.homecoming && state.party.some((p) => p.job?.kind === 'homeEntry' && (p.hidden || p.x > 9.18)))
      return;
    door(false);
  }
  // 只有正式进屋后的邻居才能使用家具。
  function randomStation(p) {
    const level = random() < 0.52 ? p.level : 1 + Math.floor(random() * 3);
    const preferred = random() < 0.76;
    for (const list of preferred ? [interests[level - 1], allStations] : [allStations]) {
      const start = Math.floor(random() * list.length);
      for (let i = 0; i < list.length; i++) {
        const id = list[(start + i) % list.length];
        if (id === p.last || (!itemById.has(id) && p.id !== hero && random() < 0.26)) continue;
        const s = available(p, id);
        if (!s || s.slot === p.last || s.hall || isChore(s)) continue;
        if (list !== allStations && s.level !== level) continue;
        if (s.level !== p.level && state.party.some(climbing)) continue;
        return id;
      }
    }
    return null;
  }
  // 改道时完整起身。梯上先落到下一平台，避免侧穿楼层或在空中转向。
  function schedule(p, job) {
    // 正在穿越门槛时先完成这段路线，同一时间只保留最后一条指令。
    if (p.mode === 'walk' && p.job?.kind === 'return') {
      p.job.next = job;
      return;
    }
    if (p.site) {
      p.next = job;
      if (p.mode !== 'exit') {
        p.heldFor = p.mode === 'use' ? p.time : 0;
        phase(p, 'exit');
      }
      return;
    }
    if (p.mode === 'walk' && finishFlight(p)) {
      p.job = { kind: 'redirect', next: job };
      return;
    }
    assign(p, job);
  }
  // 空闲后再指定目标，不能反复预留被朋友使用的器械。
  function idle(p, seconds) {
    p.job = p.site = p.next = p.pose = p.leg = p.step = null;
    p.route = [];
    p.phase = 0;
    phase(p, 'idle', seconds);
  }
  // 依据真实所在的区域安排入口和出口。玄关外的物件遵守同样的开门过程。
  function assign(p, job) {
    if (!job) {
      idle(p, 0.7 + random() * 2.5);
      return;
    }
    p.next = null;
    p.pose = null;
    const { kind, site } = job;
    // 撤销后先在当前安全位置休息，不回到上一件家具，也不强制回到出生点。
    if (kind === 'rest') {
      if (p.id === hero) state.outing = Math.max(state.outing, state.clock + 6.45);
      idle(p, 4.75);
      return;
    }
    const service = job.service ?? site;
    const choose = service === 'table' || service === 'bar';
    const s = choose ? available(p, service) ?? find(service) : find(site);
    if (choose && s) job = { ...job, service, site: s.slot };
    if (kind === 'activity' && !s) {
      idle(p, 1);
      return;
    }
    if (p.level === 1 && p.x > 9.3 && !job.outside && (p.z < entrance.doorZ || p.job?.outside)) {
      if (s?.hall && s.action !== 'out') {
        walk(p, [waiting, s.access], { ...job, outside: true });
        return;
      }
      walk(p, [waiting, threshold, passing, through, point(...entrance.landing)], {
        kind: 'return',
        next: job,
      });
      return;
    }
    if (s && owner(p, s)) {
      if (p.id === hero && job.manual) {
        p.job = job;
        phase(p, 'queue', 0.69);
      } else idle(p, 1.3 + random());
      return;
    }
    const destination = job.target ?? (s?.hall ? host : s?.access);
    if (!destination) {
      idle(p, 1);
      return;
    }
    if (destination.level !== p.level && state.party.some((q) => q !== p && climbing(q))) {
      idle(p, 0.45);
      p.job = job;
      phase(p, 'queue', 0.45);
      return;
    }
    const route = path(p, destination);
    if (!route) {
      idle(p, 1.3);
      return;
    }
    walk(p, route, job);
  }
  // 获取站点时再次复核独占条件，防止两人在途中同时收到设备指令。
  function enter(p, s) {
    if (!s) {
      idle(p, 1);
      return;
    }
    const other = owner(p, s);
    if (other && other.mode !== 'queue' && other.site) {
      const job = p.job;
      idle(p, 1.1);
      if (p.id === hero && job.manual) {
        p.job = job;
        phase(p, 'queue', 0.83);
      }
      return;
    }
    p.site = s.id;
    p.phase = 0;
    p.last = s.id;
    beginRoutine(state, p, s);
    phase(p, 'enter');
    event('arrive', p);
  }
  // 门口到室内走同一条折线，后面的人等前面的人离开门槛才起步。
  function invite() {
    const v = state.visit;
    v.stage = 'inside';
    v.time = 0;
    // 完成开门才确定聚会方式，首次围桌用餐，此后轮换客厅和阳台。
    v.meeting = state.meetings ?? 0;
    state.meetings = (v.meeting + 1) % 3;
    for (const [i, p] of state.party.slice(1).entries()) {
      const approach = i ? [] : [point(10.429, -1.013)];
      walk(
        p,
        [...approach, threshold, passing, through, point(...entrance.landing)],
        { kind: 'visitEntry', index: i },
        i * 0.427,
      );
    }
    event('invite');
  }
  // 访客走进室内才分配家具，避免对门外队伍启动跨层寻路。
  function welcome(p, index) {
    const seat = meetingPlace(state.visit, index + 1, find);
    const site = available(p, seat) ? seat : randomStation(p);
    assign(p, { kind: 'activity', site, shared: true });
  }
  // 行程完成后依据目标切换到动作或下一段行走。
  function arrived(p) {
    const job = p.job,
      s = find(job?.site, job);
    switch (job?.kind) {
      case 'redirect':
        assign(p, job.next);
        break;
      case 'detour':
        idle(p, 1.723);
        if (job.next) {
          p.job = job.next;
          phase(p, 'queue', 1.723);
        }
        break;
      case 'activity':
        if (!s) idle(p, 1);
        else if (s.hall && !job.outside) {
          walk(p, [passing, threshold, waiting, s.access], { ...job, outside: true, cross: true });
        } else if (s.action === 'out') {
          idle(p, 0.5);
          depart();
        } else enter(p, s);
        break;
      case 'return':
        door(false);
        assign(p, job.next);
        break;
      case 'visitRing':
        phase(p, 'wait');
        break;
      case 'greet':
        phase(p, 'wait');
        break;
      case 'stepBack':
        door(true);
        walk(p, [aside], { kind: 'aside' }, 0.73);
        break;
      case 'aside':
        phase(p, 'greeting');
        p.yaw = 2.67;
        if (state.visit) invite();
        else idle(p, 2);
        break;
      case 'visitEntry':
        p.welcomed = true;
        welcome(p, job.index);
        break;
      case 'reception':
        phase(p, 'wait');
        p.yaw = 0.21;
        break;
      case 'leave':
        if (job.shift) {
          // 上班前在玄关转身挥手，室内其他人无需跟着离场。
          const lead = state.party[0];
          p.yaw = Math.atan2(lead.x - p.x, lead.z - p.z);
          phase(p, 'greeting');
        } else toLift(p);
        break;
      case 'liftOut':
        // 旧存档把电梯前的等候点当作终点。接上进厢段，不能在门外突然消失。
        if (p.z > -5.6) {
          walk(p, [boardingSpot(p)], job);
          break;
        }
        if (job.shift) toLobby(state);
        p.hidden = true;
        phase(p, 'away');
        break;
      case 'homeEntry':
        idle(p, 0.6 + job.index);
        break;
      default:
        idle(p, 1.35);
    }
  }
  // 同伴先到后排，龙娘最后进厢，站在靠门一侧。单独去上班的朋友使用中间位置。
  function boardingSpot(p) {
    const e = state.leaving;
    if (!e) return cabinSpot(0, 1);
    const count = state.party.length - (e.group ? 0 : 1);
    const index = state.party.indexOf(p);
    return cabinSpot(index === 0 ? 0 : count - index, count);
  }
  // 过门和乘电梯都沿用同一条走廊，延迟到门扇开启后再穿过。
  function toLift(p) {
    const job = { kind: 'liftOut', group: p.job.group };
    if (p.job.shift) job.shift = true;
    walk(p, [through, host, passing, threshold, waiting, lift, boardingSpot(p)], job);
  }
  // 进门前排错开等候点，三人都在电梯到门之间，门帘未打开时不越过门槛。
  function visit(ids) {
    if (
      state.place !== 'home' ||
      state.visit ||
      state.party.length !== 1 ||
      state.leaving ||
      state.door ||
      state.party[0].x > 9.3
    )
      return false;
    const candidates = neighbors.filter(shifts.free);
    const count = 1 + Math.floor(random() * 3);
    if (!ids)
      ids = Array.from(
        { length: count },
        () => candidates.splice(Math.floor(random() * candidates.length), 1)[0],
      );
    if (
      !ids.length ||
      ids.length > 3 ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !neighbors.includes(id) || !shifts.free(id))
    )
      return false;
    state.visit = { stage: 'lift', time: 0, after: null };
    comeUp(state, false);
    for (const [i, id] of ids.entries()) {
      const p = person(id, cabinSpot(i, ids.length));
      p.hidden = true;
      state.party.push(p);
      const approach =
        i === 0 ? [point(9.725, -1.635), point(...entrance.caller)] : [point(10.71, -1.61 - 0.83 * (i - 1))];
      walk(p, [lift, point(10.54, -3.47), ...approach], { kind: 'visitRing', index: i, fromLift: true });
    }
    event('visitor');
    return true;
  }
  // 只有第一位来客按铃；所有人通过后才解除自动开门占用。
  function conclude() {
    const v = state.visit;
    if (v?.stage !== 'inside' || !state.party.slice(1).every((p) => p.welcomed)) return;
    door(false);
    v.stage = 'stay';
    v.time = 0;
    v.duration = 130 + random() * 115;
    const lead = state.party[0];
    idle(lead, 0.6);
    // 迎客期间积压的电梯指令仍要让全队排队下楼，不能在抵达电梯按钮时跳到地图。
    if (v.after?.site === 'lift') leave(true, true);
    else assign(lead, v.after ?? { kind: 'activity', site: meetingPlace(v, 0, find), shared: true });
    v.after = null;
    event('welcome');
    for (const p of state.party) event('emotion', { id: p.id, event: 'welcome' });
  }
  // 用户指定优先于随机活动，迎客期间保留最后一次明确指令。
  function command(id) {
    const s = find(id);
    if (!s || state.place !== 'home' || state.leaving) return false;
    if (state.homecoming) {
      state.onReturn = id;
      return true;
    }
    const p = state.party[0],
      job = { kind: 'activity', site: id, manual: true };
    release?.(p);
    if (
      state.visit &&
      (['ring', 'inside'].includes(state.visit.stage) || (s.action === 'out' && state.visit.stage === 'lift'))
    ) {
      state.visit.after = job;
      return true;
    }
    const seated = (id === 'table' || id === 'bar') && find(p.site)?.match === id;
    if (p.mode === 'use' && (p.site === id || seated)) {
      if (p.site !== id) p.job.service = id;
      else delete p.job.service;
      // 已拨动的球、唱片不倒转，同一轮不重复摘果。换物件后再来仍从头开始。
      if (!s.cup && !isChore(s) && !['spin', 'listen', 'pick'].includes(s.action)) p.time = 0;
      return true;
    }
    if (s.action === 'out') return leave(true, true);
    schedule(p, job);
    event('command', id);
    return true;
  }
  // 走到门口时撤回操作，先走出门扇的扫掠区。楼梯上改道由原来的排队逻辑负责。
  function safePause(p) {
    const rest = { kind: 'rest' };
    if (p.mode === 'walk' && (p.job?.outside || p.job?.kind === 'liftOut') && p.x > 9.28) {
      const path = p.z < entrance.doorZ ? [waiting, threshold, passing, through] : [through];
      walk(p, [...path, point(...entrance.landing)], { kind: 'return', next: rest });
    } else schedule(p, rest);
  }
  // 只撤销玩家当前的指令，迎客、门槛与楼梯通行过程必须安全完成。
  function cancelActivity() {
    if (state.place !== 'home') return false;
    release?.(state.party[0]);
    state.onReturn = null;
    if (state.visit?.after) state.visit.after = null;
    const p = state.party[0];
    // 短暂停留不能马上又被过期的外出闹钟唤起。
    state.outing = Math.max(state.outing, state.clock + 8.5);
    if (state.homecoming || ['ring', 'inside'].includes(state.visit?.stage)) return true;
    const e = state.leaving;
    if (e?.group) {
      if (e.riding || state.party.some((q) => q.hidden || (q.job?.kind === 'liftOut' && q.z < -5.01))) {
        // 已经有人进入轿厢，不在门内拆开队伍，到达大堂后暂停。
        e.stopAfter = true;
        return true;
      }
      const leaving = state.party.find((q) => q.id === e.moving);
      state.leaving = null;
      if (state.party.length > 1) state.visit = { stage: 'stay', time: 0, duration: 91 };
      if (leaving && leaving !== p) safePause(leaving);
    }
    safePause(p);
    return true;
  }
  // 出行和告别共用真实楼梯、玄关与电梯。按队列逐位下楼，让门始终对准同一方向。
  function leave(group, manual = false) {
    if (state.leaving || state.place !== 'home' || (state.visit && state.visit.stage !== 'stay'))
      return false;
    if (!group && state.party.length === 1) return false;
    // 朋友先到电梯等候，跟随镜头里的龙娘最后离开。
    state.leaving = { group, manual, index: state.party.length > 1 ? 1 : 0 };
    state.visit = null;
    return true;
  }
  // 电梯出来后同一队伍依次回家。
  function returnHome(ids) {
    state.party = ids.map((id, i) => person(id, cabinSpot(i, ids.length)));
    state.place = 'home';
    state.leaving = null;
    state.visit = ids.length > 1 ? { stage: 'stay', time: 0, duration: 89 + random() * 91 } : null;
    state.homecoming = true;
    door(false);
    comeUp(state, true);
    const entry = point(...entrance.landing),
      floor = nav.grid(1),
      stops = returnStops(floor, ids.length);
    for (const [i, p] of state.party.entries()) {
      // 客厅的脚凳和盆栽可能沿用旧存档中的位置。先找互不重叠的空位，再按当前布局走过去。
      const dest = stops[i] ?? floor.nearest(entry) ?? entry;
      const part = nav.route(
        entry,
        dest,
        () => (x, z) => stops.some((q, n) => n < i && Math.hypot(x - q.x, z - q.z) < 0.677),
      ) ?? [];
      p.hidden = true;
      walk(p, [lift, waiting, threshold, passing, through, entry, ...part], {
        kind: 'homeEntry',
        index: i,
        fromLift: true,
      });
    }
    state.nextVisit = state.clock + 76 + random() * 66;
    state.outing = state.clock + 148 + random() * 160;
  }
  // 访客离场后从生活状态中移除，避免同时出现在小屋和街区。
  function processExit() {
    const e = state.leaving;
    if (!e) return;
    if (e.group && e.index === state.party.length && state.party[0].mode !== 'away') e.index = 0;
    const p = state.party[e.index];
    if (!p) {
      // 到齐、合门、逐层下行、在 1 楼停靠之后才交给街区。
      if (!e.riding) {
        toLobby(state);
        e.riding = true;
        return;
      }
      if (state.lift?.phase !== 'park' || state.lift.to !== 1) return;
      state.leaving = null;
      door(false);
      if (e.group) depart(e.stopAfter);
      else {
        state.party.length = 1;
        state.nextVisit = state.clock + 76 + random() * 90;
        event('bye');
      }
    } else if (p.mode === 'away') e.index = e.index === 0 ? state.party.length : e.index + 1;
    else if (!e.moving || e.moving !== p.id) {
      e.moving = p.id;
      schedule(p, { kind: 'leave', group: e.group, target: point(...entrance.landing) });
    }
  }
  // 计算到接下来几段通道的净距。退让不能只退回原方向半步，然后马上在同一个位置相遇。
  function clearance(start, v) {
    let from = start,
      dist = distance(v, start),
      length = 0;
    for (const target of [start.leg?.target, ...start.route]) {
      if (!target || target.level !== start.level || length >= 4) break;
      const dx = target.x - from.x,
        dz = target.z - from.z;
      const t = Math.max(
        0,
        Math.min(1, ((v.x - from.x) * dx + (v.z - from.z) * dz) / Math.max(0.0001, dx * dx + dz * dz)),
      );
      dist = Math.min(dist, Math.hypot(from.x + dx * t - v.x, from.z + dz * t - v.z));
      length += distance(from, target);
      from = target;
    }
    return dist;
  }
  // 在通行者的侧面选一处能走到的等候点，完成退让后恢复原指令。
  function yieldTo(p, q) {
    // 玄关内也有鞋凳和矮柜，使用后留在门边的住户需要让出送客的通道。
    if (
      p.hidden ||
      p.step ||
      p.site ||
      (p.x > 9.15 && p.z < entrance.doorZ) ||
      !['idle', 'walk', 'queue'].includes(p.mode)
    )
      return false;
    if (p.job && !['activity', 'greet', 'detour', 'leave', 'redirect'].includes(p.job.kind)) return false;
    const grid = nav.grid(p.level);
    const busy = state.party.filter((v) => v !== p && !v.hidden && v.level === p.level);
    // 临时让行同时避开站立者和已坐下的人。
    const occupied = (x, z) =>
      busy.some((v) => {
        const a = v.pose ?? v;
        return Math.hypot(x - a.x, z - a.z) < 0.649;
      });
    const side = grid.refuge(
      p,
      6.4,
      (v) => distance(v, p) > 0.632 && distance(v, q) > 0.895 && clearance(q, v) > 0.781,
      occupied,
    );
    if (!side) return false;
    const route = clearFirstStep(
      grid,
      p,
      grid.route(p, side, occupied),
      busy.map((v) => v.pose ?? v),
      0.636,
    );
    if (!route || route.reduce((n, s, i) => n + distance(s, route[i - 1] ?? p), 0) > 7.5) return false;
    const job = ['detour', 'redirect'].includes(p.job?.kind) ? p.job.next : p.job;
    walk(p, route, { kind: 'detour', next: job });
    return true;
  }
  // 伙伴坐下后，原路线可能经过她的起身点。只重算同层的地面段，后面的楼梯和目标原样保留。
  function aroundSeat(p) {
    if (p.step || p.job?.outside || p.x > 9.18 || p.leg?.target?.stair) return;
    const next = p.route.findIndex((v) => v.stair || v.level !== p.level);
    const end = next < 0 ? (p.route.at(-1) ?? p.leg?.target) : p.route[next];
    if (!end || end.level !== p.level) return;
    const obstacles = state.party
      .filter((v) => v !== p && !v.hidden && v.level === p.level && v.site)
      .flatMap((v) => (v.pose ? [v, v.pose] : [v]));
    if (!obstacles.length || obstacles.some((v) => distance(v, end) < 0.638)) return;
    const grid = nav.grid(p.level);
    // 坐具两侧留出半个身位，起身时仍能原路退回。
    const avoid = (x, z) => obstacles.some((v) => Math.hypot(x - v.x, z - v.z) < 0.663);
    const route = clearFirstStep(grid, p, grid.route(p, end, avoid), obstacles, 0.636);
    if (!route?.length) return;
    if (next >= 0) {
      if (distance(route.at(-1), end) < 0.111) route.pop();
      route.push(...p.route.slice(next));
    }
    walk(p, route, p.job);
  }
  // 面对面时先让更接近出口的人通过。楼梯上的人和迎客者有优先权，不在门口再次排队。
  function sidestep(p) {
    const q = state.party.find((other) => other.id === p.blocker);
    if (!q) return;
    if (q.site) return aroundSeat(p);
    // 只有门外的单行走廊依靠原队列。屋内鞋凳和伞架位于同一窄口，迎面相遇时仍要侧身让行。
    if ((p.x > 9.18 && p.z < entrance.doorZ) || p.job?.outside) {
      if (q.mode === 'idle' || q.mode === 'queue') yieldTo(q, p);
      return;
    }
    // 前方角色已经在给自己让路时先等待，不要再次把对方反向赶回原处。
    if (q.job?.kind === 'detour' && q.blocked < 1.1) return;
    if (q.mode === 'queue' || q.mode === 'idle' || p.step) {
      if (!yieldTo(q, p) && !p.step) yieldTo(p, q);
      return;
    }
    if (q.mode !== 'walk') return;
    // 梯上角色优先，防止中途跨越扶手退让。
    const priority = (v) =>
      v.step
        ? 0
        : v.job?.kind === 'leave' || v.job?.kind === 'greet'
          ? 1
          : v.job?.kind === 'detour'
            ? 2
            : 3 + state.party.indexOf(v);
    const first = priority(p) < priority(q);
    if (yieldTo(first ? q : p, first ? p : q)) return;
    if (yieldTo(first ? p : q, first ? q : p)) return;
    const dest = p.job?.target ?? find(p.job?.site)?.access;
    if (dest) {
      const route = path(p, dest, q);
      if (route?.length) {
        p.route = route;
        p.leg = null;
        p.blocked = 0;
      }
    }
  }
  // 正对门禁再伸手。手掌抵达按键时才触发门铃或解锁，等候和反复重显不重复响铃。
  function pressButton(p, dt) {
    const ring = p.job.kind === 'visitRing';
    if (ring && p.job.index) {
      turn(p, -0.16, dt);
      return;
    }
    if (!p.job.aligned) {
      if (turn(p, ring ? 0 : Math.PI, dt) < 0.027) p.job.aligned = true;
      p.time = 0;
      return;
    }
    if (p.time < 0.364) return;
    if (!ring) {
      // 收回手后先退到开门半径外，开门期间站在门的另一侧。
      if (p.time > 0.816) walk(p, [host], { kind: 'stepBack' });
    } else if (state.visit?.stage === 'lift') {
      state.visit.stage = 'ring';
      state.visit.time = 0;
      event('bell', p);
      schedule(state.party[0], { kind: 'greet', target: point(...entrance.unlock) });
    }
  }
  // 一段独立日常。动作从接近点进入，再按同一路线起身离开。
  function tickPerson(p, dt) {
    if (p.hidden) {
      release?.(p);
      // 站定后转身面对轿门。乘客不再占用门口的寻路位置，合门途中仍然可见。
      if (p.mode === 'away' && p.job?.kind === 'liftOut') turn(p, 0, dt);
      return;
    }
    if (held?.(p, dt)) return;
    const previous = p.time;
    p.time += dt;
    const site = p.site ? find(p.site, p.job) : null;
    if (p.site && !site) {
      for (const key of ['chore', 'handed', 'carry', 'pour']) delete p[key];
      idle(p, 1);
      return;
    }
    switch (p.mode) {
      case 'walk': {
        // 第一位客人需要先从门铃走到门中线。下一位等前一位跨过门槛后再进来。
        if (p.job.kind === 'visitEntry' && p.job.index > 0) {
          const ahead = state.party[p.job.index];
          if (!ahead.welcomed && ahead.z < entrance.doorZ + 0.216) break;
        }
        if (approachingDoor(p, dt)) break;
        if (p.job.kind === 'liftOut' && p.z <= -3.829) {
          requestLift(state);
          if (p.z <= -4.713 && !canBoard(state)) {
            p.walking = false;
            turn(p, Math.PI, dt);
            break;
          }
        }
        const backwards = p.job.kind === 'stepBack';
        const finished = advanceWalk(p, dt, {
          backwards,
          speed: backwards ? 0.873 : p.job.kind === 'homeEntry' ? 1.57 : 1.146,
          // 地毯、门槛与地砖沿用各自的落脚高度。
          ground: (x, z, l) => (l === 1 && x > 9.3 && z < -5.265 ? 0.052 : nav.grid(l).height(x, z)),
          // 楼梯和普通地面按各自通行宽度留出空间。
          space: (person, x, z, h) => occupied(person, state.party, x, z, h, p.step?.flight ? 0.59 : 0.636),
        });
        if (finished) arrived(p);
        else if (p.blocked > 1.02 && Math.floor(p.blocked * 2) !== Math.floor((p.blocked - dt) * 2))
          sidestep(p);
        break;
      }
      case 'queue':
        if (p.time >= p.until) assign(p, p.job);
        break;
      case 'idle':
        if (p.time >= p.until && !state.leaving && !state.homecoming) {
          const next = p.id === hero ? choreStation(state, find) : null;
          const id = next ?? (!p.last && p.id === hero && available(p, 'sofa') ? 'sofa' : randomStation(p));
          if (id) assign(p, { kind: 'activity', site: id });
          else idle(p, 1);
        }
        break;
      case 'enter':
        if (turn(p, site.yaw, dt) > 1.31) break;
        p.phase = Math.min(1, p.phase + dt / mountTime(site));
        if (site.cup) pourDrink(state, p, site);
        if (p.phase >= 1) {
          phase(
            p,
            'use',
            p.chore
              ? 3.17
              : isChore(site)
                ? 2.91
                : (p.job.manual ? 18 : 9) + random() * 14 + (site.action === 'type' ? 12 : 0),
          );
          if (['lamp', 'light', 'curtain'].includes(site.action)) {
            state.lights[site.id] = state.lights[site.id] === false;
            event('switch');
          }
          if (p.job.shared) p.until = Math.max(p.until, 25);
          shareActivity(state, p, find, owner, schedule);
          event('using', p);
        }
        break;
      case 'use':
        if (site.cup) {
          const before = state.drinks[site.id];
          pourDrink(state, p, site);
          // 只在第一次喝足一口且实际扣量时结算，续杯、重开和后面的每一口都不重复。
          if (state.drinks[site.id] < before && sips(previous) < 1 && sips(p.time) >= 1)
            event('emotion', { id: p.id, event: 'drink' });
        }
        if (p.chore) handleClothes(state, p);
        if (p.time >= p.until) {
          if (['sleep', 'sit', 'relax', 'recline', 'sunbathe'].includes(site.action))
            event('emotion', { id: p.id, event: 'rest' });
          if (['run', 'cycle', 'yoga', 'stretch', 'press', 'curl', 'dance'].includes(site.action))
            event('emotion', { id: p.id, event: 'exercise' });
          p.heldFor = p.time;
          phase(p, 'exit');
        }
        break;
      case 'exit':
        p.phase = Math.max(0, p.phase - dt / mountTime(site));
        if (p.phase <= 0) {
          const next = p.next;
          endRoutine(state, p, site);
          idle(p, 0.869 + random() * 2.17);
          if (next || site.hall) assign(p, next ?? { kind: 'receptionEnd', target: homeStart });
        }
        break;
      case 'greeting':
        if (p.job?.shift && p.time >= 1.14) toLift(p);
        break;
      case 'wait':
        if (['visitRing', 'greet'].includes(p.job?.kind)) pressButton(p, dt);
        break;
    }
    // 取衣后短暂停留和正确的搬运路线上保持提篮，优先响应玩家改道。
    const basket = state.laundry.stage === 'basket' || state.laundry.stage === 'folded';
    const target = p.id === hero && basket && !p.chore && choreStation(state, find);
    if (
      target &&
      (p.job?.site === target ||
        (p.mode === 'idle' && (p.last === 'clothesline' || p.last === 'washer')))
    )
      p.carry = true;
    else if (p.carry) delete p.carry;
    p.pose = p.site ? activityPoint(p, site ?? find(p.site, p.job)) : null;
  }
  // 单人告别只移走该成员。整点读入旧档时也能修复按铃、入场和电梯队列的索引。
  function dismiss(index) {
    const [guest] = state.party.splice(index, 1);
    const visit = state.visit,
      leaving = state.leaving;
    if (leaving) {
      if (leaving.index > index) leaving.index--;
      if (leaving.moving === guest.id) leaving.moving = null;
    }
    for (let i = index; i < state.party.length; i++) {
      const p = state.party[i];
      if (['visitEntry', 'visitRing'].includes(p.job?.kind)) p.job.index = i - 1;
    }
    // 门铃尚未响且来访者换了领队，下一位走到门铃前再按一次。
    if (visit?.stage === 'lift' && index === 1 && state.party.length > 1) {
      const next = state.party[1];
      walk(next, [point(10.54, -1.635), point(...entrance.caller)], {
        kind: 'visitRing',
        index: 0,
        fromLift: !!next.hidden,
      });
    }
    if (state.party.length === 1 && !leaving) {
      const lead = state.party[0];
      state.visit = null;
      state.nextVisit = state.clock + 76 + random() * 90;
      // 只取消已无来客的迎客动作，保留龙娘正在用的家具及玩家指令。
      if (visit && (visit.stage === 'ring' || visit.stage === 'inside')) {
        if (lead.next?.kind === 'greet') lead.next = visit.after;
        else if (['greet', 'aside', 'stepBack'].includes(lead.job?.kind) || lead.job?.next?.kind === 'greet')
          schedule(lead, visit.after ?? { kind: 'receptionEnd', target: homeStart });
      }
    }
    if (!leaving && !state.homecoming && (!state.visit || state.visit.stage === 'stay')) door(false);
    event('bye', guest.id);
  }
  // 正常情况提前乘电梯离开。整点、跳时或旧档内仍在场的当班员工必须在首帧前归位。
  function changeShift() {
    for (let i = state.party.length - 1; i > 0; i--) if (shifts.busy(state.party[i].id)) dismiss(i);
  }
  // 班前先等来客入门，随后从实际座位起身或走到楼梯平台。已有的离场路线不能每帧重发。
  function commute() {
    if (state.leaving || state.homecoming || (state.visit && state.visit.stage !== 'stay')) return;
    for (let i = state.party.length - 1; i > 0; i--) {
      const p = state.party[i];
      if (p.mode === 'away' && p.job?.shift) {
        if (state.lift?.phase !== 'close') dismiss(i);
      } else if (shifts.commute(p.id) && !p.job?.shift && !p.job?.next?.shift && !p.next?.shift)
        schedule(p, { kind: 'leave', shift: true, group: false, target: point(...entrance.landing) });
    }
  }
  // 来访计时只在家中运行，进入楼梯时保留当前行程。
  function advance(dt) {
    advanceLift(state);
    commute();
    if (state.visit) {
      state.visit.time += dt;
      if (state.visit.stage === 'stay' && state.visit.time > state.visit.duration) leave(false);
    }
    if (state.homecoming) {
      if (state.party.every((p) => p.x < 9.18)) door(false);
      // 等最后一人走出玄关通道再接受反向通行，避免点击时从客人身上穿过。
      if (state.party.every((p) => p.job?.kind !== 'homeEntry')) {
        state.homecoming = false;
        if (state.onReturn) {
          const id = state.onReturn;
          state.onReturn = null;
          command(id);
        }
      }
    }
    if (!state.leaving && !state.homecoming && !state.visit && state.clock >= state.nextVisit) visit();
    if (state.clock > state.outing && !state.leaving && !state.homecoming && !state.party[0].job?.manual)
      leave(true);
    processExit();
    if (state.place !== 'home') return;
    for (const p of state.party) tickPerson(p, dt);
    clearDoorway();
    conclude();
    conversations(state, find);
  }
  return { advance, command, visit, returnHome, leave, changeShift, cancelActivity };
}
