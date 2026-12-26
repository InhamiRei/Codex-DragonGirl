import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, createPublicKey, verify, randomUUID } from 'node:crypto';
import { archiveFiles, parsePlugin, validateMedia } from './plugin-package.js';
import { compareVersions, STABLE_VERSION } from '../shared/releases.js';
import { CHARACTERS } from '../shared/characters.js';
import { isPackId } from '../shared/character-packs.js';
import { t } from '../shared/i18n.js';

const MAX_INDEX = 1024 * 1024;
const MAX_PACK = 64 * MAX_INDEX;
const roles = CHARACTERS.slice(1);

// 所有下载和启动复核都使用同一个不可变内容摘要。
export function pluginDigest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// 区分目录签名和包签名，避免两类文档互换。
export function signingBytes(kind, payload) {
  return Buffer.from('DragonGirl/plugins/1/' + kind + '\n' + payload, 'utf8');
}

// 只信任随应用提供的公钥。先验签，再解析版本、身份、兼容范围等信息。
function unpackSigned(key, kind, envelope) {
  const { payload, signature } = envelope ?? {};
  if (typeof payload !== 'string' || typeof signature !== 'string' || payload.length > MAX_INDEX ||
      !verify(null, signingBytes(kind, payload), key, Buffer.from(signature, 'base64')))
    throw Error(t('plugins.badSignature'));
  return JSON.parse(payload);
}

// 读文件前拒绝链接、非普通文件以及超过上限的内容。
async function readBounded(file, maximum) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size <= 0 || stat.size > maximum) throw Error(t('plugins.badPackage'));
  const bytes = await fs.readFile(file);
  if (bytes.length !== stat.size) throw Error(t('plugins.badPackage'));
  return bytes;
}

// 官方兼容角色保持旧的短编号和路径，仅开放当前角色自己的图片。
export function portraitOwner(file) {
  return roles.find(role => role.avatar === file || file.startsWith('assets/characters/' + role.id + '/'))?.id;
}

// 目录卡片仅含元数据，尚未安装时不取角色立绘或游戏资源。
export function listing(entry) {
  const { id, name, version, description, author } = entry;
  return { official: true, manifest: { id, name, version, description, author }, spec: { rules: [] },
    assets: [], defaults: {}, entry };
}

// 目录可独立升级。主程序只固定发布方公钥和 HTTPS 地址，离线时继续使用上次验证过的目录。
export class OfficialChannel {
  // 本机镜像供开发和跨平台安装验收使用，同样必须通过正式的验证流程。
  constructor({ publicKey, baseURL, catalog }, { hostVersion, directory, mirror, fetcher = fetch }) {
    this.key = createPublicKey(publicKey);
    if (this.key.asymmetricKeyType !== 'ed25519') throw Error(t('plugins.badSignature'));
    this.hostVersion = hostVersion;
    this.cache = path.join(directory, 'official-index.json');
    this.mirror = mirror;
    this.fetcher = fetcher;
    this.entries = new Map();
    if (baseURL) {
      const source = new URL(baseURL);
      if (source.protocol !== 'https:' || source.username || source.password || source.search || source.hash ||
          !source.pathname.endsWith('/')) throw Error(t('plugins.badPackage'));
      this.source = source;
    }
    this.apply(catalog);
  }

  // 包描述签名绑定编号、版本、类型、长度和内容，不接受插件自行填写的下载地址。
  descriptor(envelope) {
    const entry = unpackSigned(this.key, 'package', envelope);
    if (!isPackId(entry.id) || !entry.id.startsWith('official.') ||
        ![entry.version, entry.minimum, entry.maximum].every(v => typeof v === 'string' && STABLE_VERSION.test(v)) ||
        !['rules', 'portrait', 'character', 'view'].includes(entry.kind) ||
        !Number.isSafeInteger(entry.size) || entry.size <= 0 || entry.size > MAX_PACK ||
        !/^[0-9a-f]{64}$/.test(entry.sha256)) throw Error(t('plugins.badPackage'));
    return { ...entry, envelope };
  }

  // 仅选择当前主程序能使用的最新版本，旧目录不能替换已接受的新目录。
  apply(envelope) {
    const index = unpackSigned(this.key, 'index', envelope);
    if (!Number.isSafeInteger(index.revision) || index.revision < 1 || !Array.isArray(index.entries) ||
        index.entries.length > 256) throw Error(t('plugins.badPackage'));
    if (this.revision && index.revision <= this.revision) return false;
    const selected = new Map();
    for (const signed of index.entries) {
      const entry = this.descriptor(signed);
      if (!this.compatible(entry)) continue;
      const prior = selected.get(entry.id);
      if (!prior || compareVersions(entry.version, prior.version) > 0) selected.set(entry.id, entry);
    }
    this.entries = selected;
    this.revision = index.revision;
    return true;
  }

