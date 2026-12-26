import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { normalizeSettings } from '../../src/core/settings.js';

// 只替换 Electron 边界，让跨平台测试直接验证实际的 Companion 层级逻辑。
const hook = registerHooks({
  // 仅拦截原生 Electron 模块，其余项目依赖仍按真实源码加载。
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') return {
      url: 'data:text/javascript,export const BrowserWindow={},Menu={},Tray={},nativeImage={},ipcMain={},screen={},powerMonitor={},globalShortcut={},app={},dialog={},Notification={},nativeTheme={},shell={},systemPreferences={};',
      shortCircuit: true,
    };
    return nextResolve(specifier, context);
  },
});
let Companion, Dashboard;
try {
  ({ Companion } = await import('../../src/main/companion.js'));
  ({ Dashboard } = await import('../../src/main/dashboard.js'));
}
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

// 打开待办后保持用户选择的气泡层级，列表始终在两者之上。
test('待办列表与两个气泡独立排序，关闭列表不影响信封或气泡', t => {
  const { pet, calls } = fixture(t, [1]);
  const bubble = pet.windows.get('bubble');
  pet.windows.set('wait-list', { ...bubble, getMediaSourceId: () => 'window:5:0' });
  pet.windows.set('plugin-bubble', { ...bubble, getMediaSourceId: () => 'window:4:0' });
  Object.assign(pet, {
    frontBubble:'bubble', waitListOpen:true, waits:[{ id:1 }], bubbleVisible:true, pluginBubbleVisible:true,
    setInteractive() {}, hideWindow(view) { calls.push(view); }, sendCharacterLayout() {},
  });
  pet.syncWindowStacking();
  assert.deepEqual(calls[0].overlays, ['4','3','2','5']);
  pet.closeOverlay({ preventDefault() {} }, 'wait-list');
  assert.deepEqual([calls[1], pet.waitListOpen, pet.waits.length, pet.bubbleVisible, pet.pluginBubbleVisible],
    ['wait-list', false, 1, true, true]);
});

// 相同快照不是确认回执，原生桥重启或调用被系统拒绝后仍要继续纠正。
test('Windows 同一静止快照会重试原生层级请求，不依赖 Electron 排序', (t) => {
  const { pet, calls } = fixture(t, [1, 2, 3]);
  pet.syncWindowStacking();
  pet.syncWindowStacking();
  const request = { host: 1, overlays: ['2', '3'], owned: ['2', '3'] };
  assert.deepEqual(calls, [request, request]);
});

// 同一组窗口按当前选择排序，Windows 周期性原生快照不能把插件重新放回上层。
test('Windows 气泡交换层级后，宿主、角色和所有权清单保持不变', (t) => {
  const { pet, calls } = fixture(t, [3, 4, 2, 1]);
  pet.windows.set('plugin-bubble', { ...pet.windows.get('bubble'), getMediaSourceId: () => 'window:4:0' });
  pet.frontBubble = 'plugin-bubble';
  pet.syncWindowStacking(true);
  pet.frontBubble = 'bubble';
  pet.syncWindowStacking();
  assert.deepEqual(calls, [
    { host: 1, overlays: ['2', '3', '4'], owned: ['2', '3', '4'] },
    { host: 1, overlays: ['2', '4', '3'], owned: ['2', '3', '4'] },
  ]);
});

// 独立桌面系统气泡晚于插件出现时仍主动恢复插件窗口的上层位置。
test('系统气泡晚显示也不会盖住已有插件提醒', (t) => {
  const { pet, calls } = fixture(t, null);
  pet.followMode = false;
  pet.frontBubble = 'plugin-bubble';
  const system = pet.windows.get('bubble');
  system.showInactive = () => calls.push('system-show');
  pet.windows.set('plugin-bubble', { ...system, isVisible: () => true, moveTop: () => calls.push('plugin-top') });
  pet.showWindowInactive(system);
  assert.deepEqual(calls, ['system-show', 'plugin-top']);
});

