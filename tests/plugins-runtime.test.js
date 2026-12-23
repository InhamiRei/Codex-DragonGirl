import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs/promises';
import { PluginManager } from '../src/main/plugins.js';
import { matchesRule } from '../src/core/plugin-rules.js';
import { parsePlugin, WATER_ID } from '../src/core/plugin-package.js';
import { MATCH3_ID } from '../src/shared/plugins.js';
import { findMove, newGame, ROW, validGame } from '../src/shared/match3.js';

// 模拟可观测的展现与菜单，核心运行逻辑、设置和记录使用正式实现。
function companion(id) {
  return {
    instanceId: id,
    visible: true,
    gesture: {},
    state: { speechEnabled: true },
    bubbleModel: {},
    pluginBubbleModel: {},
    dialogueCharacterId: 'dragon',
    updateMenu() {},
    showExpression() {},
    showBubble(model) {
      this.bubbleModel = model;
      this.bubbleVisible = true;
    },
    hideBubble() {
      this.bubbleVisible = false;
    },
    showPluginBubble(model) {
      this.pluginBubbleModel = model;
      this.pluginBubbleVisible = true;
    },
    hidePluginBubble() {
      this.pluginBubbleVisible = false;
    },
  };
}

// 每个用例独立存盘，不接触真实账号、日志或托盘。
async function fixture(t, installWater = true) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-actions-'));
  const host = {
    primary: companion('a'),
    pets: new Map(),
    monitor: { directory, settings: { timezone: 'UTC' } },
    notifyPlugin() {},
  };
  const plugins = new PluginManager(host, 'assets/plugins');
  t.after(async () => {
    await plugins.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await plugins.start();
  if (installWater) await plugins.command('install', { id: WATER_ID });
  const item = plugins.store.items.get(WATER_ID);
  return { plugins, host, item };
}

// 记录卡与游戏卡同属官方目录，只有当前启用的游戏实例拥有宿主会话。
test('两个官方包可选安装，封面与游戏权限随安装实例生效', async (t) => {
  const { plugins } = await fixture(t, false);
  const available = plugins.list().items;
  assert.deepEqual(available.map(({ manifest }) => manifest.id), [WATER_ID, MATCH3_ID]);
  for (const item of available) {
    assert.equal(item.official, true);
    assert.equal(item.installed, false);
    assert.ok(Buffer.isBuffer(plugins.resource(item.icon)));
  }
  await assert.rejects(plugins.command('match3-open', { id: MATCH3_ID }));
  await plugins.command('install', { id: WATER_ID });
  assert.equal(plugins.resource(available[0].icon), null);
  const list = await plugins.command('install', { id: MATCH3_ID });
  const game = list.items.find(({ manifest }) => manifest.id === MATCH3_ID);
  assert.equal(list.items.length, 2);
  assert.equal(game.match3.saved, false);
  assert.ok(game.match3.session);
  assert.ok(plugins.resource(game.icon).equals(plugins.store.official.get(MATCH3_ID).files.get(game.manifest.icon)));
  assert.equal(plugins.resource(available[1].icon), null);
  const community = await plugins.store.install(sample('community.match3', []), true);
  assert.equal(plugins.describe(community.pkg, community).match3, undefined);
  for (const id of [WATER_ID, 'community.match3']) {
    await assert.rejects(plugins.command('match3-open', { id, session: game.match3.session }));
  }
  await plugins.command('remove', { id: MATCH3_ID });
  assert.equal(plugins.resource(game.icon), null);
});

// 同一队列决定交换和启停的顺序，棋盘编号防止两个请求用同一局面重复交换。
test('独立旧档一次迁移，重复操作、停用和卸载重装保持安装隔离', async (t) => {
  const { plugins, host } = await fixture(t, false);
  const id = MATCH3_ID;
  const source = path.join(host.monitor.directory, 'match3.json');
  const saved = { ...newGame(), score: 460 };
  await fs.writeFile(source, JSON.stringify(saved));
  await plugins.command('install', { id });
  const item = plugins.store.items.get(id);
  const file = path.join(item.folder, 'match3.json');
  await fs.access(source);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  const access = { id, session: plugins.describe(item.pkg, item).match3.session };
  await assert.rejects(plugins.command('match3-restart', access));
  const opened = await plugins.command('match3-open', access);
  assert.deepEqual(opened.game, saved);
  assert.equal(opened.bossMode, true);
  assert.equal(plugins.describe(item.pkg, item).match3.saved, true);
  await assert.rejects(fs.access(source), { code: 'ENOENT' });
  assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), saved);
  await assert.rejects(fs.access(path.join(item.folder, item.state.release, 'match3.json')), { code: 'ENOENT' });
  const [first, second] = findMove(saved.board);
  const input = { ...access, revision: opened.revision, first, second };
  const move = plugins.command('match3-move', input);
  const duplicate = plugins.command('match3-move', input);
  const disable = plugins.command('toggle', { id, enabled: false });
  const rejected = assert.rejects(plugins.command('match3-move', input));
  const [moved, repeated] = await Promise.all([move, duplicate, disable, rejected]);
  assert.ok(moved.game.score > saved.score);
  assert.equal(repeated.refreshed, true);
  assert.deepEqual(repeated.game, moved.game);
  for (const action of ['match3-open', 'match3-move', 'match3-restart']) {
    await assert.rejects(plugins.command(action, input));
  }
  await plugins.command('toggle', { id, enabled: true });
  const enabled = { id, session: plugins.describe(item.pkg, item).match3.session };
  assert.notEqual(enabled.session, access.session);
  await assert.rejects(plugins.command('match3-open', access));
  assert.deepEqual((await plugins.command('match3-open', enabled)).game, moved.game);
  await plugins.command('remove', { id });
  await plugins.command('install', { id });
  const reinstalled = plugins.store.items.get(id);
  assert.notEqual(reinstalled.folder, item.folder);
  await assert.rejects(fs.access(item.folder), { code: 'ENOENT' });
  await assert.rejects(plugins.command('match3-open', enabled));
  const fresh = await plugins.command('match3-open', { id, session: plugins.describe(reinstalled.pkg, reinstalled).match3.session });
  assert.equal(fresh.game.score, 0);
  assert.ok(validGame(fresh.game));
});

