import { hero } from './roster.js';
import { smooth } from './movement.js';
import { sipRate } from './contact.js';

// 五个杯子各自记住实际余量。液面 1 仍低于杯沿，不会在角色改变视角后重新变满。
const pours = { console: 0, tea: 0.58, deckTea: 0.67, gardenTable: 0.52, skyTea: 0.64 };
const cupKeys = Object.keys(pours);
const laundryAt = {
  load: 'washer',
  unload: 'washer',
  hang: 'clothesline',
  gather: 'clothesline',
  putAway: 'wardrobe',
};
const stages = ['clean', 'wash', 'wet', 'basket', 'drying', 'dry', 'folded'];
const activeWear = new Set(['run', 'cycle', 'yoga', 'press', 'curl', 'dance', 'shower']);

// 兼容没有家务数据的旧生活档。只允许五件真实茶具和这一批衣物的工序。
export function validRoutines(state) {
  const d = state.drinks,
    l = state.laundry;
  if (
    d != null &&
    (typeof d !== 'object' ||
      Array.isArray(d) ||
      Object.entries(d).some(([id, n]) => !cupKeys.includes(id) || !Number.isFinite(n) || n < 0 || n > 1))
  )
    return false;
  if (
    l != null &&
    (!stages.includes(l.stage) ||
      !Number.isFinite(l.until) ||
      !Number.isFinite(l.wear) ||
      l.wear < 0 ||
      l.wear > 4)
  )
    return false;
  return state.party.every(
    (p) =>
      (p.chore == null ||
        (p.id === hero && Object.hasOwn(laundryAt, p.chore) && p.site === laundryAt[p.chore])) &&
      (p.pour == null || (cupKeys.includes(p.site) && Number.isFinite(p.pour) && p.pour >= 0 && p.pour <= 1)),
  );
}

// 行程与镜头完全分开。洗衣机的计时及阳台的晾干进度在出门、离线期间也要向前走。
export function advanceRoutines(state) {
  const l = state.laundry;
  if (l.stage === 'wash' && state.clock >= l.until) l.stage = 'wet';
  if (l.stage === 'drying' && state.clock >= l.until) l.stage = 'dry';
}

// 晒衣篮由主人从滚筒旁带到露台，干衣篮再从露台送回主卧。打断后可以从上一步继续。
export function nextChore(l) {
  switch (l.stage) {
    case 'clean':
      return l.wear >= 3 ? 'load' : null;
    case 'wet':
      return 'unload';
    case 'basket':
      return 'hang';
    case 'dry':
      return 'gather';
    case 'folded':
      return 'putAway';
    default:
      return null;
  }
}

// 洗衣和整理不能进入普通的随机动作池，点选仍允许走近查看机器、架子和衣柜。
export function isChore(s) {
  return s.action === 'fold' || s.action === 'laundry' || s.id === 'clothesline';
}

// 手动按洗衣机允许提前清洗少量衣服。没到晾干时间，检查晾衣架也不能把衣服拿走。
export function beginRoutine(state, p, s) {
  if (s.cup) p.pour = state.drinks[s.id];
  if (p.id !== hero) return;
  const l = state.laundry;
  const action =
    p.job.manual && s.id === 'washer' && l.stage === 'clean' && l.wear > 0 ? 'load' : nextChore(l);
  if (action && laundryAt[action] === s.id) p.chore = action;
}

// 轻抿时才扣除一口。使用绝对动作时间，慢帧、重开、暂停和补帧不会多算。
export function sips(t) {
  const cycles = (t * sipRate) / (Math.PI * 2),
    n = Math.floor(cycles);
  return n + smooth((cycles - n - 0.384) / 0.211);
}

// 少于一口才要续茶，咖啡机同样遵守杯中还有饮料时不重新冲泡的规则。
export function brewing(p) {
  return p?.mode === 'enter' && p.pour != null && p.pour < 0.13;
}

// 咖啡机和水壶出液期间逐渐加满。使用中的旧存档按已喝的部分反推剩余杯量。
export function pourDrink(state, p, s) {
  p.pour ??= state.drinks[s.id];
  const brew = p.pour < 0.13,
    full = brew ? 0.81 : p.pour;
  if (p.mode === 'enter') {
    if (brew) state.drinks[s.id] = p.pour + (full - p.pour) * smooth((p.phase - 0.24) / 0.256);
  } else if (p.mode === 'use') {
    state.drinks[s.id] = Math.max(0, full - 0.174 * sips(p.time));
    // 喝完最后一口让手腕自然放平，不继续反复举空杯。
    if (!state.drinks[s.id])
      p.until = Math.min(p.until, (Math.ceil(full / 0.174) - 0.041) * ((2 * Math.PI) / sipRate));
  }
}

// 只有实际操作到位才交接洗衣篮，刚进入动作就点别处不会凭空收走衣服。
export function handleClothes(state, p) {
  if (p.id !== hero || !p.chore || p.handed || p.time < 1.92) return;
  const l = state.laundry;
  switch (p.chore) {
    case 'load':
      if (l.stage !== 'clean' || !l.wear) return;
      l.stage = 'wash';
      l.until = state.clock + 32;
      l.wear = 0;
      break;
    case 'unload':
      if (l.stage !== 'wet') return;
      l.stage = 'basket';
      break;
    case 'hang':
      if (l.stage !== 'basket') return;
      l.stage = 'drying';
      l.until = state.clock + 74;
      break;
    case 'gather':
      if (l.stage !== 'dry') return;
      l.stage = 'folded';
      break;
    case 'putAway':
      if (l.stage !== 'folded') return;
      l.stage = 'clean';
      l.until = 0;
      break;
  }
  p.handed = true;
}

// 锻炼、淋浴、过夜才会有换洗需求。朋友的活动不计入主人的洗衣篮。
export function endRoutine(state, p, s) {
  if (p.id === hero && p.heldFor >= 4 && (activeWear.has(s.action) || s.action === 'sleep')) {
    const l = state.laundry;
    l.wear = Math.min(4, l.wear + (s.action === 'sleep' || s.action === 'shower' ? 1 : 2));
  }
  delete p.chore;
  delete p.handed;
  delete p.pour;
}

// 只在生成新房间或读入旧档时补齐缺项，不修改既有家具和玩家存档对象。
export function restoreRoutines(state) {
  state.drinks = { ...pours, ...state.drinks };
  state.laundry ??= { stage: 'clean', wear: 0, until: 0 };
  advanceRoutines(state);
}

// 有家务时返回下一站的实际编号。等待洗好、晾干期间不占用日常活动。
export function choreStation(state, find) {
  // 收起衣柜时保留折好的衣物，重新摆出后再继续，不凭空结算这一批。
  const id = laundryAt[nextChore(state.laundry)];
  return id && (!find || find(id)) ? id : null;
}