// 模拟三种桌面环境，检查重复切换、旧按钮、下层按钮和普通点击不会串到其他动作。
for (const system of ['linux', 'darwin', 'win32']) {
  test(`${system} 重叠气泡首次点击只置前，未遮挡的气泡不吞点击`, async (t) => {
    const { pet, calls } = fixture(t, null, system);
    const bubble = pet.windows.get('bubble');
    const choice = { token: 'water', key: 'drink' };
    const pluginBounds = { x: 150, y: 20 };
    Object.assign(bubble, { getBounds: () => ({ x: 0, y: 0 }), isVisible: () => true, moveTop: () => calls.push('system') });
    pet.windows.set('plugin-bubble', { ...bubble, getBounds: () => pluginBounds, moveTop: () => calls.push('plugin') });
    Object.assign(pet, {
      frontBubble: 'bubble', followMode: false, visible: true, bubbleVisible: true, pluginBubbleVisible: true,
      ready: new Set(['bubble', 'plugin-bubble']), bubbleModel: { side: 'above', scale: 1.5 },
      pluginBubbleModel: { side: 'above', plugin: choice },
      advanceBubble: () => calls.push('advance'), hidePluginBubble: () => calls.push('hide'),
    });
    pet.delegate.pluginAction = (_, action) => calls.push(action.key);
    pet.clickPluginBubble({ token: 'expired' });
    pet.clickPluginBubble(choice);
    assert.deepEqual(calls, ['plugin']);
    pet.clickPluginBubble(choice);
    await pet.clickBubble();
    assert.deepEqual(calls, ['plugin', 'drink', 'system']);
    await pet.clickBubble();
    pet.clickPluginBubble();
    pet.clickPluginBubble();
    // 两扇透明窗口仍有交集，但椭圆已经分开。
    pluginBounds.x = 350;
    await pet.clickBubble();
    assert.deepEqual(calls, ['plugin', 'drink', 'system', 'advance', 'plugin', 'hide', 'advance']);
  });
}

