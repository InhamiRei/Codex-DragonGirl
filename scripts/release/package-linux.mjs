import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import builder from 'electron-builder';
import { LINUX_APP_ICON } from '../../src/core/platform.js';
import { verifyAudioLibrary } from '../../src/core/audio-library-store.js';
import { copyReleasePayload, readReleaseVersion, releaseFileInfo, verifyReleasePayload } from './release-payload.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
if (process.platform !== 'linux' || process.arch !== 'x64')
  throw new Error('Linux x64 安装包需在 Linux x64 或 GitHub Actions 中构建。');
const version = await readReleaseVersion(root);
const name = `Codex-DragonGirl-${version}-Linux-x64`;
const output = path.join(root, 'output');
const bundle = path.join(output, name);
const application = path.join(bundle, 'resources/app');
const executableName = 'dragongirl';

// 和其他系统一样收录校验过的内置原声，并从锁定版本复制 Electron 运行时。
if (!(await verifyAudioLibrary(path.join(root, 'assets/audio'))).complete)
  throw new Error('内置原声音效缺失或损坏，Linux 安装包未生成。');
const { default: electron } = await import('electron');
await fs.mkdir(output, { recursive: true });
await fs.rm(bundle, { recursive: true, force: true });
await fs.cp(path.dirname(electron), bundle, { recursive: true });
await fs.rename(path.join(bundle, path.basename(electron)), path.join(bundle, executableName));
await copyReleasePayload(root, application, null);
await verifyReleasePayload(root, application, version, null);

// 从同一份经过核对的应用目录生成两种安装格式，AppImage 使用静态运行时避开旧 FUSE 2 依赖。
await builder.build({
  projectDir: root,
  prepackaged: bundle,
  publish: 'never',
  targets: builder.Platform.LINUX.createTarget(['deb', 'AppImage'], builder.Arch.x64),
  config: {
    appId: 'com.inhamirei.dragongirl',
    productName: 'Codex DragonGirl',
    directories: { output },
    publish: null,
    toolsets: { appimage: '1.0.3' },
    linux: {
      executableName,
      artifactName: name + '.${ext}',
      category: 'Utility',
      // 保留 dragongirl.desktop 文件名，让旧版固定在启动栏的图标随升级更新。
      syncDesktopName: true,
      icon: path.join(root, LINUX_APP_ICON),
    },
    deb: { maintainer: 'Codex DragonGirl <InhamiRei@users.noreply.github.com>' },
  },
});

// 发布清单使用成品的实际字节与摘要，供 CI 及发版时逐项核对。
const files = await Promise.all(['deb', 'AppImage'].map((extension) =>
  releaseFileInfo(path.join(output, name + '.' + extension))));
const manifest = { version, platform: 'Linux', architecture: 'x64', executable: executableName, files };
await fs.writeFile(path.join(output, 'release-manifest-Linux-x64.json'), JSON.stringify(manifest, null, 2));
console.log(JSON.stringify(manifest, null, 2));
