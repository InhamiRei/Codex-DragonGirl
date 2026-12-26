import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { MARO_ASSET } from '../../src/shared/characters.js';
import { t as translate } from '../../src/shared/i18n.js';

// 模拟系统事件和窗口边界，运行真实的角色跟随逻辑，不打开桌面窗口。
const electron = 'data:text/javascript,' + encodeURIComponent(`
  import { EventEmitter } from 'node:events';
  export const screen = new EventEmitter(), powerMonitor = new EventEmitter();
  export const Menu = {}, Tray = {}, globalShortcut = {}, app = {}, ipcMain = {};
  // 气泡的窗口事件和 IPC 使用最小替身，保留真实的输入状态切换路径。
  export class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { setWindowOpenHandler() {}, send() {} });
    mouseEvents = [];
    // 测试窗口始终有效，交互资格由 Companion 的就绪和可见状态决定。
    isDestroyed() { return false; }
    isVisible() { return true; }
    // 层级与工作区设置由原生验收覆盖。
    setAlwaysOnTop() {}
    setVisibleOnAllWorkspaces() {}
    // 记录实际传给 Electron 的参数，区分穿透与移动转发。
    setIgnoreMouseEvents(ignore, options) { this.mouseEvents.push({ ignore, forward: options.forward }); }
  }
  export const nativeImage = { createFromPath: () => ({ isEmpty: () => false,
    getSize: () => ({ width: 400, height: 350 }) }) };
`);
const hook = registerHooks({
  // 其他依赖仍使用源码，避免把跟随逻辑本身换成模拟实现。
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') return { url: electron, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
let Companion;
try { ({ Companion } = await import('../../src/main/companion.js')); }
finally { hook.deregister(); }
const { screen, powerMonitor, Menu } = await import(electron);

// 只在实际启用状态变化时替换托盘菜单。
test('Maro 托盘动作随动态效果开关更新，重复快照不重建菜单', (t) => {
  const pet = new Companion('tray-test', { appearance: { asset: MARO_ASSET, settings: {} } });
  const menus = [];
  pet.state = { scale: 1 };
  pet.tray = { isDestroyed: () => false, setContextMenu: (items) => menus.push(items) };
  Menu.buildFromTemplate = (items) => items;
  t.after(() => {
    delete Menu.buildFromTemplate;
    Companion.registry.delete(pet);
  });
  for (const motion of [true, true, false, false, true]) {
    pet.appearance.settings.motion = motion;
    pet.updateMenu();
  }
  const hairEnabled = menus.map(items => items.find(item => item.label === translate('companion.actions'))
    .submenu.find(item => item.label === translate('companion.brush-hair')).enabled);
  assert.deepEqual(hairEnabled, [true, false, true]);
});

// 记录原生窗口收到的几何与可见性，便于检查两份宿主快照之间的状态。
function mockWindow(initialBounds) {
  let bounds = initialBounds, visible = false;
  return {
    loadURL: async () => {},
    isDestroyed: () => false,
    isVisible: () => visible,
    // 位置测试使用不可激活的窗口，完成气泡的焦点切换由窗口层级用例覆盖。
    isFocusable: () => false,
    getBounds: () => bounds,
    setBounds: (next) => { bounds = next; },
    setAlwaysOnTop: () => {},
    setIgnoreMouseEvents: () => {},
    showInactive: () => { visible = true; },
    hide: () => { visible = false; },
    destroy: () => {},
    webContents: { send: () => {} },
  };
}

// 验证三端从初始化到接收点击再恢复穿透，只有 Windows 全程关闭鼠标转发。
for (const [system, forward] of [['win32', false], ['darwin', true], ['linux', true]]) {
  test(`${system} 气泡创建及切换穿透时使用正确的鼠标转发参数`, (t) => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: system });
    const pet = new Companion('input-test');
    t.after(() => {
      Object.defineProperty(process, 'platform', platform);
      Companion.registry.delete(pet);
    });
    const bubble = pet.createWindow('bubble', { x: 0, y: 0, width: 100, height: 100 });
    pet.ready.add('bubble');
    pet.bubbleVisible = true;
    pet.setInteractive('bubble', true);
    pet.setInteractive('bubble', false);
    assert.deepEqual(bubble.mouseEvents, [
      { ignore: true, forward },
      { ignore: false, forward },
      { ignore: true, forward },
    ]);
  });
}

