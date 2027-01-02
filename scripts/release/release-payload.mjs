import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AUDIO_FILES } from '../../src/shared/audio-library.js';
import { CHARACTERS } from '../../src/shared/characters.js';
import { ART_STYLES, artPreviewSheet, artStyleSlot, companionArtFile, dragonArtFile, whiteEyelidBase } from '../../src/shared/art-styles.js';
import { DRAGON_COSPLAYS, DRAGON_CROWN_MASK, DRAGON_FOREGROUND, DRAGON_GEAR, DRAGON_HAIRSTYLES, DRAGON_OUTFITS, DRAGON_PRAYER_EYES } from '../../src/shared/dragon-gear.js';
import { KANNA_OUTFITS, KANNA_OUTFIT_REGION } from '../../src/shared/kanna-outfits.js';
import { MARO_OUTFITS, MARO_OUTFIT_OFFSETS, maroOutfitLayer } from '../../src/shared/maro-outfits.js';
import { fileDigest } from '../../src/core/file-digest.js';

// 发布包只收录运行模块、内置角色、原声和出处。README 海报与开发验收文件留在仓库。
const runtimeFolders = [
  ['locales', /^[A-Za-z0-9-]+\.json$/],
  ['src', /\.(?:js|cjs|html|css)$/],
  ['docs/plugins', /\.md$/],
  ['docs/guide', /\.md$/],
  ['docs/actions', /^(?:guide(?:\.en)?\.md|preview-(?:zh-CN|en-US)\.png)$/],
  ['examples/plugins/eye-break', /\.json$/],
  ['examples/plugins/focus', /\.json$/],
  ['examples/plugins/character', /\.(?:json|webp)$/],
  ['examples/plugins/character-full', /\.(?:json|png)$/],
  ['assets/characters', /\.(?:png|webp)$/],
];
// 阅读字体已按书名和技能菜单裁剪。固定列出文件名，随三端应用一并附带授权。
const readingFiles = ['ma-shan-zheng.ttf','caveat.ttf','caveat-OFL.txt','mashanzheng-OFL.txt']
  .map(name => path.join('assets/characters/reading',name));
const audioFiles = [...AUDIO_FILES.map((file) => file.localFile), 'original-audio-sources.json'];
// 中英文说明一同打包，离线也能通过页首链接切换。
const readmeFiles = ['README.md', 'README_CN.md'];

// 各平台使用同一种发布清单，摘要和大小从同一次流式读取获得。
export async function releaseFileInfo(file) {
  return { name: path.basename(file), ...await fileDigest(file) };
}

// 解包前先核对成品完整性，不把整个磁盘映像或安装器留在内存中。
export async function verifyReleaseFile(directory, expected) {
  const file = path.join(directory, expected.name);
  const actual = await fileDigest(file);
  if (actual.bytes !== expected.bytes || actual.sha256 !== expected.sha256)
    throw new Error('安装包长度或 SHA-256 不符：' + expected.name);
  return file;
}

// 版本以 package.json 为准；锁文件不同步时禁止构建新包。
export async function readReleaseVersion(root) {
  const [metadata, lock] = await Promise.all(['package.json', 'package-lock.json'].map(async (name) =>
    JSON.parse(await fs.readFile(path.join(root, name), 'utf8'))));
  const { version } = metadata;
  if (!version || lock.version !== version || lock.packages?.['']?.version !== version)
    throw new Error('应用版本与锁文件不一致，请用 npm version <版本号> --no-git-tag-version 同步。');
  return version;
}

// macOS 的系统显示版本和应用构建共用同一版本，成品不符时直接报错。
export function verifyMacBundleVersion(bundle, version) {
  const plist = path.join(bundle, 'Contents/Info.plist');
  for (const key of ['CFBundleShortVersionString', 'CFBundleVersion']) {
    const result = spawnSync('/usr/libexec/PlistBuddy', ['-c', 'Print :' + key, plist], { encoding: 'utf8' });
    if (result.status !== 0 || result.stdout.trim() !== version)
      throw new Error('macOS 安装包版本不一致：' + key + ' 应为 ' + version);
  }
}

