import { readLayout, STORE_VERSION, pieces } from '../layout.js';
import { homeFloors, same, sameMount, sameMounts } from './placement.js';
import { defaultMounts, mountIds, validMount } from './mounts.js';

// 旧档沿用原墙位。逐个校验，先保留没挪过的原件，再收纳与现有布置冲突或墙段已拆的单件。
function readMounts(source, layout, floors) {
  const original = defaultMounts();
  const mounts = Object.fromEntries(mountIds.map((id) => [id, null]));
  for (const unchanged of [true, false]) {
    for (const id of mountIds) {
      const pose = source && Object.hasOwn(source, id) ? source[id] : original[id];
      if (!pose || sameMount(pose, original[id]) !== unchanged) continue;
      const { wall, side, u, y } = pose;
      if (typeof wall !== 'string' || (side !== 1 && side !== -1) || !Number.isFinite(u) || !Number.isFinite(y)) continue;
      if (validMount(id, pose, mounts, layout, floors)) mounts[id] = { wall, side, u, y };
    }
  }
  return mounts;
}

// 旧档只补原始归属。收纳中的物件保留姿态，同组取出时据此恢复相对位置。
export function readHome(save) {
  const layout = readLayout(save);
  const floors = save?.version === STORE_VERSION && save.floors ? { ...save.floors } : homeFloors();
  const mounts = readMounts(save?.mounts, layout, floors);
  let draft = null;
  if (save?.version === STORE_VERSION && save.draft != null) {
    const value = save.draft;
    if (![1, 2, 3].includes(value.level) || !value.floors) throw Error('无效的装修草稿');
    draft = {
      layout: readLayout({ version: STORE_VERSION, layout: value.layout, floors: value.floors }),
      floors: { ...value.floors }, level: value.level,
    };
    draft.mounts = readMounts(value.mounts ?? save.mounts, draft.layout, draft.floors);
  }
  return { layout, floors, mounts, draft };
}

// 草稿只比较房屋本身，视角和生活状态不作为装修变更。
export function samePlacement(a, b) {
  return sameMounts(a.mounts ?? defaultMounts(), b.mounts ?? defaultMounts()) &&
    pieces.every(({ id }) => a.floors[id] === b.floors[id] && same(a.layout[id], b.layout[id]));
}

// 布局、草稿和生活只通过这一条队列落盘。快照创建后不再修改，连续微调只排队最新一次。
export function homeStore(initial, { write, clock, life, failed }) {
  let home = readHome(initial);
  // 隔墙偏好属于整间小屋，完成、放弃或恢复草稿时都不随摆放回滚。
  let wallMode = ['full', 'low'].includes(initial?.wallMode) ? initial.wallMode : 'auto';
  let running = false, pending = null, transaction = null;
  // 在途快照写完后只保留最新的一份等待写入的快照。
  function persist(data) {
    if (pending) {
      pending.data = data;
      return pending.promise;
    }
    let resolve;
    const promise = new Promise((done) => { resolve = done; });
    pending = { data, resolve, promise };
    if (!running) void drain();
    return promise;
  }
  // 串行落盘，每次失败只通知对应的保存请求。
  async function drain() {
    running = true;
    while (pending) {
      const job = pending;
      pending = null;
      try {
        await write(job.data);
        job.resolve(true);
      } catch {
        job.resolve(false);
        failed?.();
      }
    }
    running = false;
  }
  // 每次落盘都带上楼层、挂件和当前隔墙偏好。
  function pack(source, state = life()) {
    const value = { version: STORE_VERSION, layout: source.layout, floors: source.floors, mounts: source.mounts, clock: { ...clock } };
    if (wallMode !== 'auto') value.wallMode = wallMode;
    if (source.draft) value.draft = source.draft;
    if (state) value.life = state;
    return value;
  }
  // 应用装修期间由提交事务负责写入。
  function save() {
    return transaction ?? persist(pack(home));
  }
  // 写入失败时恢复之前的选项，未知值不能写入存档。
  async function setWallMode(mode) {
    if (transaction || !['auto', 'full', 'low'].includes(mode)) return false;
    if (wallMode === mode) return true;
    const previous = wallMode;
    wallMode = mode;
    const ok = await save();
    if (!ok && wallMode === mode) wallMode = previous;
    return ok;
  }
  // 空草稿和未修改的楼层不触发额外保存。
  function checkpoint(draft, levelOnly = false) {
    if (transaction || (levelOnly && (!home.draft || home.draft.level === draft.level))) return;
    const next = samePlacement(home, draft) ? null : draft;
    if (!home.draft && !next) return;
    home = { ...home, draft: next };
    return save();
  }
  // 写入成功才公开新布局。事务期间失焦、定时保存与关闭不能在新布局后再写回旧世界。
  function publish(next, snapshot, commit) {
    if (transaction) return transaction;
    const data = pack(next, snapshot);
    // 先落盘最后一次草稿。即便最终应用被拒绝，重开仍能接着修改。
    const queued = pending ? pending.promise.then(() => persist(data)) : persist(data);
    transaction = queued.then((ok) => {
      if (ok) {
        home = next;
        commit?.();
      }
      return ok;
    }).finally(() => { transaction = null; });
    return transaction;
  }
  return {
    get wallMode() { return wallMode; },
    setWallMode,
    get current() { return home; },
    get busy() { return !!transaction; },
    get publishing() { return transaction; },
    checkpoint, save,
    discard: () => publish({ ...home, draft: null }),
    apply: (plan, prepared) => publish(
      { layout: plan.layout, floors: plan.floors, mounts: plan.mounts ?? home.mounts, draft: null }, prepared.snapshot, prepared.commit,
    ),
  };
}
