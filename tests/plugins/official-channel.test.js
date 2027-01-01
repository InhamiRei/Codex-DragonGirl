import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { buildFiles, envelope, signedPackage } from '../../scripts/release/plugin-dist.mjs';
import { fileURLToPath } from 'node:url';
import { releaseFiles, verifyChannelConfig } from '../../scripts/release/release-payload.mjs';
import { OfficialChannel, pluginDigest } from '../../src/core/official-channel.js';
import { PluginManager } from '../../src/main/plugins.js';
import { languageFor } from '../../src/core/locales.js';
import { useLanguage } from '../../src/shared/i18n.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ format: 'pem', type: 'spki' });
const hostVersion = '1.10.6';
const baseURL = 'https://plugins.example.invalid/channel/';

// 无界面检查使用已验签的 1.1.1 六份语言文件原文摘要，与操作系统的 ZIP 压缩实现无关。
test('宿主修改待机说明不能改写已发布的消消乐 1.1.1 语言包', async () => {
  const { manifest, files } = await buildFiles('match3');
  const names = [...files.keys()].filter(file => file.startsWith('view/locales/')).sort();
  assert.ok(names.includes('view/locales/zh-CN.json'));
  // 后续新版本允许更新译文。同一版本不能随宿主的无关设置改变内容。
  if (manifest.version === '1.1.1') {
    assert.equal(names.length, 6);
    const payload = Buffer.concat(names.map(name => files.get(name)));
    assert.equal(pluginDigest(payload), '2d506603d7a526aaa050abf3848849da2f9a9db7f18fee2be18c6f73faee41ed');
  }
});

// 用不同的实际签名版本验证远程目录、网络解包、来源校验和版本比较。
async function publish(folder, version, minimum) {
  const input = await buildFiles(folder);
  input.manifest.version = version;
  input.files.set('manifest.json', Buffer.from(JSON.stringify(input.manifest)));
  return signedPackage(privateKey, input, minimum);
}

// 签名目录可包含同一插件的多个版本，旧主程序只读取兼容版本。
function index(revision, ...packages) {
  return envelope(privateKey, 'index', { revision, entries: packages.map(item => item.signed) });
}

// 模拟服务器只接受固定路径，测试不访问网络或用户的真实数据。
async function fixture(t, packages, settings = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-distribution-'));
  const requests = [], services = new Map();
  let revision = 0;
  // 更新服务器应答，不替换客户端或验证公钥。
  function release(values) {
    const catalog = index(++revision, ...values);
    services.set('catalog.json', Buffer.from(JSON.stringify(catalog)));
    for (const pkg of values) services.set(pkg.info.sha256 + '.zip', pkg.bytes);
    return catalog;
  }
  const config = { publicKey: key, baseURL, catalog: release(packages) };
  // 以实际 Response 流模拟分块传输，记录客户端请求过的每个包。
  async function fetcher(url, options) {
    assert.equal(options.redirect, 'error');
    assert.ok(url.href.startsWith(baseURL));
    const name = url.href.slice(baseURL.length);
    requests.push(name);
    if (!services.has(name)) throw Error('offline');
    return new Response(services.get(name));
  }
  const instances = new Set();
  // 关闭后重新实例化完整存储层，验证安装目录可离线恢复。
  async function launch() {
    const host = { monitor: { directory, settings }, primary: { updateMenu() {} }, pets: new Map(),
      // 测试替身只记录卸载回退，不接入真实桌宠窗口。
      async selectCharacter(id) { settings.characterId = id; } };
    const channel = new OfficialChannel(config, { directory, hostVersion, fetcher });
    channel.manual = true;
    const manager = new PluginManager(host, null, channel);
    instances.add(manager);
    await manager.start();
    return manager;
  }
  t.after(async () => {
    for (const manager of instances) await manager.stop();
    await fs.rm(directory, { force: true, recursive: true });
  });
  return { launch, requests, release, services, config };
}

