import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaults, STORE_VERSION, readLayout } from '../../plugins/room/view/layout.js';
import { homeStore, readHome } from '../../plugins/room/view/decoration/storage.js';
import { homeFloors } from '../../plugins/room/view/decoration/placement.js';
import { createEditor } from '../../plugins/room/view/decoration/editor.js';
import { defaultMounts } from '../../plugins/room/view/decoration/mounts.js';

const original = () => ({ version: 2, layout: defaults(), clock: { mode: 'custom', period: 'night' } });
const stash = (id) => ({ level: 2, layout: defaults(), floors: { ...homeFloors(), [id]: 0 }, mounts: defaultMounts() });
function context(write, value = original()) {
  const clock = { ...value.clock }, state = { clock: 8, place: 'home' };
  const store = homeStore(value, { write, clock, life: () => ({ ...state }) });
  return { store, state, clock };
}

// 无界面检查设置失败回滚、旧档默认值和装修草稿的独立性。
test('隔墙选项跨重载和装修应用保留，旧档和未知值采用自动避让', async () => {
  const writes = [];
  let reject = false;
  // 记录隔离的宿主存档副本，模拟写入失败。
  const write = async (value) => {
    if (reject) throw Error('模拟写入失败');
    writes.push(structuredClone(value));
  };
  const { store } = context(write);
  assert.equal(store.wallMode, 'auto');
  assert.equal(context(write, { ...original(), wallMode: 'bad' }).store.wallMode, 'auto');
  assert.equal(await store.setWallMode('bad'), false);
  const draft = stash('sofa');
  await store.checkpoint(draft);
  assert.ok(await store.setWallMode('full'));
  assert.deepEqual(writes.at(-1).draft, draft);
  const restored = context(write, writes.at(-1)).store;
  assert.equal(restored.wallMode, 'full');
  reject = true;
  assert.equal(await restored.setWallMode('low'), false);
  assert.equal(restored.wallMode, 'full');
  reject = false;
  assert.ok(await restored.apply(draft, { snapshot: { clock: 10 } }));
  assert.equal(writes.at(-1).wallMode, 'full');
  assert.equal(writes.at(-1).floors.sofa, 0);
  assert.ok(await restored.setWallMode('low'));
  assert.equal(context(write, writes.at(-1)).store.wallMode, 'low');
  assert.ok(await restored.setWallMode('auto'));
  assert.equal(context(write, writes.at(-1)).store.wallMode, 'auto');
});

test('旧布局补全楼层，跨层组合与已收纳物件可重载，不接受缺件、异常坐标或拆组', () => {
  const legacy = readHome(original());
  assert.deepEqual(legacy.floors, homeFloors());
  const layout = { ...legacy.layout, grand: [0, 5.5, 0], stoolGrand: [0.07, 7.22, 0] };
  const floors = { ...legacy.floors, grand: 1, stoolGrand: 1, sofa: 0 };
  const value = { version: STORE_VERSION, layout, floors, draft: stash('seatE') };
  assert.deepEqual(readLayout(value), layout);
  assert.deepEqual(readHome(value), { layout, floors, mounts: defaultMounts(), draft: value.draft });
  for (const f of [{ ...floors, grand: 3 }, { ...floors, extra: 0 }, { ...floors, seatE: 4 },
    { ...floors, seatE: false }, { sofa: 1 }, null]) assert.throws(() => readHome({ ...value, floors: f }));
  assert.throws(() => readHome({ ...value, layout: { ...layout, sofa: [1e99, 1, 0] } }));
  assert.throws(() => readHome({ ...value, draft: { ...value.draft, level: 0 } }));
  assert.throws(() => readHome({ ...value, layout: { ...layout, seatE: layout.tea } }));
});

test('挂件独立读写，旧档补原位，拆墙、损坏和冲突只收纳相应挂件', async () => {
  const originalMounts = defaultMounts(), layout = defaults(), floors = homeFloors();
  const value = { version: STORE_VERSION, layout, floors, draft: { layout, floors, level: 1 } };
  assert.deepEqual(readHome(value).draft.mounts, originalMounts);
  const invalid = { bedArt: { ...originalMounts.bedArt, wall: 'removed' },
    guestArt: { ...originalMounts.guestArt, side: 0 }, guestClock: originalMounts.libraryArt,
    gymArt: { ...originalMounts.gymArt, y: '1.8' }, extra: null };
  assert.deepEqual(readHome({ ...value, mounts: invalid }).mounts,
    { ...originalMounts, bedArt: null, guestArt: null, guestClock: null, gymArt: null });
  const saved = [], draft = { layout, floors, level: 1, mounts: { ...originalMounts, bedArt: null } };
  const { store } = context(async (data) => saved.push(structuredClone(data)));
  await store.checkpoint(draft);
  const next = readHome(saved.at(-1));
  assert.deepEqual(next.mounts, originalMounts);
  assert.deepEqual(next.draft, draft);
  await store.apply(draft, { snapshot: {}, commit() {} });
  assert.deepEqual(readHome(saved.at(-1)), { layout, floors, mounts: draft.mounts, draft: null });
});

