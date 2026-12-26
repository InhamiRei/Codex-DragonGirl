import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readReleaseVersion, verifyReleaseFile } from './release-payload.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [artifacts, destination] = process.argv.slice(2);
if (!artifacts || !destination) throw new Error('请传入 Actions 产物目录和新的发布包目录。');
const version = await readReleaseVersion(root);
const platforms = [
  { platform: 'Windows', arch: 'x64', formats: ['-Setup.exe', '.zip'] },
  { platform: 'Linux', arch: 'x64', formats: ['.deb', '.AppImage'] },
  { platform: 'macOS', arch: 'arm64', formats: ['.dmg', '.zip'] },
];

// 三端清单必须与同一份源码版本对应，每个预期的安装包都要通过大小和摘要校验。
const verified = await Promise.all(platforms.map(async ({ platform, arch, formats }) => {
  const label = `${platform}-${arch}`;
  const directory = path.join(artifacts, label);
  const manifestName = platform === 'macOS' ? 'release-manifest.json' : `release-manifest-${label}.json`;
  const manifest = JSON.parse(await fs.readFile(path.join(directory, manifestName), 'utf8'));
  const names = formats.map((format) => `Codex-DragonGirl-${version}-${label}${format}`);
  if (manifest.version !== version || manifest.platform !== platform || manifest.architecture !== arch
    || !Array.isArray(manifest.files) || manifest.files.length !== names.length)
    throw new Error(`发布清单与当前源码版本或平台不符：${label}`);
  return Promise.all(names.map((name) => {
    const file = manifest.files.find((entry) => entry?.name === name);
    if (!file) throw new Error(`发布清单缺少安装包：${name}`);
    return verifyReleaseFile(directory, file);
  }));
}));

// 全部通过之后才创建发布目录，只复制用户需要下载的六个安装包。
await fs.mkdir(destination);
await Promise.all(verified.flat().map((file) => fs.copyFile(file, path.join(destination, path.basename(file)))));
console.log(`v${version} 的六个安装包已通过校验：${destination}`);
