import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { linuxStartupArguments, LINUX_STARTUP_WATCH } from '../src/core/linux-autostart.js';
import { readStartupJson, StartupRegistration, writeStartupJson } from '../src/core/startup-registration.js';

assert.ok(process.platform === 'linux' && process.env.DISPLAY, '启动成品验收需要 Linux 的 X11 会话。');
const executable = process.argv[2];
assert.ok(executable && path.isAbsolute(executable), '请传入已安装成品的绝对路径。');
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-linux-startup-'));
const directory = path.join(temporary, 'data');
const configHome = path.join(temporary, 'xdg');
const registration = new StartupRegistration({ directory, executable, configHome });
const statusFile = path.join(registration.directory, 'status.json');
const runtimeFile = path.join(registration.directory, 'runtime.json');
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: directory, DRAGONGIRL_FIXTURE_HOME: temporary, DRAGONGIRL_STARTUP_TEST_DIRECTORY: configHome };
delete env.ELECTRON_RUN_AS_NODE;
const fixtures = [];
let app;

// 状态来自独立进程与真实 X11 会话，等待相应条件而非依赖固定启动时间。
async function until(check, message) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error(message);
}

// 打开隔离成品并等待角色启动。静默启动也经过同一个真实 Electron 入口。
async function open(args = []) {
  const instance = await electron.launch({ executablePath: executable, args, env, timeout: 30000 });
  app = instance;
  return until(async () => await instance.evaluate(() => globalThis.__dragonGirlApp?.companion.started) && instance,
    '成品没有完成启动。');
}

// 用管理窗口的保存命令注册真实 .desktop 文件，测试仅写临时配置。
async function saveMode(mode) {
  const dashboard = await until(() => app.windows().find((page) => page.url().endsWith('/dashboard.html')), '没有管理窗口。');
  await until(() => dashboard.locator('#app-version').textContent(), '管理窗口尚未初始化。');
  const saved = await dashboard.evaluate(async (startupMode) => {
    const { settings } = await window.dragonGirl.command('snapshot');
    return window.dragonGirl.command('settings', { ...settings, startupMode });
  }, mode);
  assert.equal(saved.startupMode, mode);
  return readStartupJson(registration.configFile);
}

// 复制系统 sleep 充当无账号、无网络的同名宿主，让助手走真实 /proc 识别路径。
async function startHost(name) {
  const file = path.join(temporary, name);
  await fs.copyFile('/bin/sleep', file);
  await fs.chmod(file, 0o700);
  const child = spawn(file, ['90'], { stdio: 'ignore' });
  fixtures.push(child);
  return child;
}

try {
  await open();
  const login = await saveMode('login');
  execFileSync('desktop-file-validate', [registration.autostart]);
  await app.close();
  await open(linuxStartupArguments(login));
  assert.equal(await app.evaluate(() => globalThis.__dragonGirlApp.startup.reason), 'login');
  assert.equal(await app.evaluate(() => Boolean(globalThis.__dragonGirlApp.dashboard.window)), false);
  await app.close();

  await open();
  await saveMode('manual');
  await assert.rejects(fs.access(registration.autostart), { code: 'ENOENT' });
  const codex = await saveMode('codex');
  assert.ok((await fs.readFile(registration.autostart, 'utf8')).includes(LINUX_STARTUP_WATCH));
  execFileSync('desktop-file-validate', [registration.autostart]);
  const cli = await startHost('codex');
  await until(async () => {
    const status = await readStartupJson(statusFile);
    return status?.revision === codex.revision && status.hosts.some((host) => host.startsWith(cli.pid + ':'));
  }, '启动助手未发现真实 Codex CLI 进程。');
  await app.close();
  app = null;
  await until(async () => (await readStartupJson(statusFile))?.phase === 'paused' && !(await readStartupJson(runtimeFile)),
    '主动退出未暂停当前这批 Codex。');
  cli.kill();
  await until(async () => (await readStartupJson(statusFile))?.hosts.length === 0, 'CLI 已退出但助手未看到变化。');

  const desktop = await startHost('chatgpt');
  const launched = await until(async () => {
    const [status, runtime] = await Promise.all([readStartupJson(statusFile), readStartupJson(runtimeFile)]);
    return runtime && status?.phase === 'running' && status.hosts.some((host) => host.startsWith(desktop.pid + ':')) && runtime;
  }, '新的 ChatGPT 桌面进程未自动启动龙娘。');
  await until(() => {
    try {
      return execFileSync('xdotool', ['search', '--onlyvisible', '--pid', String(launched.pid), '--name', '^龙娘$'],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    } catch { return false; }
  }, '自动启动的龙娘未出现在桌面。');
  console.log('✓ Linux 登录静默启动、三种模式切换、CLI 识别、主动退出暂停与下一次桌面联动通过。');
} finally {
  await app?.close().catch(() => {});
  const config = await readStartupJson(registration.configFile).catch(() => null);
  if (config) await writeStartupJson(registration.configFile, { ...config, mode: 'manual' });
  const runtime = await readStartupJson(runtimeFile).catch(() => null);
  const runningExecutable = runtime?.pid && await fs.readlink('/proc/' + runtime.pid + '/exe').catch(() => '');
  if (runningExecutable === executable) {
    try { process.kill(runtime.pid); } catch {}
  }
  for (const child of fixtures) child.kill();
  await fs.rm(temporary, { recursive: true, force: true });
}
