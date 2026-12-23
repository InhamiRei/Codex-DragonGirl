import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { normalizeSettings, SettingsStore } from '../src/core/settings.js';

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
  ({ Dashboard } = await import('../src/main/dashboard.js'));
  ({ Companion } = await import('../src/main/companion.js'));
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
  const primary = { updateMenu() {}, setAppearance() {}, refreshUsageBubble() {} };
  const monitor = {
    directory: os.tmpdir(),
    settings: { ...normalizeSettings(), mode: 'follow', multiplePets: true },
    processes: [{ home: 'a', pid: 1, frontmost: true }, { home: 'b', pid: 2 }],
  };
  const instances = ['a', 'b', 'c'].map(home => ({ home, id: home, name: home }));
  const dashboard = Object.assign(Object.create(Dashboard.prototype), {
    primary, monitor, latest: { instances }, pets: new Map(), follow() {},
  });
  t.mock.method(Companion.prototype, 'start', async () => {});
  t.mock.method(Companion.prototype, 'stop', async function () { this.stopping = true; });
  t.mock.method(Companion.prototype, 'setAppearance', () => {});
  await dashboard.syncPets();
  const old = dashboard.pets.get(2);
  t.after(() => {
    Companion.registry.delete(old);
    for (const pet of dashboard.pets.values()) Companion.registry.delete(pet);
  });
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
});
