import assert from 'node:assert/strict';
import test from 'node:test';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import { PluginManager } from '../../src/main/plugins.js';
import { parsePlugin, readPluginFolder } from '../../src/core/plugin-package.js';
import { matchesRule } from '../../src/core/plugin-rules.js';
import { changeControl, timeLeft, settleTimer } from '../../src/shared/plugin-panel.js';
import { resolveResourcePath } from '../../src/main/resources.js';
import { pluginZip } from '../fixtures/plugin-zip.js';

const sample = await readPluginFolder('examples/plugins/focus');
const id = sample.manifest.id;
const minute = 60000;

// 只用模板生成测试包，避免测试与作者看到的示例脱节。
function files(offline, version = '1.0.0') {
  const spec = structuredClone(sample.spec);
  if (offline) spec.panel.find(c => c.id === 'focus').offline = offline;
  return encode({ ...sample.manifest, version }, spec);
}

// 同时覆盖目录校验和 ZIP 读取。
function encode(manifest, spec) {
  return new Map([['manifest.json', Buffer.from(JSON.stringify(manifest))], ['rules.json', Buffer.from(JSON.stringify(spec))]]);
}

// 使用独立主进程宿主、安装目录和可控时钟，禁止依赖真实的用户数据或休眠。
async function fixture(t, offline) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-panel-'));
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const notices = [];
  const host = {
    monitor: { directory, settings: { timezone: 'UTC' } }, pets: new Map(),
    primary: {
      visible: true, pluginBubbleModel: {}, state: { speechEnabled: true },
      // 测试桌宠不对桌面产生副作用。
      updateMenu() {},
      // 只记录可见提示的次数。
      showPluginBubble(model) { notices.push(model); },
    },
  };
  let manager;
  // 重启和初次加载使用同一个目录。
  async function start() {
    await manager?.stop();
    manager = new PluginManager(host, 'plugins');
    await manager.start();
    assert.deepEqual(manager.store.warnings, []);
  }
  // 安装前按正常流程预览 ZIP。
  async function install(version) {
    const file = path.join(directory, 'example.zip');
    await fs.writeFile(file, pluginZip(files(offline, version)));
    const pkg = await manager.previewZip(file);
    await manager.command('accept', { id, enabled: true, token: pkg.token, previous: pkg.previous });
  }
  // 保证测试结束时无后台定时器。
  t.after(async () => {
    await manager.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  await start();
  await install();
  // 每次用当前会话发起交互，过期令牌另行覆盖。
  const panel = () => manager.list().items.find(item => item.manifest.id === id).panel;
  return {
    start, install, panel, notices,
    // 只推进测试时钟，实际到期由统一调度器检查。
    advance(minutes) { now += minutes * minute; },
    // 暴露当前一次启动的管理器。
    get manager() { return manager; },
    // 真实 UI 的操作格式。
    act(control, operation, extras = {}) {
      return manager.command('panel', { id, control, operation, token: panel().token, ...extras });
    },
    // 只查询当前面板投影。
    timer() { return panel().values['timer:focus']; },
  };
}

// 默认暂停，恢复后必须由用户继续，未打开页面时到期仍能提醒。
test('默认暂停保留剩余时间，重复唤醒和结算只提示一次', async t => {
  const f = await fixture(t);
  await f.act('focus', 'start');
  f.advance(13);
  f.manager.pause();
  f.advance(20);
  f.manager.resume();
  await f.manager.store.queue;
  assert.equal(f.timer().remaining, 12 * minute);
  assert.equal(f.timer().status, 'paused');
  await f.act('focus', 'resume');
  f.advance(12);
  await f.manager.panels.sweep('tick');
  await f.manager.panels.sweep('tick');
  assert.equal(f.timer().completed, 1);
  assert.equal(f.notices.length, 1);
  await f.start();
  assert.equal(f.timer().completed, 1);
});

// 真实退出通过 stop 等待写入，检查持久化后的两个恢复分支。
for (const offline of ['pause', 'continue']) {
  test('完全退出后的恢复策略与手动暂停互不覆盖 · ' + offline, async t => {
    const f = await fixture(t, offline);
    await f.act('focus', 'start');
    f.advance(13);
    await f.manager.stop();
    f.advance(5);
    await f.start();
    assert.equal(timeLeft(f.timer(), Date.now()), (offline === 'pause' ? 12 : 7) * minute);
    if (offline === 'continue') await f.act('focus', 'pause');
    f.advance(20);
    await f.start();
    assert.equal(f.timer().status, 'paused');
    assert.equal(f.timer().completed, 0);
    await f.act('focus', 'reset');
    assert.equal(f.timer().remaining, 25 * minute);
  });
}

// 持续模式下离线到期不追发提醒，不能自动开启新的一轮。
test('持续计时在休眠或离线到期只结算一次', async t => {
  const f = await fixture(t, 'continue');
  await f.act('focus', 'start');
  f.manager.pause();
  f.advance(60);
  f.manager.resume();
  await f.manager.store.queue;
  assert.equal(f.timer().completed, 1);
  await f.start();
  assert.equal(f.timer().completed, 1);
  assert.deepEqual(f.notices, []);
});

// 开关、更新、卸载重装保留清单，旧面板不能再操作新实例。
test('待办、按钮、停用与升级遵守当前实例和控件边界', async t => {
  const f = await fixture(t, 'continue');
  const token = f.panel().token;
  await f.act('tasks', 'add', { text: '  <b>计划</b>  ' });
  const row = f.panel().values['list:tasks'][0].id;
  await f.act('tasks', 'check', { row, done: true });
  await f.act('log', 'invoke');
  await f.act('focus', 'start');
  f.advance(5);
  await f.manager.command('toggle', { id, enabled: false });
  await assert.rejects(f.act('log', 'invoke'));
  f.advance(30);
  await f.manager.command('toggle', { id, enabled: true });
  await assert.rejects(f.act('log', 'invoke', { token }));
  assert.equal(f.timer().remaining, 20 * minute);
  assert.equal(f.timer().status, 'paused');
  await f.install('1.1.0');
  await f.manager.command('remove', { id, keepData: true });
  await f.start();
  await f.install('1.1.0');
  assert.deepEqual(f.panel().values['list:tasks'], [{ id: row, text: '<b>计划</b>', done: true }]);
  assert.equal(f.manager.store.items.get(id).records.length, 1);
  await f.act('tasks', 'remove', { row });
  assert.deepEqual(f.panel().values['list:tasks'], []);
  await f.manager.command('remove', { id, keepData: false });
  await f.install();
  assert.deepEqual(f.panel().values, {});
});

// 已声明动作也需要有效的目标、令牌和参数，不能借用其他命令。
test('拒绝越界控件请求，磁盘失败后可以安全重试', async t => {
  const f = await fixture(t);
  for (const [control, op, value] of [['missing', 'add'], ['tasks', 'invoke'], ['focus', 'add'],
    ['tasks', 'add', { text: 'x'.repeat(121) }], ['tasks', 'add', { text: ' ' }],
    ['tasks', 'check', { row: 'lost', done: true }], ['focus', 'start', { token: 'expired' }]])
    await assert.rejects(f.act(control, op, value));
  const store = f.manager.store;
  const save = t.mock.method(store, 'savePanel', async () => { throw Error('磁盘已满'); });
  await assert.rejects(f.act('tasks', 'add', { text: '待办' }), /磁盘已满/);
  assert.deepEqual(f.panel().values, {});
  save.mock.restore();
  await f.act('tasks', 'add', { text: '待办' });
  assert.equal(f.panel().values['list:tasks'].length, 1);
});

// 解析器仅接收声明式面板。旧版清单不可误用新版字段。
test('面板校验提供字段位置，未声明插值保留兼容提示', () => {
  const { manifest, spec } = sample;
  for (const bad of [{ type: 'html' }, { type: 'button', command: 'unknown' }, { type: 'timer', minutes: 0, label: 't' },
    { type: 'list', label: 'li', script: 'x' }, { type: 'progress', target: '$unknown', label: 'p', metric: 'total' }])
    assert.throws(() => parsePlugin(encode(manifest, { rules: [], panel: [{ id: 'test', ...bad }] })), /panel\[0\]/);
  assert.throws(() => parsePlugin(files('bad')));
  assert.throws(() => parsePlugin(encode({ ...manifest, schemaVersion: 1 }, spec)));
  assert.throws(() => parsePlugin(encode(manifest, { ...spec, panel: [...spec.panel, spec.panel[0]] })));
  const pkg = parsePlugin(encode(manifest, { rules: [], panel: [{ id: 'a', type: 'text', text: '{settings.wrong}' }] }));
  assert.match(pkg.warnings[0], /panel\[0\].*wrong/);
  const condition = { type: 'enabled', value: '$use' };
  const configured = parsePlugin(encode({ ...manifest, settings: { use: { type: 'boolean', label: '开启', default: true } } },
    { rules: [{ id: 'one', on: 'speak', conditions: [condition], actions: [{ type: 'bubble', text: 'hi' }] }],
      panel: [{ id: 'day', type: 'text', text: 'today' }] }));
  for (const use of [true, false]) assert.equal(matchesRule(configured.spec.rules[0], { use }, { now: Date.now(), zone: 'UTC' }), use);
});

// 宿主只向页面提供已登记资源，不允许直接读取插件数据、存档代码或来源清单。
test('插件资源按文件注册，清单和主进程模块留在宿主', () => {
  const root = path.resolve('.');
  for (const name of ['main/entry.js', 'package/manifest.json', 'assets/sources.json', 'renderer/other.js'])
    assert.equal(resolveResourcePath(root, 'dragon://app/plugins/match3/' + name), null);
  assert.equal(resolveResourcePath(root, 'dragon://app/plugins/match3/renderer/entry.js'),
    path.join(root, 'plugins/match3/renderer/entry.js'));
  const list = Array(100).fill({});
  assert.throws(() => changeControl({ type: 'list' }, list, {}, { operation: 'add', text: 'full' }));
  assert.equal(settleTimer({ status: 'paused', remaining: 60 }, 1234).remaining, 60);
});