// 同一遍历既能筛选源码，也能在验收时发现多打进包的隐藏文件或开发素材。
async function listFiles(root, directory, pattern) {
  const files = [];
  for (const entry of await fs.readdir(path.join(root, directory), { withFileTypes: true })) {
    if (pattern && entry.name.startsWith('.')) continue;
    const name = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(root, name, pattern));
    else if (!pattern || (entry.isFile() && pattern.test(entry.name))) files.push(name);
  }
  return files;
}

// 每种非默认穿搭都有一张与实际立绘对应的画风预览图集。
export function* artPreviewSheets() {
  for (const hair of DRAGON_HAIRSTYLES) {
    for (const outfit of DRAGON_OUTFITS) {
      const file = artPreviewSheet('dragon', hair, outfit);
      if (file) yield file;
    }
  }
  for (const [id, outfits] of [['maro', MARO_OUTFITS], ['kanna', KANNA_OUTFITS]]) {
    for (const outfit of outfits) {
      const file = artPreviewSheet(id, null, outfit);
      if (file) yield file;
    }
  }
}

// 从衣柜清单推导所有换装和表情文件，新增衣服忘记补某种画风时在打包前报错。
export function* styledArtwork() {
  const actors = { maro: MARO_OUTFITS, kokkoro: [{ id: 'original' }], kanna: KANNA_OUTFITS };
  for (const id of Object.keys(actors)) {
    for (const { icon } of artStyleSlot(id).choices) yield icon;
  }
  for (const style of ART_STYLES) {
    if (style === 'original') continue;
    for (const { id, overlay } of DRAGON_OUTFITS) if (overlay) yield dragonArtFile(style, id);
    for (const part of ['temples', 'crown', 'lining']) yield dragonArtFile(style, part);
    for (const [id, outfits] of Object.entries(actors)) {
      for (const outfit of outfits) {
        yield companionArtFile(id, style, outfit.id);
        if (id === 'maro') yield companionArtFile(id, style, 'groom-' + outfit.id);
      }
      for (const frame of ['half', 'closed', 'happy', 'sad']) yield companionArtFile(id, style, frame);
    }
  }
}

// 龙娘的眼睑按前发共用，动作只需要双手和道具，不再收录旧的整幅表情图。
export function* dragonStyleLayers() {
  for (const style of ART_STYLES) {
    const folder = 'assets/characters/white-art/' + style + '/';
    const bases = new Set();
    for (const { id } of DRAGON_HAIRSTYLES) {
      if (style !== 'original') yield folder + id + '.webp';
      bases.add(whiteEyelidBase(style, id));
    }
    for (const base of bases) {
      yield folder + base + '-blink.webp';
      yield folder + base + '-clean.webp';
    }
    if (style === 'original') continue;
    if (['pencil', 'papercut', 'wool'].includes(style)) yield folder + 'straight-bangs-forelock.webp';
    for (const part of ['prayer-hands', 'plate', 'bottle']) yield folder + part + '.webp';
  }
}

