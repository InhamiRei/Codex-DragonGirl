import '../require-test-desktop.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PRAYER_PALM, PRAYER_WAVE_MS } from '../../src/shared/prayer-wave.js';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-follow-'));
const user = path.join(temporary, 'user');
const home = path.join(user, '.codex');
const data = path.join(temporary, 'data');
const isMac = process.platform === 'darwin';
// 安装后复用同一组真实窗口验收，应用与原生桥都从指定成品内读取。
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const applicationRoot = executablePath ? path.resolve(path.dirname(executablePath), isMac ? '../Resources/app' : 'resources/app') : root;
const bridge = path.join(applicationRoot, 'native/bin', isMac ? 'dragongirl-native' : 'dragongirl-native.exe');
const children = [];
let application, serial = 0, ids;

// 等待实际窗口与桥接状态，窗口动画和层级同步均不能靠固定延时假定完成。
async function until(check, message, timeout = 20000, interval = 80) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error(message);
}

// 同一测试程序分别扮演 Codex 和覆盖它的其他应用，使用独立进程验证跨应用窗口层级。
async function fixture(name) {
  const directory = path.join(temporary, name);
  await fs.mkdir(directory, { recursive: true });
  let executable, command, args;
  if (isMac) {
    const contents = path.join(directory, `${name}.app/Contents`);
    executable = path.join(contents, 'MacOS/WindowFixture');
    await fs.mkdir(path.dirname(executable), { recursive: true });
    await fs.writeFile(path.join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>WindowFixture</string><key>CFBundleIdentifier</key><string>com.inhamirei.dragongirl.follow-${name.toLowerCase()}</string><key>CFBundleName</key><string>DragonGirl Follow Fixture</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>`);
    command = '/usr/bin/xcrun';
    args = ['swiftc', '-module-cache-path', path.join(os.tmpdir(), 'dragongirl-swift-cache'), path.join(root, 'tests/fixtures/WindowFixture.swift'), '-o', executable];
  } else {
    executable = path.join(directory, `${name}.exe`);
    command = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    args = ['/nologo', '/target:winexe', '/platform:x64', '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll', `/out:${executable}`, path.join(root, 'tests/fixtures/WindowFixture.cs')];
  }
  const build = spawnSync(command, args, { encoding: 'utf8', timeout: 30000,
    // 夹具沿用工作流为原生桥选择的工具链。
    env: { ...process.env, ...(isMac ? { DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Library/Developer/CommandLineTools' } : {}) } });
  assert.equal(build.status, 0, build.stdout + build.stderr);
  const child = spawn(executable, isMac ? [directory] : ['--controlled', directory], {
    stdio: 'ignore', env: { ...process.env, CODEX_HOME: home, ...(isMac ? { DRAGONGIRL_FIXTURE_SECONDARY: '1' } : {}) },
  });
  children.push({ child, directory });
  const ready = await until(async () => JSON.parse(await fs.readFile(path.join(directory, 'ready.json'), 'utf8').catch(() => 'null')), `${name} 测试窗口未就绪`);
  return { directory, child, id: String(ready.window) };
}

// 先写完临时文件再发布命令；Windows 文件短暂占用时等待下一次尝试。
async function writeCommand(directory, value) {
  const file = path.join(directory, 'command');
  const temporary = file + '.tmp';
  await fs.writeFile(temporary, value);
  await until(async () => {
    try {
      await fs.rename(temporary, file);
      return true;
    } catch (error) {
      if (['EBUSY', 'EPERM'].includes(error.code)) return false;
      throw error;
    }
  }, '测试窗口指令文件持续被占用');
}

// 递增序号使同一个置前命令也能重复执行，不影响旧测试使用的单行指令。
async function send(target, command, interval = 80) {
  const value = `${command}\n${++serial}`;
  await writeCommand(target.directory, value);
  await until(async () => (await fs.readFile(path.join(target.directory, 'command-complete'), 'utf8').catch(() => '')) === value,
    `测试窗口未处理 ${command}`, 20000, interval);
}

// 只统计相邻不同的横坐标和最大帧间隔。三个通道各用自己的单调时钟，不跨进程相减。
function glideStats(frames) {
  const moved = frames.filter(([, x], index) => !index || x !== frames[index - 1][1]);
  return {
    count: moved.length,
    span: Math.round((moved.at(-1)?.[0] ?? 0) - (moved[0]?.[0] ?? 0)),
    maxGap: Math.round(Math.max(0, ...moved.slice(1).map(([t], index) => t - moved[index][0]))),
    left: Math.min(0, ...moved.map(([, x]) => x)),
  };
}

// Windows 后台测试进程受前台权限限制；降低另一个自建窗口来改变遮挡顺序，不更改焦点或放宽系统权限。
async function raise(target, other) {
  if (!isMac && other) await send(other, 'lower');
  await send(target, 'raise');
}

// 后台恢复时运行器控制台也可能盖住宿主；只暂时露出夹具标题栏，实点取得前台后立即退回普通层。
async function activateWindowsHost(host) {
  await send(host, 'topmost');
  try {
    await until(() => systemState(host.child.pid).raised.includes(host.id), '测试宿主未进入置顶组');
    await send(host, 'click');
    await until(async () => {
      await send(host, 'foreground');
      return await fs.readFile(path.join(host.directory, 'foreground'), 'utf8') === host.id;
    }, '真实标题栏点击未将聊天主窗口切到前台');
  } finally {
    await send(host, 'normal');
  }
  await until(() => {
    const state = systemState(host.child.pid);
    return !state.raised.includes(host.id) && state.host?.frontmost;
  }, '测试主窗退回普通层级后未保持前台');
}

// 系统顺序独立于 Electron 的 isVisible，能发现窗口仍可见但错误浮在其他应用上方的问题。
function systemState(pid) {
  const result = spawnSync(bridge, ['--once'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  const snapshot = JSON.parse(result.stdout);
  return { host: snapshot.processes.find((row) => row.pid === pid), order: snapshot.windowOrder.map(String), normal: snapshot.normalWindows, raised: snapshot.topmostWindows?.map(String) || [] };
}

// 只读本次隔离应用的实际状态，不采集其他应用的标题、屏幕或账户内容。
async function companionState() {
  return application.evaluate(({ screen }) => {
    const { companion, monitor } = globalThis.__dragonGirlApp;
    return {
      visible: companion.visible, character: companion.character,
      windows: Object.fromEntries([...companion.windows].map(([view, window]) => [view, {
        visible: window.isVisible(), topmost: window.isAlwaysOnTop(),
        bounds: process.platform === 'win32' ? screen.dipToScreenRect(window, window.getBounds()) : window.getBounds(),
      }])),
      dragging: companion.gesture.active, sequence: monitor.nativeSequence,
      follow: { frame: companion.followTarget, normal: companion.followNormalWindows?.slice(0, 12), bubble: companion.windows.get('bubble').getBounds(), menu: !!companion.contextMenu, mode: companion.followMode },
    };
  });
}

// 角色与气泡必须紧邻宿主，覆盖应用始终在整组之前；部分遮挡时仍保持窗口可见。
async function expectStack(host, cover, covered, bubble = true, raised = !covered) {
  let last;
  try { return await until(async () => {
    const { order: systemOrder, normal, raised: actualRaised } = systemState(host.child.pid);
    // macOS 只比较本次创建的真实窗口，用户窗口插在中间不会破坏测试的相邻关系。
    const fixtureIds = new Set([host.id, cover.id, ...Object.values(ids)]);
    const order = isMac ? systemOrder.filter((id) => fixtureIds.has(id)) : systemOrder;
    const position = order.indexOf(host.id);
    const state = await companionState();
    const characterPosition = order.indexOf(ids.character), bubblePosition = order.indexOf(ids.bubble);
    const coverFrame = normal?.find((frame) => String(frame.id) === cover.id);
    const areas = [isMac ? state.character : state.windows.character.bounds, ...(bubble ? [state.windows.bubble.bounds] : [])];
    const coverOverlaps = actualRaised.includes(cover.id) || !!coverFrame && areas.some((area) => coverFrame.x < area.x + area.width
      && coverFrame.x + coverFrame.width > area.x && coverFrame.y < area.y + area.height && coverFrame.y + coverFrame.height > area.y);
    // 浮动层与普通层之间可能存在其他屏幕上的窗口，验收实际前后关系，不要求跨层全局编号相邻。
    const layered = isMac && !state.windows.character.topmost
      ? position > 0 && order[position - 1] === ids.character && (!bubble || order[position - 2] === ids.bubble)
      : characterPosition >= 0 && characterPosition < position && (!bubble || bubblePosition >= 0 && bubblePosition < characterPosition);
    last = { order: order.filter((id) => fixtureIds.has(id)), frontOrder: systemOrder.slice(0, 16), normal: normal?.slice(0, 12), ids, host: host.id, cover: cover.id, state, actualRaised };
    return state.windows.character.visible && (!bubble || state.windows.bubble.visible)
      // Windows 由原生桥直接设置层级，以真实 Win32 样式为准，Electron 缓存仅用于诊断。
      && (!isMac || !covered || !coverOverlaps || !state.windows.character.topmost && !state.windows.bubble.topmost)
      && (isMac || raised === null || actualRaised.includes(ids.character) === raised && (!bubble || actualRaised.includes(ids.bubble) === raised))
      && layered
      && (covered ? order.indexOf(cover.id) >= 0 && order.indexOf(cover.id) < position
        && (!coverOverlaps || order.indexOf(cover.id) < (bubble ? bubblePosition : characterPosition))
        : order.indexOf(cover.id) > position)
      && state;
  }, covered ? '龙娘或气泡仍浮在覆盖应用前面' : '宿主置前后角色或气泡未恢复到相邻层级'); }
  catch (error) { throw new Error(`${error.message}\n${JSON.stringify(last)}`); }
}

// 系统快照独立验证两扇原生窗口的前后顺序，避免仅在页面或主进程状态中交换层级。
async function checkBubbleOrder(host) {
  const { scale, bubbleScale, pluginId } = await application.evaluate(() => {
    const { companion: pet } = globalThis.__dragonGirlApp;
    const scale = pet.state.scale, bubbleScale = pet.appearance.settings.bubbleScale;
    pet.setScale(.5);
    pet.setAppearance({ ...pet.appearance, settings: { ...pet.appearance.settings, bubbleScale: 1.5 } });
    pet.showBubble('先显示的系统气泡', 'speech');
    pet.showPluginBubble({ text: '后显示的插件提醒', plugin: { id: 'test.order', token: 'order', buttons: [] } });
    return { scale, bubbleScale, pluginId: pet.windows.get('plugin-bubble').getMediaSourceId().split(':')[1] };
  });
  // 等待窗口实际进入正确的原生层级，跟随心跳也必须保留最近一次点击的选择。
  const expectOrder = async (front, back) => {
    await until(() => {
      const { order } = systemState(host.child.pid);
      return order.indexOf(front) >= 0 && order.indexOf(front) < order.indexOf(back) &&
        order.indexOf(back) < order.indexOf(ids.character);
    }, '两个气泡的实际窗口层级与显示或点击顺序不符');
  };
  await expectOrder(ids.bubble, pluginId);
  // 原生窗口进入系统列表时，Playwright 可能尚未收到新页面的导航事件。
  const plugin = await until(() => application.windows().find(page => page.url().endsWith('/plugin-bubble.html')),
    '未找到已显示的插件气泡页面');
  await plugin.locator('#plugin-card').click({ position: { x: 170, y: 50 } });
  await expectOrder(pluginId, ids.bubble);
  const system = application.windows().find(page => page.url().endsWith('/bubble.html'));
  await system.locator('#bubble').click({ position: { x: 60, y: 80 } });
  await expectOrder(ids.bubble, pluginId);
  // 在两个气泡保持可见时加入一条待办。直接核对操作系统的叠放顺序，避免气泡遮挡信封。
  const waitId = await application.evaluate(() => {
    const { companion, monitor } = globalThis.__dragonGirlApp;
    monitor.receiveTaskEvents([], [], [{ home:companion.instanceId, thread:'wait-order', request:'card', name:'层级验证',
      time:Date.now(), event:'question', turn:companion.followMode ? 'follow' : 'desktop' }]);
    return companion.waits[0]?.id;
  });
  assert.ok(waitId);
  const character = application.windows().find(page => page.url().endsWith('/character.html'));
  await character.locator('#wait-badge').click({ timeout:5000 });
  const listId = await until(() => application.evaluate(() => {
    const window = globalThis.__dragonGirlApp.companion.windows.get('wait-list');
    return window?.isVisible() && window.getMediaSourceId().split(':')[1];
  }), '无法展开待办列表');
  // 用户点击下层气泡后，两只气泡可以换位，但均不能跑到信封或列表前面。
  const expectMailOrder = async (upper, lower) => {
    const expected = [listId, ids.character, upper, lower];
    let actual;
    try {
      await until(() => {
        const { order } = systemState(host.child.pid);
        actual = order.filter(id => expected.includes(id));
        return actual.join(',') === expected.join(',');
      }, '信封、待办列表或气泡的原生顺序不正确');
    } catch (error) {
      // 只记录本次隔离测试创建的四个窗口，便于区分窗口缺失和顺序错误。
      throw new Error(error.message + ' ' + JSON.stringify({ expected, actual, state:await companionState() }));
    }
  };
  await expectMailOrder(ids.bubble, pluginId);
  await plugin.locator('#plugin-card').click({ position: { x: 170, y: 50 } });
  await expectMailOrder(pluginId, ids.bubble);
  await application.evaluate((_, id) => globalThis.__dragonGirlApp.monitor.dismissWait(id), waitId);
  await expectOrder(pluginId, ids.bubble);
  await application.evaluate((_, { scale, bubbleScale }) => {
    const { companion: pet } = globalThis.__dragonGirlApp;
    pet.hidePluginBubble();
    pet.hideBubble();
    pet.setAppearance({ ...pet.appearance, settings: { ...pet.appearance.settings, bubbleScale } });
    pet.setScale(scale);
  }, { scale, bubbleScale });
}

// 通过真实 HWND 读取扩展样式，覆盖 Electron 动态修改激活状态前后的结果。
async function checkWindowsWindowStyle(host, view, id) {
  const WS_EX_TOOLWINDOW = 0x80;
  const WS_EX_APPWINDOW = 0x40000;
  await send(host, 'extended-style ' + id);
  const style = Number(await fs.readFile(path.join(host.directory, 'extended-style'), 'utf8'));
  assert.ok(Number.isInteger(style), `未读到 ${view} 的窗口样式`);
  if (view === 'dashboard') assert.equal(style & WS_EX_TOOLWINDOW, 0, '管理窗口应保留任务栏入口');
  else assert.equal(style & (WS_EX_TOOLWINDOW | WS_EX_APPWINDOW), WS_EX_TOOLWINDOW, `${view} 不应进入任务栏`);
}

// Explorer 重建任务栏时仍应能从原生样式区分悬浮窗和管理窗口。
async function checkWindowsTaskbar(host, waveId, pluginId) {
  const dashboardId = await application.evaluate(() =>
    globalThis.__dragonGirlApp.dashboard.window.getMediaSourceId().split(':')[1]);
  for (const [view, id] of Object.entries({ ...ids, wave: waveId, 'plugin-bubble': pluginId, dashboard: dashboardId }))
    await checkWindowsWindowStyle(host, view, id);
}

// 让同一 Codex 进程的置顶工具窗覆盖真实桌宠，工具窗在屏幕上仍可见时也只能恢复主窗口。
async function checkWindowsToolWindow(host, expectPixels) {
  await send(host, 'topmost-tool');
  const tool = JSON.parse(await fs.readFile(path.join(host.directory, 'tool-window.json'), 'utf8'));
  assert.ok(tool.extendedStyle & 0x80, '夹具必须具有真实的 WS_EX_TOOLWINDOW 样式');
  assert.equal(tool.visibleOwner, false, '工具窗不能靠可见的所有者被排除');
  assert.ok(tool.width >= 400 && tool.height >= 300, '工具窗必须达到宿主候选的尺寸门槛');
  const layers = [tool.id, ids.bubble, ids.character, host.id];
  await until(() => {
    const state = systemState(host.child.pid);
    const order = state.order.filter(id => layers.includes(id));
    return state.host?.windows.length === 1 && String(state.host.windows[0].id) === host.id
      && state.raised.includes(tool.id) && !state.raised.includes(host.id)
      && layers.every((id, i) => order[i] === id);
  }, '同进程工具窗应盖住气泡和角色，普通主窗仍应是唯一跟随目标');
  await expectPixels('FF8C00', 'FF8C00');

  // 只剩工具窗可见时先收起桌宠；聚焦入口要从最小化恢复主窗，即使系统拒绝抢占键盘焦点。
  await send(host, 'minimize');
  await until(async () => {
    const state = systemState(host.child.pid);
    const { windows } = await companionState();
    return state.order.includes(tool.id) && state.host?.windows.length === 0
      && !windows.character.visible && !windows.bubble.visible;
  }, '主窗最小化后龙娘仍跟随工具窗');
  const focus = spawnSync(bridge, ['--focus', String(host.child.pid)], { windowsHide: true, timeout: 10000 });
  assert.ifError(focus.error);
  await until(async () => {
    const state = await companionState();
    return state.windows.character.visible && String(state.follow.frame?.id) === host.id;
  }, '聚焦实例时未从工具窗恢复到原来的主窗');
  await send(host, 'close-panel');
}

// 两个夹具始终各露出一部分，复现用户直接点击切换。取两个合成后的屏幕像素验证半遮挡。
async function checkWindowsSwitching(host, cover) {
  const area = await application.evaluate(({ screen }) => screen.dipToScreenRect(null, screen.getPrimaryDisplay().workArea));
  const hostX = area.x + Math.round(area.width * .18), hostY = area.y + Math.round(area.height * .08);
  const hostWidth = Math.round(area.width * .76), hostHeight = Math.round(area.height * .76);
  const coverX = area.x + 10, coverY = hostY + 55;
  // 调整的是测试窗体，传给夹具的边界和采样点都使用 Windows 物理像素。
  const sizeCover = (right) => send(cover, `video-bounds ${coverX} ${coverY} ${right - coverX} ${hostHeight}`);
  await send(host, 'restore');
  await send(host, `video-bounds ${hostX} ${hostY} ${hostWidth} ${hostHeight}`);
  await sizeCover(hostX + Math.round(hostWidth / 2));
  // 先把两个测试窗口放回桌面图标上面。此前的层级用例会把其中一个窗口送到整个桌面的底层。
  await send(cover, 'raise');
  await send(host, 'raise');
  // 由交互桌面内的夹具直接核对实际前台 HWND，轮询期间不启动另一个可能干扰焦点的控制台进程。
  async function clickWindow(target) {
    await send(target, 'click-exposed');
    const point = await fs.readFile(path.join(target.directory, 'click-point'), 'utf8');
    assert.notEqual(point, 'none', `窗口 ${target.id} 没有可安全点击的客户区`);
    let foreground;
    await until(async () => {
      await send(target, 'foreground');
      foreground = await fs.readFile(path.join(target.directory, 'foreground'), 'utf8');
      return foreground === target.id;
    }, '点击后前台窗口未切换').catch(error => {
      throw new Error(`${error.message}：目标 ${target.id}，点击 ${point}，实际前台 ${foreground}`);
    });
  }
  await clickWindow(host);
  await expectStack(host, cover, false, false);
  await until(() => application.evaluate(({ screen }, expected) => {
    const frame = globalThis.__dragonGirlApp.companion.followTarget;
    if (!frame) return false;
    const actual = screen.dipToScreenRect(null, frame);
    return Object.keys(expected).every(key => Math.abs(actual[key] - expected[key]) <= 2);
  }, { x: hostX, y: hostY, width: hostWidth, height: hostHeight }), '角色尚未移动到录屏场景中的宿主位置');
  const points = await application.evaluate(({ screen }) => {
    const c = globalThis.__dragonGirlApp.companion.character;
    return [.42, .67].map(fraction => screen.dipToScreenPoint({
      x: Math.round(c.x + c.width * fraction), y: Math.round(c.y + c.height * .68),
    }));
  });
  const characterPage = application.windows().find(page => page.url().endsWith('/character.html'));
  // 两个色标绘制在真实角色窗口内；它们经历与角色立绘相同的系统合成、遮挡和显隐。
  await characterPage.evaluate(async () => {
    const { rect } = await window.dragonGirl.bootstrap();
    for (const fraction of [.42, .67]) {
      const point = document.createElement('i');
      point.style.cssText = `position:absolute;z-index:999;pointer-events:none;background:#e629d8;width:12px;height:12px;left:${rect.x + rect.width * fraction - 6}px;top:${rect.y + rect.height * .68 - 6}px`;
      document.body.append(point);
    }
  });
  // 等待取样而非只检查 isVisible；同时检测错误置顶、被宿主压住和只露出半边时整只隐藏。
  async function expectPixels(left, right) {
    let last;
    await until(async () => {
      await send(host, 'sample ' + points.flatMap(p => [p.x, p.y]).join(' '));
      last = await fs.readFile(path.join(host.directory, 'pixels'), 'utf8');
      return last === `${left} ${right}`;
    }, '角色与遮挡窗口的实际屏幕像素不符').catch(async error => {
      // 取色失败时保留本次测试宿主的前台状态、桌宠几何和窗口顺序，区分被覆盖与取样位置偏移。
      const desktop = systemState(host.child.pid), state = await companionState();
      const testWindows = [host.id, cover.id, ...Object.values(ids)];
      const details = { points, foreground: desktop.host?.frontmost, host: state.follow.frame, character: state.character,
        bounds: state.windows.character.bounds, order: desktop.order.filter(id => testWindows.includes(id)) };
      throw new Error(`${error.message}，期望 ${left} ${right}，实测 ${last}。测试窗口 ${JSON.stringify(details)}`);
    });
  }
  const petColor = 'E629D8', coverColor = '1B8E44';
  for (const bubbleOpen of [false, true]) {
    if (bubbleOpen) await application.evaluate(() => globalThis.__dragonGirlApp.companion.showBubble('切窗验收', 'speech'));
    await expectPixels(petColor, petColor);
    await clickWindow(cover);
    await expectStack(host, cover, true, bubbleOpen);
    await expectPixels(petColor, petColor);
    await sizeCover(Math.round((points[0].x + points[1].x) / 2));
    await expectPixels(coverColor, petColor);
    await sizeCover(hostX + hostWidth + 8);
    await expectPixels(coverColor, coverColor);
    await clickWindow(host);
    await expectStack(host, cover, false, bubbleOpen);
    await expectPixels(petColor, petColor);
    await sizeCover(hostX + Math.round(hostWidth / 2));
  }
  await checkWindowsToolWindow(host, expectPixels);
  // 关闭独立工具窗后，系统可将前台交给其他应用。用户实际点回聊天窗后才应再看到两个角色色标。
  await activateWindowsHost(host);
  await expectStack(host, cover, false, false);
  await expectPixels(petColor, petColor);
  // 从透明角落点到底下的宿主，再在脸部点开气泡。两次都实际发送系统鼠标事件。
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hideBubble());
  const probes = await application.evaluate(({ screen }) => {
    const rect = globalThis.__dragonGirlApp.companion.character;
    return [{ x: rect.x + 3, y: rect.y + 3 },
      { x: Math.round(rect.x + rect.width * .5), y: Math.round(rect.y + rect.height * .72) }].map(point => screen.dipToScreenPoint(point));
  });
  // 从宿主消息循环读取实际抵达客户区的点击数。
  const count = async () => {
    await send(host, 'input-count');
    return Number(await fs.readFile(path.join(host.directory, 'input-count'), 'utf8'));
  };
  const before = await count();
  try {
    for (const [index, point] of probes.entries()) {
      await send(host, `hover-input ${point.x} ${point.y}`);
      await until(() => application.evaluate((_, valid) => globalThis.__dragonGirlApp.companion.interactive.get('character') === valid, index === 1),
        '真实鼠标移入后没有切换角色命中');
      await send(host, `click-input ${ids.character}`);
      if (index === 0) await until(async () => (await count()) === before + 1, '透明角落拦截了宿主的实际点击');
      else await until(async () => (await companionState()).windows.bubble.visible, '真实点击脸部未打开气泡');
    }
    assert.equal(await count(), before + 1, '角色的不透明部分也把点击交给了宿主');
  } finally { await send(host, 'end-input'); }

  // Codex 失焦但角色仍露出时，检查窗口外层不会吞掉第一次按下，并用一次系统点击打开气泡。
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hideBubble());
  await sizeCover(hostX + Math.round(hostWidth * .16));
  await clickWindow(cover);
  await expectStack(host, cover, true, false);
  try {
    const face = probes[1];
    await send(host, 'hover-input ' + face.x + ' ' + face.y);
    await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.interactive.get('character')),
      'Codex 失焦后角色可见像素没有解除鼠标穿透');
    await send(host, 'mouse-activate ' + ids.character);
    assert.equal(await fs.readFile(path.join(host.directory, 'mouse-activation'), 'utf8'), '3',
      '角色外层窗口必须接收按下并保留当前前台焦点（MA_NOACTIVATE）');
    await send(host, 'click-input ' + ids.character);
    await until(async () => (await companionState()).windows.bubble.visible, 'Codex 失焦后第一次点击角色没有打开气泡');
    await send(host, 'foreground');
    assert.equal(await fs.readFile(path.join(host.directory, 'foreground'), 'utf8'), cover.id, '点击角色改变了前台焦点');
  } finally { await send(host, 'end-input'); }

  // 保持另一个应用在前台，随后验证真正的任务完成气泡仍能把焦点交回 Codex。
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hideBubble());
  await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    monitor.emit('notice', { home: companion.instanceId, event: 'complete', dialogueKind: 'complete' });
  });
  await expectStack(host, cover, true);
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('bubble').isFocusable()), true);
  await checkWindowsWindowStyle(host, '可聚焦完成气泡', ids.bubble);
  await send(host, 'foreground');
  assert.equal(await fs.readFile(path.join(host.directory, 'foreground'), 'utf8'), cover.id, '弹出完成气泡抢占了前台焦点');
  const bubblePage = application.windows().find(page => page.url().endsWith('/bubble.html'));
  const card = await bubblePage.locator('#bubble').boundingBox();
  assert.ok(card, '完成气泡未渲染');
  // 夹具输入采用物理像素，把可见椭圆的中心从页面坐标换算到桌面。
  const point = await application.evaluate(({ screen }, { x, y, width, height }) => {
    const window = globalThis.__dragonGirlApp.companion.windows.get('bubble').getContentBounds();
    return screen.dipToScreenPoint({ x: Math.round(window.x + x + width / 2), y: Math.round(window.y + y + height / 2) });
  }, card);
  try {
    await send(host, `hover-input ${point.x} ${point.y}`);
    await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.interactive.get('bubble')), '完成气泡未解除鼠标穿透');
    await send(host, `click-input ${ids.bubble}`);
    await until(async () => {
      await send(host, 'foreground');
      const foreground = await fs.readFile(path.join(host.directory, 'foreground'), 'utf8');
      const state = await companionState();
      return foreground === host.id && !state.windows.bubble.visible && state.follow.mode && String(state.follow.frame?.id) === host.id;
    }, '单击完成气泡未收起并切回跟随的聊天窗口');
  } finally { await send(host, 'end-input'); }
  // 子代理和主任务共用提示音，子代理完成提示仍须使用普通气泡样式。
  await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    monitor.emit('notice', { home: companion.instanceId, event: 'complete', text: '子代理完成' });
  });
  await until(async () => (await companionState()).windows.bubble.visible, '子代理完成气泡未显示');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('bubble').isFocusable()), false);
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hideBubble());
}

