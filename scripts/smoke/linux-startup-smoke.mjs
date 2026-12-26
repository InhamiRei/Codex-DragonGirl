import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron as electron } from 'playwright';
import { LINUX_STARTUP_WATCH } from '../../src/core/linux-autostart.js';
import { readStartupJson, StartupRegistration, writeStartupJson } from '../../src/core/startup-registration.js';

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

// 只有设置步骤连接调试器，实际登录和联动入口通过桌面与 X11 验证。
async function open() {
  app = await electron.launch({ executablePath: executable, chromiumSandbox: true, env, timeout: 30000 });
  app.context().setDefaultTimeout(10000);
  await until(() => app.windows().find((page) => page.url().endsWith('/dashboard.html')), '成品没有打开管理窗口。');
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

// 走角色菜单的退出流程，直接等待应用进程结束。常驻助手可以继续持有测试启动器的管道。
async function close() {
  const instance = app;
  app = null;
  if (!instance) return;
  const child = instance.process();
  try {
    let requestError;
    if (child.exitCode === null && child.signalCode === null) {
      void instance.evaluate(() => {
        const quit = globalThis.__dragonGirlApp.companion.buildMenu().items.find((item) => item.label === '退出龙娘');
        if (!quit) throw new Error('角色菜单中没有退出命令。');
        setImmediate(() => quit.click());
      }).catch((error) => { requestError = error; });
    }
    await until(() => {
      if (child.exitCode !== null || child.signalCode !== null) return true;
      if (requestError) throw requestError;
      return false;
    }, '成品未完成正常退出。');
    assert.equal(child.exitCode, 0, '退出龙娘应正常保存并结束进程。');
  } catch (error) {
    console.error('退出现场', { exitCode: child.exitCode, signal: child.signalCode,
      runtime: await readStartupJson(runtimeFile).catch(() => null),
      paused: !!(await readStartupJson(path.join(registration.directory, 'pause.json')).catch(() => null)) });
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    throw error;
  }
}

// 用 X11 的 PID 和窗口名确认命中的是这次自动启动的窗口。
function visibleWindow(pid, name) {
  try {
    return execFileSync('xdotool', ['search', '--onlyvisible', '--all', '--pid', String(pid), '--name', name],
      { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { return ''; }
}

// 只终止安装包中同一可执行文件启动的隔离实例，防止误杀其他进程。
async function stopAutomaticInstance() {
  const runtime = await readStartupJson(runtimeFile).catch(() => null);
  const procExecutable = runtime?.pid && '/proc/' + runtime.pid + '/exe';
  if (procExecutable && await fs.readlink(procExecutable).catch(() => '') === executable) {
    try { process.kill(runtime.pid); } catch {}
    await until(async () => !(await fs.readlink(procExecutable).catch(() => '')), '隔离实例未退出。');
  }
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
  // 原有 X11 窗口名和菜单断言使用中文，测试夹具明确保存该语言。
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ locale: 'zh-CN' }));
  console.log('Linux 启动验收：从已安装 Debian 成品保存登录启动。');
  await open();
  await saveMode('login');
  execFileSync('desktop-file-validate', [registration.autostart], { timeout: 5000 });
  await close();
  console.log('Linux 启动验收：通过桌面启动器执行登录项。');
  execFileSync('gio', ['launch', registration.autostart], { env, stdio: 'ignore', timeout: 5000 });
  const login = await until(() => readStartupJson(runtimeFile), '登录项未启动龙娘。');
  await until(() => visibleWindow(login.pid, '^龙娘$'), '登录启动的龙娘未出现在桌面。');
  assert.equal(visibleWindow(login.pid, '^GPT龙娘 · 用量管理$'), '', '登录启动应保持管理窗口关闭。');
  await stopAutomaticInstance();

  console.log('Linux 启动验收：切换为手动，再启用 Codex 联动。');
  await open();
  await saveMode('manual');
  await assert.rejects(fs.access(registration.autostart), { code: 'ENOENT' });
  const codex = await saveMode('codex');
  assert.ok((await fs.readFile(registration.autostart, 'utf8')).includes(LINUX_STARTUP_WATCH));
  execFileSync('desktop-file-validate', [registration.autostart], { timeout: 5000 });
  const cli = await startHost('codex');
  await until(async () => {
    const status = await readStartupJson(statusFile);
    return status?.revision === codex.revision && status.hosts.some((host) => host.startsWith(cli.pid + ':'));
  }, '启动助手未发现真实 Codex CLI 进程。');
  console.log('Linux 启动验收：已找到 CLI，正常退出以核对暂停。');
  await close();
  await until(async () => (await readStartupJson(statusFile))?.phase === 'paused' && !(await readStartupJson(runtimeFile)),
    '主动退出未暂停当前这批 Codex。');
  cli.kill();
  await until(async () => (await readStartupJson(statusFile))?.hosts.length === 0, 'CLI 已退出但助手未看到变化。');

  console.log('Linux 启动验收：启动同名桌面宿主，核对自动恢复。');
  const desktop = await startHost('chatgpt');
  const launched = await until(async () => {
    const [status, runtime] = await Promise.all([readStartupJson(statusFile), readStartupJson(runtimeFile)]);
    return runtime && status?.phase === 'running' && status.hosts.some((host) => host.startsWith(desktop.pid + ':')) && runtime;
  }, '新的 ChatGPT 桌面进程未自动启动龙娘。');
  await until(() => visibleWindow(launched.pid, '^龙娘$'), '自动启动的龙娘未出现在桌面。');
  console.log('✓ Linux 登录静默启动、三种模式切换、CLI 识别、主动退出暂停与下一次桌面联动通过。');
} finally {
  await close().catch(() => {});
  const config = await readStartupJson(registration.configFile).catch(() => null);
  if (config) await writeStartupJson(registration.configFile, { ...config, mode: 'manual' });
  await stopAutomaticInstance().catch(() => {});
  for (const child of fixtures) child.kill();
  await fs.rm(temporary, { recursive: true, force: true });
}