// 用户未安装的包不下载。更新失败时保留上一版，用户停用后也不会自动启用。
test('签名目录按需下载，后台更新保留记录和禁用状态，兼容版本可离线重启', async t => {
  const old = await publish('water', '1.0.2');
  const next = await publish('water', '1.0.3');
  const future = await publish('water', '2.0.0', '1.10.7');
  const x = await fixture(t, [old]);
  const m = await x.launch();
  const id = old.info.id;
  await m.updater.check();
  assert.deepEqual(x.requests, ['catalog.json']);
  await m.command('install', { id });
  const first = m.store.items.get(id);
  await m.store.record(first, { operation: 'record', time: Date.now(), amount: 225 });
  await m.command('toggle', { id, enabled: false });
  x.release([next, future]);
  const file = next.info.sha256 + '.zip';
  x.services.set(file, Buffer.alloc(next.bytes.length));
  await m.updater.check();
  assert.equal(m.store.items.get(id), first);
  assert.ok(m.updater.errors.get(id));
  x.services.set(file, next.bytes);
  await m.updater.check();
  assert.equal(m.store.items.get(id).pkg.manifest.version, '1.0.3');
  assert.equal(m.store.items.get(id).state.enabled, false);
  assert.equal(m.store.items.get(id).records[0].amount, 225);
  assert.equal(m.store.channel.apply(x.config.catalog), false);
  await m.stop();
  x.services.clear();
  const restart = await x.launch();
  assert.equal(restart.store.items.get(id).pkg.manifest.version, '1.0.3');
  assert.equal(restart.store.items.get(id).records[0].amount, 225);
  assert.equal(restart.store.items.get(id).state.enabled, false);
});

// 发布构建和客户端只能使用正式公钥。主入口不可用时验证备用入口，并拒绝篡改与路径注入。
test('公开源故障后从同一仓库匿名取得资源，离线副本也必须匹配签名摘要', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-official-fallback-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const stable = JSON.parse(await fs.readFile(new URL('../../scripts/release/official-channel.json', import.meta.url)));
  const production = new OfficialChannel(stable, { directory, hostVersion });
  assert.deepEqual([...production.entries.keys()].sort(),
    ['official.kanna', 'official.kokkoro', 'official.maro', 'official.match3', 'official.water']);
  assert.notEqual(stable.publicKey, key);
  const pack = await publish('water', '1.0.3');
  const config = { publicKey: key, baseURL: stable.baseURL, catalog: index(1, pack) };
  const calls = [];
  const name = pack.info.sha256 + '.zip';
  // 模拟用户网络仅能访问公开 API，确认没有 Cookie、带身份的请求或自定义域名。
  async function fetcher(url, options) {
    calls.push(url.href);
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    if (url.hostname === 'raw.githubusercontent.com') throw Error('offline');
    assert.equal(url.href, 'https://api.github.com/repos/InhamiRei/Codex-DragonGirl/contents/' + name + '?ref=official-plugins');
    assert.deepEqual(options.headers, { Accept: 'application/vnd.github.raw+json' });
    return new Response(pack.bytes);
  }
  const channel = new OfficialChannel(config, { directory, hostVersion, fetcher, offlineDirectory: directory });
  const entry = channel.entries.get(pack.info.id);
  await fs.writeFile(path.join(directory, name), Buffer.alloc(pack.bytes.length));
  assert.equal((await channel.download(entry, AbortSignal.timeout(5000))).manifest.id, pack.info.id);
  assert.equal(calls.length, 2);
  await fs.writeFile(path.join(directory, name), pack.bytes);
  assert.equal((await channel.download(entry, AbortSignal.timeout(5000))).manifest.id, pack.info.id);
  await assert.rejects(channel.bytes('../catalog.json', 100, AbortSignal.timeout(5000)));
  await assert.rejects(channel.download(entry, AbortSignal.abort()));
  assert.equal(calls.length, 2);
});

// 同一版本摘要被篡改时，旧缓存或伪造的 official 标识都不能取得脚本权限。
test('拒绝错误签名、内容替换、非法源和重启前被篡改的包', async t => {
  const pkg = await publish('water', '1.0.3');
  const x = await fixture(t, [pkg]);
  const m = await x.launch();
  const c = m.store.channel;
  assert.throws(() => c.apply({ ...x.config.catalog, payload: '{}' }));
  assert.throws(() => new OfficialChannel({ ...x.config, baseURL: 'http://invalid/' }, { directory: '.', hostVersion }));
  await assert.rejects(c.open({ ...pkg.signed, signature: '' }, pkg.bytes));
  await assert.rejects(c.open(pkg.signed, Buffer.alloc(pkg.bytes.length)));
  await m.command('install', { id: pkg.info.id });
  const item = m.store.items.get(pkg.info.id);
  await m.stop();
  await fs.writeFile(path.join(item.folder, item.state.release, 'package.zip'), Buffer.alloc(pkg.bytes.length));
  const next = await x.launch();
  assert.equal(next.store.items.size, 0);
  assert.equal(next.store.warnings.length, 1);
});