// 旧版格式写入失败时保留原件，有现成的实例存档时不移动独立版存档。
test('旧档转换可重试，并且只在安装实例缺少棋局时接管旧档', async (t) => {
  const { plugins, host } = await fixture(t, false);
  const id = MATCH3_ID;
  const source = path.join(host.monitor.directory, 'match3.json');
  const board = Array.from({ length: 64 }, (_, index) => (Math.floor(index / 8) * 2 + index % 8) % 6);
  board[0] = 11;
  const legacy = JSON.stringify({ version: 1, board, score: 1110 });
  await fs.writeFile(source, legacy);
  await plugins.command('install', { id });
  const item = plugins.store.items.get(id);
  const file = path.join(item.folder, 'match3.json');
  const access = { id, session: plugins.describe(item.pkg, item).match3.session };
  const rename = fs.rename;
  const stub = t.mock.method(fs, 'rename', async (from, to) => {
    if (from === file + '.tmp' && to === file) throw Error('无法提交棋局');
    return rename(from, to);
  });
  await assert.rejects(plugins.command('match3-open', access), /无法提交棋局/);
  assert.equal(await fs.readFile(source, 'utf8'), legacy);
  await assert.rejects(fs.access(file), { code: 'ENOENT' });
  stub.mock.restore();
  const result = await plugins.command('match3-open', access);
  assert.equal(result.game.score, 1110);
  assert.equal(result.game.board[0], ROW);
  assert.ok(validGame(result.game));
  await fs.writeFile(source, legacy);
  await plugins.stop();
  const restarted = new PluginManager(host, 'assets/plugins');
  t.after(() => restarted.stop());
  await restarted.start();
  const restored = restarted.store.items.get(id);
  const reopened = await restarted.command('match3-open', { id, session: restarted.describe(restored.pkg, restored).match3.session });
  assert.deepEqual(reopened.game, result.game);
  assert.equal(await fs.readFile(source, 'utf8'), legacy);
});