// Windows 已经置顶的透明窗也可能乱序；只排序自己的可见窗口，不要求其它程序在全局顺序中让位。
test('Windows 独立桌面校正信封和列表的错序，稳定或缺帧时不重复移动', t => {
  const { pet, calls } = fixture(t, null);
  const bubble = pet.windows.get('bubble');
  pet.windows.set('plugin-bubble', { ...bubble, getMediaSourceId: () => 'window:4:0' });
  pet.windows.set('wait-list', { ...bubble, getMediaSourceId: () => 'window:5:0' });
  for (const win of pet.windows.values()) win.isVisible = () => true;
  Object.assign(pet, {
    visible:true, followMode:false, waitListOpen:true, waits:[{ id:1 }], frontBubble:'bubble',
    bubbleVisible:true, pluginBubbleVisible:true,
  });
  pet.checkDesktopOrder([5, 2, 7, 3, 4]);
  pet.checkDesktopOrder([2, 3, 4]);
  assert.deepEqual(calls, []);
  pet.checkDesktopOrder([2, 4, 5, 3]);
  assert.deepEqual(calls, [{ host:0, overlays:['4','3','2','5'], owned:[] }]);
  calls.length = 0;
  pet.windows.get('wait-list').isVisible = () => false;
  pet.frontBubble = 'plugin-bubble';
  pet.checkDesktopOrder([2, 4, 3]);
  pet.followMode = true;
  pet.checkDesktopOrder([4, 2, 3]);
  assert.deepEqual(calls, []);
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

// 系统关闭命令只收起指定气泡，附属角色保持存在，真正退出时允许 Electron 销毁。
test('Windows 分别处理系统气泡、插件气泡、主角色与附属角色关闭', (t) => {
  const { pet, calls } = fixture(t, null);
  pet.hideBubble = () => calls.push('system');
  pet.hidePluginBubble = () => calls.push('plugin');
  pet.hide = () => calls.push('primary');
  const event = { preventDefault: () => calls.push('prevent') };
  pet.closeOverlay(event, 'plugin-bubble');
  pet.closeOverlay(event, 'bubble');
  pet.closeOverlay(event, 'character');
  pet.secondary = true;
  pet.closeOverlay(event, 'character');
  assert.deepEqual(calls, ['prevent', 'plugin', 'prevent', 'system', 'prevent', 'primary', 'prevent']);
  calls.length = 0;
  pet.stopping = true;
  for (const view of ['bubble', 'plugin-bubble', 'character']) pet.closeOverlay(event, view);
  assert.deepEqual(calls, []);
});

// 异步的费用结果只改原通知内容，不能换焦点状态、重播或覆盖后来显示的气泡。
test('完成气泡接收异步费用时保留原来的点击状态与显示轮次', (t) => {
  const { pet, calls } = fixture(t, null);
  const old = { instanceId: 'home' }, current = { instanceId: 'home' };
  pet.instanceId = 'home';
  pet.bubbleVisible = true;
  pet.noticeBubble = current;
  pet.completionClick = { instanceId: 'home', pending: true };
  pet.setBubbleContent = (content) => calls.push(content);
  pet.positionBubble = (changed) => calls.push(changed);
  pet.updateNoticeBubble(old, '过期金额');
  pet.updateNoticeBubble(current, '本轮金额');
  pet.instanceId = 'different';
  pet.updateNoticeBubble(current, '已切换实例');
  assert.deepEqual(calls, ['本轮金额', true]);
  assert.deepEqual(pet.completionClick, { instanceId: 'home', pending: true });
});

// 较慢的结算读数仍应有完整阅读时间，结束查询后才恢复用户的自动收起时长。
test('等待中转站结算时保留完成气泡，读数到达后按偏好收起', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { pet } = fixture(t, null);
  const notice = { instanceId: 'home' };
  pet.instanceId = 'home';
  pet.appearance = { settings: { bubbleSeconds: 2 } };
  pet.bubbleVisible = true;
  pet.noticeBubble = notice;
  pet.bubbleModel = { completion: { relay: { pending: true } } };
  pet.setBubbleContent = (content) => { pet.bubbleModel = content; };
  pet.positionBubble = () => {};
  pet.hideBubble = () => { pet.bubbleVisible = false; };
  pet.scheduleBubbleHide('notice', true);
  t.mock.timers.tick(10000);
  assert.equal(pet.bubbleVisible, true);
  pet.updateNoticeBubble(notice, { completion: { relay: {} } });
  t.mock.timers.tick(1999);
  assert.equal(pet.bubbleVisible, true);
  t.mock.timers.tick(1);
  assert.equal(pet.bubbleVisible, false);
});

// 桌宠正常用量入口共用账户读数，自定义模板的额度占位符也能展示中转站估算。
test('默认用量气泡和自定义 quota 模板读取同一份中转站估算', () => {
  const usage = { kind: 'used', value: 23, unit: 'points', scope: 'key' };
  const instance = { id: 'home', name: '测试实例', quota: null,
    apiUsage: { type: 'new-api-key', relay: { enabled: true, last: { status: 'estimated', amount: usage },
      today: { ...usage, value: 60 }, balance: { ...usage, kind: 'remaining', value: 900 } } } };
  const dashboard = Object.assign(Object.create(Dashboard.prototype), {
    monitor: { settings: normalizeSettings(), timezone: 'UTC' },
    latest: { instances: [instance], today: { homes: { home: 210 } } },
  });
  const pet = { instanceId: 'home' };
  const standard = dashboard.bubbleFor(pet);
  assert.equal(standard.usage.tokens, '210');
  assert.deepEqual(standard.usage.relay.rows.map(({ value }) => value), ['23 点', '60 点', '900 点']);
  dashboard.monitor.settings.bubbleTemplate = '额度 {quota}\nTokens {tokens}';
  const custom = dashboard.bubbleFor(pet);
  assert.equal(custom.usage, null);
  assert.match(custom.text, /上轮估算.*23 点.*今日已观测估算.*60 点.*Key · 剩余额度.*900 点/);
  assert.match(custom.text, /Tokens 210$/);
});
