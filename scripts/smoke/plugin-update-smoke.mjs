import { _electron as electron } from 'playwright';
import { generateKeyPairSync } from 'node:crypto';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFiles, signedPackage, envelope } from '../release/plugin-dist.mjs';
import { newGame } from '../../plugins/match3/shared/match3.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-update-plugin-'));
const mirror = path.join(temp, 'public');
const directory = path.join(temp, 'user');
const home = path.join(temp, 'home');
const id = 'official.match3';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
let app;

// 为同一应用依次发布多个真实代码版本，签名密钥随本次测试进程销毁。
async function publish(revision, broken = false) {
  const input = await buildFiles('match3');
  input.manifest.version = '2.0.' + revision;
  input.files.set('manifest.json', Buffer.from(JSON.stringify(input.manifest)));
  const script = broken
    ? "await api.save({ invalid: true }); throw Error('预期的迁移失败');"
    : "document.body.dataset.build = '" + revision + "'; await api.ready();";
  input.files.set('view/main.js', Buffer.from(String(input.files.get('view/main.js')).replace('await api.ready();', script)));
  const pkg = signedPackage(privateKey, input);
  const catalog = envelope(privateKey, 'index', { revision, entries: [pkg.signed] });
  await fs.writeFile(path.join(mirror, pkg.info.sha256 + '.zip'), pkg.bytes);
  await fs.writeFile(path.join(mirror, 'catalog.json'), JSON.stringify(catalog));
  if (revision === 1) await fs.writeFile(path.join(temp, 'plugin-channel.json'), JSON.stringify({
    publicKey: publicKey.export({ format: 'pem', type: 'spki' }), baseURL: '', catalog,
  }));
}

// 检查真正加载的页面代码和安装实例，不以目录中显示的版本作为成功条件。
async function inspect() {
  return app.evaluate(async (_, id) => {
    const { plugins, moduleHost } = globalThis.__dragonGirlApp.dashboard;
    const current = plugins.store.items.get(id);
    return {
      version: current.pkg.manifest.version,
      folder: current.folder, release: current.state.release, save: current.state.save,
      failed: plugins.updater.errors.has(id),
      build: await moduleHost.active?.wc.executeJavaScript('document.body.dataset.build'),
    };
  }, id);
}

// 使用生产命令入口检查目录、启动或关闭视图。关闭视图会自动重新检查之前推迟的更新。
async function command(action) {
  await app.evaluate(async (_, { id, action }) => {
    const manager = globalThis.__dragonGirlApp.dashboard.plugins;
    await manager.command(action, { id, bounds: { x: 180, y: 30 } });
  }, { id, action });
}

// 等待自动检查及试运行全部结束，失败也应释放任务和候选页面。
async function settle() {
  for (let i = 0; i < 400; i++) {
    if (await app.evaluate(() => {
      const manager = globalThis.__dragonGirlApp?.dashboard?.plugins;
      return manager?.ready && !manager.updater.checking && !manager.updater.jobs.size;
    })) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('官方插件未完成更新');
}

try {
  await fs.mkdir(mirror);
  await fs.mkdir(directory);
  await fs.mkdir(path.join(home, '.codex/sessions'), { recursive: true });
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ locale: 'zh-CN', mode: 'desktop' }));
  const original = newGame();
  original.score = 970;
  await fs.writeFile(path.join(directory, 'match3.json'), JSON.stringify(original));
  await publish(1);
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
    DRAGONGIRL_DATA_DIR: directory, DRAGONGIRL_FIXTURE_HOME: home, DG_PLUGIN_DEV_DIRECTORY: temp, DG_PLUGIN_MIRROR: mirror };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({ args: [root], env, timeout: 30000 });
  await settle();
  await command('install');
  await command('open-view');
  const first = await inspect();
  assert.equal(first.build, '1');
  assert.deepEqual(first.save, original);
  await publish(2);
  await command('check');
  assert.deepEqual(await inspect(), first, '打开的界面被后台更新替换');
  await command('close-view');
  await settle();
  const second = await inspect();
  assert.equal(second.version, '2.0.2');
  assert.equal(second.folder, first.folder);
  assert.notEqual(second.release, first.release);
  assert.deepEqual(second.save, original);
  await publish(3, true);
  await command('check');
  assert.deepEqual(await inspect(), { ...second, failed: true }, '试运行失败后破坏了可用版本或存档');
  await command('open-view');
  assert.equal((await inspect()).build, '2');
  await publish(4);
  await command('close-view');
  await settle();
  await command('open-view');
  const final = await inspect();
  assert.equal(final.build, '4');
  assert.equal(final.failed, false);
  assert.deepEqual(final.save, original);
  console.log('独立代码更新、使用中暂缓、失败后旧版可用、迁移副本隔离和后续自动恢复通过');
} finally {
  await app?.close();
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
}
