import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { desktopSkip, hasTestDesktop, requireTestDesktop } from '../../scripts/test-environment.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

// 只向判断函数传入环境样本，不在测试进程设置桌面许可。
test('普通终端、临时数据目录和普通 CI 标志均不能启用桌面验收', () => {
  for (const env of [{}, { CI: 'true' }, { DRAGONGIRL_TEST: '1', DRAGONGIRL_DATA_DIR: root },
    { GITHUB_ACTIONS: 'true' }, { RUNNER_ENVIRONMENT: 'github-hosted' },
    { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'self-hosted' }, { DRAGONGIRL_TEST_DESKTOP: 'true' }]) {
    assert.equal(hasTestDesktop(env), false);
    assert.throws(() => requireTestDesktop(env), /需要独立测试桌面/);
  }
});

// 显式静默应覆盖运行器的默认模式，不能因环境标志拼写错误回退到真实桌面。
test('托管机和专用测试机可验收，显式静默始终生效', () => {
  const hosted = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' };
  for (const env of [hosted, { DRAGONGIRL_TEST_DESKTOP: 'isolated' }]) {
    assert.equal(hasTestDesktop(env), true);
    assert.doesNotThrow(() => requireTestDesktop(env));
    assert.equal(hasTestDesktop({ ...env, DRAGONGIRL_TEST_DESKTOP: 'off' }), false);
  }
  assert.equal(hasTestDesktop({ ...hosted, DRAGONGIRL_TEST_DESKTOP: 'unknown' }), false);
});

// 在普通 Node 进程检查三端分流，不能以全部静默为代价使远端原生用例也被跳过。
test('本机区分系统不符和静默跳过，托管机运行对应的原生用例', () => {
  const hosted = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted' };
  for (const system of ['win32', 'darwin']) {
    assert.equal(desktopSkip(system, system, {}), '需要独立测试桌面');
    assert.equal(desktopSkip(system, system, hosted), false);
    assert.equal(desktopSkip(undefined, system, hosted), false);
  }
  assert.equal(desktopSkip('win32', 'darwin', hosted), '仅 Windows');
  assert.equal(desktopSkip('darwin', 'win32', hosted), '仅 macOS');
  assert.equal(desktopSkip(undefined, 'linux', hosted), '仅 macOS 和 Windows');
});

// 父测试不依赖真实显示器。额外禁止子进程写文件或启动程序，即使入口保护意外失效也不会打开窗口。
function assertBlocked(file, ...args) {
  const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=*', file, ...args], {
    cwd: root, env: { ...process.env, DRAGONGIRL_TEST_DESKTOP: 'off' },
    encoding: 'utf8', windowsHide: true, timeout: 10000,
  });
  assert.equal(result.status, 1, file + ' ' + (result.error?.message || result.stderr));
  assert.match(result.stderr, /Error: 需要独立测试桌面/, file);
}

// 直接调用验收脚本、原生预览和打包验收时，均应在访问用户桌面和安装包之前退出。
test('显式桌面验收在启动前失败，不以跳过代替通过', () => {
  assertBlocked('scripts/test.mjs', '--require-desktop');
  for (const file of ['verify-project', 'smoke/desktop-smoke', 'smoke/startup-open-smoke',
    'tools/native-preview', 'release/verify-package', 'release/verify-windows-package', 'release/verify-linux-package'])
    assertBlocked('scripts/' + file + '.mjs');
});

// 新增 npm 验收命令或直接启动 Electron 的脚本时，防止漏掉前置检查。
test('所有桌面命令和独立 Electron 验收入口都先检查测试环境', async () => {
  // 表情矩阵只使用无界面、无音频输出的内核。先独立检查命令与源码，再检查其余入口。
  const { 'test:status:headless': statusCommand, ...scripts } =
    JSON.parse(await fs.readFile(new URL('../../package.json', import.meta.url))).scripts;
  assert.equal(statusCommand, 'node scripts/smoke/status-headless.mjs');
  const statusSource = await fs.readFile(new URL('../../scripts/smoke/status-headless.mjs', import.meta.url), 'utf8');
  assert.match(statusSource, /chromium\.launch\(\{\s*headless:\s*true/);
  assert.match(statusSource, /if \(process\.env\.PWDEBUG\) throw/);
  assert.match(statusSource, /--mute-audio/);
  assert.match(statusSource, /--disable-audio-output/);
  assert.doesNotMatch(statusSource, /headless:\s*false|launchPersistentContext|channel:|executablePath:|_electron/);

  // 逐个核对其余需要独立桌面的命令。
  const targets = new Set(['scripts/smoke/startup-service-smoke.mjs', 'scripts/smoke/native-harness.mjs',
    'scripts/tools/native-preview.mjs']);
  for (const [name, command] of Object.entries(scripts)) {
    // 所有无头命令均明确列出，强制静音且禁止切回有界面内核或 Electron。
    if (['test:plugin-list:headless', 'test:room:headless', 'test:match3:headless', 'test:cosplay:headless'].includes(name)) {
      const scene = name === 'test:cosplay:headless' ? 'dragon-cosplay' : name.split(':')[1];
      const file = 'scripts/smoke/' + scene + '-headless.mjs';
      assert.equal(command, 'node ' + file);
      const source = await fs.readFile(new URL('../../' + file, import.meta.url), 'utf8');
      assert.match(source, /if \(process\.env\.PWDEBUG\)/);
      assert.match(source, /chromium\.launch\(\{\s*headless:\s*true/);
      assert.match(source, /--mute-audio/);
      assert.match(source, /--disable-audio-output/);
      if (name === 'test:plugin-list:headless' || name === 'test:cosplay:headless') {
        assert.match(source, /offline:\s*true/);
        assert.match(source, /--disable-notifications/);
        assert.doesNotMatch(source, /channel:|executablePath:/);
      }
      assert.doesNotMatch(source, /headless:\s*false|\b_electron\b|\.launchPersistentContext\(/);
      continue;
    }
    if (!/^(test|verify):/.test(name) ||
      ['test:quiet', 'test:isolated', 'test:upgrade', 'verify:package'].includes(name)) continue;
    const target = /node (scripts\/[^ ]+\.mjs)/.exec(command)?.[1];
    assert.ok(target, name);
    if (target !== 'scripts/require-test-desktop.mjs') targets.add(target);
  }
  for await (const file of fs.glob('scripts/**/*.mjs', { cwd: root })) {
    const name = file.replaceAll('\\', '/');
    const source = await fs.readFile(new URL('../../' + name, import.meta.url), 'utf8');
    if (/\b_electron\b|from ['"]electron['"]/.test(source) && name !== 'scripts/launch.mjs') targets.add(name);
  }
  for (const target of targets) {
    const source = await fs.readFile(new URL('../../' + target, import.meta.url), 'utf8');
    assert.match(source, /^import '\.\.?\/require-test-desktop\.mjs';/, target);
  }
});
