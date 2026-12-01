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

// 成品和源码使用相同的隔离设置目录，测试覆盖正常统计入口与旧偏好。
async function verify(executablePath) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-linux-smoke-'));
  const data = path.join(temporary, 'data');
  const fixture = path.join(temporary, 'instance');
  let application;
  const rendererErrors = [];
  try {
    await fs.mkdir(path.join(fixture, 'sessions'), { recursive: true });
    await fs.mkdir(data, { recursive: true });
    await fs.writeFile(path.join(data, 'settings.json'),
      JSON.stringify({ mode: 'follow', startupMode: 'codex', multiplePets: true, manualHomes: [fixture] }));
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

    // 角色白色面颊的坐标沿用桌面验收测试的稳定命中位置。
    const location = await application.evaluate(() => {
      const pet = globalThis.__dragonGirlTest;
      const window = pet.windows.get('character');
      const bounds = window.getBounds();
      const { rect } = pet.characterModel();
      return { bounds, shown: window.isVisible(),
        x: Math.round(bounds.x + rect.x + rect.width * 0.5),
        y: Math.round(bounds.y + rect.y + rect.height * 0.72) };
    });
    assert.equal(location.shown, true);
    mouse('mousemove', location.bounds.x + 2, location.bounds.y + 2);
    await until(() => application.evaluate(() => globalThis.__dragonGirlTest.snapshot().interactive.character === false),
      '透明窗口留白应释放原生输入。');
    mouse('mousemove', location.x, location.y);
    await until(() => application.evaluate(() => globalThis.__dragonGirlTest.snapshot().interactive.character),
      '可见角色未恢复鼠标输入。');
    mouse('click', '1');
    await until(() => application.evaluate(() => globalThis.__dragonGirlTest.windows.get('bubble').isVisible()),
      '真实点击未打开用量气泡。');
    mouse('mousedown', '1', 'sleep', '0.12', 'mousemove', location.x - 150, location.y - 105, 'sleep', '0.22', 'mouseup', '1');
    await until(() => application.evaluate((before) => {
      const pet = globalThis.__dragonGirlTest;
      const after = pet.windows.get('character').getBounds();
      return !pet.gesture.active && after.x < before.x - 80 && after.y < before.y - 60;
    }, location.bounds), '拖动后独立窗口没有移动。');
    assert.deepEqual(rendererErrors, []);
    console.log('✓ Linux 角色、用量账本、原生点击与拖动：' + (executablePath || '源码'));
  } catch (error) {
    if (rendererErrors.length) console.error('管理窗口错误：' + rendererErrors.join('\n'));
    throw error;
  } finally {
    await application?.close();
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

const executables = process.argv.slice(2);
for (const executable of executables.length ? executables : [undefined]) await verify(executable);