  // 能力边界由宿主版本区间决定，未知版本不会回落为可用。
  compatible(entry) {
    return STABLE_VERSION.test(this.hostVersion) && compareVersions(this.hostVersion, entry.minimum) >= 0 &&
      compareVersions(this.hostVersion, entry.maximum) <= 0;
  }

  // 缓存损坏时使用随包目录，绝不信任用户目录里的裸 JSON。
  async restore() {
    try {
      this.apply(JSON.parse(await readBounded(this.cache, MAX_INDEX)));
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('忽略无效的官方插件目录缓存：', error.message);
    }
  }

  // 下载目的地只能来自内置来源和合法摘要，限制实际字节数并支持中止。
  async bytes(file, maximum, signal, progress) {
    if (this.mirror) return readBounded(path.join(this.mirror, file), maximum);
    if (!this.source) throw Error(t('plugins.offline'));
    const response = await this.fetcher(new URL(file, this.source), {
      signal: AbortSignal.any([signal, AbortSignal.timeout(90000)]), redirect: 'error', cache: 'no-store',
    });
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maximum)
      throw Error(t('plugins.offline'));
    let length = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      length += chunk.byteLength;
      if (length > maximum) throw Error(t('plugins.badPackage'));
      chunks.push(chunk);
      progress?.(Math.floor(length * 100 / maximum));
    }
    return Buffer.concat(chunks);
  }

  // 成功验证之后才替换磁盘缓存。网络错误不影响已安装版本。
  async refresh(signal) {
    const bytes = await this.bytes('catalog.json', MAX_INDEX, signal);
    if (!this.apply(JSON.parse(bytes))) return false;
    const temp = this.cache + '.' + randomUUID();
    await fs.mkdir(path.dirname(this.cache), { recursive: true });
    await fs.writeFile(temp, bytes, { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, this.cache);
    return true;
  }

  // 每次安装从固定的摘要路径读取，验签后仍校验实际内容。
  async download(entry, signal, progress) {
    const bytes = await this.bytes(entry.sha256 + '.zip', entry.size, signal, progress);
    signal.throwIfAborted();
    return this.open(entry.envelope, bytes);
  }

  // 本机已安装包只有压缩文件和签名凭据，重新启动不会执行解压后被替换的脚本。
  async installed(directory) {
    if (!(await fs.lstat(directory)).isDirectory()) throw Error(t('plugins.badPackage'));
    const envelope = JSON.parse(await readBounded(path.join(directory, 'signature.json'), MAX_INDEX));
    const entry = this.descriptor(envelope);
    return this.open(envelope, await readBounded(path.join(directory, 'package.zip'), entry.size));
  }

  // 按签名绑定的类型分发资源，程序代码不会经过普通角色和社区包的媒体通道。
  async open(envelope, bytes) {
    const entry = this.descriptor(envelope);
    if (!this.compatible(entry) || bytes.length !== entry.size || pluginDigest(bytes) !== entry.sha256)
      throw Error(t('plugins.badPackage'));
    const files = await archiveFiles(bytes, true);
    const appFiles = new Map(), artwork = new Map();
    for (const [name, body] of files) {
      if (entry.kind === 'view' && name.startsWith('view/')) {
        if (!/\.(?:js|css|html|json|png|webp|wav|mp3)$/.test(name)) throw Error(t('plugins.badPackage'));
        appFiles.set(name.slice(5), body);
        files.delete(name);
      }
      if (entry.kind === 'portrait' && name.startsWith('assets/characters/')) {
        if ('official.' + portraitOwner(name) !== entry.id || !/\.(?:png|webp)$/.test(name)) throw Error(t('plugins.badPackage'));
        validateMedia(name, body);
        artwork.set(name, body);
        files.delete(name);
      }
    }
    const pkg = parsePlugin(files, entry.id, false, true);
    if (pkg.manifest.version !== entry.version || !!pkg.manifest.character !== (entry.kind === 'character'))
      throw Error(t('plugins.badPackage'));
    if (entry.kind === 'portrait') {
      const role = roles.find(item => 'official.' + item.id === entry.id);
      if (!role || !artwork.has(role.image) || !artwork.has(role.avatar)) throw Error(t('plugins.badPackage'));
      pkg.role = { ...role, ...validateMedia(role.image, artwork.get(role.image)) };
      pkg.artwork = artwork;
    }
    if (entry.kind === 'view') {
      if (!appFiles.has('index.html') || !appFiles.has('main.js')) throw Error(t('plugins.badPackage'));
      pkg.view = appFiles;
    }
    return { ...pkg, entry, archive: bytes };
  }
}