// 独立桌面锚点留在主屏，Codex 宿主始终位于副屏。
async function fixture(t, follow = true) {
  const primary = { id: 1, bounds: { x: 0, y: 0, width: 1440, height: 900 } };
  primary.workArea = { ...primary.bounds, y: 24, height: 876 };
  const secondary = { id: 2, bounds: { x: 1440, y: 0, width: 1280, height: 900 } };
  secondary.workArea = { ...secondary.bounds, y: 24, height: 876 };
  let displays = [primary, secondary];
  screen.getAllDisplays = () => displays;
  screen.getPrimaryDisplay = () => primary;
  screen.getDisplayMatching = (frame) => displays.includes(secondary) && frame.x >= secondary.bounds.x ? secondary : primary;
  screen.getDisplayNearestPoint = screen.getDisplayMatching;
  const pet = new Companion('placement-test', { secondary: true, initiallySuppressed: follow });
  t.after(() => pet.stop());
  pet.store.load = async () => ({ scale: 1, placement: null });
  pet.store.save = async () => {};
  pet.store.flush = async () => {};
  pet.registerIpc = () => {};
  pet.pollCursor = () => {};
  // 跳过素材与 IPC 握手，保留 start 中真实的显示器和电源事件注册。
  pet.createWindow = (view, bounds) => {
    pet.windows.set(view, mockWindow(bounds));
    pet.ready.add(view);
    if (pet.ready.size === 2) {
      clearTimeout(pet.startupTimer);
      pet.resolveReady();
    }
  };
  await pet.start();
  const host = { x: 1550, y: 60, width: 900, height: 800 };
  const offset = { x: 0.85, y: 0.9 };
  if (follow) {
    pet.setFollowMode(true);
    pet.followFrame(host, offset);
  }
  return { pet, primary, secondary, host, offset, setDisplays: (value) => { displays = value; } };
}

// 角色已可交互时，账本首次推送独立桌面模式不应打断刚开始的按压。
test('首次同步独立桌面设置保留已开始的手势', async (t) => {
  const { pet } = await fixture(t, false);
  pet.gesture.begin({ x: pet.character.x, y: pet.character.y }, pet.character);
  const started = pet.gesture.active;
  assert.ok(started);
  pet.setFollowMode(false);
  assert.equal(pet.gesture.active, started);
});

// 工作区更新和唤醒不应先把角色送回桌面锚点，再等待原生桥纠正。
test('跟随副屏时，工作区变化和唤醒不会移动角色或翻转朝向', async (t) => {
  const { pet, primary, secondary, host, offset } = await fixture(t);
  pet.showBubble('位置回归验证', 'speech');
  // 同时记录实际窗口位置和朝向，确认下一份宿主快照前也没有短暂回跳。
  const sample = () => ({ ...pet.snapshot(), facing: pet.facingLeft });
  const original = sample();
  assert.equal(original.facing, false, '初始角色位于副屏宿主的右半边');
  screen.emit('display-metrics-changed', {}, primary, ['workArea']);
  const during = sample();
  pet.followFrame({ ...host }, offset);
  assert.deepEqual(sample(), original, '宿主未移动，下一份快照应保持副屏位置与朝向');
  assert.deepEqual(during, original, '主屏工作区变化把角色或气泡移出了副屏');
  powerMonitor.emit('resume');
  assert.deepEqual(sample(), original, '唤醒时不应写入独立桌面坐标');

  // 副屏工作区确实变小时，按原来的跟随锚点重新约束角色。
  secondary.workArea = { ...secondary.workArea, height: 650 };
  screen.emit('display-metrics-changed', {}, secondary, ['workArea']);
  assert.equal(pet.character.x, original.character.x);
  assert.equal(pet.character.y + pet.character.height, secondary.workArea.y + secondary.workArea.height);
  assert.equal(pet.facingLeft, original.facing);
  pet.followFrame({ ...host, x: host.x + 80 }, offset);
  assert.equal(pet.character.x, original.character.x + 80, '另一份副屏窗口快照仍能更新位置');
});

// 在另一块屏幕上跟随时，大小和“回到右下角”都以宿主为准，桌面停靠位置单独保留。
test('跟随时调整大小、回到右下角不会改写独立桌面锚点', async (t) => {
  const { pet, secondary, host, offset } = await fixture(t);
  const desktop = { displayId: '1', horizontal: { edge: 'start', ratio: 0 }, vertical: { edge: 'end', ratio: 1 } };
  pet.state.placement = desktop;
  pet.setScale(.6);
  assert.deepEqual(pet.state.placement, desktop);
  assert.equal(pet.character.x, Math.round(host.x + (host.width - pet.character.width) * offset.x));
  pet.resetPosition();
  assert.equal(pet.display.id, secondary.id);
  assert.equal(pet.character.x + pet.character.width, host.x + host.width);
  assert.equal(pet.character.y + pet.character.height, host.y + host.height);
  assert.deepEqual(pet.state.placement, desktop);
});

