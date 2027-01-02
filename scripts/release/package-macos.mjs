import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { verifyAudioLibrary } from '../../src/core/audio-library-store.js';
import { copyReleasePayload, readReleaseVersion, releaseFileInfo, verifyMacBundleVersion, verifyReleasePayload } from './release-payload.mjs';
const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(root, 'output');
const version = await readReleaseVersion(root);
const appName = 'Codex 龙娘.app',
  bundle = path.join(output, appName),
  contents = path.join(bundle, 'Contents');
// 构建命令全部通过参数数组传递，中文和空格路径不会进入 shell 展开。
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0)
    throw new Error(
      `${path.basename(command)} 构建失败 (${result.status}): ${(result.stderr || result.stdout || '').slice(-2000)}`,
    );
}
// 构建前检查九段内置原声，缺失或损坏时不生成默认无声的安装包。
if (!(await verifyAudioLibrary(path.join(root, 'assets/audio'))).complete)
  throw new Error('内置原声音效缺失或损坏，macOS 安装包未生成。');
// 通过锁定的 Electron 包准备运行时，再从其可执行文件定位整个应用包和许可证。
const { default: electron } = await import('electron');
const electronApp = path.resolve(path.dirname(electron), '..', '..');
const electronDist = path.dirname(electronApp);
// 只清理本项目输出目录中的同名生成物，不碰用户安装或配置。
await fs.mkdir(output, { recursive: true });
await fs.rm(bundle, { recursive: true, force: true });
run('/usr/bin/ditto', [electronApp, bundle]);
const application = path.join(contents, 'Resources/app');
await fs.mkdir(application, { recursive: true });
for (const notice of ['LICENSE', 'LICENSES.chromium.html'])
  await fs.copyFile(
    path.join(electronDist, notice),
    path.join(contents, 'Resources', notice),
  );
