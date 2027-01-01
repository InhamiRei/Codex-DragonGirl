import { hero, neighbors } from './roster.js';
import { distance } from './routes.js';
import { roomDistance } from './activity-space.js';
import { smooth } from './movement.js';
import { outings } from './outings.js';

// 第一轮围坐，后来则按主人正在做的事选择同伴。每个编号对应独立的座位或器材。
const tables = ['seatB', 'seatD', 'seatC', 'seatA'];
const activities = [
  tables,
  ['sofa', 'tea', 'seatE', 'stool'],
  ['outA', 'outB', 'deckTea'],
  ['barA', 'barB'],
  ['runner', 'cycle', 'rack'],
  ['billiards', 'cue', 'stoolA'],
  ['grand', 'musicRug', 'musicChair'],
  ['gardenSofa', 'gardenSeat', 'gardenTable'],
  ['reading', 'footrest'],
  ['skyA', 'skyB', 'skyTea'],
  ['studyTable', 'libraryB'],
];
const companionSites = new Map();
for (const sites of activities) for (const id of sites) companionSites.set(id, sites);
const privateActions = new Set([
  'shower',
  'sleep',
  'flush',
  'wash',
  'out',
  'fold',
  'laundry',
  'airClothes',
  'bed',
  'mirror',
]);

// 交谈只引用到访者的既有身份，不把临时手势或相机坐标存成新的角色。
export function validConversation(s) {
  const v = s.visit;
  if (![s.meetings, v?.meeting].every((i) => i == null || (Number.isInteger(i) && i >= 0 && i < 3)))
    return false;
  if (!v) return true;
  const chat = v.talk;
  return (
    (v.replyAt == null || Number.isFinite(v.replyAt)) &&
    (v.turn == null || (Number.isSafeInteger(v.turn) && v.turn >= 0)) &&
    (v.together == null || Number.isFinite(v.together)) &&
    (!chat ||
      (Number.isFinite(chat.at) && neighbors.includes(chat.friend) && typeof chat.guestFirst === 'boolean'))
  );
}

const meetings = [tables, ['sofa', 'seatE', 'tea', 'stool'], ['outB', 'outA', 'deckTea', 'porchRug']];
function companions(group, primary, find) {
  return group.filter((id) => {
    const site = find(id);
    return site && site.level === primary.level &&
      (site.kind !== 'chair' && site.kind !== 'barSeat' || site.match) &&
      roomDistance(primary.goal, site.goal, site.level) <= 3.55;
  });
}

// 保留聚餐、客厅、露台轮次。家具挪动后只邀请同室近邻，优先找能让大家坐在一起的一组。
export function meetingPlace(v, index, find) {
  const start = v?.meeting ?? 0;
  if (!find) return meetings[start][index];
  let best = [];
  for (let i = 0; i < meetings.length; i++) {
    const group = meetings[(start + i) % meetings.length];
    for (const id of group) {
      const primary = find(id);
      if (!primary || (primary.kind === 'chair' && !primary.match)) continue;
      const nearby = companions(group, primary, find);
      if (nearby.length > best.length) best = [id, ...nearby.filter((key) => key !== id)];
      if (best.length === 4) return best[index];
    }
  }
  return best[index];
}

// 只看实际同层、相距合适的朋友，隔墙、睡眠、浴室和工作告别时不隔空聊天。
function socialDistance(a, b, find) {
  if (a?.mode !== 'use' || b?.mode !== 'use' || a.hidden || b.hidden || a.level !== b.level) return Infinity;
  const x = find(a.site),
    y = find(b.site);
  if (!x || !y || x.hall || y.hall || privateActions.has(x.action) || privateActions.has(y.action))
    return Infinity;
  return roomDistance(a.pose ?? a, b.pose ?? b, a.level);
}

// 主人选择一项活动时邀请一位邻居用旁边的空位。共同锻炼或听琴时不占用同一件家具。
export function shareActivity(state, lead, find, owner, schedule) {
  const v = state.visit;
  if (
    v?.stage !== 'stay' ||
    state.homecoming ||
    state.leaving ||
    lead.id !== hero ||
    (!lead.job?.manual && state.clock < (v.together ?? 0))
  )
    return;
  const primary = find(lead.site);
  if (!primary || (primary.kind === 'chair' || primary.kind === 'barSeat') && !primary.match) return;
  const preset = companionSites.get(primary.slot) ?? companionSites.get(primary.id);
  if (!preset) return;
  const group = companions(preset, primary, find);
  const guests = state.party
    .slice(1)
    .filter((p) => !p.hidden && !p.chore && !p.job?.shift && !p.next?.shift && !p.job?.next?.shift);
  if (!guests.length) return;
  const nearby = guests.find((p) => group.includes(p.site ?? p.job?.site));
  const friend = nearby ?? guests[(v.turn ?? 0) % guests.length];
  // 先看是否已有人相伴。伙伴正在走过来时也算，不重复打断她的动作。
  const next = nearby
    ? (friend.site ?? friend.job.site)
    : group.find((id) => id !== primary.slot && id !== primary.id && !owner(friend, find(id)));
  if (!next) return;
  if (!nearby) schedule(friend, { kind: 'activity', site: next, shared: true });
  v.together = state.clock + 23;
  lead.until = Math.max(lead.until, friend.level === lead.level ? 23 : 38);
  if (nearby && friend.mode === 'use') friend.until = Math.max(friend.until, friend.time + 12);
}

