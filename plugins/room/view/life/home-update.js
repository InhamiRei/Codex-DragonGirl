import { entrance } from '../layout.js';
import { mountIds } from '../decoration/mounts.js';
import { changedFloors, stairLanding } from './home.js';
import { activityPoint, finishFlight, phase } from './movement.js';
import { choreStation } from './routines.js';
import { point, distance } from './routes.js';

const landing = point(...entrance.landing);
const corridor = new Set(['visitRing', 'visitEntry', 'liftOut', 'return', 'stepBack', 'aside']);
const props = ['chore', 'carry', 'handed', 'pour', 'heldFor'];

// 同一编号可能换了座位、配套桌台或进出方向。只比较实际触点，不把新缓存视作新活动。
function lost(id, before, plan, job) {
  if (!id) return false;
  const site = plan.find(id, job);
  if (!site || (job?.service && job.service !== site.match)) return true;
  if (!before) return false;
  const old = before.find(id, job);
  if (!old || ['level', 'slot', 'match', 'action', 'clip', 'yaw', 'height'].some((k) => old[k] !== site[k]))
    return true;
  for (const key of ['center', 'access', 'goal', 'via']) {
    const a = old[key], b = site[key];
    if (a?.x !== b?.x || a?.z !== b?.z || a?.y !== b?.y || a?.yaw !== b?.yaw) return true;
  }
  return [id, site.match].some((key) => before.layout[key]?.some((v, i) => plan.layout[key][i] !== v));
}

// 放下道具不结算喝茶、洗衣或运动。保留后续迎客、离家等独立指令。
function interrupt(p) {
  for (const key of props) delete p[key];
  p.pose = p.site = null;
  p.phase = 0;
  const next = p.next;
  p.next = null;
  if (p.mode === 'walk') {
    p.route = p.route.slice();
    if (finishFlight(p)) {
      p.job = { kind: 'redirect', next };
      return;
    }
  }
  p.job = next;
  p.leg = p.step = p.blocker = null;
  p.route = [];
  p.delay = 0;
  phase(p, next ? 'queue' : 'idle', next ? 0 : 1);
}

// 只检查剩余的普通地面段。已踏上的一跑楼梯、回家队伍从电梯到门内的固定段不能裁掉。
function reroute(p, party, nav, changed, displaced) {
  const path = p.leg ? [p.leg.target, ...p.route] : p.route;
  if (!path.length) return;
  const entry = p.job.kind === 'homeEntry' ? path.findIndex((q) => distance(q, landing) < 0.001) : -1;
  let keep = entry + 1;
  if (path[0].stair) {
    while (path[keep]?.stair === path[0].stair) keep++;
    if (keep < path.length) keep++;
  }
  if (keep >= path.length) return;
  const start = keep ? path[keep - 1] : p;
  let from = start, blocked = displaced;
  for (let i = keep; !blocked && i < path.length; i++) {
    const to = path[i];
    if (!from.stair && !to.stair && changed?.has(to.level)) blocked = !nav.grid(to.level).clear(from, to);
    from = to;
  }
  if (!blocked) return;
  const others = party.filter((q) => q !== p && q.mode !== 'away')
    .flatMap((q) => q.job?.kind === 'homeEntry' ? [q.route.at(-1) ?? q.leg?.target ?? q] :
      q.hidden ? [] : q.pose ? [q, q.pose] : [q]);
  const avoid = (level) => (x, z) => others.some((q) => q.level === level && Math.hypot(q.x - x, q.z - z) < 0.66);
  let end = path.at(-1);
  const floor = nav.grid(end.level);
  if (!floor.valid(end)) {
    const busy = avoid(end.level);
    end = floor.nearest(end, Infinity, (q) => !busy(q.x, q.z) &&
      (p.job.kind !== 'homeEntry' || (q.x < 7.5 && q.z < 3.36))) ?? floor.nearest(end);
  }
  const part = nav.route(start, end, avoid);
  if (!part) throw Error('装修后无法接续住宅路线');
  if (!keep) p.leg = null;
  p.route = [...path.slice(p.leg ? 1 : 0, keep), ...part];
  p.blocked = 0;
  p.blocker = null;
}

