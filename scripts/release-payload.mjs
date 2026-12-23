import fs from 'node:fs/promises';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { AUDIO_FILES } from '../src/shared/audio-library.js';
import { CHARACTERS } from '../src/shared/characters.js';
import { ART_STYLES, artPreviewSheet, artStyleSlot, companionArtFile, dragonArtFile, whiteEyelidBase } from '../src/shared/art-styles.js';
import { DRAGON_CROWN_MASK, DRAGON_FOREGROUND, DRAGON_GEAR, DRAGON_HAIRSTYLES, DRAGON_OUTFITS, DRAGON_PRAYER_EYES } from '../src/shared/dragon-gear.js';
import { KANNA_OUTFITS, KANNA_OUTFIT_REGION } from '../src/shared/kanna-outfits.js';
import { MARO_OUTFITS, MARO_OUTFIT_OFFSETS, maroOutfitLayer } from '../src/shared/maro-outfits.js';
import { fileDigest } from '../src/core/file-digest.js';
import { PIECES } from '../src/shared/match3.js';
import { MATCH3_AUDIO_FILES, MATCH3_AUDIO_SOURCES } from '../src/shared/match3-audio.js';

// 发布包只收录运行模块、内置角色、原声和出处。README 海报与开发验收文件留在仓库。
const runtimeFolders = [
  ['locales', /^[A-Za-z0-9-]+\.json$/],
  ['src', /\.(?:js|cjs|html|css)$/],
  ['docs/plugins', /\.md$/],
  ['examples/plugins/eye-break', /\.json$/],
  ['assets/characters', /\.(?:png|webp)$/],
];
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
async function releaseFiles(root, nativeExtension) {
  // 汇总任务只读版本和摘要，不安装依赖。仅在打包或核对应用内容时加载插件解析器及其 ZIP 库。
  const { OFFICIAL_PLUGINS, readPluginFolder } = await import('../src/core/plugin-package.js');
  // 只收录官方插件目录，第三方插件始终保存在用户目录。
  const pluginFolders = Object.values(OFFICIAL_PLUGINS).map(folder => ['assets/plugins/' + folder, /\.(?:json|png|webp|wav|mp3)$/]);
  const files = (await Promise.all([...runtimeFolders, ...pluginFolders].map(([folder, pattern]) => listFiles(root, folder, pattern)))).flat();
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
  // 逐一核对随包注册的官方清单与封面，并检查宿主代码和棋盘所需的每张素材。
  for (const [id, folder] of Object.entries(OFFICIAL_PLUGINS)) {
    const pkg = await readPluginFolder(path.join(root, 'assets/plugins', folder), id);
    if (!pkg.manifest.icon) throw new Error('官方插件缺少封面：' + id);
  }
  const match3Files = [
    'src/main/match3-store.js', 'src/shared/match3.js', 'src/shared/match3-audio.js',
    'src/renderer/match3.js', 'src/renderer/match3-effects.js', 'src/renderer/match3-power-fx.js', 'src/renderer/match3.css',
    ...[...PIECES, 'dragon-dash', 'dragon-dash-vertical', 'dragon-girl', 'sun-seal', 'dragon-dance', 'dragon-dance-still']
      .map((piece) => 'assets/characters/match3/' + piece + '.webp'),
  ];
  const missingMatch3 = match3Files.filter((file) => !included.has(path.normalize(file)));
  if (missingMatch3.length) throw new Error('发布包缺少消消乐文件：' + missingMatch3.join(', '));
  return [
    ...files,
    // 运行期离线读取 ZIP 需要解析库、其依赖和各自许可证，避免依赖源码目录。
    ...['yauzl','pend'].flatMap(pkg => ['package.json','index.js','LICENSE',
      ...(pkg === 'yauzl' ? ['crc32.js','fd-slicer.js'] : [])].map(file => path.join('node_modules',pkg,file))),
    ...audioFiles.map((name) => path.join('assets/audio', name)),
    // 游戏内置原声逐个列出，工作目录中的试听文件不进入发布包。
    ...[...Object.values(MATCH3_AUDIO_FILES), MATCH3_AUDIO_SOURCES].map(file => path.normalize(file)),
    ...(nativeExtension === null ? [] : ['dragongirl-native', 'dragongirl-startup']
      .map((name) => path.join('native/bin', name + nativeExtension))),
    // 只有 Windows 的角色需要拦截鼠标激活消息。
    ...(nativeExtension === '.exe' ? [path.join('native/bin', 'dragongirl-mouse.node')] : []),
  ];
}

// 保留离线说明和音效出处链接，移除只用于仓库首页的海报引用。
async function releaseReadme(root, name) {
  const text = await fs.readFile(path.join(root, name), 'utf8');
  // 两张画风和动作对比图仅在仓库中保存，随包说明提供对应版本的在线链接。
  const version = await readReleaseVersion(root);
  return text.replace(/^!\[[^\r\n]*\]\(assets\/readme\/[^)\r\n]+\)\r?\n/m, '')
    .replace(/!?\[([^\]\r\n]+)\]\((assets\/readme\/white-[\w-]+\.webp)\)/g,
      `[$1](https://github.com/InhamiRei/Codex-DragonGirl/blob/v${version}/$2)`);
}

// 用文件清单构建应用目录，避免整个目录复制把本机临时文件带进安装包。
export async function copyReleasePayload(root, application, nativeExtension = '') {
  // 发行壳自带的 Electron 示例网页只供开发启动器使用，正式产品有自己的 app/package.json。
  await fs.rm(path.join(path.dirname(application), 'default_app.asar'), { force: true });
  for (const file of await releaseFiles(root, nativeExtension)) {
    const target = path.join(application, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(root, file), target);
  }
  const { scripts, devDependencies, ...metadata } = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  await fs.writeFile(path.join(application, 'package.json'), JSON.stringify(metadata, null, 2));
  for (const name of readmeFiles)
    await fs.writeFile(path.join(application, name), await releaseReadme(root, name));
}

// 核对实际应用目录中的所有文件、源码内容和发布信息，旧产物不能通过验收。
export async function verifyReleasePayload(root, application, version, nativeExtension = '') {
  if (version !== await readReleaseVersion(root)) throw new Error('安装包版本与当前源码版本不符');
  if ((await fs.readdir(path.dirname(application))).includes('default_app.asar'))
    throw new Error('发行包仍包含 Electron 的示例应用');
  const files = await releaseFiles(root, nativeExtension);
  const expected = new Set([...files, 'package.json', ...readmeFiles]);
  const actual = new Set(await listFiles(application, ''));
  const missing = [...expected].filter((file) => !actual.has(file));
  const extra = [...actual].filter((file) => !expected.has(file));
  if (missing.length || extra.length)
    throw new Error(`安装包文件清单不一致。缺失 ${missing.join(', ') || '无'}，额外 ${extra.join(', ') || '无'}`);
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
