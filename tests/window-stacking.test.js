import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// 只替换 Electron 边界，让跨平台测试直接验证实际的 Companion 层级逻辑。
const hook = registerHooks({
  // 仅拦截原生 Electron 模块，其余项目依赖仍按真实源码加载。
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') return {
      url: 'data:text/javascript,export const BrowserWindow={},Menu={},Tray={},nativeImage={},ipcMain={},screen={},powerMonitor={},globalShortcut={},app={};',
      shortCircuit: true,
    };
    return nextResolve(specifier, context);
  },
});
let Companion;
try { ({ Companion } = await import('../src/main/companion.js')); }
finally { hook.deregister(); }

// 模拟窗口及桥接边界，保留原生快照与 Electron 状态可以不同步的情况。
function fixture(t, order, system = 'win32') {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: system });
  const calls = [];
  // 测试窗口只记录边界调用，不创建系统窗口或移动鼠标。
  function window(id) {
    let focusable = false;
    return {
      isDestroyed: () => false,
      getMediaSourceId: () => `window:${id}:0`,
      isFocusable: () => focusable,
      // 记录气泡的激活范围，确认角色窗口没有随着它修改样式。
      setFocusable(value) { focusable = value; calls.push([id, 'focusable', value]); },
      // 允许激活也要继续从任务栏隐藏气泡。
      setSkipTaskbar(value) { calls.push([id, 'skip-taskbar', value]); },
      // Windows 在模式切换时设置默认属性，macOS 还用它恢复系统层级。
      setAlwaysOnTop(...args) { calls.push([id, 'topmost', ...args]); },
    };
  }
  const pet = Object.assign(Object.create(Companion.prototype), {
    windows: new Map([['character', window(2)], ['bubble', window(3)]]),
    followMode: true, followTarget: { id: 1 }, followOrder: order,
    delegate: {
      // 返回未送达模拟原生桥断线，下一次心跳必须重新尝试。
      stackWindows(host, overlays, owned) { calls.push({ host, overlays, owned }); return false; },
    },
    // 宿主失效时只记录隐藏请求，避免测试进入真实几何与手势处理。
    followFrame(frame) { calls.push(['follow', frame]); },
  });
  Companion.registry.add(pet);
  t.after(() => {
    Companion.registry.delete(pet);
    Object.defineProperty(process, 'platform', platform);
  });
  return { pet, calls };
}

// Electron 仍报告置顶时，实际掉回普通层的气泡也必须重新升到宿主上方。
test('macOS 根据原生窗口层级纠正被宿主遮挡的气泡', (t) => {
  const { pet, calls } = fixture(t, [2, 1, 3], 'darwin');
  const character = pet.windows.get('character'), bubble = pet.windows.get('bubble');
  const bounds = { x: 60, y: 50, width: 100, height: 80 };
  const host = { id: 1, x: 0, y: 0, width: 300, height: 200 };
  // 窗口已成功渲染，系统快照仍显示气泡在 Codex 后方的普通层。
  pet.character = bounds;
  pet.bubbleVisible = true;
  pet.followTarget = host;
  pet.followNormalWindows = [host, { id: 3, ...bounds }];
  for (const window of [character, bubble]) {
    window.isVisible = () => true;
    window.isAlwaysOnTop = () => true;
  }
  bubble.getBounds = () => bounds;
  bubble.moveAbove = (source) => calls.push([3, 'above', source]);
  pet.syncWindowStacking();
  assert.deepEqual(calls, [[3, 'topmost', true, 'normal', 1], [3, 'above', 'window:2:0']]);
});

// 先根据气泡的范围选层级，原生显示返回后再纠正 AppKit 自己做的排序。
test('macOS 气泡完成测量后在原生显示前后同步层级', (t) => {
  const { pet, calls } = fixture(t, [2, 1], 'darwin');
  const bubble = pet.windows.get('bubble');
  pet.bubbleVisible = true;
  pet.bubbleModel = { revision: 1, measuredRevision: -1, maxWidth: 300, maxHeight: 200 };
  pet.cursorPositions = new Map();
  pet.positionBubble = () => {};
  pet.pollCursor = () => {};
  pet.syncWindowStacking = (force = false) => calls.push(['stack', force]);
  bubble.isVisible = () => false;
  bubble.showInactive = () => calls.push(['show']);
  pet.resizeBubble({ revision: 1, width: 250, height: 180 });
  assert.deepEqual(calls, [['stack', false], ['show'], ['stack', true]]);
});

