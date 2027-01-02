import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { pluginZip } from '../../tests/fixtures/plugin-zip.js';
import { GAME_VERSION } from '../../plugins/match3/shared/match3.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = path.join(root, '.artifacts/refactor/v1.10.5');
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-upgrade-data-'));
const water = 'official.water', game = 'official.match3', sample = 'example.eye-break';
const preferences = path.join(directory, 'preferences.json');
const database = path.join(directory, 'usage.sqlite');

// 用指定版本自己的读写器建立和重开数据，不把真实用户目录作为参数。
async function runtime(base, bundled) {
  // 动态加载仅使用仓库指定的固定路径。
  const load = name => import(pathToFileURL(path.join(base, 'src', name)).href);
  const { PluginManager } = await load('main/plugins.js');
  const { SettingsStore } = await load('core/settings.js');
  const { Ledger } = await load('core/ledger.js');
  const { StateStore } = await load('main/state-store.js');
  const settings = new SettingsStore(directory);
  // 空桌宠替身仅提供菜单刷新，升级测试不操作系统窗口。
  const host = { primary: { updateMenu() {} }, pets: new Map(), monitor: { directory, settings: await settings.load() } };
  const plugins = new PluginManager(host, path.join(base, bundled));
  await plugins.start();
  assert.deepEqual(plugins.store.warnings, []);
  return { plugins, settings, state: new StateStore(preferences), ledger: new Ledger(database) };
}

// 同一份旧版数据在新版首次启动、重启后都要逐项核对。
async function verify(expected, round) {
  const { plugins, settings, state, ledger } = await runtime(root, 'plugins');
  try {
    // 逐项保留旧版偏好。新增设置单独列出预期值，避免套用新版默认值掩盖意外开启。
    assert.deepEqual(settings.value, {
      ...expected.settings,
      // 老版本从未授予发送权限，首次迁移和重启都不自动选择目标。
      autoResumeEnabled: false, autoResumeLimit: 1, autoResumeDelay: 30, autoResumeMessage: '继续', autoResumeSince: 0,
      statusTap: true, statusSuccess: true, statusFailure: true,
      // 旧版没有套装选择。升级和重启后都不替用户换装，首次穿上之前也不能生成专属偏好。
      dragonCosplayId: 'off',
      // 旧用户保持经典触发与场景映射，不随版本升级自动开启新手势。
      actionPreset: 'classic', actionWink: 'wink', actionThink: 'think', actionCommand: 'command',
      actionRead: 'read', actionWrite: 'write', actionCompact: 'compact', actionPaint: 'paint', actionSkill: 'skill',
      actionSearch: 'search', actionComputer: 'computer', actionWaiting: 'badge', actionSuccess: 'success',
      idleFaceCycle: false, idleFaceBlinks: 3, idleFaceRandom: false, idleActionRandom: false,
      idleActionBlinks: 3, idleOverridesStatus: false, statusOverridesIdle: true, statusSessionPriority: false,
      statusWink: true, statusThink: true, statusStopped: false, statusCooldown: true,
      statusRead: true, statusWrite: true, statusCompact: false, statusPaint: true,
      statusSweat: false, statusCircles: false,
      statusSkill: false, statusSearch: true, statusCommand: true, statusComputer: true, statusSummon: false,
    });
    assert.equal(Object.hasOwn(settings.value,'femmeActions'),false);
    assert.deepEqual(await state.load(), expected.state);
    assert.deepEqual(ledger.db.prepare('SELECT * FROM events').all(), expected.events);
    const drink = plugins.store.items.get(water);
    assert.deepEqual(drink.state, expected.water);
    assert.deepEqual(drink.records, expected.records);
    const current = plugins.store.items.get(game);
    assert.equal(current.folder, expected.gameFolder);
    const session = plugins.describe(current.pkg, current).match3.session;
    const opened = await plugins.command('match3-open', { id: game, session });
    assert.equal(opened.bossMode, false);
    // 冰层扩展仅升级存档版本，不重抽任何旧棋子或重新结算本关分数。
    assert.deepEqual(opened.game, { ...expected.board, version: GAME_VERSION });
    if (round === 1) {
      assert.ok(plugins.store.retained.has(sample));
      const preview = await plugins.previewZip(expected.archive);
      await plugins.command('accept', { id: sample, token: preview.token, enabled: true });
    }
    assert.deepEqual(plugins.store.items.get(sample).records, expected.community);
    console.log('v1.10.5 隔离数据核对通过，第 ' + round + ' 次启动');
  } finally {
    await plugins.stop();
    ledger.close();
  }
}

try {
  const pkg = JSON.parse(await fs.readFile(path.join(baseline, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.10.5');
  const { plugins, settings, state, ledger } = await runtime(baseline, 'assets/plugins');
  const expected = {};
  try {
    // 真实旧版生成偏好、跨月打卡、已停用插件、未完棋局和保留的社区数据。
    expected.settings = await settings.save({ timezone: 'Asia/Tokyo', locale: 'zh-CN', volume: 0.34, mode: 'desktop' });
    await state.save({ version: 1, scale: 1.2, snapEnabled: false, speechEnabled: true });
    expected.state = await state.load();
    ledger.db.prepare('INSERT INTO events (key, home, thread, time, total_tokens) VALUES (?, ?, ?, ?, ?)').run(
      'fixture', 'test', 'usage', 1700000000000, 12345);
    expected.events = ledger.db.prepare('SELECT * FROM events').all();
    await plugins.command('install', { id: water });
    await plugins.command('settings', { id: water, settings: { cup: 425 }, volume: 38, sound: true, notify: true });
    for (const time of [Date.UTC(2025, 0, 31), Date.UTC(2025, 1, 1)])
      await plugins.command('backfill', { id: water, amount: 325, time });
    await plugins.command('toggle', { id: water, enabled: false });
    const drink = plugins.store.items.get(water);
    expected.water = drink.state;
    expected.records = drink.records;
    await plugins.command('install', { id: game });
    const current = plugins.store.items.get(game);
    expected.gameFolder = current.folder;
    const session = plugins.describe(current.pkg, current).match3.session;
    const opened = await plugins.command('match3-open', { id: game, session });
    await plugins.command('match3-boss-mode', { id: game, session, enabled: false });
    const { findMove } = await import(pathToFileURL(path.join(baseline, 'src/shared/match3.js')).href);
    const [first, second] = findMove(opened.game.board);
    const move = await plugins.command('match3-move', { id: game, session, first, second, revision: opened.revision });
    expected.board = move.game;
    assert.ok(expected.board.score > 0);
    const entries = new Map();
    for (const name of ['manifest.json', 'rules.json'])
      entries.set(name, await fs.readFile(path.join(baseline, 'examples/plugins/eye-break', name)));
    expected.archive = path.join(directory, 'original.zip');
    await fs.writeFile(expected.archive, pluginZip(entries));
    const preview = await plugins.previewZip(expected.archive);
    await plugins.command('accept', { id: sample, token: preview.token, enabled: true });
    await plugins.command('backfill', { id: sample, time: Date.UTC(2025, 0, 1), amount: 1 });
    expected.community = plugins.store.items.get(sample).records;
    await plugins.command('remove', { id: sample, keepData: true });
  } finally {
    await plugins.stop();
    ledger.close();
  }
  await verify(expected, 1);
  await verify(expected, 2);
} finally {
  await fs.rm(directory, { recursive: true, force: true });
}