// 退出等待已排队的写入，官方包更新保留安装编号和停用前的棋局。
test('退出等待交换写入并在官方游戏包升级后恢复同一存档', async (t) => {
  const { plugins, host } = await fixture(t, false);
  const id = MATCH3_ID;
  await plugins.command('install', { id });
  const item = plugins.store.items.get(id);
  const access = { id, session: plugins.describe(item.pkg, item).match3.session };
  const opened = await plugins.command('match3-open', access);
  assert.equal(opened.bossMode, true);
  assert.deepEqual(await plugins.command('match3-boss-mode', { ...access, enabled: false }), { enabled: false });
  const [first, second] = findMove(opened.game.board);
  const move = plugins.command('match3-move', { ...access, revision: opened.revision, first, second });
  const disable = plugins.command('toggle', { id, enabled: false });
  const [moved] = await Promise.all([move, disable, plugins.stop()]);
  assert.ok(moved.game.score > 0);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(item.folder, 'match3.json'), 'utf8')), moved.game);
  const bundle = path.join(host.monitor.directory, 'bundled');
  await fs.cp('assets/plugins', bundle, { recursive: true });
  const manifest = { ...item.pkg.manifest, version: '2.0.0' };
  await fs.writeFile(path.join(bundle, 'match3/manifest.json'), JSON.stringify(manifest));
  const next = new PluginManager(host, bundle);
  t.after(() => next.stop());
  await next.start();
  const upgraded = next.store.items.get(id);
  assert.equal(upgraded.pkg.manifest.version, '2.0.0');
  assert.equal(upgraded.folder, item.folder);
  assert.notEqual(upgraded.state.release, item.state.release);
  assert.equal(upgraded.state.enabled, false);
  assert.equal(upgraded.state.settings.bossMode, false);
  await next.command('toggle', { id, enabled: true });
  const reopened = await next.command('match3-open', { id, session: next.describe(upgraded.pkg, upgraded).match3.session });
  assert.deepEqual(reopened.game, moved.game);
  assert.equal(reopened.bossMode, false);
});

// 喝水和消消乐选择保留数据后均真正卸载，重启及新版重装后恢复原配置、记录和棋局。
test('保留数据卸载后离线停用，重装同一官方插件恢复数据，删除选项仍永久清除', async t => {
  const { plugins, host, item: water } = await fixture(t);
  await plugins.command('settings', { id: WATER_ID, settings: { ...water.state.settings, cup: 425 }, sound: true, notify: true, volume: 38 });
  await plugins.command('backfill', { id: WATER_ID, time: Date.UTC(2024, 3, 5), amount: 180 });
  const waterState = structuredClone(water.state);
  const waterRows = structuredClone(water.records);
  const waterFolder = water.folder;

  await plugins.command('install', { id: MATCH3_ID });
  const game = plugins.store.items.get(MATCH3_ID);
  const gameFolder = game.folder;
  const access = { id: MATCH3_ID, session: plugins.describe(game.pkg, game).match3.session };
  const opened = await plugins.command('match3-open', access);
  await plugins.command('match3-boss-mode', { ...access, enabled: false });
  const [first, second] = findMove(opened.game.board);
  const moved = await plugins.command('match3-move', { ...access, revision: opened.revision, first, second });
  assert.ok(moved.game.score > 0);
  await plugins.command('remove', { id: WATER_ID, keepData: true });
  await plugins.command('remove', { id: MATCH3_ID, keepData: true });
  assert.equal(plugins.store.items.size, 0);
  assert.equal(plugins.clock.due.size, 0);
  assert.ok(plugins.list().items.every(entry => !entry.installed && entry.retained));
  await assert.rejects(plugins.command('match3-open', access));
  await assert.rejects(fs.access(waterFolder), { code: 'ENOENT' });
  await fs.access(waterFolder + '.retained');
  await fs.access(gameFolder + '.retained');
  // 卸载后释放整包素材和历史明细，列表只需来源、版本及恢复路径。
  for (const saved of plugins.store.retained.values()) {
    assert.equal(saved.pkg.files, undefined);
    assert.equal(saved.records, undefined);
  }
  await plugins.stop();

  // 新宿主包含更新的插件包，保留实例仍然处于卸载状态，安装时才恢复并迁移。
  const bundle = path.join(host.monitor.directory, 'bundled-retained');
  await fs.cp('assets/plugins', bundle, { recursive: true });
  for (const name of ['water', 'match3']) {
    const file = path.join(bundle, name, 'manifest.json');
    const manifest = JSON.parse(await fs.readFile(file, 'utf8'));
    await fs.writeFile(file, JSON.stringify({ ...manifest, version: '2.0.0' }));
  }
  const next = new PluginManager(host, bundle);
  t.after(() => next.stop());
  await next.start();
  assert.equal(next.store.items.size, 0);
  assert.ok(next.list().items.every(entry => entry.retained && !entry.installed));
  assert.equal(next.store.retained.get(WATER_ID).records, undefined);
  assert.equal(next.store.retained.get(MATCH3_ID).pkg.files, undefined);

  // 原安装路径被占用时激活失败，保留实例的数据仍在，去掉测试障碍即可重试。
  const retainedState = path.join(gameFolder + '.retained', 'state.json');
  const previousState = JSON.parse(await fs.readFile(retainedState, 'utf8'));
  await fs.mkdir(gameFolder);
  await fs.writeFile(path.join(gameFolder, 'test-blocker'), 'fixture');
  await assert.rejects(next.command('install', { id: MATCH3_ID }));
  assert.equal(next.store.items.has(MATCH3_ID), false);
  assert.deepEqual(JSON.parse(await fs.readFile(retainedState, 'utf8')), previousState);
  assert.notEqual(next.store.retained.get(MATCH3_ID).pkg.manifest.version, '2.0.0');
  assert.deepEqual((await fs.readdir(gameFolder + '.retained', { withFileTypes: true }))
    .filter(entry => entry.isDirectory()).map(entry => entry.name), [previousState.release]);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(gameFolder + '.retained', 'match3.json'), 'utf8')), moved.game);
  await fs.rm(gameFolder, { recursive: true });

  await next.command('install', { id: MATCH3_ID });
  await next.command('install', { id: WATER_ID });
  const restoredGame = next.store.items.get(MATCH3_ID);
  const restoredWater = next.store.items.get(WATER_ID);
  assert.equal(restoredGame.folder, gameFolder);
  assert.equal(restoredWater.folder, waterFolder);
  assert.equal(restoredGame.pkg.manifest.version, '2.0.0');
  assert.equal(restoredWater.pkg.manifest.version, '2.0.0');
  for (const key of ['settings', 'sound', 'notify', 'volume'])
    assert.deepEqual(restoredWater.state[key], waterState[key]);
  assert.deepEqual(restoredWater.records, waterRows);
  const restoredAccess = { id: MATCH3_ID, session: next.describe(restoredGame.pkg, restoredGame).match3.session };
  const restored = await next.command('match3-open', restoredAccess);
  assert.deepEqual(restored.game, moved.game);
  assert.equal(restored.bossMode, false);
  assert.equal(next.store.retained.size, 0);

  // 明确选择删除后，再安装获得两个全新的实例。
  await next.command('remove', { id: MATCH3_ID, keepData: false });
  await next.command('remove', { id: WATER_ID, keepData: false });
  assert.ok(next.list().items.every(entry => !entry.retained));
  await next.command('install', { id: WATER_ID });
  await next.command('install', { id: MATCH3_ID });
  assert.equal(next.store.items.get(WATER_ID).records.length, 0);
  const fresh = next.store.items.get(MATCH3_ID);
  const freshGame = await next.command('match3-open', { id: MATCH3_ID, session: next.describe(fresh.pkg, fresh).match3.session });
  assert.equal(freshGame.game.score, 0);
  assert.equal(freshGame.bossMode, true);
});