// 管理页与桌宠属于同一个应用；它遮住角色时也必须排在整组前面，并保持可输入。
async function checkDashboardCover(host) {
  const dashboardId = await application.evaluate(async () => {
    const { dashboard, companion } = globalThis.__dragonGirlApp;
    companion.showBubble('管理页遮挡验收', 'speech');
    const { width, height } = dashboard.window.getBounds(), area = companion.display.workArea, rect = companion.character;
    const x = Math.max(area.x, Math.min(rect.x + (rect.width - width) / 2, area.x + area.width - width));
    const y = Math.max(area.y, Math.min(rect.y + (rect.height - height) / 2, area.y + area.height - height));
    dashboard.window.setPosition(Math.round(x), Math.round(y));
    await dashboard.open();
    return dashboard.window.getMediaSourceId().split(':')[1];
  });
  await until(async () => {
    const { order } = systemState(host.child.pid);
    const sequence = [dashboardId, ids.bubble, ids.character, host.id].map(id => order.indexOf(id));
    return sequence.every((value, i) => value >= 0 && (!i || value > sequence[i - 1]))
      && await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.isFocused());
  }, '管理页未保持在桌宠前方或失去键盘焦点');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.hide());
}

// 非模态面板继续正常遮挡角色；模态框禁用宿主时收起，且聚焦最大化窗口应保留其大小。
async function checkWindowsPanels(host) {
  // 真实「另存为」使用不可见所有者且主窗保持启用。成品必须收起两扇窗口，取消后回原处。
  const original = (await companionState()).character;
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.showBubble('文件对话框验收', 'speech'));
  await until(async () => (await companionState()).windows.bubble.visible, '打开另存为前气泡还未显示');
  await send(host, 'open-save-dialog');
  try {
    const picker = await until(async () => JSON.parse(await fs.readFile(path.join(host.directory, 'save-dialog.json'), 'utf8')
      .catch(() => 'null')), '未打开 Windows 另存为对话框');
    assert.equal(picker.windowClass, '#32770');
    assert.equal(picker.hostEnabled, true);
    assert.equal(picker.ownerVisible, false);
    await until(async () => {
      const snapshot = systemState(host.child.pid);
      const state = await companionState();
      return snapshot.order.includes(picker.id) && snapshot.host?.modalOpen
        && String(snapshot.host.windows[0]?.id) === host.id && state.follow.mode
        && !state.windows.character.visible && !state.windows.bubble.visible;
    }, '另存为对话框打开时角色和气泡没有收起');
  } finally { await fs.writeFile(path.join(host.directory, 'cancel-save-dialog'), ''); }
  const restored = await until(async () => {
    const state = await companionState();
    return state.windows.character.visible && String(state.follow.frame?.id) === host.id && state;
  }, '取消另存为后角色未恢复跟随聊天主窗');
  assert.deepEqual(restored.character, original, '取消另存为后角色位置改变');

  for (const command of ['owned-panel', 'modal-panel']) {
    await send(host, command);
    const panel = await fs.readFile(path.join(host.directory, 'panel-id'), 'utf8');
    await until(() => {
      const state = systemState(host.child.pid);
      return state.order.includes(panel) && String(state.host?.windows[0]?.id) === host.id
        && state.host.modalOpen === (command === 'modal-panel');
    }, command + ' 面板被错误选为宿主或未识别被禁用的主窗口');
    await until(async () => {
      const state = await companionState();
      return command === 'modal-panel' ? !state.windows.character.visible && !state.windows.bubble.visible
        : state.windows.character.visible && String(state.follow.frame?.id) === host.id;
    }, command + ' 的原生显隐不正确');
    await send(host, 'close-panel');
    await until(async () => (await companionState()).windows.character.visible, '关闭面板后角色没有自动回到主窗口');
  }
  // 同一进程的第二个独立聊天窗口必须仍然可选，关闭后重新跟回原窗口。
  await send(host, 'independent-window');
  const other = await fs.readFile(path.join(host.directory, 'panel-id'), 'utf8');
  await until(async () => String((await companionState()).follow.frame?.id) === other, '未跟随新打开的独立聊天窗口');
  await send(host, 'close-panel');
  await until(async () => String((await companionState()).follow.frame?.id) === host.id, '关闭独立聊天窗口后未恢复原宿主');
  await send(host, 'maximize');
  // 与管理页“切换到实例”使用相同的桥命令，Windows 可以拒绝抢焦点，但不应把最大化取消。
  spawnSync(bridge, ['--focus', String(host.child.pid)], { windowsHide: true, timeout: 10000 });
  await send(host, 'window-state');
  assert.equal(await fs.readFile(path.join(host.directory, 'window-state'), 'utf8'), 'Maximized');
  await send(host, 'restore');
}

