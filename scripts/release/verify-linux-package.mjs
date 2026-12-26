import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readReleaseVersion, verifyReleaseFile, verifyReleasePayload } from './release-payload.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(root, 'output');
const version = await readReleaseVersion(root);
const manifest = JSON.parse(await fs.readFile(path.join(output, 'release-manifest-Linux-x64.json'), 'utf8'));
const name = `Codex-DragonGirl-${version}-Linux-x64`;
assert.equal(manifest.version, version);
assert.equal(manifest.architecture, 'x64');
assert.deepEqual(manifest.files.map((file) => file.name), [name + '.deb', name + '.AppImage']);
const [deb, appImage] = await Promise.all(manifest.files.map((file) => verifyReleaseFile(output, file)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-linux-package-'));

try {
  // 验收真正的 Debian 成品，应用版本和依赖由包元数据提供。
  assert.equal(execFileSync('dpkg-deb', ['-f', deb, 'Version'], { encoding: 'utf8' }).trim(), version);
  assert.equal(execFileSync('dpkg-deb', ['-f', deb, 'Architecture'], { encoding: 'utf8' }).trim(), 'amd64');
  const debRoot = path.join(temporary, 'deb');
  execFileSync('dpkg-deb', ['-x', deb, debRoot]);
  const debApp = path.join(debRoot, 'opt', 'Codex DragonGirl');
  await verifyReleasePayload(root, path.join(debApp, 'resources/app'), version, null);
  // 启动器文件名称在升级前后保持一致，主题目录安装标准大小的龙娘图标。
  const desktop = await fs.readFile(path.join(debRoot, 'usr/share/applications/dragongirl.desktop'), 'utf8');
  assert.match(desktop, /^StartupWMClass=dragongirl$/m);
  assert.match(desktop, /^Icon=dragongirl$/m);
  const icon = await fs.readFile(path.join(debRoot, 'usr/share/icons/hicolor/256x256/apps/dragongirl.png'));
  assert.equal(icon.readUInt32BE(16), 256);
  assert.equal(icon.readUInt32BE(20), 256);

  // AppImage 的解包校验可以在无 FUSE 挂载权限的 CI 中执行。
  execFileSync(appImage, ['--appimage-extract'], { cwd: temporary, stdio: ['ignore', 'ignore', 'inherit'] });
  const imageApp = path.join(temporary, 'squashfs-root');
  await verifyReleasePayload(root, path.join(imageApp, 'resources/app'), version, null);

  // 每个成品使用独立的测试进程。CI 再为它们分别创建 X11 会话，隔离原生鼠标和窗口焦点。
  const useXvfb = process.argv.includes('--xvfb');
  const debExecutable = path.join(debApp, manifest.executable);
  const cases = [
    ['linux-smoke.mjs', [debExecutable]],
    ['linux-smoke.mjs', [path.join(imageApp, manifest.executable)]],
    // 两种成品均验证插件包加载、离线导出和交互面板。
    ['plugins-smoke.mjs', []],
    ['plugins-smoke.mjs', [], path.join(imageApp, manifest.executable)],
    ['official-channel-smoke.mjs', []],
    ['official-channel-smoke.mjs', [], path.join(imageApp, manifest.executable)],
    ['character-pack-smoke.mjs', []],
    ['theme-smoke.mjs', []],
    ['app-smoke.mjs', ['--reset-tracker-only']],
    // 中转站用真实桌面界面和隔离查询夹具验证会话结束时的自动结算。
    ['app-smoke.mjs', ['--api-sources-only']],
    // 用同一份隔离账本在成品中核对跨账户合计、热力图与折线图。
    ['account-activity-smoke.mjs', ['--ledger-only']],
  ];
  for (const [script, scriptArgs, executable = debExecutable] of cases) {
    const env = { ...process.env, DRAGONGIRL_TEST_EXECUTABLE: executable };
    const args = [process.execPath, path.join(root, 'scripts/smoke', script), ...scriptArgs];
    const [command, ...parameters] = useXvfb
      ? ['xvfb-run', '-a', '-s', '-screen 0 1440x900x24 -dpi 96', 'dbus-run-session', '--',
        'sh', '-c', 'openbox & exec "$@"', 'sh', ...args]
      : args;
    execFileSync(command, parameters, { cwd: root, env, stdio: 'inherit', timeout: 90_000 });
  }
  console.log('Linux 成品的摘要、包内版本、运行文件及桌面冒烟验证通过。');
} finally {
  await fs.rm(temporary, { recursive: true, force: true });
}