// 显式记录与后台调度分开验证，确保补录不干预计时。
test('一键打卡、换杯、修改历史、重启和卸载互不串改', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const id = WATER_ID;
  const pet = host.primary;
  const rule = item.pkg.spec.rules[0];
  for (let i = 0; i < 3; i++) await plugins.invoke(item, 'drink', pet);
  await plugins.command('settings', {
    id,
    settings: { ...item.state.settings, cup: 300, start: '00:00', end: '00:00' },
  });
  const now = Date.now();
  await plugins.invoke(item, 'drink', pet);
  const at = plugins.clock.due.get(rule).at;
  assert.ok(at >= now + 45 * 60000 && at <= Date.now() + 45 * 60000);
  assert.equal(plugins.metrics(item).total, 1050);
  await plugins.command('backfill', { id, time: now - 5000, amount: 50 });
  assert.equal(plugins.metrics(item).total, 1100);
  await plugins.command('edit', { id, recordId: item.records.at(-1).id, amount: 200 });
  assert.equal(plugins.metrics(item).total, 1000);
  assert.equal(plugins.clock.due.get(rule).at, at);
  await plugins.command('toggle', { id, enabled: false });
  assert.equal(plugins.clock.due.size, 0);
  const second = new PluginManager(host, 'assets/plugins');
  await second.start();
  await second.stop();
  assert.equal(second.list().items.find((item) => item.manifest.id === WATER_ID).metrics.total, 1000);
  await plugins.command('remove', { id });
  await plugins.command('install', { id });
  assert.equal(plugins.list().items.find((item) => item.manifest.id === WATER_ID).metrics.count, 0);
});

