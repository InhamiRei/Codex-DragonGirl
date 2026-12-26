import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../../', import.meta.url));
// 编译当前平台的独立窗口桥，安装包无需开发环境。
await fs.mkdir(path.join(root, 'native/bin'), { recursive: true });
let command, args;
// Windows 使用系统内置 .NET Framework 编译器，成品不依赖开发工具或 PowerShell 脚本。
if (process.platform === 'win32') {
  command = path.join(process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  args = ['/nologo', '/optimize+', '/target:exe', '/platform:x64', '/reference:System.Web.Extensions.dll',
    `/out:${path.join(root, 'native/bin/dragongirl-native.exe')}`, path.join(root, 'native/DragonBridge.cs')];
} else if (process.platform === 'darwin') {
  command = '/usr/bin/xcrun';
  args = [
    'swiftc', '-O', '-target', 'arm64-apple-macosx15.0',
    '-module-cache-path', path.join(os.tmpdir(), 'dragongirl-swift-cache'),
    path.join(root, 'native/DragonBridge.swift'), '-o', path.join(root, 'native/bin/dragongirl-native'),
  ];
} else throw new Error('原生桥目前支持 macOS 和 Windows。');
// CI 可以指定所选 Xcode，本机默认沿用已验收的 Command Line Tools。
const env = { ...process.env };
if (process.platform === 'darwin') env.DEVELOPER_DIR ||= '/Library/Developer/CommandLineTools';
const options = { stdio: 'inherit', windowsHide: true, env };
const result = spawnSync(command, args, options);
if (result.status !== 0) process.exit(result.status || 1);
// 启动助手是独立小程序；Windows 使用图形子系统，登录时不会弹出终端。
const startupArgs = process.platform === 'win32'
  ? ['/nologo', '/optimize+', '/target:winexe', '/platform:x64', '/reference:System.Web.Extensions.dll',
    `/out:${path.join(root, 'native/bin/dragongirl-startup.exe')}`, path.join(root, 'native/DragonStartup.cs')]
  : ['swiftc', '-O', '-target', 'arm64-apple-macosx15.0', '-module-cache-path', path.join(os.tmpdir(), 'dragongirl-swift-cache'),
    path.join(root, 'native/DragonStartup.swift'), '-o', path.join(root, 'native/bin/dragongirl-startup')];
const startup = spawnSync(command, startupArgs, options);
if (startup.status !== 0) process.exit(startup.status || 1);
// Windows 的鼠标激活回调必须装在 Electron 进程内，按发行版的 Electron 头文件编译。
if (process.platform === 'win32') {
  const require = createRequire(import.meta.url);
  const version = require('electron/package.json').version;
  const native = path.join(root, 'native');
  const build = spawnSync(process.execPath, [
    require.resolve('node-gyp/bin/node-gyp.js'), 'rebuild',
    '--directory', native, '--arch=x64', '--target=' + version, '--dist-url=https://electronjs.org/headers',
  ], options);
  if (build.status !== 0) process.exit(build.status || 1);
  await fs.copyFile(path.join(native, 'build/Release/dragongirl_mouse.node'), path.join(native, 'bin/dragongirl-mouse.node'));
}
console.log('原生组件编译完成。');