// 中断本次测试应用的监控桥；在没有实时窗口信息的间隙，角色和气泡必须立即退出屏幕。
async function checkBridgeRecovery(host) {
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.showBubble('连接中断测试', 'speech'));
  await until(async () => (await companionState()).windows.bubble.visible, '中断前没有显示气泡');
  const oldPid = await application.evaluate(() => {
    const bridge = globalThis.__dragonGirlApp.monitor.native;
    bridge.kill();
    return bridge.pid;
  });
  await until(() => application.evaluate(() => {
    const { companion, monitor } = globalThis.__dragonGirlApp;
    return !monitor.native && !companion.followTarget && !companion.windows.get('character').isVisible()
      && !companion.windows.get('bubble').isVisible() && !companion.interactive.get('character') && !companion.interactive.get('bubble');
  }), '窗口桥中断后仍在按旧快照显示角色或接收鼠标');
  await until(() => application.evaluate((_, { oldPid, hostId }) => {
    const { companion, monitor } = globalThis.__dragonGirlApp;
    return monitor.native?.pid !== oldPid && String(companion.followTarget?.id) === hostId
      && companion.windows.get('character').isVisible() && !companion.windows.get('bubble').isVisible();
  }, { oldPid, hostId: host.id }), '窗口桥自动重连后未按实时宿主恢复');
}