// 只在浅副本上改写受影响的字段。队伍身份、活动时钟、门铃和街区行程原样保留。
export function reviseHome(state, plan, before) {
  const changed = before && changedFloors(plan.layout, plan.floors, before);
  if (changed?.size === 0 && !mountIds.some(id => {
    const a = before.mounts?.[id], b = plan.mounts?.[id];
    return a?.wall !== b?.wall || a?.side !== b?.side || a?.u !== b?.u || a?.y !== b?.y;
  })) return state;
  function prune(job) {
    if (!job || lost(job.site, before, plan, job)) return null;
    if (!job.next) return job;
    const next = prune(job.next);
    return next === job.next ? job : { ...job, next };
  }
  const revised = { ...state };
  if (lost(state.onReturn, before, plan)) revised.onReturn = null;
  if (state.place !== 'home') return revised;
  const party = revised.party = state.party.map((p) => ({ ...p }));
  const visit = state.visit;
  if (visit?.after) {
    const after = prune(visit.after);
    if (after !== visit.after) revised.visit = { ...visit, after };
  }
  for (const p of party) {
    if (p.mode === 'away') continue;
    p.next = prune(p.next);
    const job = prune(p.job);
    if ((p.job && !job) || lost(p.site, before, plan, p.job)) {
      interrupt(p);
      if (visit?.talk && (p === party[0] || visit.talk.friend === p.id))
        revised.visit = { ...revised.visit, talk: null };
    } else p.job = job;
    // 途中已经接过一次改道指令时，旧路线也可能只保留到最后一级踏步。
    if (p.job?.kind === 'redirect' && !p.job.next) {
      const end = p.route.at(-1) ?? p.leg?.target;
      if (end?.stair) p.route = [...p.route, stairLanding(end)];
    }
    if (p.carry && !choreStation(state, plan.find)) delete p.carry;
    if (p.job?.outside || corridor.has(p.job?.kind) || (p.hidden && p.job?.kind !== 'homeEntry')) continue;
    let displaced = false;
    const onStairs = p.step || (p.leg?.target ?? p.route[0])?.stair;
    if ((!before || changed.has(p.level)) && !p.hidden && !onStairs && p.x <= 9.18) {
      const grid = plan.nav.grid(p.level);
      if (!grid.valid(p) && (!before || before.nav.grid(p.level).valid(p))) {
        const free = (v) => party.every((q) => q === p || q.hidden || q.level !== p.level ||
          (distance(v, q) > 0.66 && (!q.pose || distance(v, q.pose) > 0.66)));
        Object.assign(p, grid.nearest(p, Infinity, free) ?? grid.nearest(p));
        displaced = true;
      }
      if (displaced || (before && grid.height(p.x, p.z) !== before.nav.grid(p.level).height(p.x, p.z))) {
        p.y = grid.height(p.x, p.z);
        if (p.site) p.pose = activityPoint(p, plan.find(p.site, p.job));
      }
    }
    if (p.mode === 'walk' && (before || displaced)) reroute(p, party, plan.nav, changed, displaced);
  }
  return revised;
}

// 保存成功才发布，不替换外部持有的角色对象，也不回写宿主单独维护的时间戳。
export function publishHome(state, revised, release) {
  state.onReturn = revised.onReturn;
  state.visit = revised.visit;
  if (state.party === revised.party) return;
  for (const [i, p] of state.party.entries()) {
    const next = revised.party[i];
    if (p.job !== next.job || p.leg !== next.leg) release?.(p);
    for (const key of props) if (!(key in next)) delete p[key];
    Object.assign(p, next);
  }
}
