import fs from 'node:fs/promises';
import path from 'node:path';
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pluginZip } from '../tools/plugin-zip.mjs';
import { OfficialChannel, pluginDigest, signingBytes } from '../../src/core/official-channel.js';
import { CHARACTERS } from '../../src/shared/characters.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
export const out = path.join(root, '.artifacts/plugin-dist');
const staging = path.join(out, 'public');

// 公钥进入应用，私钥只从发布环境或本机受限的开发目录读取。
async function readKey() {
  const file = process.env.DG_PLUGIN_SIGNING_KEY_FILE;
  if (file) return createPrivateKey(await fs.readFile(file));
  if (process.env.DG_PLUGIN_BASE_URL) throw Error('配置正式地址时必须指定独立的签名私钥文件');
  const devKey = path.join(out, 'local-only.pem');
  try {
    await fs.writeFile(devKey, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }),
      { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  return createPrivateKey(await fs.readFile(devKey));
}

// 签名包含用途标签，校验时直接使用原字节，避免 JSON 的键排序影响结果。
export function envelope(privateKey, kind, data) {
  const payload = JSON.stringify(data);
  return { payload, signature: sign(null, signingBytes(kind, payload), privateKey).toString('base64') };
}

// 发布文件始终为正斜线，跳过开发文件和符号链接，构建顺序不依赖平台。
async function collect(files, folder, prefix, extensions) {
  for (const name of (await fs.readdir(folder, { recursive: true })).sort()) {
    if (!extensions.test(name)) continue;
    const file = path.join(folder, name);
    if (!(await fs.lstat(file)).isFile()) throw Error('不支持的资源路径：' + name);
    files.set(prefix + name.split(path.sep).join('/'), await fs.readFile(file));
  }
}

// 三位角色使用相同的安装协议与原有的渲染标定，保留全部画风和逐帧素材。
export async function buildFiles(folder) {
  const files = new Map();
  const plugin = path.join(root, 'plugins', folder);
  await collect(files, path.join(plugin, 'package'), '', /\.(json|png|webp|wav|mp3)$/);
  const manifest = JSON.parse(files.get('manifest.json'));
  let kind = manifest.character ? 'character' : 'rules';
  const role = CHARACTERS.slice(1).find(item => item.id === folder);
  if (role) {
    kind = 'portrait';
    const prefix = 'assets/characters/' + role.id + '/';
    await collect(files, path.join(root, prefix), prefix, /\.(webp|png)$/);
    files.set(role.avatar, await fs.readFile(path.join(root, role.avatar)));
    files.set('rules.json', Buffer.from('{"rules":[]}'));
  } else if (folder === 'match3') {
    kind = 'view';
    // 只打包浏览器代码和受限页面。旧存档的磁盘访问始终由宿主提供。
    for (const dir of ['renderer', 'shared', 'assets'])
      await collect(files, path.join(plugin, dir), 'view/plugins/match3/' + dir + '/', /\.(js|css|json|webp|wav)$/);
    await collect(files, path.join(plugin, 'view'), 'view/', /\.(js|css|html)$/);
    for (const file of ['src/shared/i18n.js', 'src/shared/plugins.js'])
      files.set('view/' + file, await fs.readFile(path.join(root, file)));
    // 语言表只导出游戏使用的词条，无需将整个管理页目录放进包中。
    for (const locale of (await fs.readdir(path.join(root, 'locales'))).filter(name => name.endsWith('.json')).sort()) {
      const lang = JSON.parse(await fs.readFile(path.join(root, 'locales', locale)));
      const messages = Object.fromEntries(Object.entries(lang.messages).filter(([key]) =>
        key.startsWith('match3.') || key.startsWith('plugins.') || key.startsWith('ui.')));
      files.set('view/locales/' + locale, Buffer.from(JSON.stringify({ messages })));
    }
  } else if (await fs.stat(path.join(plugin, 'view')).then(stat => stat.isDirectory(), () => false)) {
    kind = 'view';
    await collect(files, path.join(plugin, 'view'), 'view/', /\.(js|css|html|json|png|webp|wav|mp3)$/);
  }
  return { files, kind, manifest };
}

// 每个插件版本单独签名，同名同版本内容变化需要作者明确递增版本。
export function signedPackage(key, { files, kind, manifest }, minimum = '1.10.6', maximum = '1.999.999') {
  const bytes = pluginZip([...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const { id, version, author, name, description } = manifest;
  const info = { id, version, author, name, description, kind, minimum, maximum,
    size: bytes.length, sha256: pluginDigest(bytes) };
  return { bytes, info, signed: envelope(key, 'package', info) };
}

// 应用构建机只需要经过审核的公开配置和对应镜像，不需要持有发布私钥。
export async function prepareChannel(file) {
  const { publicKey, baseURL, catalog } = JSON.parse(await fs.readFile(file, 'utf8'));
  const config = { publicKey, baseURL, catalog };
  const mirror = path.resolve(path.dirname(file), 'public');
  const { version: hostVersion } = JSON.parse(await fs.readFile(path.join(root, 'package.json')));
  const channel = new OfficialChannel(config, { hostVersion, directory: out, mirror });
  if (!channel.entries.size) throw Error('目录中没有兼容的官方插件');
  for (const entry of channel.entries.values()) {
    const pkg = await channel.download(entry, AbortSignal.timeout(30000));
    if (mirror !== staging) await fs.writeFile(path.join(staging, entry.sha256 + '.zip'), pkg.archive);
  }
  await fs.writeFile(path.join(staging, 'catalog.json'), JSON.stringify(catalog));
  await fs.writeFile(path.join(out, 'plugin-channel.json'), JSON.stringify(config, null, 2));
  return config;
}

// 输出公共目录与独立的客户端信任配置，先核对全部包再发布新目录。
export async function buildDistribution() {
  await fs.mkdir(staging, { recursive: true, mode: 0o700 });
  if (process.env.DG_PLUGIN_CHANNEL_FILE) return prepareChannel(process.env.DG_PLUGIN_CHANNEL_FILE);
  const key = await readKey();
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'pem' });
  const baseURL = process.env.DG_PLUGIN_BASE_URL || '';
  const packages = [];
  for (const folder of (await fs.readdir(path.join(root, 'plugins'), { withFileTypes: true }))
    .filter(item => item.isDirectory()).map(item => item.name).sort()) {
    const input = await buildFiles(folder);
    const pkg = signedPackage(key, input);
    packages.push(pkg);
  }
  // 发布目录中每个编号只能有一个当前版本，同版本内容不可在同一个发布通道中悄悄替换。
  const entries = packages.map(pkg => pkg.signed);
  if (new Set(packages.map(pkg => pkg.info.id)).size !== entries.length) throw Error('存在重复的官方插件编号');
  if (baseURL) {
    const previous = await fs.readFile(path.join(out, 'plugin-channel.json'), 'utf8').then(JSON.parse, error => {
      if (error.code !== 'ENOENT') throw error;
    });
    if (previous?.baseURL === baseURL) {
      if (previous.publicKey !== publicKey) throw Error('发布公钥发生变化，需要先配置新通道');
      const prior = new OfficialChannel(previous, { hostVersion: '1.10.6', directory: out });
      for (const { info } of packages) {
        const old = prior.entries.get(info.id);
        if (old && old.version === info.version && old.sha256 !== info.sha256)
          throw Error(info.id + ' 的内容有改动，请提高插件版本号');
      }
    }
  }
  const catalog = envelope(key, 'index', { revision: Date.now(), entries });
  const config = { publicKey, baseURL, catalog };
  const verifier = new OfficialChannel(config, { hostVersion: '1.10.6', directory: out, mirror: staging });
  for (const { bytes, signed, info } of packages) {
    await verifier.open(signed, bytes);
    await fs.writeFile(path.join(staging, info.sha256 + '.zip'), bytes);
    console.log(info.id, info.version, info.size, info.sha256);
  }
  await fs.writeFile(path.join(staging, 'catalog.json.tmp'), JSON.stringify(catalog));
  await fs.rename(path.join(staging, 'catalog.json.tmp'), path.join(staging, 'catalog.json'));
  // 只清理本机临时构建目录，线上仍需保留旧目录引用的历史包。
  if (!baseURL) {
    const current = new Set(packages.map(pkg => pkg.info.sha256 + '.zip'));
    for (const name of await fs.readdir(staging)) {
      if (/^[0-9a-f]{64}\.zip$/.test(name) && !current.has(name)) await fs.unlink(path.join(staging, name));
    }
  }
  await fs.writeFile(path.join(out, 'plugin-channel.json'), JSON.stringify(config, null, 2));
  return config;
}

// 只有作为命令运行时才生成目录，单测导入不会写入用户工作区。
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildDistribution();