// 修改时间跨月后，重启再次修改或删除同一记录仍然只有一份数据。
test('跨月修改时间和水量、删除记录及重启保持一致', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const id = WATER_ID;
  const first = Date.UTC(2020, 0, 31, 12), second = Date.UTC(2020, 1, 1, 12);
  await plugins.command('backfill', { id, time: first, amount: 150 });
  await plugins.command('backfill', { id, time: first + 60000, amount: 100 });
  const recordId = item.records[0].id;
  await plugins.command('edit', { id, recordId, time: second, amount: 250 });
  assert.deepEqual(item.records.map(row => [row.time, row.amount]), [[first + 60000, 100], [second, 250]]);
  const restarted = new PluginManager(host, 'assets/plugins');
  await restarted.start();
  const restored = restarted.store.items.get(id);
  assert.deepEqual(restored.records, item.records);
  await restarted.command('delete', { id, recordId });
  await restarted.stop();
  const again = new PluginManager(host, 'assets/plugins');
  await again.start();
  assert.deepEqual(again.store.items.get(id).records.map(row => row.amount), [100]);
  await again.stop();
});

// 更新内置图标时沿用官方插件的版本迁移，原有安装状态、设置和打卡记录不被覆盖。
test('已有喝水插件升级后使用新图标并保留记录', async (t) => {
  const { plugins, host } = await fixture(t);
  const current = plugins.store.official.get(WATER_ID);
  const files = new Map(current.files);
  const manifest = { ...current.manifest, version: '1.0.1', icon: 'assets/old.webp' };
  files.delete(current.manifest.icon);
  files.set(manifest.icon, await fs.readFile('assets/characters/avatars/dragon.webp'));
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  await plugins.command('remove', { id: WATER_ID });
  const old = await plugins.store.install(parsePlugin(files, WATER_ID), true);
  await plugins.command('settings', { id: WATER_ID, settings: { ...old.state.settings, cup: 425 } });
  await plugins.command('backfill', { id: WATER_ID, amount: 125, time: Date.UTC(2020, 0, 1) });
  await plugins.stop();
  const next = new PluginManager(host, 'assets/plugins');
  t.after(() => next.stop());
  await next.start();
  const upgraded = next.store.items.get(WATER_ID);
  assert.equal(upgraded.pkg.manifest.version, current.manifest.version);
  assert.equal(upgraded.pkg.manifest.icon, current.manifest.icon);
  assert.deepEqual(upgraded.pkg.files.get(current.manifest.icon), current.files.get(current.manifest.icon));
  assert.equal(upgraded.state.enabled, true);
  assert.equal(upgraded.state.settings.cup, 425);
  assert.equal(upgraded.records[0].amount, 125);
});

// 同一编号只提交一次。任务气泡与插件反馈独立存在，旧编号不能重复打卡。
test('重复按钮和过期气泡无效', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const pet = host.primary,
    rule = item.pkg.spec.rules[0];
  item.state.settings.start = item.state.settings.end = '00:00';
  plugins.trigger(item, rule);
  const token = pet.pluginBubbleModel.plugin.token;
  const done = plugins.invoke(item, 'drink', pet, token);
  const twice = plugins.invoke(item, 'drink', pet, token);
  pet.showBubble({ text: 'task' });
  await Promise.all([done, twice]);
  assert.equal(item.records.length, 1);
  assert.equal(pet.bubbleModel.text, 'task');
  assert.equal(pet.pluginBubbleVisible, true);
  assert.notEqual(pet.pluginBubbleModel.plugin.token, token);
  await plugins.invoke(item, 'drink', pet, token);
  assert.equal(item.records.length, 1);
});

// 以一份独立清单模拟第三方插件，不在主程序为特定插件开后门。
function sample(id, rules, commands, menu) {
  const manifest = { schemaVersion: 1, id, version: '1.0.0', author: '测试', name: id, description: '交互验收' };
  return parsePlugin(
    new Map([
      ['manifest.json', Buffer.from(JSON.stringify(manifest))],
      ['rules.json', Buffer.from(JSON.stringify({ rules, commands, menu }))],
    ])
  );
}