// 构建和验收共用收录规则。独立桌面版不打包其他系统的原生组件。
export async function releaseFiles(root, nativeExtension) {
  // 汇总六个安装包时无需加载 ZIP 依赖。
  const { portraitOwner } = await import('../../src/core/official-channel.js');
  // 源码目录仍核对全部角色，正式分发在完成校验后移除可选素材。
  const files = (await Promise.all(runtimeFolders.map(([folder, pattern]) => listFiles(root, folder, pattern)))).flat();
  // 安装包必须包含完整立绘、角色头像、分层发型素材以及配置页使用的部件缩略图。
  const gearArtwork = new Set([
    ...CHARACTERS.flatMap(({ image, avatar }) => [image, avatar]),
    ...styledArtwork(),
    ...artPreviewSheets(),
    ...dragonStyleLayers(),
    DRAGON_FOREGROUND,
    DRAGON_PRAYER_EYES,
    DRAGON_CROWN_MASK,
    ...DRAGON_HAIRSTYLES.flatMap(({ image, artwork, temple, bodice }) => [image, artwork, temple, bodice]),
    ...DRAGON_OUTFITS.flatMap(({ overlay, shortHem }) => overlay ? [overlay, shortHem] : []),
    ...DRAGON_COSPLAYS.flatMap(({ artwork, parts }) => artwork ? [artwork, ...Object.values(parts)] : []),
    // 专属袖口、手套与道具按动作绘制。缺少任何一个画笔模块也视为角色素材不完整。
    'src/shared/femme-actions.js', 'src/renderer/dragon-cosplay.js', 'src/renderer/dashboard/action-drafts.js',
    ...['arms','choreography','drawing','gestures','glass','helpers','paint','paper','portrait','pose','service','stage','timeline']
      .map(name => 'src/renderer/femme/' + name + '.js'),
    ...DRAGON_GEAR.flatMap(({ icon, choices }) => [icon, ...choices.map((choice) => choice.icon)].filter(Boolean)),
    KANNA_OUTFIT_REGION.mask,
    ...KANNA_OUTFITS.map(({ icon }) => icon),
    ...KANNA_OUTFITS.flatMap(({ image }) => image ? [image] : []),
    // 麻吕的服饰逐帧覆盖捋发与任务表情，随应用打包全部必要素材。
    ...MARO_OUTFITS.map(({ icon }) => icon),
    ...MARO_OUTFITS.filter(({ layerDirectory }) => layerDirectory).flatMap((outfit) =>
      Object.keys(MARO_OUTFIT_OFFSETS).map((pose) => maroOutfitLayer(outfit, pose))),
  ]);
  // 复用实际目录清单，避免重复访问数百个文件，也能在大小写不敏感的系统发现拼写错误。
  const included = new Set(files);
  const missing = [...gearArtwork].filter(file => !included.has(path.normalize(file)));
  if (missing.length) throw new Error('发布包缺少角色素材：' + missing.join(', '));
  return [
    ...files.filter(file => !portraitOwner(file.split(path.sep).join('/'))),
    // 工具分类仅需 Acorn 的 ESM 入口。离线读 ZIP 另需 yauzl、pend 和各自许可证。
    ...['package.json', 'LICENSE', 'dist/acorn.mjs'].map(file => path.join('node_modules', 'acorn', file)),
    ...['yauzl','pend'].flatMap(pkg => ['package.json','index.js','LICENSE',
      ...(pkg === 'yauzl' ? ['crc32.js','fd-slicer.js'] : [])].map(file => path.join('node_modules',pkg,file))),
    ...readingFiles,
    ...audioFiles.map((name) => path.join('assets/audio', name)),
    ...(nativeExtension === null ? [] : ['dragongirl-native', 'dragongirl-startup']
      .map((name) => path.join('native/bin', name + nativeExtension))),
    // 只有 Windows 的角色需要拦截鼠标激活消息。
    ...(nativeExtension === '.exe' ? [path.join('native/bin', 'dragongirl-mouse.node')] : []),
  ];
}

// 随包首页保留图文卡片的文字、离线指南和署名，避免引用未打包的截图或自动请求外站图片。
export async function releaseReadme(root, name) {
  const text = await fs.readFile(path.join(root, name), 'utf8');
  return text
    .replace(/^!\[[^\r\n]*\]\(assets\/readme\/[^)\r\n]+\)\r?\n/gm, '')
    .replace(/<br><br>\s*<a href="assets\/readme\/[^"]+"><img [^>]+><\/a>/g, '')
    .replace(/<img src="https:\/\/avatars\.githubusercontent\.com\/[^"]+"[^>]*alt="(@[^"]+)"[^>]*>/g, '$1')
    .replace(/\[!\[([^\]]+)\]\(https:\/\/api\.star-history\.com\/[^)]+\)\]\(([^)]+)\)/g, '[$1]($2)');
}

// 三端从同一投稿生成轻量卡片和可选 ZIP。只打包指定角色，不把第三方内容写入签名目录。
export async function optionalCharacterFiles(root) {
  // 汇总安装包的作业没有 node_modules，只有真正生成或核对角色文件时才加载 ZIP 依赖。
  const { characterArchive } = await import('../tools/export-character-plugins.mjs');
  const { pluginDigest } = await import('../../src/core/official-channel.js');
  const { manifest, bytes } = await characterArchive('miku');
  const { id, name, version, author, description } = manifest;
  const thumbnail = await fs.readFile(path.join(root, 'plugins/miku/thumbnail.webp'));
  const card = { id, name, version, author, description, thumbnail: thumbnail.toString('base64'),
    size: bytes.length, sha256: pluginDigest(bytes) };
  return new Map([
    [path.join('assets', 'optional', 'miku.json'), Buffer.from(JSON.stringify(card))],
    [path.join('assets', 'optional', 'miku.zip'), bytes],
  ]);
}