// 相同快照不是确认回执，原生桥重启或调用被系统拒绝后仍要继续纠正。
test('Windows 同一静止快照会重试原生层级请求，不依赖 Electron 排序', (t) => {
  const { pet, calls } = fixture(t, [1, 2, 3]);
  pet.syncWindowStacking();
  pet.syncWindowStacking();
  const request = { host: 1, overlays: ['2', '3'], owned: ['2', '3'] };
  assert.deepEqual(calls, [request, request]);
});

// 插件窗口追加在系统气泡上方，Windows 原生排序保持其优先级。
test('Windows 插件气泡在覆盖排序中高于系统气泡', (t) => {
  const { pet, calls } = fixture(t, [3, 4, 2, 1]);
  pet.windows.set('plugin-bubble', { ...pet.windows.get('bubble'), getMediaSourceId: () => 'window:4:0' });
  pet.syncWindowStacking(true);
  assert.deepEqual(calls, [{ host: 1, overlays: ['2', '3', '4'], owned: ['2', '3', '4'] }]);
});

// 独立桌面系统气泡晚于插件出现时仍主动恢复插件窗口的上层位置。
test('系统气泡晚显示也不会盖住已有插件提醒', (t) => {
  const { pet, calls } = fixture(t, null);
  pet.followMode = false;
  const system = pet.windows.get('bubble');
  system.showInactive = () => calls.push('system-show');
  pet.windows.set('plugin-bubble', { ...system, isVisible: () => true, moveTop: () => calls.push('plugin-top') });
  pet.showWindowInactive(system);
  assert.deepEqual(calls, ['system-show', 'plugin-top']);
});

// 桌面恢复必须排在旧跟随请求之后，不能被管道中尚未执行的旧请求降级。
test('Windows 切换桌面模式时发送有序恢复命令', (t) => {
  const { pet, calls } = fixture(t, [1, 2, 3]);
  pet.syncWindowStacking();
  pet.setFollowMode(false);
  assert.deepEqual(calls[0], { host: 1, overlays: ['2', '3'], owned: ['2', '3'] });
  assert.deepEqual(calls.at(-1), { host: 0, overlays: ['2', '3'], owned: [] });
  calls.length = 0;
  pet.syncWindowStacking();
  assert.deepEqual(calls, []);
});

// 宿主消失时不能为了恢复可见性而把角色留在桌面上。
test('Windows 宿主已最小化或关闭时停止排序并请求隐藏', (t) => {
  const { pet, calls } = fixture(t, [3, 2, 9]);
  pet.syncWindowStacking();
  assert.deepEqual(calls, [['follow', null]]);
});

// 切换实例后，旧完成气泡不能激活新实例；普通气泡和角色保留不可激活样式。
test('Windows 只有当前跟随实例的完成气泡允许激活', (t) => {
  const { pet, calls } = fixture(t, [1, 2, 3]);
  pet.instanceId = 'first';
  pet.followPID = 7;
  pet.delegate.focusCompletedHost = () => {};
  pet.syncCompletionFocusable();
  assert.deepEqual(calls, []);
  pet.completionClick = { instanceId: 'first', pending: false };
  pet.syncCompletionFocusable();
  pet.instanceId = 'second';
  pet.syncCompletionFocusable();
  assert.deepEqual(calls, [[3, 'focusable', true], [3, 'skip-taskbar', true], [3, 'focusable', false]]);
});

// 聚焦命令按句柄只发送一次，旧请求结束时不能干扰新气泡，当前请求失败也会正常收起。
test('Windows 完成气泡忽略重复点击和旧聚焦结果', async (t) => {
  const { pet, calls } = fixture(t, [1, 2, 3]);
  let finishFocus;
  pet.followPID = 7;
  pet.instanceId = 'first';
  pet.completionClick = { instanceId: 'first', pending: false };
  // 在原生桥边界挂起请求，模拟用户连续点击或收到下一条通知。
  pet.delegate.focusCompletedHost = (...args) => {
    calls.push(args);
    return new Promise((resolve) => { finishFocus = resolve; });
  };
  pet.canInteract = () => true;
  pet.advanceBubble = () => calls.push('close');
  const oldClick = pet.clickBubble();
  await pet.clickBubble();
  assert.deepEqual(calls, [[7, 1, '3']]);
  pet.completionClick = { instanceId: 'first', pending: false };
  finishFocus(true);
  await oldClick;
  assert.deepEqual(calls, [[7, 1, '3']]);
  const newClick = pet.clickBubble();
  finishFocus(false);
  await newClick;
  assert.deepEqual(calls, [[7, 1, '3'], [7, 1, '3'], 'close']);
});
