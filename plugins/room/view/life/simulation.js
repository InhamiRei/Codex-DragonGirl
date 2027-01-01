import { hero, neighbors } from './roster.js';
import { homeNavigator, homeStart } from './home.js';
import { reviseHome, publishHome } from './home-update.js';
import { stations, allStations } from './stations.js';
import { defaultMounts } from '../decoration/mounts.js';
import { holdClip, person, phase } from './movement.js';
import { household } from './household.js';
import { validConversation } from './gathering.js';
import { parkLift, validLift } from './lift.js';
import { restoreRoutines, validRoutines, advanceRoutines } from './routines.js';
import { shiftPlan } from './shifts.js';

import { newLots } from '../city/places.js';

const shops = ['market', 'ramen', ...Object.keys(newLots)];
const places = ['home', 'map', ...shops];
const people = new Set([hero, ...neighbors]);
const modes = new Set(['walk', 'idle', 'enter', 'use', 'exit', 'wait', 'away', 'greeting', 'queue']);
const jobs = new Set([
  'activity',
  'redirect',
  'rest',
  'return',
  'receptionEnd',
  'greet',
  'stepBack',
  'aside',
  'visitRing',
  'visitEntry',
  'reception',
  'detour',
  'leave',
  'liftOut',
  'homeEntry',
  'street',
  'stroll',
  'shop',
  'departShop',
]);
// 存档中的关节、朝向、通行入口都只允许场景范围内的有限数值。
function validPoint(p) {
  if (
    !p ||
    !Number.isInteger(p.level) ||
    p.level < 1 ||
    p.level > 3 ||
    ![p.x, p.z, p.y].every((n) => Number.isFinite(n) && Math.abs(n) < 512)
  )
    return false;
  return (
    p.stair == null ||
    ([1, 2].includes(p.stair) &&
      Number.isInteger(p.tread) &&
      p.tread >= 0 &&
      p.tread <= 19 &&
      typeof p.up === 'boolean')
  );
}
// 改道可能附带下一条指令，但不允许无限嵌套或把未知编号交给家具和店铺。
function validJob(job, depth = 0) {
  if (job == null) return true;
  if (depth > 6 || !jobs.has(job.kind) || (job.target && !validPoint(job.target))) return false;
  if (job.kind === 'activity' && !allStations.includes(job.site)) return false;
  if (
    ['shop', 'departShop', 'visitRing', 'visitEntry', 'homeEntry'].includes(job.kind) &&
    (!Number.isInteger(job.index) || job.index < 0 || job.index > 3)
  )
    return false;
  if (['street', 'stroll', 'greet', 'leave'].includes(job.kind) && !validPoint(job.target)) return false;
  return validJob(job.next, depth + 1);
}
// 同时校验动作和行程。任何一份缺项都在创建角色之前报错，不覆盖旧档。
function validPerson(p, place) {
  if (
    !validPoint(p) ||
    !people.has(p.id) ||
    !modes.has(p.mode) ||
    !Array.isArray(p.route) ||
    p.route.length > 2048 ||
    !p.route.every(validPoint) ||
    !validJob(p.job) ||
    !validJob(p.next) ||
    (p.mode === 'walk' && !p.job) ||
    (p.pose && !validPoint(p.pose)) ||
    ![p.yaw, p.time, p.delay, p.gait, p.phase, p.until, p.blocked].every(Number.isFinite)
  )
    return false;
  if (p.leg) {
    const { start, target, t, span, len } = p.leg;
    if (
      !validPoint(start) ||
      !validPoint(target) ||
      ![t, span, len].every(Number.isFinite) ||
      t < 0 ||
      t > span ||
      span < 0 ||
      len < 0
    )
      return false;
  }
  if (
    p.step &&
    (![1, 2].includes(p.step.flight) ||
      !validPoint(p.step.start) ||
      !validPoint(p.step.end) ||
      !Number.isFinite(p.step.fraction) ||
      !Number.isInteger(p.step.index))
  )
    return false;
  const using = ['enter', 'use', 'exit'].includes(p.mode);
  if (using && (!p.site || !p.job)) return false;
  if (place === 'map') return !p.site && (!p.job || p.job.kind === 'street' || p.job.kind === 'stroll');
  if (place !== 'home')
    return ['shop', 'departShop'].includes(p.job?.kind) && (!p.site || p.site === place + p.job.index);
  return !p.site || allStations.includes(p.site);
}
// 不完整的门铃、店内计时或过桥记录不能作为新行程的起点。
function validItinerary(s) {
  if (s.onReturn != null && !allStations.includes(s.onReturn)) return false;
  if (s.place === 'map') {
    const j = s.journey;
    return (
      !!j &&
      [j.elapsed, j.count, j.wait].every(Number.isFinite) &&
      (!j.goal || validPoint(j.goal)) &&
      (!j.entry || (j.goal && (j.entry === 'home' || shops.includes(j.entry))))
    );
  }
  if (s.walkers.length) return false;
  if (s.place !== 'home')
    return (
      !!s.store &&
      [s.store.time, s.store.leaveAfter].every(Number.isFinite) &&
      typeof s.store.leaving === 'boolean'
    );
  if (
    s.visit &&
    (!['lift', 'ring', 'inside', 'stay'].includes(s.visit.stage) ||
      !Number.isFinite(s.visit.time) ||
      (s.visit.stage === 'stay' && !Number.isFinite(s.visit.duration)) ||
      !validJob(s.visit.after))
  )
    return false;
  return (
    !s.leaving ||
    (Number.isInteger(s.leaving.index) && s.leaving.index >= 0 && s.leaving.index <= s.party.length)
  );
}
// 延续本机同一份角色档案。高版本数据不得被新建档案覆盖。
function readState(value, now, seed) {
  if (value == null) {
    const p = person(hero, homeStart, 0.279);
    phase(p, 'idle', 4.35);
    return {
      version: 1,
      seed: seed >>> 0,
      updated: now,
      clock: 0,
      place: 'home',
      party: [p],
      nextVisit: 64 + (seed % 34),
      outing: 223 + (seed % 91),
      visit: null,
      leaving: null,
      door: false,
      homecoming: false,
      origin: 'home',
      walkers: [],
      journey: null,
      onReturn: null,
      lights: {},
    };
  }
  // 只读固定格式的纯数据，不把任意字符串传给模块加载、脚本或 DOM。
  if (
    value.version !== 1 ||
    !places.includes(value.place) ||
    !places.includes(value.origin) ||
    !Number.isFinite(value.updated) ||
    ![value.seed, value.clock, value.outing, value.nextVisit].every(Number.isFinite) ||
    !Array.isArray(value.party) ||
    value.party[0]?.id !== hero ||
    value.party.length > 4 ||
    !value.party.every((p) => validPerson(p, value.place)) ||
    !Array.isArray(value.walkers) ||
    value.walkers.length > 8 ||
    !value.walkers.every((p) => validPerson(p, value.place)) ||
    new Set([...value.party, ...value.walkers].map((p) => p.id)).size !==
      value.party.length + value.walkers.length ||
    !value.lights ||
    typeof value.lights !== 'object' ||
    Array.isArray(value.lights) ||
    !validItinerary(value) ||
    !validRoutines(value) ||
    !validLift(value) ||
    !validConversation(value) ||
    (value.watermark != null && !Number.isFinite(value.watermark))
  )
    throw Error('小屋生活存档不完整');
  return structuredClone(value);
}
// 模拟只接受经过的真实时间，不读取场景光照，也不修改预览页的静态数字。
export function simulation(
  layout,
  saved,
  {
    now = Date.now(),
    seed = Math.floor(Math.random() * 0xffffffff),
    notify = () => {},
    excursions,
    floors,
    mounts = defaultMounts(),
    plan,
    shouldHold,
    monotonic = () => performance.now(),
  } = {},
) {
  const state = readState(saved, now, seed);
  let current = plan;
  if (!current) {
    layout = structuredClone(layout);
    floors = { ...floors };
    const nav = homeNavigator(layout, floors);
    mounts = structuredClone(mounts);
    current = { layout, floors, mounts, nav, find: stations(layout, nav, floors, mounts) };
  }
  // 外部和住宅调度都持有这组稳定引用。只有写入成功才同时更换通行网和站位。
  const nav = { grid: (level) => current.nav.grid(level), route: (...args) => current.nav.route(...args) };
  const find = (...args) => current.find(...args);
  restoreRoutines(state);
  publishHome(state, reviseHome(state, current));
  let silent = true;
  // 记录序列位置，重开和唤醒不会重新抽一次邻居或目的地。
  function random() {
    state.seed = (Math.imul(1664525, state.seed) + 1013904223) >>> 0;
    return state.seed / 4294967296;
  }
  // 离线推算只改变生活数据，不重新播放旧的门铃、不触发旧提示。
  function event(kind, data) {
    if (!silent) notify(kind, data);
  }
  // 住宅离场动作结束后才把队伍移交城市场景。
  const shifts = shiftPlan();
  // 电梯已经启动时的撤销在大堂落地后执行，不在两层之间隐藏队伍。
  function depart(stopAfter) {
    town.depart();
    if (stopAfter) town.cancelTravel();
  }
  // 仅当前人的实时子步可暂停。用子步中心判断覆盖，慢帧跨截止线时误差至多一步。
  const stepContext = { state, shifts, at: 0 };
  const release = shouldHold?.release;
  function prepareHome(next) {
    if (next.errors.length) throw Error('住宅必要通道受阻');
    const prior = current, revised = reviseHome(state, next, prior);
    const snapshot = structuredClone(revised);
    function commit() {
      if (current !== prior) return;
      publishHome(state, revised, release);
      current = next;
    }
    return { snapshot, commit };
  }
  // 检查本轮暂停是否仍有效，并同步冻结对应角色的动作时钟。
  function held(p, dt) {
    if (silent) return false;
    if (!shouldHold(p, stepContext)) return false;
    if (p.mode === 'use') holdClip(p, dt);
    return true;
  }
  const services = { random, event, shifts, held: shouldHold && held, release };
  const home = household(state, { nav, find, ...services, depart });
  const town = excursions?.(state, { ...services, home });
  // 同一时间由一套排班分配角色。先更新来访及行程，再把新班次交给画面，杜绝同一帧分身。
  function workAt(at) {
    if (!shifts.sync(at)) return;
    for (const p of state.party) if (shifts.commute(p.id)) event('farewell', p.id);
    if (state.place === 'home') home.changeShift();
    else town?.changeShift();
    event('shift');
  }
  // 无可见场景时仍按相同的坐标推进短期路程。长时间只重放最近的一段作息，避免逐天循环。
  function advance(nowMs, live = false) {
    if (!Number.isFinite(nowMs)) return;
    // 回拨后的短帧仍按实际增量行走。校正回原时刻或重新加载时，已经过的整段时间不再重复结算。
    const high = Math.max(state.watermark ?? state.updated, state.updated);
    let dt = (nowMs - state.updated) / 1000;
    state.updated = nowMs;
    if (nowMs < high) state.watermark = high;
    else delete state.watermark;
    if (!live || dt > 1 || nowMs >= high) dt = (nowMs - high) / 1000;
    const catchup = !live || dt > 2;
    if (catchup) release?.();
    if (dt <= 0) {
      workAt(nowMs);
      return;
    }
    silent = catchup;
    const frameEnd = !catchup && shouldHold ? monotonic() : 0;
    if (dt > 1200) {
      const days = Math.floor(dt / 86400);
      state.seed = (state.seed + Math.imul(days + 1, 2654435761) + Math.floor(dt / 60)) >>> 0;
      // 跨过的完整作息归入已结束的行程，剩余时段由正常行为系统推演。
      const tail = 187 + Math.floor(random() * 197);
      state.clock += dt - tail;
      state.place = state.origin = 'home';
      const floor = nav.grid(1);
      state.party = [person(hero, floor.valid(homeStart) ? homeStart : floor.nearest(homeStart))];
      state.nextVisit = state.clock + 69 + random() * 121;
      state.outing = state.clock + 169 + random() * 205;
      state.walkers = [];
      state.visit = state.journey = state.leaving = state.onReturn = state.store = null;
      state.door = state.homecoming = false;
      delete state.doorReady;
      parkLift(state, 30);
      dt = tail;
    }
    // 每步不超过一次碰撞体直径的四分之一，后台也不能跨过访客或斑马线。
    const step = catchup ? 0.094 : 1 / 45;
    while (dt > 1e-7) {
      const delta = Math.min(step, dt);
      stepContext.at = frameEnd - (dt - delta * 0.5) * 1000;
      // 逐步推演跨越的交接时刻，不能把唤醒时的最后一班套用到整段行程。
      workAt(nowMs - (dt - delta) * 1000);
      state.clock += delta;
      advanceRoutines(state);
      if (state.place === 'home') home.advance(delta);
      else town.advance(delta, catchup);
      dt -= delta;
    }
    silent = false;
  }
  // 从平面或家具指挥都不依赖当前镜头，返回查看房屋不会主动召回。
  function interact(id) {
    if (!find(id)) return false;
    if (state.place !== 'home') {
      state.onReturn = id;
      town.travel('home');
      return true;
    }
    return home.command(id);
  }
  // 时间未推进的旧档也要接受一次排班校验，避免恰好在整点重开时出现两位同名角色。
  workAt(Math.min(now, state.updated));
  advance(now);
  silent = false;
  // 保存使用独立的数据副本，不暴露可变路线。
  return {
    state, find, home, nav, town, shifts, advance, interact, prepareHome,
    get homePlan() { return current; },
    snapshot: () => structuredClone(state),
  };
}
