import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { buildFiles, envelope, signedPackage } from '../../scripts/release/plugin-dist.mjs';
import { OfficialChannel } from '../../src/core/official-channel.js';
import { PluginManager } from '../../src/main/plugins.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const key = publicKey.export({ format: 'pem', type: 'spki' });
const hostVersion = '1.10.6';
const baseURL = 'https://plugins.example.invalid/channel/';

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