// 社区插件升级后不再提供打卡时，仍然可以查看和维护之前的记录。
test('社区插件移除记录动作后仍保留历史入口', async (t) => {
  const { plugins, host } = await fixture(t);
  const id = 'test.history';
  const first = await plugins.store.install(sample(id, [], {
    done: { label: '打卡', actions: [{ type: 'record', amount: 3 }] },
  }, ['done']), true);
  await plugins.command('command', { id, key: 'done' });
  const entry = first.records[0];
  const next = sample(id, [{ id: 'reminder', on: 'interval', minutes: 30,
    actions: [{ type: 'bubble', text: '提醒' }] }]);
  next.manifest.version = '1.1.0';
  next.files.set('manifest.json', Buffer.from(JSON.stringify(next.manifest)));
  await plugins.store.install(parsePlugin(next.files), true);
  const restarted = new PluginManager(host, 'assets/plugins');
  t.after(() => restarted.stop());
  await restarted.start();
  const data = await restarted.command('history', { id });
  assert.equal(data.item.records, true);
  assert.equal(data.rows[0].id, entry.id);
  await restarted.command('edit', { id, recordId: entry.id, amount: 5 });
  assert.equal((await restarted.command('history', { id })).rows[0].amount, 5);
  await restarted.command('delete', { id, recordId: entry.id });
  assert.equal((await restarted.command('history', { id })).item.records, false);
});

// 独立社区插件可从菜单收起自己的提醒，撤销旧记录后的延迟仍然从现在算起。
test('社区插件 dismiss 与 undo 加 timer 的菜单命令', async (t) => {
  const { plugins, host } = await fixture(t);
  const pet = host.primary;
  const item = await plugins.store.install(sample('test.actions', [
    { id: 'break', on: 'interval', minutes: 20, actions: [{ type: 'bubble', text: '活动提醒' }] },
  ], {
    dismiss: { label: '收起', actions: [{ type: 'dismiss' }] },
    undoTimer: { label: '撤销并延迟', actions: [{ type: 'undo' }, { type: 'timer', rule: 'break', minutes: 5 }] },
  }, ['dismiss', 'undoTimer']), true);
  const id = item.state.id;
  const rule = item.pkg.spec.rules[0];
  pet.showBubble({ text: '系统额度' });
  plugins.trigger(item, rule);
  assert.equal(pet.pluginBubbleVisible, true);
  await plugins.invoke(item, 'dismiss', pet);
  assert.equal(pet.pluginBubbleVisible, false);
  assert.equal(pet.bubbleVisible, true);
  plugins.trigger(item, rule);
  host.monitor.settings.quietStart = host.monitor.settings.quietEnd = '00:00';
  await plugins.invoke(item, 'dismiss', pet);
  assert.equal(pet.pluginBubbleVisible, false);
  delete host.monitor.settings.quietStart;
  delete host.monitor.settings.quietEnd;
  pet.showPluginBubble({ text: '其他插件提醒', plugin: { id: WATER_ID } });
  await plugins.invoke(item, 'dismiss', pet);
  assert.equal(pet.pluginBubbleVisible, true);
  assert.equal(pet.pluginBubbleModel.text, '其他插件提醒');
  pet.hidePluginBubble();
  await plugins.command('backfill', { id, amount: 1, time: Date.UTC(2020, 0, 1) });
  const now = Date.now();
  await plugins.invoke(item, 'undoTimer', pet);
  assert.equal(item.records.length, 0);
  const next = plugins.clock.due.get(rule).at;
  assert.ok(next >= now + 5 * 60000 && next <= Date.now() + 5 * 60000);
});

// 排队过程中跨过插件的生效结束时间时，已错过的提醒不再补发。
test('排队提醒在生效时段结束后取消', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const pet = host.primary;
  const rule = item.pkg.spec.rules[0];
  Object.assign(item.state.settings, { start: '10:00', end: '11:00', days: [1] });
  plugins.clock.pause();
  plugins.clock.suspended = false;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-02-02T10:59:59.500Z') });
  pet.showPluginBubble({ text: '正在显示的提醒', plugin: { id: 'test.other' } });
  plugins.trigger(item, rule);
  assert.equal(plugins.pending.size, 1);
  pet.hidePluginBubble();
  t.mock.timers.tick(500);
  assert.equal(plugins.pending.size, 0);
  assert.equal(pet.pluginBubbleVisible, false);
  assert.equal(pet.pluginBubbleModel.text, '正在显示的提醒');
});