// 迁移只恢复旧版实际使用的角色，保留卸载释放图片，重装恢复偏好且不自动抢回。
test('断网升级、单角色恢复、卸载释放文件、重启与手动重装', async t => {
  const role = await publish('kokkoro', '1.0.0');
  const settings = { characterId: 'kokkoro', kokkoroArtStyle: 'knit' };
  const x = await fixture(t, [role, await publish('water', '1.0.2')], settings);
  const m = await x.launch();
  const { id, sha256 } = role.info;
  assert.deepEqual(m.characters.map(item => item.id), ['dragon']);
  x.services.delete(sha256 + '.zip');
  await m.updater.check();
  assert.equal(m.updater.pending, id);
  x.services.set(sha256 + '.zip', role.bytes);
  await m.updater.check();
  assert.equal(m.updater.pending, null);
  assert.deepEqual(m.characters.map(item => item.id), ['dragon', 'kokkoro']);
  assert.deepEqual([...m.store.items.keys()], [id]);
  assert.equal(settings.kokkoroArtStyle, 'knit');
  // 切换语言只刷新名称，不安装第二份角色或改写衣柜。
  const requests = x.requests.length;
  try {
    for (const lang of ['en-US', 'ja-JP', 'ko-KR', 'zh-TW', 'zh-HK', 'zh-CN']) {
      const language = languageFor(lang);
      useLanguage(language);
      m.syncCharacters();
      assert.equal(m.characters[1].name, language.catalog.messages['characters.kokkoro']);
    }
    assert.equal(x.requests.length, requests);
  } finally {
    useLanguage(languageFor('zh-CN'));
  }
  const item = m.store.items.get(id);
  assert.ok(m.store.portraitResource(item.pkg.role.image));
  await m.command('remove', { id, keepData: true });
  assert.equal(settings.characterId, 'dragon');
  assert.equal(m.store.portraitResource(item.pkg.role.image), null);
  assert.deepEqual(await fs.readdir(item.folder), ['state.json']);
  await m.stop();
  const again = await x.launch();
  x.requests.length = 0;
  await again.updater.check();
  assert.deepEqual(x.requests, ['catalog.json']);
  await again.command('install', { id });
  assert.equal(again.store.items.size, 1);
  assert.equal(settings.characterId, 'dragon');
});

// 用户切换角色时，已经开始的请求返回也不能提交旧选择。
test('升级期间改选和自定义图阻止旧角色自动恢复', async t => {
  const role = await publish('kokkoro', '1.0.0');
  const settings = { characterId: 'kokkoro' };
  const x = await fixture(t, [role], settings);
  const m = await x.launch();
  const task = m.updater.obtain(role.info.id);
  settings.characterId = 'dragon';
  m.updater.syncChoice(settings);
  await assert.rejects(task);
  assert.equal(m.store.items.size, 0);
  const custom = await fixture(t, [role], { characterId: 'kokkoro', characterAsset: 'photo.png' });
  const manager = await custom.launch();
  await manager.updater.check();
  assert.deepEqual(custom.requests, ['catalog.json']);
});

// 模拟 Windows 的检出换行，实际打包文件保持统一的序列化格式。任何受信字段变化仍应被拒绝。
test('安装包信任配置兼容 CRLF 检出，拒绝更换主机、密钥、签名或原文', async () => {
  const config = JSON.parse(await fs.readFile(new URL('../../scripts/release/official-channel.json', import.meta.url)));
  const canonical = Buffer.from(JSON.stringify(config, null, 2));
  const windows = Buffer.from(canonical.toString().replaceAll('\n', '\r\n'));
  assert.notEqual(canonical.length, windows.length);
  verifyChannelConfig(canonical, windows);
  verifyChannelConfig(canonical, canonical);
  for (const changed of [{ ...config, baseURL: '' }, { ...config, publicKey: key },
    { ...config, catalog: { ...config.catalog, signature: '' } },
    { ...config, catalog: { ...config.catalog, payload: config.catalog.payload + ' ' } }]) {
    assert.throws(() => verifyChannelConfig(Buffer.from(JSON.stringify(changed, null, 2)), windows), /信任配置/);
  }
});

// 新旧客户端共同使用公开目录，旧客户端不可接收依赖新版旧档恢复逻辑的冰层版。
test('消消乐正式目录为 1.10.6 保留原版，1.10.7 可取得冰层版', async () => {
  const config = JSON.parse(await fs.readFile(new URL('../../scripts/release/official-channel.json', import.meta.url)));
  const versions = ['1.10.6', '1.10.7'].map(hostVersion =>
    new OfficialChannel(config, { directory: '.', hostVersion }).entries);
  for (const entries of versions) assert.equal(entries.size, 5);
  const previous = versions[0].get('official.match3');
  assert.equal(previous.version, '1.0.9');
  assert.equal(previous.sha256, 'fbeca34ebc814a67838f2a4578c5de611a1db785526949057b08df881d927084');
  const next = versions[1].get('official.match3');
  assert.equal(next.minimum, '1.10.7');
  assert.equal(next.version, '1.1.1');
  assert.equal(next.sha256, 'bddd95ec0304040500fd9032d1d91520dceee035146656484e3cfe960f0137e2');
  assert.notEqual(previous.sha256, next.sha256);
});