// 用文件清单构建应用目录，避免整个目录复制把本机临时文件带进安装包。
export async function copyReleasePayload(root, application, nativeExtension = '') {
  // 生产包固定正式的公钥和下载源，打包机不接触签名密钥。
  const { prepareReleaseChannel } = await import('./plugin-dist.mjs');
  const config = await prepareReleaseChannel();
  // 发行壳自带的 Electron 示例网页只供开发启动器使用，正式产品有自己的 app/package.json。
  await fs.rm(path.join(path.dirname(application), 'default_app.asar'), { force: true });
  for (const file of await releaseFiles(root, nativeExtension)) {
    const target = path.join(application, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(root, file), target);
  }
  await fs.mkdir(path.join(application, 'assets/optional'), { recursive: true });
  for (const [file, bytes] of await optionalCharacterFiles(root))
    await fs.writeFile(path.join(application, file), bytes);
  const { scripts, devDependencies, ...metadata } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  await fs.writeFile(path.join(application, 'plugin-channel.json'), JSON.stringify(config, null, 2));
  await fs.writeFile(path.join(application, 'package.json'), JSON.stringify(metadata, null, 2));
  for (const name of readmeFiles)
    await fs.writeFile(path.join(application, name), await releaseReadme(root, name));
}

// Git 在 Windows 可能以 CRLF 检出源文件。仅规范化外层 JSON，内层签名原文及公钥仍逐字节比对。
export function verifyChannelConfig(packaged, source) {
  const expected = Buffer.from(JSON.stringify(JSON.parse(source), null, 2));
  if (!packaged.equals(expected)) throw Error('插件信任配置与本次构建不一致');
}

// 核对实际应用目录中的所有文件、源码内容和发布信息，旧产物不能通过验收。
export async function verifyReleasePayload(root, application, version, nativeExtension = '') {
  if (version !== await readReleaseVersion(root)) throw new Error('安装包版本与当前源码版本不符');
  if ((await fs.readdir(path.dirname(application))).includes('default_app.asar'))
    throw new Error('发行包仍包含 Electron 的示例应用');
  const files = await releaseFiles(root, nativeExtension);
  const optional = await optionalCharacterFiles(root);
  const expected = new Set([...files, ...optional.keys(), 'package.json', 'plugin-channel.json', ...readmeFiles]);
  const channel = await fs.readFile(path.join(application, 'plugin-channel.json'));
  verifyChannelConfig(channel, await fs.readFile(path.join(root, 'scripts/release/official-channel.json')));
  const actual = new Set(await listFiles(application, ''));
  const missing = [...expected].filter((file) => !actual.has(file));
  const extra = [...actual].filter((file) => !expected.has(file));
  if (missing.length || extra.length)
    throw new Error(`安装包文件清单不一致。缺失 ${missing.join(', ') || '无'}，额外 ${extra.join(', ') || '无'}`);
  // 重新从投稿原件构建，防止测试时误用旧 ZIP、错误缩略图或失配摘要。
  for (const [file, bytes] of optional)
    if (!bytes.equals(await fs.readFile(path.join(application, file)))) throw Error('随附角色包不一致：' + file);
  for (const file of files) {
    const [source, packaged] = await Promise.all([
      fs.readFile(path.join(root, file)), fs.readFile(path.join(application, file)),
    ]);
    if (!source.equals(packaged)) throw new Error(`安装包文件内容过期：${file}`);
  }
  for (const name of readmeFiles)
    if (await fs.readFile(path.join(application, name), 'utf8') !== await releaseReadme(root, name))
      throw new Error('安装包说明已过期：' + name);
  const metadata = JSON.parse(await fs.readFile(path.join(application, 'package.json'), 'utf8'));
  if (metadata.version !== version || metadata.author !== 'Hey、小怪兽' || metadata.scripts || metadata.devDependencies)
    throw new Error('安装包版本、作者或运行时配置不符');
}