test('预览、无效落位与空切层不存档，正式编辑后切层和撤销以最后确认的位置为准', async () => {
  const writes = [];
  const { store } = context(async (v) => writes.push(structuredClone(v)));
  const scene = { position() {}, place() {}, highlight() {}, interrupt() {}, point(x, z) { return { x, z }; } };
  const editor = createEditor({
    ...store.current, level: 1, scene, change() {}, notice() {}, checkpoint: store.checkpoint,
    canvas: { focus() {}, setPointerCapture() {}, hasPointerCapture() { return false; } },
  });
  editor.floor(2, true);
  editor.floor(1, true);
  editor.command('select', 'sofa');
  editor.command('move');
  const event = { pointerId: 1, clientX: -65, clientY: -65, button: 0, preventDefault() {} };
  editor.down({ ...event, type: 'pointerdown' });
  editor.up({ ...event, type: 'pointerup' });
  assert.equal(writes.length, 0);
  assert.equal(editor.state().moving, true);
  assert.equal(editor.state().valid, false);
  assert.equal(store.current.draft, null);
  editor.command('cancel');
  editor.command('store');
  editor.floor(3, true);
  await store.save();
  assert.equal(writes.at(-1).draft.level, 3);
  assert.equal(writes.at(-1).draft.floors.sofa, 0);
  assert.equal(writes.at(-1).floors.sofa, 1);
  editor.command('undo');
  await store.save();
  assert.equal(writes.at(-1).draft, undefined);
  editor.dispose();
});

test('草稿跨页面保留，继续时用最新生活和时钟，放弃只删除草稿', async () => {
  const writes = [];
  const { store, state, clock } = context(async (v) => writes.push(structuredClone(v)));
  await store.checkpoint(stash('sofa'));
  clock.period = 'day';
  Object.assign(state, { place: 'map', clock: 55 });
  await store.save();
  const value = writes.at(-1);
  assert.deepEqual(value.life, state);
  assert.equal(value.clock.period, 'day');
  assert.deepEqual(value.draft, stash('sofa'));
  const resumed = context(async (v) => writes.push(v), value);
  resumed.state.clock = 81;
  assert.deepEqual(resumed.store.current.draft, stash('sofa'));
  await resumed.store.discard();
  assert.equal(writes.at(-1).draft, undefined);
  assert.equal(writes.at(-1).life.clock, 81);
  assert.equal(writes.at(-1).floors.sofa, 1);
});

test('连续写入只保留最后一个排队草稿，应用期间的保存不会覆盖新布局', async () => {
  const writes = [], acks = [];
  const { store } = context((v) => new Promise((ok) => { writes.push(v); acks.push(ok); }));
  const first = store.checkpoint(stash('seatE'));
  store.checkpoint(stash('seatD'));
  const draft = stash('sofa');
  const last = store.checkpoint(draft);
  let commits = 0;
  const final = store.apply(draft, { snapshot: { clock: 22 }, commit() { commits++; } });
  assert.equal(store.save(), final);
  assert.equal(writes.length, 1);
  acks.shift()();
  await first;
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1].draft, draft);
  acks.shift()();
  await last;
  assert.equal(writes.length, 3);
  assert.equal(store.current.floors.sofa, 1);
  assert.equal(commits, 0);
  acks.shift()();
  assert.ok(await final);
  assert.equal(store.busy, false);
  assert.equal(commits, 1);
  assert.equal(store.current.floors.sofa, 0);
  assert.equal(writes[2].draft, undefined);
  assert.equal(writes[2].life.clock, 22);
});

test('应用和放弃失败都保留旧布局、草稿和角色，重试成功才切换一次', async () => {
  let reject = false, committed = 0, accepted;
  const { store } = context(async (v) => {
    if (reject) throw Error('模拟磁盘写入被拒');
    accepted = structuredClone(v);
  });
  const draft = stash('sofa');
  const candidate = { snapshot: { clock: 9 }, commit: () => committed++ };
  await store.checkpoint(draft);
  reject = true;
  assert.equal(await store.apply(draft, candidate), false);
  assert.equal(await store.discard(), false);
  assert.equal(committed, 0);
  assert.equal(store.current.floors.sofa, 1);
  assert.deepEqual(readHome(accepted).draft, draft);
  reject = false;
  assert.ok(await store.apply(draft, candidate));
  assert.equal(committed, 1);
  assert.equal(accepted.draft, undefined);
  assert.equal(readHome(accepted).floors.sofa, 0);
});