// 第二个、第三个插件仅通过规则声明事件，按实际来源选择角色。
test('三个窗口分别处理定时、任务和晚间语录，忙碌时等待且不重复', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const b = companion('b'),
    c = companion('c');
  host.pets.set(11, b);
  host.pets.set(12, c);
  host.latest = { instances: [{ id: 'b', frontmost: true }] };
  const stretch = await plugins.store.install(
    sample('test.stretch', [
      { id: 'done', on: 'task.complete', actions: [{ type: 'bubble', text: '伸展' }] },
      { id: 'error', on: 'task.error', actions: [{ type: 'bubble', text: '再试试' }] },
      {
        id: 'low',
        on: 'quota',
        conditions: [{ type: 'quota', value: 10 }],
        actions: [{ type: 'bubble', text: '额度低' }],
      },
    ]),
    true
  );
  await plugins.store.install(
    sample('test.night', [
      {
        id: 'night',
        on: 'speak',
        conditions: [{ type: 'character', value: 'dragon' }],
        actions: [{ type: 'bubble', text: '晚安' }],
      },
    ]),
    true
  );
  item.state.settings.start = item.state.settings.end = '00:00';
  plugins.trigger(item, item.pkg.spec.rules[0]);
  assert.ok(b.pluginBubbleVisible);
  assert.equal(host.primary.pluginBubbleVisible, undefined);
  assert.equal(c.pluginBubbleVisible, undefined);
  assert.equal(plugins.speak(c), true);
  assert.equal(c.pluginBubbleModel.text, '晚安');
  b.showBubble({ text: '原有任务' });
  // 切换到测试时钟前先清掉真实的分钟计时器。
  plugins.clock.pause();
  plugins.clock.suspended = false;
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  plugins.task({ dialogueKind: 'complete', home: 'b' });
  plugins.task({ dialogueKind: 'complete', home: 'b' });
  assert.equal(plugins.pending.size, 1);
  t.mock.timers.tick(14500);
  b.hidePluginBubble();
  t.mock.timers.tick(500);
  assert.equal(b.pluginBubbleModel.text, '伸展');
  assert.equal(b.bubbleModel.text, '原有任务');
  plugins.task({ dialogueKind: 'error', home: 'b' });
  t.mock.timers.tick(61000);
  assert.equal(plugins.pending.size, 0);
  assert.equal(b.pluginBubbleModel.text, '伸展');
  b.hidePluginBubble();
  for (const remaining of [12, 9, 9, 8]) {
    plugins.quota('b', { capturedAt: Date.now(), buckets: [{ id: 'x', windows: [{ id: 'week', remaining }] }] });
    b.hidePluginBubble();
  }
  assert.equal(stretch.state.frequency.low.hits, 1);
  assert.equal(b.pluginBubbleModel.text, '额度低');
});

// 随机源固定为 0.05，逐个检验组合判断与频率限制。
test('九种条件、任一匹配、冷却与每日上限', () => {
  const ctx = {
    now: Date.parse('2026-02-02T10:00:00Z'),
    zone: 'UTC',
    metrics: { count: 2, total: 500 },
    quota: 9,
    character: 'dragon',
  };
  const stats = { day: '2026-02-02', last: ctx.now - 46 * 60000, hits: 1 };
  const rule = {
    conditions: [
      { type: 'hours', start: '09:00', end: '18:00' },
      { type: 'days', days: [1] },
      { type: 'cooldown', value: 45 },
      { type: 'daily', value: 2 },
      { type: 'quota', value: 10 },
      { type: 'count', value: 2 },
      { type: 'total', value: 500 },
      { type: 'chance', value: 10 },
      { type: 'character', value: 'dragon' },
    ],
  };
  assert.equal(
    matchesRule(rule, {}, ctx, stats, () => 0.05),
    true
  );
  assert.equal(
    matchesRule(rule, {}, ctx, stats, () => 0.9),
    false
  );
  assert.equal(
    matchesRule(rule, {}, { ...ctx, quota: null }, stats, () => 0.05),
    false
  );
  rule.match = 'any';
  assert.equal(
    matchesRule(rule, {}, ctx, stats, () => 0.9),
    true
  );
  assert.equal(matchesRule(rule, {}, ctx, { ...stats, hits: 2 }), false);
  assert.equal(matchesRule(rule, {}, ctx, { ...stats, last: ctx.now }), false);
});

