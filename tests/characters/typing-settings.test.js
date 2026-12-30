import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { normalizeSettings, SettingsStore } from '../../src/core/settings.js';

test('敲键盘默认开启，旧设置和无效导入值不会关闭该动作', () => {
  assert.equal(normalizeSettings().typingEnabled, true);
  assert.equal(normalizeSettings({ idleActionCycle: false, motion: false }).typingEnabled, true);
  assert.equal(normalizeSettings({ typingEnabled: 'false' }).typingEnabled, true);
  assert.equal(normalizeSettings({ typingEnabled: false }).typingEnabled, false);
});

test('单独关闭敲键盘后重启仍保留偏好，其他动作开关不受影响', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-typing-settings-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new SettingsStore(directory);
  await store.save({ typingEnabled: false, idleActionCycle: true });
  const restored = await new SettingsStore(directory).load();
  assert.equal(restored.typingEnabled, false);
  assert.equal(restored.idleActionCycle, true);
  assert.equal(restored.motion, true);
  assert.equal(restored.expressionsEnabled, true);
});
