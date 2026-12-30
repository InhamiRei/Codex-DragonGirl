import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { normalizeSettings, SettingsStore } from '../../src/core/settings.js';

// 只替换原生窗口和选目录对话框。保留实际命令、配置写入队列和多实例同步。
const electron = 'data:text/javascript,' + encodeURIComponent(
  'export const dialog = {}, app = {}, Menu = {}, Tray = {}, globalShortcut = {}, screen = {}, powerMonitor = {}, ' +
  'BrowserWindow = {}, ipcMain = {}, nativeImage = {}, nativeTheme = {}, Notification = {}, shell = {}, systemPreferences = {};',
);
const hook = registerHooks({
  // 仅让应用模块改用内存中的 Electron 替身。
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') return { url: electron, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
let Dashboard, Companion;
try {
  ({ Dashboard } = await import('../../src/main/dashboard.js'));
  ({ Companion } = await import('../../src/main/companion.js'));
} finally { hook.deregister(); }
const { dialog } = await import(electron);

// 添加目录走即时保存，普通设置提交不能撤销它，整体导入则允许替换。
test('普通设置草稿不能撤销添加目录，重置仍能移除手动目录', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-add-home-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const home = await fs.realpath(dir);
  const store = new SettingsStore(dir);
  const monitor = {
    settings: await store.save({}),
    // 沿用正式配置存储的排队写入。
    async saveSettings(value) {
      this.settings = await store.save(value);
      return this.settings;
    },
  };
  const dashboard = Object.assign(Object.create(Dashboard.prototype), { monitor });
  const draft = structuredClone(monitor.settings);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [home] });
  t.after(() => { delete dialog.showOpenDialog; });
  await dashboard.command('add-home');
  await dashboard.command('settings', { ...draft, volume: 0.3 });
  assert.deepEqual(monitor.settings.manualHomes, [home]);
  assert.equal(monitor.settings.volume, 0.3);
  await dashboard.command('replace-settings', draft);
  assert.deepEqual(monitor.settings.manualHomes, []);
});

// 模拟原生进程快照，主角色跟随 A，附属角色始终由第二个 PID 提供。
test('附属角色及时刷新别名，PID 绑定到另一目录时回收旧角色并改用新实例', async (t) => {
  // 主角色在本例只作为跟随入口，不创建真实窗口。
  const primary = {
    updateMenu() {}, setAppearance() {}, refreshUsageBubble() {}, sendCharacterLayout() {},
    // 只保留真正交给主角色的字段，检查切换账户后的重新分配。
    setWaits(waits) { this.waits = waits; },
  };
  const monitor = {
    directory: os.tmpdir(),
    workPhase: home => home === 'a' ? 'thinking' : home === 'c' ? '' : 'typing',
    pendingWaits: new Map(['a', 'b', 'c'].map((home, i) => [i + 1,
      { id:i + 1, home, name:home, event:'question', time:i, request:'私有编号', thread:'对话编号' }])),
    settings: { ...normalizeSettings(), mode: 'follow', multiplePets: true },
    processes: [{ home: 'a', pid: 1, frontmost: true }, { home: 'b', pid: 2 }],
  };
  const instances = ['a', 'b', 'c'].map(home => ({ home, id: home, name: home }));
  const dashboard = Object.assign(Object.create(Dashboard.prototype), {
    primary, monitor, latest: { instances }, pets: new Map(), follow() {},
  });
  t.mock.method(Companion.prototype, 'start', async () => {});
  t.mock.method(Companion.prototype, 'stop', async function () { this.stopping = true; Companion.registry.delete(this); });
  t.mock.method(Companion.prototype, 'setAppearance', () => {});
  await dashboard.syncPets();
  const old = dashboard.pets.get(2);
  assert.equal(primary.workPhase, 'thinking');
  assert.equal(old.workPhase, 'typing');
  t.after(() => {
    Companion.registry.delete(old);
    for (const pet of dashboard.pets.values()) Companion.registry.delete(pet);
  });
  assert.deepEqual(primary.waits.map(wait => wait.name), ['a']);
  assert.deepEqual(old.waits, [{ id:2, event:'question', name:'b', time:1 }]);
  instances[1].name = monitor.settings.aliases.b = '新别名';
  await dashboard.syncPets();
  assert.equal(dashboard.pets.get(2), old);
  assert.equal(old.instanceName, '新别名');
  monitor.processes[1].home = 'c';
  await dashboard.syncPets();
  assert.equal(old.stopping, true);
  assert.equal(dashboard.pets.size, 1);
  assert.equal(dashboard.pets.get(2).home, 'c');
  assert.equal(dashboard.pets.get(2).instanceId, 'c');
  assert.equal(dashboard.pets.get(2).working, false);
  assert.deepEqual(primary.waits.map(wait => wait.name), ['a']);
  assert.deepEqual(dashboard.pets.get(2).waits.map(wait => wait.name), ['c']);
  monitor.settings.multiplePets = false;
  await dashboard.syncPets();
  assert.equal(primary.workPhase, 'typing');
  assert.deepEqual(primary.waits.map(wait => wait.name), ['c', 'b', 'a']);
  assert.deepEqual(primary.waits.map(wait => wait.instanceName), ['c', '新别名', 'a']);
  assert.equal(monitor.pendingWaits.size, 3);
});

