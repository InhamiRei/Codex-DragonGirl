import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { readReleaseVersion } from './release-payload.mjs';

if (process.platform !== 'linux' || !process.env.DISPLAY)
  throw new Error('Linux 桌面验证需要在 X11 或 Xvfb 环境中运行。');
const root = fileURLToPath(new URL('../', import.meta.url));
const version = await readReleaseVersion(root);

// 等待真实窗口和后台索引状态，避免启动快慢影响验证结果。
async function until(check, message) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(45);
  }
  throw new Error(message);
}

// X11 输入经过真实窗口系统，能同时检查穿透区域与整窗口的事件恢复。
function mouse(...args) {
  execFileSync('xdotool', args.map(String), { timeout: 5000 });
}

// X11 输入区域更新是异步的。等服务器实际把指针交给角色，再合成点击。
function windowAtPointer() {
  const data = execFileSync('xdotool', ['getmouselocation', '--shell'], { encoding: 'utf8', timeout: 5000 });
  const window = data.match(/^WINDOW=(\d+)$/m);
  assert.ok(window, 'X11 未返回指针所在窗口。');
  return Number(window[1]);
}

// 成品和源码使用相同的隔离设置目录，测试覆盖正常统计入口与旧偏好。
async function verify(executablePath) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-linux-smoke-'));
  const data = path.join(temporary, 'data');
  const fixture = path.join(temporary, 'instance');
  let application, mouseHeld = false;
  const rendererErrors = [];
  try {
    await fs.mkdir(path.join(fixture, 'sessions'), { recursive: true });
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(path.join(data, 'settings.json'),
      JSON.stringify({ mode: 'follow', multiplePets: true, manualHomes: [fixture] }));
    const timestamp = new Date().toISOString();
    await fs.writeFile(path.join(fixture, 'sessions/test.jsonl'), [
      { type: 'session_meta', timestamp, payload: { id: 'linux-thread', cwd: '/example/linux' } },
      { type: 'turn_context', timestamp, payload: { model: 'gpt-6.1-sol' } },
      { type: 'token_usage_record', timestamp, payload: { thread_id: 'linux-thread', turn_id: 'turn',
        response_id: 'response', usage: { input_tokens: 32, output_tokens: 10, total_tokens: 42 } } },
    ].map(JSON.stringify).join('\n') + '\n');
    const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
      DRAGONGIRL_LIVE_VERIFY: '1', DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: temporary };
    delete env.ELECTRON_RUN_AS_NODE;
    // 同一虚拟桌面的第二个成品也从角色之外启动，清除前一次手势遗留的指针位置。
    mouse('mousemove', 0, 0);
    application = await electron.launch({ executablePath, args: executablePath ? [] : [root], env, timeout: 30000 });
    const dashboard = await until(() => application.windows().find((page) => page.url().endsWith('/dashboard.html')),
      '管理窗口未打开。');
    dashboard.on('pageerror', (error) => rendererErrors.push(error.message));
    await until(() => application.evaluate(() => globalThis.__dragonGirlApp.monitor.summary?.total === 42),
      'Linux 桌面版未收录测试用量。');
    // 账本 Worker 可能先于渲染模块就绪，等界面实际写入版本后再核对设置控件。
    await until(async () => (await dashboard.locator('#app-version').textContent()) === 'v' + version,
      '管理窗口未显示成品版本。');
    const settings = await application.evaluate(() => globalThis.__dragonGirlApp.monitor.settings);
    assert.equal(settings.mode, 'desktop');
    assert.equal(settings.startupMode, 'manual');
    assert.equal(settings.multiplePets, false);
    assert.equal(await dashboard.locator('[data-native-desktop]:not([hidden])').count(), 0);
    assert.equal(await dashboard.locator('#startup-setting').getAttribute('hidden'), null);
    // 直接读 X11 窗口属性，验证桌面能关联启动器且窗口自身有图标。
    const dashboardId = await application.evaluate(() =>
      globalThis.__dragonGirlApp.dashboard.window.getNativeWindowHandle().readUInt32LE());
    const windowProperties = execFileSync('xprop', ['-id', String(dashboardId), 'WM_CLASS', '_NET_WM_ICON'], { encoding: 'utf8' });
    assert.match(windowProperties, /WM_CLASS.*"dragongirl"/);
    assert.match(windowProperties, /_NET_WM_ICON\(CARDINAL\) =/);

    // 角色白色面颊的坐标沿用桌面验收测试的稳定命中位置。
    const location = await application.evaluate(() => {
      const pet = globalThis.__dragonGirlTest;
      const window = pet.windows.get('character');
      const bounds = window.getBounds();
      const { rect } = pet.characterModel();
      return { bounds, shown: window.isVisible(), windowId: window.getNativeWindowHandle().readUInt32LE(),
        x: Math.round(bounds.x + rect.x + rect.width * 0.5),
        y: Math.round(bounds.y + rect.y + rect.height * 0.72) };
    });
    assert.equal(location.shown, true);
    mouse('mousemove', location.bounds.x + 2, location.bounds.y + 2);
    await until(async () => windowAtPointer() !== location.windowId
      && await application.evaluate(() => globalThis.__dragonGirlTest.snapshot().interactive.character === false),
      '透明窗口留白应释放原生输入。');
    mouse('mousemove', location.x, location.y);
    await until(() => application.evaluate(() => globalThis.__dragonGirlTest.snapshot().interactive.character),
      '可见角色未恢复鼠标输入。');
    mouse('mousemove', location.x + 1, location.y);
    await until(() => windowAtPointer() === location.windowId, 'X11 没有把角色实心区交给龙娘窗口。');
    // 等主进程接收真实按下后再释放，避免无间隔的点击在 X11 窗口切换时丢失。
    mouse('mousedown', '1');
    mouseHeld = true;
    await until(() => application.evaluate(() => Boolean(globalThis.__dragonGirlTest.gesture.active)),
      'Linux 窗口未收到气泡点击的按下。');
    mouse('mouseup', '1');
    mouseHeld = false;
    await until(() => application.evaluate(() => globalThis.__dragonGirlTest.windows.get('bubble').isVisible()),
      '真实点击未打开用量气泡。');
    // 点击与拖动分别开始，先确认 X11 已交付按下，再分段移动同一只系统鼠标。
    await application.evaluate(() => globalThis.__dragonGirlTest.hideBubble());
    await until(() => windowAtPointer() === location.windowId, '收起气泡后 X11 没有恢复角色输入。');
    mouse('mousedown', '1');
    mouseHeld = true;
    await until(() => application.evaluate(() => Boolean(globalThis.__dragonGirlTest.gesture.active)),
      'Linux 窗口未收到拖动按下。');
    mouse('mousemove', location.x - 30, location.y - 21);
    await until(() => application.evaluate(() => globalThis.__dragonGirlTest.snapshot().dragging),
      'Linux 窗口未收到跨过阈值的拖动。');
    for (let step = 2; step <= 5; step++) {
      mouse('mousemove', location.x - 30 * step, location.y - 21 * step);
      await delay(60);
    }
    mouse('mouseup', '1');
    mouseHeld = false;
    await until(() => application.evaluate((_, before) => {
      const pet = globalThis.__dragonGirlTest;
      const after = pet.windows.get('character').getBounds();
      return !pet.gesture.active && after.x < before.x - 80 && after.y < before.y - 60;
    }, location.bounds), '拖动后独立窗口没有移动。');

    // 源码和成品都通过陪伴配置切换角色，再从共用菜单启动独立桌面的演出。
    const character = await until(() => application.windows().find((page) => page.url().endsWith('/character.html')),
      '桌宠窗口未打开。');
    await character.emulateMedia({ reducedMotion: 'no-preference' });
    await dashboard.getByRole('button', { name: '陪伴配置', exact: true }).click();
    const chooser = dashboard.getByRole('group', { name: '切换桌面角色' });
    for (const [id, name, label, action] of [
      ['gemini', 'Gemini', '和龙娘碰拳', 'bump'],
      ['claude', 'Claude', '折纸出逃', 'paper'],
    ]) {
      await chooser.getByRole('button', { name, exact: true }).click();
      await character.locator(`#portrait[data-asset$="/${id}/idle.png"]`).waitFor({ state: 'attached' });
      const host = await application.evaluate((_, menuLabel) => {
        const pet = globalThis.__dragonGirlTest;
        pet.buildMenu().items.find((item) => item.label === menuLabel && item.enabled)?.click();
        return pet.prayerWave?.hostId;
      }, label);
      assert.equal(host, 0, label + '应使用独立桌面的特效窗口。');
      await character.locator(`#character[data-${id}-expression="${action}"]`).waitFor({ state: 'attached' });
      await until(() => application.evaluate(() => !globalThis.__dragonGirlTest.prayerWave), label + '结束后特效窗口未关闭。');
    }
    assert.deepEqual(rendererErrors, []);
    console.log('✓ Linux 角色、用量账本、原生点击与拖动：' + (executablePath || '源码'));
  } catch (error) {
    if (rendererErrors.length) console.error('管理窗口错误：' + rendererErrors.join('\n'));
    // 输出隔离桌面中的位置和手势，区分输入丢失与窗口定位失败。
    if (application) console.error('Linux 桌面现场：', { pointerWindow: windowAtPointer(), ...await application.evaluate(({ screen }) => {
      const pet = globalThis.__dragonGirlTest;
      const character = pet?.windows.get('character');
      return { bounds: character?.getBounds(), windowId: character?.getNativeWindowHandle().readUInt32LE(), character: pet?.character,
        gesture: pet?.gesture.active, interactive: pet?.snapshot().interactive, cursor: screen.getCursorScreenPoint() };
    }).catch(() => null) });
    throw error;
  } finally {
    if (mouseHeld) mouse('mouseup', '1');
    await application?.close();
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

const executables = process.argv.slice(2);
for (const executable of executables.length ? executables : [undefined]) await verify(executable);