// 宿主大半在主屏，锚点已进入副屏。恰好贴到分界线时仍应留在宿主占用的一侧。
test('跨两屏的宿主按角色锚点选屏，边界点不会跳到相邻屏幕', async (t) => {
  const { pet, primary, secondary } = await fixture(t);
  pet.followFrame({ x: 600, y: 75, width: 1250, height: 750 });
  assert.equal(pet.display.id, secondary.id);
  assert.equal(pet.character.x + pet.character.width, 1850);
  pet.followFrame({ x: 600, y: 75, width: 840, height: 750 });
  assert.equal(pet.display.id, primary.id);
  assert.equal(pet.character.x + pet.character.width, 1440);
});

// 隐藏后的旧命中请求不能打开透明窗口输入；新模式也不能继承旧模式的拖动。
test('隐藏中拒绝迟到的命中通知，切换模式会取消拖动', async (t) => {
  const { pet } = await fixture(t);
  pet.hide();
  pet.setInteractive('character', true);
  pet.setInteractive('bubble', true);
  assert.deepEqual([...pet.interactive.values()], [false, false]);
  pet.show();
  pet.gesture.begin({ x: pet.character.x, y: pet.character.y }, pet.character);
  pet.setFollowMode(false);
  assert.equal(pet.gesture.active, null);
});

// 每个真正可见的窗口只收起一次，后续心跳和主动隐藏不能再次中断其他角色的拖动。
test('气泡已收起和宿主连续消失时不重复调用原生隐藏', async (t) => {
  const { pet } = await fixture(t);
  const character = pet.windows.get('character'), bubble = pet.windows.get('bubble');
  const hideCharacter = t.mock.method(character, 'hide'), hideBubble = t.mock.method(bubble, 'hide');
  pet.hideBubble();
  assert.equal(hideBubble.mock.callCount(), 0);
  bubble.showInactive();
  pet.followFrame(null);
  pet.followFrame(null);
  pet.hide();
  assert.equal(hideCharacter.mock.callCount(), 1);
  assert.equal(hideBubble.mock.callCount(), 1);
});

// 断开时原生桥可能还保留旧快照，只有宿主确实出现在主屏才可以跟过去。
test('副屏断开时收起角色，恢复副屏或宿主真正移屏后继续跟随', async (t) => {
  const { pet, primary, secondary, host, offset, setDisplays } = await fixture(t);
  const character = pet.windows.get('character');
  const original = character.getBounds();
  assert.equal(character.isVisible(), true);
  setDisplays([primary]);
  screen.emit('display-removed', {}, secondary);
  assert.equal(character.isVisible(), false);
  assert.deepEqual(character.getBounds(), original, '不能把已失效的副屏坐标钳到主屏');
  pet.followFrame(host, offset);
  assert.equal(character.isVisible(), false);

  setDisplays([primary, secondary]);
  screen.emit('display-added', {}, secondary);
  assert.equal(character.isVisible(), true, '不需要等待内容相同的宿主快照再次发出');
  assert.deepEqual(character.getBounds(), original);

  pet.followFrame({ ...host, x: 150 }, offset);
  assert.equal(pet.display.id, primary.id);
  assert.equal(character.isVisible(), true);
});

// 跟随菜单关闭时应用最后一帧，独立桌面继续使用屏幕锚点。
test('右键菜单关闭后跟随最新宿主位置，独立桌面忽略跟随帧', async (t) => {
  const { pet, host, offset } = await fixture(t);
  const character = pet.windows.get('character');
  character.getContentBounds = character.getBounds;
  let close;
  pet.buildMenu = () => ({
    popup({ callback }) { close = callback; },
  });
  const originalX = pet.character.x;
  pet.showMenu({ x: originalX, y: pet.character.y });
  pet.followFrame({ ...host, x: host.x + 40 }, offset);
  pet.followFrame({ ...host, x: host.x + 80 }, offset);
  assert.equal(pet.character.x, originalX);
  close();
  assert.equal(pet.character.x, originalX + 80);

  pet.setFollowMode(false);
  pet.followTarget = null;
  pet.restore();
  const desktopPosition = { ...pet.character };
  pet.showMenu({ x: desktopPosition.x, y: desktopPosition.y });
  pet.followFrame(host, offset);
  close();
  powerMonitor.emit('resume');
  assert.equal(pet.followTarget, null);
  assert.deepEqual(pet.character, desktopPosition);
});