// 使用真实跟随宿主，跳到气泡播完的时刻以独立验收原生窗口和波前。
async function releasePrayerWave() {
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.prayForCode());
  await until(() => application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    return c.bubbleModel.typingId != null && c.windows.get('bubble').isVisible();
  }), '祷文气泡没有显示');
  await application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    c.finishPrayerTyping(c.bubbleModel.typingId, true);
  });
  return until(() => application.windows().find((page) => page.url().endsWith('/prayer-wave.html')), '没有创建震荡波窗口');
}

try {
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  await fs.mkdir(path.join(home, 'sessions'), { recursive: true });
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ mode: 'follow', volume: 0, pinnedBubble: true }));
  const host = await fixture('Codex');
  const cover = await fixture('Cover');
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
    DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: user };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ ...(executablePath ? { executablePath, args: [] } : { args: [root] }), env, timeout: 60000 });
  await until(() => application.evaluate(() => globalThis.__dragonGirlApp?.dashboard.latest?.instances.length === 1
    && globalThis.__dragonGirlApp.dashboard.window?.isVisible()), '隔离应用尚未完成管理窗口与目录初始化');
  ids = await application.evaluate((_, { pid, hostId, coverId, isMac }) => {
    const { monitor, dashboard, companion } = globalThis.__dragonGirlApp;
    dashboard.window.hide();
    // 保留真实原生桥和两个自建宿主的遮挡关系，避免用户窗口置前干扰 macOS 连续采样。
    const receive = monitor.receiveNative.bind(monitor);
    monitor.receiveNative = (state, bridge) => {
      const processes = state.processes.filter((row) => row.pid === pid);
      if (!isMac) return receive({ ...state, processes }, bridge);
      // 仅在往返移动阶段记下原生桥实际看见的测试宿主，不把宿主样本计入角色帧数。
      globalThis.__recordHostMove?.(processes[0]?.windows.find(win => String(win.id) === hostId)?.x);
      // 祈祷特效按需创建，每份快照也要纳入新出现的测试窗口。
      const overlays = [...companion.windows.values(), companion.prayerWave?.window, dashboard.window];
      // 宿主的保存面板也要保留在真实层级中，避免因测试过滤掉窗口而误判桌宠已正确避让。
      const fixtureIds = new Set([hostId, coverId, ...processes.flatMap((row) => row.windows.map((window) => String(window.id))),
        ...overlays.filter((win) => win && !win.isDestroyed())
        .map((win) => win.getMediaSourceId().split(':')[1])]);
      return receive({ ...state, processes,
        windowOrder: state.windowOrder?.filter((id) => fixtureIds.has(String(id))),
        normalWindows: state.normalWindows?.filter(({ id }) => fixtureIds.has(String(id))),
      }, bridge);
    };
    monitor.startNative();
    return Object.fromEntries([...companion.windows].map(([view, window]) => [view, window.getMediaSourceId().split(':')[1]]));
  }, { pid: host.child.pid, hostId: host.id, coverId: cover.id, isMac });
  await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('character').isVisible()), '角色没有跟随真实宿主显示');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.showBubble('窗口层级验收', 'speech'));
  await until(() => application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('bubble').isVisible()), '气泡未显示');
  const original = (await companionState()).character;
  await raise(host, cover);
  // Windows 用真实输入激活宿主，覆盖普通窗口置前权限限制，不能只验收后台窗口之间的排序。
  if (!isMac) await activateWindowsHost(host);
  await expectStack(host, cover, false);
  // 连续真实拖动并在松手后继续采样，不能只等最终恢复，也不能靠抢占键盘焦点来通过。
  if (!isMac) {
    await fs.writeFile(path.join(host.directory, 'watch-windows'), Object.values(ids).join('\n'));
    const drags = [];
    for (let index = 0; index < 4; index++) {
      await fs.rm(path.join(host.directory, 'drag-result.json'), { force: true });
      await send(host, index % 2 ? 'drag-left' : 'drag-right');
      const result = await until(async () => JSON.parse(await fs.readFile(path.join(host.directory, 'drag-result.json'), 'utf8').catch(() => 'null')), '标题栏拖动采样没有结束');
      drags.push(result);
      await fs.writeFile(path.join(root, '.artifacts/follow-drag-report.json'), JSON.stringify({ drags }, null, 2));
      assert.equal(result.failed, false, `第 ${index + 1} 次拖动未成功执行：${JSON.stringify(result)}`);
      assert.equal(result.samples, 100, '连续拖动采样未完成');
      assert.ok(index % 2 ? result.movedX < -50 : result.movedX > 50, `测试没有真正移动宿主：${JSON.stringify(result)}`);
      assert.equal(result.coveredSamples, 0, `拖动或松手后角色被宿主盖住：${JSON.stringify(result)}`);
      assert.equal(result.focusLostSamples, 0, '跟随窗口在拖动时抢占了键盘焦点');
      await expectStack(host, cover, false);
    }
    await until(async () => JSON.stringify((await companionState()).character) === JSON.stringify(original), '往返拖动后角色没有跟随宿主回到原位置');
  }
  // 点击前台宿主会重新排列普通窗口；连续采样必须始终看见角色与气泡，不能容许先消失再补回。
  if (isMac) {
    // 在真实原生桥和桌宠窗口之间验收保存、取消及原位置恢复。
    await send(host, 'save-video');
    await until(async () => {
      const state = await companionState();
      return state.follow.frame === null && !state.windows.character.visible && !state.windows.bubble.visible;
    }, '保存视频期间桌宠或气泡仍然显示');
    await send(host, 'close');
    await until(async () => {
      const state = await companionState();
      return String(state.follow.frame?.id) === host.id && state.windows.character.visible;
    }, '取消保存后桌宠没有重新跟随聊天主窗口');
    assert.deepEqual((await companionState()).character, original, '取消保存改变了桌宠在主窗口上的位置');
    await application.evaluate(() => globalThis.__dragonGirlApp.companion.showBubble('窗口层级验收', 'speech'));
    await raise(host, cover);
    await expectStack(host, cover, false);
    try {
      await until(async () => {
        const state = await companionState();
        return state.windows.character.topmost && state.windows.bubble.topmost;
      }, '前台宿主未进入稳定浮动层');
    } catch (error) { throw new Error(`${error.message}\n${JSON.stringify(await companionState())}`); }
    await fs.writeFile(path.join(host.directory, 'watch.json'), JSON.stringify({ overlays: Object.values(ids) }));
    // 稳定前台点击期间不应发生补偿置前、层级切换或隐藏再显示，避免只靠采样间隙侥幸通过。
    await application.evaluate(() => {
      const companion = globalThis.__dragonGirlApp.companion;
      globalThis.__followClickCalls = {};
      globalThis.__followClickEvents = [];
      for (const [view, window] of companion.windows) for (const name of ['showInactive', 'hide', 'moveAbove', 'setAlwaysOnTop']) {
        const original = window[name].bind(window);
        window[name] = (...args) => {
          const key = `${view}.${name}`;
          globalThis.__followClickCalls[key] = (globalThis.__followClickCalls[key] || 0) + 1;
          globalThis.__followClickEvents.push({ key, args, at: Date.now(), normal: companion.followNormalWindows?.slice(0, 8) });
          return original(...args);
        };
      }
    });
    const clicks = [];
    for (let index = 0; index < 12; index++) {
      await fs.rm(path.join(host.directory, 'watch-result.json'), { force: true });
      await send(host, 'pulse');
      const result = await until(async () => JSON.parse(await fs.readFile(path.join(host.directory, 'watch-result.json'), 'utf8').catch(() => 'null')), '连续点击采样没有结束');
      clicks.push(result);
      if (result.coveredSamples) {
        const events = await application.evaluate(() => globalThis.__followClickEvents);
        await fs.writeFile(path.join(root, '.artifacts/follow-click-failure.json'), JSON.stringify({ clicks, events }, null, 2));
        result.events = events;
      }
      assert.equal(result.coveredSamples, 0, `第 ${index + 1} 次点击时角色或气泡被宿主盖住：${JSON.stringify(result)}`);
    }
    const calls = await application.evaluate(() => globalThis.__followClickCalls);
    assert.deepEqual(calls, {}, '前台点击仍在触发补偿置前或重新显隐');
    await fs.writeFile(path.join(root, '.artifacts/follow-click-report.json'), JSON.stringify({ clicks, calls }, null, 2));
  }

  // 托管机屏幕可能比宿主窄。将角色放到移动全程都不会触碰屏幕边缘的宿主区域。
  const originalOffsets = await application.evaluate(() => {
    const { monitor, dashboard, companion } = globalThis.__dragonGirlApp;
    const offsets = monitor.settings.followOffsets;
    monitor.settings.followOffsets = { ...offsets, [companion.home]: { x: 0.35, y: 0.5 } };
    dashboard.follow();
    return offsets;
  });
  const glideOrigin = (await companionState()).character;
  // 静止时原生桥只需每 120ms 读取一次。单测冷启动和回程，两次位移均不计入连续跟随帧数。
  if (isMac) {
    for (const [command, offset] of [['glide-left', -12], ['glide-return', 0]]) {
      const start = Date.now();
      // 不让两轮 80ms 的命令和落点轮询耗尽原生桥 200ms 的连续跟随期。
      await send(host, command, 8);
      await until(async () => {
        const point = (await companionState()).character;
        return point.x === glideOrigin.x + offset && point.y === glideOrigin.y;
      }, '从静止切换到连续移动时角色未贴合宿主', 1000, 8);
      console.log(command, '宿主与角色对齐用时', Date.now() - start);
    }
  }
  // macOS 读取实际窗口位置并统计往返更新，Windows 继续统计请求的不同位置。
  await application.evaluate((_, isMac) => {
    const { companion } = globalThis.__dragonGirlApp;
    const window = companion.windows.get('character');
    const setBounds = window.setBounds;
    const positions = [], host = [], actual = [];
    const start = performance.now(), origin = window.getBounds(), hostX = companion.followTarget.x;
    // 只保留本轮宿主相对位移，过滤中途的层级等无关快照。
    if (isMac) globalThis.__recordHostMove = x => {
      if (Number.isFinite(x) && host.at(-1)?.[1] !== x - hostX) host.push([performance.now() - start, x - hostX]);
    };
    // 先移动窗口，再去掉连续重复的横坐标。macOS 只计入窗口已实际到达的位置。
    window.setBounds = (bounds, animate) => {
      setBounds.call(window, bounds, animate);
      const measured = isMac ? window.getBounds() : bounds;
      const x = measured.x;
      if (positions.at(-1) !== x) positions.push(x);
      if (isMac) actual.push([performance.now() - start, x - origin.x, measured.y - origin.y,
        measured.width - origin.width, measured.height - origin.height]);
    };
    // 恢复原方法，后面的菜单和焦点检查不再采样。
    globalThis.__finishGlide = () => {
      window.setBounds = setBounds;
      delete globalThis.__recordHostMove;
      delete globalThis.__finishGlide;
      return { positions: isMac ? positions.length : new Set(positions).size, host, actual };
    };
  }, isMac);
  await send(host, 'glide');
  await until(async () => (await fs.stat(path.join(host.directory, 'glide-complete')).catch(() => null))?.isFile(), '连续移动未完成');
  await until(async () => JSON.stringify((await companionState()).character) === JSON.stringify(glideOrigin), '往返移动后角色未对齐');
  const { positions, host: observed, actual } = await application.evaluate(() => globalThis.__finishGlide());
  if (isMac) {
    const frames = JSON.parse(await fs.readFile(path.join(host.directory, 'glide-complete'), 'utf8'));
    console.log('连续跟随实测', { fixture: glideStats(frames), bridge: glideStats(observed), character: glideStats(actual) });
    // 保持原来的 72 步和 44 个实测落点门槛，另验宿主轨迹和角色的尺寸、纵坐标、最终位置。
    assert.equal(frames.length, 72);
    frames.forEach(([, x], i) => assert.equal(x, Math.abs(i + 1 - 36) * 2 - 72));
    // 检查测试宿主没有在卡顿后压缩步距。实际位置依然只从原生窗口读取，不用夹具代算。
    const gaps = frames.slice(1).map(([, , start], i) => start - frames[i][2]);
    assert.ok(gaps.every(gap => gap >= 1000 / 60 - .001), '测试窗口在同一帧补发了多个位置');
    console.log('宿主最短步距（毫秒）', Math.min(...gaps));
    assert.ok(actual.every(([, , y, w, h]) => y === 0 && w === 0 && h === 0), '水平移动时角色纵坐标或大小发生变化');
    assert.equal(actual.at(-1)?.[1], 0, '角色实际窗口没有回到原位');
  }
  // macOS 宿主按 60Hz 请求 72 次移动，只统计实际到达的连续不同坐标。
  assert.ok(positions >= (isMac ? 44 : 14), `连续移动只更新了 ${positions} 个位置，角色跟随滞后`);
  if (originalOffsets) await application.evaluate((_, offsets) => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    monitor.settings.followOffsets = offsets;
    dashboard.follow();
  }, originalOffsets);

  // 宿主菜单展开后重新显示角色和气泡，快照仍应跟随主窗口，原生层级要留在菜单后方。
  await send(host, 'open-floating-menu');
  const menu = await fs.readFile(path.join(host.directory, 'floating-menu'), 'utf8');
  await application.evaluate(() => {
    const { companion } = globalThis.__dragonGirlApp;
    companion.hide();
    companion.show();
    companion.showBubble('菜单层级验收', 'speech');
  });
  await expectStack(host, cover, false);
  const snapshot = systemState(host.child.pid);
  const menuOrder = snapshot.order.filter((id) => [menu, ...Object.values(ids)].includes(id));
  await send(host, 'close-floating-menu');
  console.log(`${isMac ? 'macOS' : 'Windows'} 连续跟随更新 ${positions} 个位置，菜单与桌宠顺序 ${JSON.stringify(menuOrder)}`);
  assert.equal(String(snapshot.host?.windows[0]?.id), host.id, '菜单被误当成主窗口');
  assert.deepEqual(menuOrder, [menu, ids.bubble, ids.character], '角色或气泡盖住宿主的浮动菜单');
  const foreground = systemState(host.child.pid).host.frontmost;
  // 宿主没有移动或最小化，前台应用也不变，只置前另一个应用的窗口。
  await raise(cover, host);
  await expectStack(host, cover, true);
  assert.equal(systemState(host.child.pid).host.frontmost, foreground, '层级同步改变了键盘焦点');
  assert.deepEqual((await companionState()).character, original, '遮挡改变了角色跟随位置');
  await send(cover, 'partial');
  await expectStack(host, cover, true, true, null);
  await send(cover, 'full');
  await expectStack(host, cover, true);
  // 后台通知重新打开气泡时也不能将它提升到覆盖应用前面。
  await application.evaluate(() => {
    const { companion } = globalThis.__dragonGirlApp;
    companion.hideBubble();
    companion.showBubble('后台气泡不能置顶', 'notice');
  });
  await expectStack(host, cover, true);
  await raise(host, cover);
  await expectStack(host, cover, false);
  assert.deepEqual((await companionState()).character, original);
  // Windows 使用真正的置顶覆盖窗口验证层级组边界，并检查实际 Win32 样式而非只看 Electron 缓存。
  if (!isMac) {
    await send(cover, 'topmost');
    await until(() => systemState(host.child.pid).raised.includes(cover.id), '覆盖窗口未进入系统置顶组');
    await send(host, 'raise');
    await expectStack(host, cover, true, true, true);
    await send(cover, 'normal');
    await raise(host, cover);
    await expectStack(host, cover, false);
    await send(host, 'topmost');
    await expectStack(host, cover, false, true, true);
    await send(host, 'normal');
    await expectStack(host, cover, false);
  }
  await send(host, 'minimize');
  await until(async () => {
    const state = await companionState();
    return state.visible && !state.windows.character.visible && !state.windows.bubble.visible && !state.dragging;
  }, '最小化未同时收起角色和气泡');
  await send(host, 'restore');
  await until(async () => {
    const state = await companionState();
    return state.windows.character.visible && JSON.stringify(state.character) === JSON.stringify(original);
  }, '最小化恢复后角色没有回到原位置');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hide());
  const sequence = (await companionState()).sequence;
  await raise(cover, host);
  await raise(host, cover);
  await until(async () => (await companionState()).sequence > sequence, '窗口层级变化没有触发原生快照');
  assert.equal((await companionState()).windows.character.visible, false, '窗口置前覆盖了用户主动隐藏的状态');
  // 模式切换使用真实管理层入口，独立桌面保持置顶，再切回跟随时恢复普通层级。
  await application.evaluate(async () => {
    const { monitor, dashboard, companion } = globalThis.__dragonGirlApp;
    monitor.settings.mode = 'desktop';
    await dashboard.updatePets();
    companion.show();
  });
  await send(host, 'minimize');
  await until(async () => systemState(host.child.pid).host?.windows.length === 0, '宿主未最小化');
  const desktop = await companionState();
  assert.equal(desktop.windows.character.visible, true);
  assert.equal(desktop.windows.character.topmost, true);
  assert.equal(desktop.windows.bubble.topmost, true);
  await checkBubbleOrder(host);
  // 独立桌面也可以在 Codex 上播放波纹；把测试角色移到波纹实际经过的位置，检查其保持在特效上方。
  await send(host, 'restore');
  await raise(host, cover);
  await until(() => application.evaluate(() => {
    const { companion, dashboard } = globalThis.__dragonGirlApp;
    const frame = dashboard.prayerWaveTarget(companion)?.frame;
    if (!frame) return false;
    companion.character = { ...companion.character, x: frame.x + 70, y: frame.y + 60 };
    companion.applyCharacter();
    return true;
  }), '独立桌面没有找到恢复的测试宿主');
  let pluginId;
  if (!isMac) {
    // 波纹播放前创建真实插件窗口，读取其句柄后收起，避免挡住后续波纹采样。
    pluginId = await application.evaluate(() => {
      const pet = globalThis.__dragonGirlApp.companion;
      pet.showPluginBubble({ text: '任务栏样式验收', plugin: { id: 'test.taskbar', token: 'follow', buttons: [] } });
      const id = pet.windows.get('plugin-bubble').getMediaSourceId().split(':')[1];
      pet.hidePluginBubble();
      return id;
    });
  }
  await releasePrayerWave();
  const desktopWave = await until(() => application.evaluate(() => {
    const wave = globalThis.__dragonGirlApp.companion.prayerWave;
    return wave?.started && wave.window.getMediaSourceId().split(':')[1];
  }), '独立桌面的波纹没有启动');
  if (!isMac) await checkWindowsTaskbar(host, desktopWave, pluginId);
  await until(() => {
    const { order } = systemState(host.child.pid);
    return order.indexOf(ids.character) >= 0 && order.indexOf(ids.character) < order.indexOf(desktopWave)
      && order.indexOf(desktopWave) < order.indexOf(host.id);
  }, '独立桌面的特效盖住角色或藏在宿主背后');
  await send(host, 'minimize');
  await until(() => application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    return !pet.prayerWave && pet.windows.get('character').isVisible();
  }), '宿主最小化后独立桌面的波纹或角色状态不正确');
  await application.evaluate(async () => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    monitor.settings.mode = 'follow';
    await dashboard.updatePets();
  });
  await until(async () => !(await companionState()).windows.character.visible, '跟随最小化宿主时没有隐藏');
  await send(host, 'restore');
  await raise(host, cover);
  await expectStack(host, cover, false, false);
  await checkBubbleOrder(host);
  const frontBeforeWave = systemState(host.child.pid).host.frontmost;
  // 按原生窗口实例记录穿透设置，校验时读取这次实际显示的特效窗口。
  await application.evaluate(({ BrowserWindow }) => {
    const original = BrowserWindow.prototype.setIgnoreMouseEvents;
    globalThis.__windowMouseIgnore = new WeakMap();
    BrowserWindow.prototype.setIgnoreMouseEvents = function (ignore, ...args) {
      globalThis.__windowMouseIgnore.set(this, ignore);
      return original.call(this, ignore, ...args);
    };
  });
  const wavePage = await releasePrayerWave();
  // 震荡波使用独立窗口，系统减少动态效果时也要按桌宠开关播放到结束。
  await wavePage.emulateMedia({ reducedMotion: 'reduce' });
  const wave = await until(() => application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    const window = c.prayerWave?.window;
    return window?.isVisible() && c.prayerWave.started && {
      bounds: window.getBounds(), focusable: window.isFocusable(), mouse: globalThis.__windowMouseIgnore.get(window),
      bubble: c.bubbleVisible || c.windows.get('bubble').isVisible(), frame: c.followTarget,
      character: c.character, id: window.getMediaSourceId().split(':')[1],
    };
  }), '震荡波没有显示');
  const waveObservedAt = performance.now();
  for (const key of ['x', 'y', 'width', 'height'])
    assert.ok(Math.abs(wave.bounds[key] - wave.frame[key]) <= 1, '震荡波窗口没有贴合 Codex 边缘');
  assert.equal(wave.focusable, false, '震荡波窗口会抢焦点');
  assert.equal(wave.mouse, true, '震荡波窗口没有打开原生鼠标穿透');
  assert.equal(wave.bubble, false, '震荡波放出时气泡没有立即收起');
  // 气泡收起后，后台任务完成也不能重新打开气泡或打断这轮扩散。
  assert.ok(await application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    const wave = c.prayerWave;
    c.notify('complete', '后台任务已完成');
    return wave?.started && c.prayerWave === wave && !c.bubbleVisible && !c.windows.get('bubble').isVisible();
  }), '后台任务通知打断了震荡波');
  const waveStack = systemState(host.child.pid);
  assert.ok(waveStack.order.indexOf(ids.character) >= 0 && waveStack.order.indexOf(ids.character) < waveStack.order.indexOf(wave.id),
    '透明特效窗口盖在角色前面');
  assert.ok(waveStack.order.includes(wave.id) && waveStack.order.indexOf(wave.id) < waveStack.order.indexOf(host.id),
    '震荡波窗口没有叠在宿主上');
  assert.equal(waveStack.host.frontmost, frontBeforeWave, '震荡波改变了前台应用');
  // 沿着穿过波心的一行采样，连续色带应有足够多的半透明层次。
  const palm = {
    x: wave.character.x + wave.character.width * PRAYER_PALM.x - wave.bounds.x,
    y: wave.character.y + wave.character.height * PRAYER_PALM.y - wave.bounds.y,
  };
  await wavePage.waitForFunction(({ x, y }) => {
    const canvas = document.querySelector('canvas');
    const scaleX = canvas.width / innerWidth, scaleY = canvas.height / innerHeight;
    const row = Math.max(0, Math.min(canvas.height - 1, Math.floor(y * scaleY)));
    const pixels = canvas.getContext('2d').getImageData(0, row, canvas.width, 1).data;
    const levels = new Set();
    for (let col = 0; col < canvas.width; col++) {
      const alpha = pixels[col * 4 + 3];
      if (Math.abs(col / scaleX - x) > 150 && alpha >= 12) levels.add(alpha);
    }
    return levels.size >= 30;
  }, palm, { polling: 120, timeout: 4000 });

  // 测量远角到达时间和结束时间，防止渐变重新变成一闪而过。
  const corner = {
    x: palm.x > wave.bounds.width / 2 ? 10 : wave.bounds.width - 11,
    y: palm.y > wave.bounds.height / 2 ? 10 : wave.bounds.height - 11,
  };
  await wavePage.waitForFunction(({ x, y }) => {
    const canvas = document.querySelector('canvas');
    return canvas.getContext('2d').getImageData(Math.floor(x * canvas.width / innerWidth),
      Math.floor(y * canvas.height / innerHeight), 1, 1).data[3] >= 12;
  }, corner, { timeout: PRAYER_WAVE_MS + 500 });
  assert.ok(performance.now() - waveObservedAt >= 3000, '震荡波过快扫到了远角');
  await until(() => application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    return !c.prayerWave && !c.bubbleVisible;
  }), '震荡波播完后没有清理窗口与气泡');
  assert.ok(performance.now() - waveObservedAt >= 7000, '震荡波没有完整渐隐就提前结束了');

  // 遮挡应用在波纹上方；最小化时取消进行中的波纹，不留下透明窗口。
  await raise(cover, host);
  await expectStack(host, cover, true, false);
  await releasePrayerWave();
  const coveredWaveId = await until(() => application.evaluate(() => {
    const wave = globalThis.__dragonGirlApp.companion.prayerWave;
    return wave?.started && wave.window.getMediaSourceId().split(':')[1];
  }), '被覆盖时没有创建宿主绑定的震荡波');
  await until(() => {
    const { order } = systemState(host.child.pid);
    return order.includes(coveredWaveId) && order.indexOf(cover.id) < order.indexOf(coveredWaveId)
      && order.indexOf(coveredWaveId) < order.indexOf(host.id);
  }, '震荡波浮到了遮挡应用上方');
  await send(host, 'minimize');
  await until(() => application.evaluate(() => {
    const c = globalThis.__dragonGirlApp.companion;
    return !c.prayerWave && !c.bubbleVisible && !c.windows.get('character').isVisible();
  }), '宿主最小化后仍留下震荡波');
  if (!isMac) {
    await checkWindowsSwitching(host, cover);
    await checkWindowsPanels(host);
  } else {
    await send(host, 'restore');
    await raise(host, cover);
    await expectStack(host, cover, false, false);
  }
  await checkBridgeRecovery(host);
  await checkDashboardCover(host);
  const report = { passed: true, platform: process.platform, checks: ['真实跨应用层级', '仅层级变化触发快照', '完全遮挡', '部分遮挡仍显示', '后台气泡层级', '恢复原位且不抢焦点', '最小化与恢复', '保留主动隐藏', '独立桌面仍置顶', '切回跟随恢复层级', ...(isMac ? ['连续置前 12 次、全程 8ms 采样无闪烁'] : ['真实标题栏往返拖动 4 次、拖动及松手后连续采样无遮挡', '拖动全程不抢焦点', '系统置顶窗口仍正常遮挡角色'])] };
  report.checks.push('连续移动及时跟随', '菜单展开时跟随主窗口且角色和气泡留在菜单之后');
  if (isMac) report.checks.push('保存视频期间角色与气泡收起，取消后回到聊天主窗口原位');
  else report.checks.push('气泡收起和打开时真实点击切换两窗，屏幕像素验证角色露出、半遮挡、完全遮挡与切回');
  report.checks.push('震荡波放出时收起气泡、渐变波纹扫过宿主远角、鼠标穿透、结束和最小化清理');
  report.checks.push('特效位于角色后方、窗口桥中断立即收起并在自动重连后恢复');
  report.checks.push('同进程管理页遮挡角色与气泡并保留焦点');
  report.checks.push('独立桌面和跟随模式下，重叠的气泡按打开顺序排列，点击后双向交换实际层级');
  if (!isMac) report.checks.push('Windows 大型非模态面板、阻塞对话框与最大化宿主聚焦', '真实点击透明角落交给宿主、脸部打开气泡',
    '角色、系统与插件气泡、波纹使用工具窗口，管理窗口保留任务栏入口',
    '同进程置顶工具窗实际遮挡角色与气泡，主窗最小化时收起，聚焦恢复原主窗',
    'Windows 另存为期间收起角色和气泡，取消后原位恢复',
    'Codex 失焦时实点角色一次打开气泡并保留当前前台焦点',
    '完成气泡静默弹出，实点一次切回准确的跟随窗口并收起');
  await fs.mkdir(path.join(root, '.artifacts'), { recursive: true });
  await fs.writeFile(path.join(root, '.artifacts/follow-report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  try { await application?.close(); }
  finally {
    for (const { child, directory } of children) {
      if (child.exitCode === null && child.signalCode === null) {
        // 先正常关闭测试窗口，让正在拖动的线程释放鼠标；进程失去响应时才强制清理。
        const exited = new Promise((resolve) => child.exitCode !== null || child.signalCode !== null ? resolve() : child.once('exit', resolve));
        await writeCommand(directory, `quit\n${++serial}`).catch(() => {});
        let timer;
        await Promise.race([exited, new Promise((resolve) => { timer = setTimeout(resolve, 2500); })]);
        clearTimeout(timer);
        if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
      }
    }
    await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