// 隐藏时必须两层授权才能发通知，忙碌时不借通知绕过队列。
test('隐藏、免打扰和停用时尊重两层通知开关', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const rule = item.pkg.spec.rules[0];
  const notices = [];
  host.notifyPlugin = (title, body) => notices.push([title, body]);
  item.state.settings.start = item.state.settings.end = '00:00';
  host.primary.visible = false;
  host.monitor.settings.notifications = true;
  plugins.trigger(item, rule);
  assert.equal(notices.length, 0);
  item.state.notify = true;
  plugins.trigger(item, rule);
  assert.equal(notices.length, 1);
  host.monitor.settings.notifications = false;
  plugins.trigger(item, rule);
  host.monitor.settings.notifications = true;
  host.monitor.settings.quietStart = '08:00';
  host.monitor.settings.quietEnd = '08:00';
  plugins.trigger(item, rule);
  assert.equal(notices.length, 1);
  await plugins.invoke(item, 'drink', host.primary);
  assert.equal(item.records.length, 1);
  assert.equal(host.primary.pluginBubbleVisible, undefined);
});

// 第三方及官方声音使用当前包的随机资源地址，遵守全局与插件两个音量开关。
test('插件声音资源和音量按宿主设置执行', async (t) => {
  const { plugins, host, item } = await fixture(t);
  const pet = host.primary;
  const messages = [];
  pet.windows = new Map([['character', { webContents: { send: (...args) => messages.push(args) } }]]);
  const rule = item.pkg.spec.rules[0];
  item.state.settings.start = item.state.settings.end = '00:00';
  item.state.sound = true;
  item.state.volume = 40;
  host.monitor.settings.soundEnabled = true;
  plugins.trigger(item, rule);
  assert.equal(messages.length, 1);
  assert.equal(messages[0][0], 'dg:plugin-audio');
  assert.equal(messages[0][1].volume, .4);
  assert.ok(Buffer.isBuffer(plugins.resource(messages[0][1].url)));
  pet.hidePluginBubble();
  host.monitor.settings.soundEnabled = false;
  plugins.trigger(item, rule);
  assert.equal(messages.length, 1);
  pet.hidePluginBubble();
  host.monitor.settings.soundEnabled = true;
  item.state.sound = false;
  plugins.trigger(item, rule);
  assert.equal(messages.length, 1);
});

// 已确认的包不因源文件在预览期间被改动而改变，失败时回滚到旧的可运行版本。
test('取消、仅安装、过期预览、更新写入错误及旧版恢复', async (t) => {
  const { plugins } = await fixture(t);
  const { pluginZip, communityFiles } = await import('./fixtures/plugin-zip.js');
  const archive = path.join(plugins.store.root, 'sample.zip');
  const files = communityFiles(plugins.store.official.get(WATER_ID));
  const id = 'sample.break';
  await fs.writeFile(archive, pluginZip(files));
  const old = await plugins.previewZip(archive);
  const oldIcon = old.icon;
  assert.ok(Buffer.isBuffer(plugins.resource(oldIcon)));
  assert.equal(plugins.resource(oldIcon.replace(/\/\d+\.png$/, '/../manifest.json')), null);
  plugins.discard(old.token);
  assert.equal(plugins.resource(oldIcon), null);
  await assert.rejects(plugins.command('accept', { id, token: old.token }));
  const preview = await plugins.previewZip(archive);
  await fs.writeFile(archive, pluginZip(communityFiles(plugins.store.official.get(WATER_ID), '2.0.0')));
  await plugins.command('accept', { id, token: preview.token, enabled: false });
  const first = plugins.store.items.get(id);
  const firstIcon = plugins.describe(first.pkg, first).icon;
  assert.ok(Buffer.isBuffer(plugins.resource(firstIcon)));
  assert.equal(first.state.enabled, false);
  assert.equal(first.pkg.manifest.version, '1.0.0');
  const next = await plugins.previewZip(archive);
  const rename = fs.rename;
  const stub = t.mock.method(fs, 'rename', async (from, to) => {
    if (to === path.join(first.folder, 'state.json')) throw Error('write failed');
    return rename(from, to);
  });
  await assert.rejects(plugins.command('accept', { id, token: next.token, previous: '1.0.0' }), /write failed/);
  assert.equal(plugins.store.items.get(id), first);
  stub.mock.restore();
  await plugins.command('accept', { id, token: next.token, previous: '1.0.0', enabled: true });
  assert.equal(plugins.resource(firstIcon), null);
  assert.equal(plugins.store.items.get(id).state.enabled, false);
  assert.equal(plugins.store.items.get(id).pkg.manifest.version, '2.0.0');
  const latest = plugins.store.items.get(id);
  const latestIcon = plugins.describe(latest.pkg, latest).icon;
  await plugins.command('remove', { id });
  assert.equal(plugins.resource(latestIcon), null);
  await fs.access(archive);
  assert.ok(plugins.store.items.has(WATER_ID));
});