// 两人到齐后才开始说话。下一次换另一位邻居，发问与回应错开，离场或起身马上停止。
export function conversations(state, find) {
  const v = state.visit,
    lead = state.party[0];
  if (v?.stage !== 'stay' || state.homecoming || state.leaving) return;
  if (v.talk) {
    const friend = state.party.find((p) => p.id === v.talk.friend);
    if (state.clock - v.talk.at < 5.1 && socialDistance(lead, friend, find) < 2.92) return;
    delete v.talk;
    v.replyAt = state.clock + 6.8;
  }
  if (state.clock < (v.replyAt ?? 0) || lead.mode !== 'use' || lead.time < 0.82) return;
  // 多位朋友聚餐时按轮次轮流回应，不能永远只和最近一位聊天。
  const guests = state.party.slice(1);
  for (let i = 0; i < guests.length; i++) {
    const n = (i + (v.turn ?? 0)) % guests.length,
      friend = guests[n];
    if (friend.time < 0.64 || socialDistance(lead, friend, find) > 2.86) continue;
    v.talk = { at: state.clock, friend: friend.id, guestFirst: !!((v.turn ?? 0) % 2) };
    v.turn = (v.turn ?? 0) + 1;
    lead.until = Math.max(lead.until, lead.time + 5.28);
    friend.until = Math.max(friend.until, friend.time + 5.28);
    break;
  }
}

const moods = {
  sleep: 'sleep',
  recline: 'calm',
  sunbathe: 'calm',
  sip: 'calm',
  coffee: 'calm',
  shower: 'calm',
  wash: 'calm',
  dine: 'yum',
  pick: 'yum',
  barDrink: 'yum',
  mix: 'yum',
  read: 'think',
  type: 'think',
  write: 'think',
  readSeat: 'think',
  play: 'music',
  listen: 'music',
  dance: 'music',
  smell: 'love',
  water: 'love',
  leaves: 'love',
  cycle: 'strong',
  press: 'strong',
  curl: 'strong',
  run: 'strong',
  yoga: 'strong',
  stretch: 'strong',
  billiards: 'excited',
  stars: 'excited',
  paint: 'excited',
  sway: 'happy',
  relax: 'happy',
  sit: 'happy',
  laundry: 'think',
  airClothes: 'happy',
  fold: 'happy',
};

// 只在动作的小段时窗里给出图标，不能因为角色走了几步就闪烁一次。
function cue(icon, age, duration, extra) {
  if (!icon || age < 0 || age >= duration) return null;
  const strength = smooth(age / 0.247) * smooth((duration - age) / 0.385);
  return { icon, age, strength, ...extra };
}

// 气泡和神态共用时钟，镜头转动、遮挡或读档都不改变情绪进度。
export function feeling(state, p, site) {
  const talk = state.place === 'home' && state.visit?.talk;
  if (talk && (p.id === hero || p.id === talk.friend)) {
    const peer = state.party.find((q) => q.id === (p.id === hero ? talk.friend : hero));
    if (peer && peer.level === p.level && peer.mode === 'use' && p.mode === 'use') {
      const from = p.pose ?? p,
        to = peer.pose ?? peer;
      const yaw = Math.atan2(to.x - from.x, to.z - from.z) - p.yaw;
      const look = Math.max(-0.57, Math.min(0.57, Math.atan2(Math.sin(yaw), Math.cos(yaw))));
      const elapsed = state.clock - talk.at,
        first = (p.id !== hero) === talk.guestFirst;
      const turn = first ? elapsed : elapsed - 2.04;
      const kind = moods[site?.action];
      const answer =
        kind === 'yum'
          ? 'yum'
          : kind === 'music'
            ? 'music'
            : kind === 'strong'
              ? 'strong'
              : state.visit.turn % 3 === 1
                ? 'love'
                : 'happy';
      const speech = cue(first ? 'chat' : answer, turn, 2.15, { look, reply: !first });
      if (speech) return speech;
      return cue('listening', elapsed, 5.1, { look, listen: true });
    }
  }
  // 街上随队的朋友偶尔向主人打招呼。地图保留原名牌，行走中不反复弹出目的地。
  if (state.place === 'map' && p.walking && state.party[1] === p && distance(state.party[0], p) < 1.65) {
    return cue('happy', (state.journey.elapsed % 24) - 6.7, 1.92);
  }
  if (p.mode === 'greeting') return cue('happy', p.time, 1.75);
  if (p.mode === 'wait' && p.job?.kind === 'visitRing' && p.job.index === 0)
    return cue('bell', p.time - 0.368, 1.98);
  if (!site || p.mode !== 'use') return null;
  const n = state.party.indexOf(p);
  if (n < 0) return null;
  const icon = outings[state.place]?.[2] ?? moods[site.action];
  if (!icon) return null;
  const elapsed = p.time - 0.46 - 0.625 * n;
  if (elapsed < 0) return null;
  // 主角在体验时偶尔表达感受。多位同行者只在第一轮回应，避免整屋都被图标盖住。
  if (n && (elapsed > 2.56 || n !== 1)) return null;
  return cue(icon, elapsed % 18.6, 2.37);
}