await copyReleasePayload(root, application);
await fs.rename(path.join(contents, 'MacOS/Electron'), path.join(contents, 'MacOS/CodexDragonGirl'));
const plist = path.join(contents, 'Info.plist');
for (const [key, value] of Object.entries({
  CFBundleName: 'Codex 龙娘',
  CFBundleDisplayName: 'Codex 龙娘',
  CFBundleIdentifier: 'com.inhamirei.dragongirl',
  CFBundleExecutable: 'CodexDragonGirl',
  CFBundleShortVersionString: version,
  CFBundleVersion: version,
  LSMinimumSystemVersion: '15.0',
}))
  run('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${value}`, plist]);
run('/usr/libexec/PlistBuddy', ['-c', 'Add :LSUIElement bool true', plist]);
// 图标沿用透明角色素材，sips 仅执行打包所需尺寸转换。
const iconset = path.join(output, 'DragonGirl.iconset');
await fs.mkdir(iconset, { recursive: true });
for (const size of [16, 32, 128, 256, 512])
  for (const scale of [1, 2])
    run('/usr/bin/sips', [
      '-z',
      String(size * scale),
      String(size * scale),
      path.join(root, 'assets/characters/codex-dragon-girl.png'),
      '--out',
      path.join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`),
    ]);
// 直接组合标准 ICNS PNG 块，兼容本机 iconutil 拒绝合法 iconset 的情况。
const entries = [
  ['icp4', '16x16'],
  ['ic11', '16x16@2x'],
  ['icp5', '32x32'],
  ['ic12', '32x32@2x'],
  ['ic07', '128x128'],
  ['ic13', '128x128@2x'],
  ['ic08', '256x256'],
  ['ic14', '256x256@2x'],
  ['ic09', '512x512'],
  ['ic10', '512x512@2x'],
];
const chunks = [];
for (const [type, name] of entries) {
  const png = await fs.readFile(path.join(iconset, `icon_${name}.png`));
  const header = Buffer.alloc(8);
  header.write(type);
  header.writeUInt32BE(8 + png.length, 4);
  chunks.push(header, png);
}
const header = Buffer.alloc(8);
header.write('icns');
header.writeUInt32BE(8 + chunks.reduce((s, b) => s + b.length, 0), 4);
await fs.writeFile(path.join(contents, 'Resources/electron.icns'), Buffer.concat([header, ...chunks]));
await fs.rm(iconset, { recursive: true, force: true });
// 本机分发采用 ad-hoc 签名，验证完整性；不宣称 Apple Developer ID 公证。
run('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle]);
run('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle]);
verifyMacBundleVersion(bundle, version);
await verifyReleasePayload(root, application, version);
// 本机替换只需要完整签名的应用，不额外创建 ZIP 与磁盘映像。
if (process.argv.includes('--app-only')) {
  console.log('本机应用构建完成：' + bundle);
  process.exit(0);
}
const zip = path.join(output, `Codex-DragonGirl-${version}-macOS-arm64.zip`);
await fs.rm(zip, { force: true });
// ZIP 保留应用、权限和框架符号链接，排除构建机为文件生成的 AppleDouble 附属条目。
run('/usr/bin/ditto', ['-c', '-k', '--norsrc', '--noextattr', '--keepParent', bundle, zip]);
// 安装映像内同时放入应用、Applications 快捷入口和简明说明。
const staging = path.join(output, 'dmg-staging');
await fs.rm(staging, { recursive: true, force: true });
await fs.mkdir(staging, { recursive: true });
run('/usr/bin/ditto', [bundle, path.join(staging, appName)]);
await fs.symlink('/Applications', path.join(staging, 'Applications'));
// 将两种语言的安装说明放在磁盘映像根目录，用户打开应用前即可阅读。
await fs.writeFile(path.join(staging, 'README.txt'), [
  'GPT DragonGirl · macOS 15+ · Apple silicon · English / 简体中文',
  '',
  'Drag Codex 龙娘.app to Applications, then open it from Applications.',
  'When updating, quit DragonGirl first and replace the app. Your companion and settings are preserved.',
  'On first launch, DragonGirl looks for local Codex and Cockpit instances and builds a local usage index.',
  'No Node.js or npm is required. To switch languages, open System Settings → Appearance → Interface language and save.',
  'This build is ad hoc signed and has not been notarized by Apple. Check the SHA-256 digest on the release page.',
  'Your data is stored in ~/Library/Application Support/Codex DragonGirl/',
  '',
  '将 Codex 龙娘.app 拖到 Applications，然后从 Applications 打开。更新时请先退出龙娘，再替换应用。角色和设置会保留。',
  '首次运行会发现本机 Codex 与 Cockpit 实例，并建立本地用量索引。无需安装 Node.js 或 npm。',
  '如需切换语言，请在「系统设置 → 外观 → 界面语言」选择语言并保存设置。',
  '本包采用 ad-hoc 签名，未经过 Apple 公证。请核对发布页的 SHA-256 摘要。',
  '数据目录为 ~/Library/Application Support/Codex DragonGirl/',
  '',
  'https://github.com/InhamiRei/Codex-DragonGirl/releases',
  '',
].join('\n'));
const dmg = path.join(output, `Codex-DragonGirl-${version}-macOS-arm64.dmg`);
await fs.rm(dmg, { force: true });
run('/usr/bin/hdiutil', [
  'create',
  '-volname',
  'Codex 龙娘',
  '-srcfolder',
  staging,
  '-ov',
  '-format',
  'UDZO',
  dmg,
]);
await fs.rm(staging, { recursive: true, force: true });
const manifest = {
  version,
  platform: 'macOS',
  architecture: 'arm64',
  minimumOS: '15.0',
  signature: 'ad-hoc',
  notarized: false,
  files: [await releaseFileInfo(zip), await releaseFileInfo(dmg)],
};
await fs.writeFile(path.join(output, 'release-manifest.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
