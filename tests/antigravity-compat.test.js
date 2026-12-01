import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { ANTIGRAVITY } from '../src/core/antigravity.js';
import { discoverHomes, homeId } from '../src/core/instances.js';
import { normalizeSettings } from '../src/core/settings.js';
import { Monitor } from '../src/main/monitor.js';

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-antigravity-compat-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true, maxRetries: 3 }));
  return fs.realpath(directory);
}

function mockSpawn(t, implementation) {
  const spawn = t.mock.method(childProcess, 'spawn', implementation);
  syncBuiltinESMExports();
  t.after(() => { spawn.mock.restore(); syncBuiltinESMExports(); });
  return spawn;
}

test('CODEX_HOME 与 Antigravity 目录分别归入正确的实例', async (t) => {
  const directory = await fixture(t);
  const defaultCodex = path.join(directory, '.codex');
  const configuredCodex = path.join(directory, 'configured-codex');
  const antigravity = path.join(directory, '.gemini', 'antigravity');
  await fs.mkdir(defaultCodex);
  await fs.mkdir(configuredCodex);
  const processes = [
    { pid: 10, home: configuredCodex },
    { pid: 11, home: antigravity, provider: ANTIGRAVITY },
  ];
  const settings = normalizeSettings();
  const codex = await discoverHomes(settings, processes, directory, configuredCodex);
  assert.deepEqual(codex.map(({ home }) => home), [defaultCodex, configuredCodex]);
  assert.equal(codex[1].origin, '环境变量');
  assert.equal(codex[1].id, homeId(configuredCodex));
  assert.deepEqual(codex[1].processes, [processes[0]]);

  // 刚开启接入且 sidecar 尚未创建目录时，仍应列出 Antigravity 实例。
  const both = await discoverHomes(settings, processes, directory, configuredCodex, antigravity);
  assert.deepEqual(both.slice(0, 2), codex);
  assert.equal(both[2].home, antigravity);
  assert.equal(both[2].provider, ANTIGRAVITY);
  assert.equal(both[2].id, homeId(`${ANTIGRAVITY}:${antigravity}`));
  assert.deepEqual(both[2].processes, [processes[1]]);
});

test('Linux 正常启动读取 CODEX_HOME，窗口桥和 Antigravity 保持关闭', async (t) => {
  const directory = await fixture(t);
  const configuredCodex = path.join(directory, 'configured-codex');
  await fs.mkdir(configuredCodex);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const priorConfiguredHome = process.env.CODEX_HOME;
  Object.defineProperty(process, 'platform', { value: 'linux' });
  process.env.CODEX_HOME = configuredCodex;
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    if (priorConfiguredHome === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = priorConfiguredHome;
  });
  t.mock.method(os, 'homedir', () => directory);
  const spawn = mockSpawn(t, () => { throw new Error('Linux 不应启动窗口桥'); });
  const monitor = new Monitor(path.join(directory, 'app'), { accountReader: async () => ({}) });
  try {
    await monitor.settingsStore.save({ mode: 'follow', multiplePets: true, antigravityEnabled: true });
    await monitor.start();
    const state = monitor.snapshot();
    assert.equal(state.settings.mode, 'desktop');
    assert.equal(state.settings.multiplePets, false);
    assert.equal(state.nativeDesktop, false);
    assert.equal(state.antigravitySupported, false);
    assert.equal(monitor.antigravityTimer, undefined);
    assert.deepEqual(state.instances.map(({ home, provider }) => [home, provider]), [[configuredCodex, undefined]]);
    monitor.focus(state.instances[0].id);
    monitor.requestPermission();
    assert.equal(await monitor.focusCompletedHost(1, 2, '3'), false);
    assert.equal(spawn.mock.callCount(), 0);
  } finally {
    await monitor.stop();
  }
});

test('Windows 窗口桥在启停 Antigravity 时保留所有者与管道', { skip: process.platform !== 'win32' }, async (t) => {
  const directory = await fixture(t);
  t.mock.method(os, 'homedir', () => directory);
  const stopped = [];
  const spawn = mockSpawn(t, () => {
    const bridge = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
    bridge.kill = () => {
      stopped.push(bridge);
      bridge.stdin.destroy();
      bridge.stdout.destroy();
      bridge.emit('close');
    };
    return bridge;
  });
  const monitor = new Monitor(path.join(directory, 'app'));
  try {
    await monitor.start();
    assert.equal(monitor.snapshot().antigravitySupported, true);
    await monitor.saveSettings({ ...monitor.settings, antigravityEnabled: true }, { refreshUsage: false });
    assert.deepEqual(monitor.instances.map(({ provider }) => provider), [ANTIGRAVITY]);
    await monitor.saveSettings({ ...monitor.settings, antigravityEnabled: false }, { refreshUsage: false });
    assert.deepEqual(monitor.instances, []);
    const owner = ['--owner', String(process.pid)];
    const calls = spawn.mock.calls;
    assert.deepEqual(calls.map(({ arguments: [, args] }) => args), [owner, ['--antigravity', ...owner], owner]);
    for (const { arguments: [file, , options] } of calls) {
      assert.ok(file.endsWith(path.join('native', 'bin', 'dragongirl-native.exe')));
      assert.deepEqual(options.stdio, ['pipe', 'pipe', 'ignore']);
    }
    assert.deepEqual(stopped, calls.slice(0, 2).map(({ result }) => result));
    assert.equal(monitor.native, calls[2].result);
  } finally {
    await monitor.stop();
  }
});