// 无界面验收固定目录。旧安装不推送不兼容的入口，当前版本必须能看到八项插件。
test('龙娘小屋与两个格式 3 角色按宿主版本分发，所有现有插件保留', async () => {
  const config = JSON.parse(await fs.readFile(new URL('../../scripts/release/official-channel.json', import.meta.url)));
  for (const hostVersion of ['1.10.7', '1.10.8', '1.11.0']) {
    const { entries } = new OfficialChannel(config,{directory:'.',hostVersion});
    const ids = ['kanna', 'kokkoro', 'maro', 'match3', 'water'];
    if (hostVersion === '1.11.0') ids.push('room', 'dafeiyu', 'jiqimao');
    assert.deepEqual([...entries.keys()].sort(), ids.map(id => 'official.' + id).sort());
    for (const entry of entries.values()) assert.ok(entry.thumbnail?.length,entry.id);
    // 固定已公开验签的小屋条目，升级插件后继续支持首个提供小屋入口的宿主。
    if (hostVersion === '1.11.0') {
      const room = entries.get('official.room');
      assert.equal(room.minimum, '1.11.0');
      assert.equal(room.version, '1.5.8');
      assert.equal(room.sha256, '5e43379fbad625955a81d7adc0045f88a073c6cfc120e3cac859013038252ed4');
    }
  }
});

// 无界面回归，独立维护的投稿经目录签名后仍显示第三方，可正常更新并在离线重启后恢复。
test('第三方角色的维护标签独立于目录验签、安装和自动更新', async t => {
  // 使用真实格式 3 文件和隔离测试密钥，不访问或改写正式目录。
  async function signedRole(version) {
    const input = await buildFiles('dafeiyu');
    Object.assign(input.manifest, { id: 'official.example-role', version, author: 'Example creator' });
    input.files.set('manifest.json', Buffer.from(JSON.stringify(input.manifest)));
    return signedPackage(privateKey, { ...input, maintainer: 'community' });
  }
  const first = await signedRole('1.0.0'), next = await signedRole('1.0.1');
  const x = await fixture(t, [first]);
  const m = await x.launch();
  // 安装前的轻量目录并没有 character 对象，仍须按角色筛到它。
  function verify(manager, installed, version) {
    const [row] = manager.list().items;
    assert.equal(row.official, true);
    assert.equal(row.origin, 'community');
    assert.equal(row.category, 'role');
    assert.equal(row.installed, installed);
    assert.equal(row.manifest.version, version);
    assert.equal(row.manifest.author, 'Example creator');
  }
  verify(m, false, '1.0.0');
  await m.command('install', { id: first.info.id });
  verify(m, true, '1.0.0');
  x.release([next]);
  await m.updater.check();
  verify(m, true, '1.0.1');
  await m.stop();
  x.services.clear();
  verify(await x.launch(), true, '1.0.1');
});

// 使用旧目录字段验证内置角色、联合维护的角色、游戏及普通工具的兼容分类。
test('维护方不从 ZIP 作者名推断，独立视图也不一概标成游戏', async () => {
  const { pluginPresentation } = await import('../../src/core/official-plugins.js');
  for (const [folder,category] of Object.entries({
    kanna:'role', kokkoro:'role', maro:'role', jiqimao:'role', dafeiyu:'role', room:'game', match3:'game', water:'tool',
  })) {
    const { manifest, kind } = await buildFiles(folder);
    assert.deepEqual(pluginPresentation({ official:true, entry:{ kind }, manifest:{ id:manifest.id } }),
      { origin:'official', category });
  }
  const manifest = { id:'example.role', author:'Codex DragonGirl', character:{} };
  assert.deepEqual(pluginPresentation({ official:false, manifest }), { origin:'community', category:'role' });
  const other = { official:true, manifest:{ id:'official.new-view' }, entry:{ kind:'view' } };
  assert.deepEqual(pluginPresentation(other), { origin:'community', category:'tool' });
  assert.deepEqual(pluginPresentation({ ...other, entry:{ ...other.entry, category:'game', maintainer:'project' } }),
    { origin:'official', category:'game' });
});

// 无界面核对三端实际打包清单，避免同步源码时把可选小屋或三维引擎带入应用。
test('三端主程序保留小屋加载样式，完整小屋仍由签名渠道独立安装', async () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  for (const extension of ['.exe', '', null]) {
    const files = await releaseFiles(root, extension);
    assert.ok(files.includes(path.join('src', 'renderer', 'room-loading.css')));
    assert.ok(!files.some(file => file.startsWith(path.join('plugins', 'room') + path.sep)));
    assert.ok(!files.some(file => path.basename(file) === 'three.module.min.js'));
  }
});