// 单只角色汇总后台实例，固定前台或改别名都不能漏掉未处理的卡片。
test('单角色跟随 B 时保留 A 的三条提醒，修改别名、重名和分开显示时同步更新', async () => {
  const instances = ['a','b'].map(home => ({ home, id:home, name:home, frontmost:home === 'a' }));
  const monitor = {
    settings:{ ...normalizeSettings(), mode:'follow', multiplePets:false },
    workPhase: () => '',
    processes:instances.map(({ home }, index) => ({ pid:9001 + index, home })),
    pendingWaits:new Map([1,2,3].map(id => [id, { id, home:'a', name:'相同标题', time:id, event:'question' }])),
  };
  const primary = new Companion(os.tmpdir());
  const dashboard = Object.assign(Object.create(Dashboard.prototype), {
    primary, monitor, latest:{ instances }, pets:new Map(), follow() {},
  });
  // 使用真实的信封更新和窗口释放逻辑，省去原生立绘加载。
  primary.setAppearance = () => {};
  primary.updateMenu = () => {};
  primary.refreshUsageBubble = () => {};
  // 模拟前台焦点改变和切到其他程序，检查当前编号、排序和计数。
  async function select(frontmost, expected, ids) {
    for (const instance of instances) instance.frontmost = instance.id === frontmost;
    await dashboard.syncPets();
    assert.equal(primary.instanceId, expected);
    assert.deepEqual(primary.waits.map(wait => wait.id), ids);
  }
  try {
    await select('a', 'a', [3,2,1]);
    await select('b', 'b', [3,2,1]);
    assert.ok(primary.waits.every(wait => wait.instanceName === 'a'));
    monitor.pendingWaits.set(4, { id:4, home:'b', name:'相同标题', time:4, event:'approval' });
    dashboard.syncWaitLists();
    assert.deepEqual(primary.waits.map(wait => wait.instanceName), ['b','a','a','a']);
    // 改名不更换提醒编号，相同别名也要能区分来源。
    instances[0].name = monitor.settings.aliases.a = '项目';
    instances[1].name = monitor.settings.aliases.b = '项目';
    await select(null, 'b', [4,3,2,1]);
    assert.deepEqual(primary.waits.map(wait => wait.instanceName), ['#2 · 项目','#1 · 项目','#1 · 项目','#1 · 项目']);
    monitor.pendingWaits.delete(3);
    monitor.settings.selectedHome = 'a';
    await select('b', 'a', [4,2,1]);
    // 切到每实例一只，即使 B 暂时没有进程也不能把它的待办继续发给 A。
    let destroyed = false;
    primary.waitListOpen = true;
    primary.windows.set('wait-list', { isDestroyed:() => false, destroy() { destroyed = true; } });
    monitor.settings.multiplePets = true;
    monitor.processes = monitor.processes.slice(0,1);
    await select('b', 'a', [2,1]);
    assert.ok(destroyed && !primary.waitListOpen && !primary.windows.has('wait-list'));
    assert.ok(primary.waits.every(wait => !wait.instanceName));
    // 独立桌面始终是一只角色；恢复到单账号时，即使待办编号不变也要隐藏来源。
    monitor.settings.mode = 'desktop';
    await select('b', 'a', [4,2,1]);
    monitor.pendingWaits.delete(4);
    instances.pop();
    await select('a', 'a', [2,1]);
    assert.ok(primary.waits.every(wait => !Object.hasOwn(wait, 'instanceName')));
  } finally {
    Companion.registry.delete(primary);
  }
});
