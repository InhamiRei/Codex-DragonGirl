import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyReleasePayload, readReleaseVersion, verifyReleasePayload } from '../scripts/release-payload.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

test('Antigravity sidecar 仅随 Windows 发布，Linux 包无需原生桥', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-antigravity-release-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, 'source');
  const nativeFiles = ['dragongirl-native', 'dragongirl-startup'];
  await fs.mkdir(path.join(source, 'native', 'bin'), { recursive: true });
  for (const folder of ['src', 'assets', 'integrations'])
    await fs.symlink(path.join(root, folder), path.join(source, folder), process.platform === 'win32' ? 'junction' : 'dir');
  for (const file of ['README.md', 'package.json', 'package-lock.json'])
    await fs.copyFile(path.join(root, file), path.join(source, file));
  for (const name of nativeFiles)
    for (const extension of ['', '.exe'])
      await fs.writeFile(path.join(source, 'native', 'bin', name + extension), name + extension);

  const version = await readReleaseVersion(source);
  for (const [platform, extension] of [['linux', null], ['win32', '.exe'], ['darwin', '']]) {
    const application = path.join(directory, platform, 'resources', 'app');
    await copyReleasePayload(source, application, extension);
    await verifyReleasePayload(source, application, version, extension);
    const native = path.join(application, 'native', 'bin');
    if (extension === null) {
      await assert.rejects(fs.access(native), { code: 'ENOENT' });
    } else {
      assert.deepEqual((await fs.readdir(native)).sort(), nativeFiles.map((name) => name + extension));
    }
    const plugin = path.join(application, 'integrations', 'antigravity', 'gemini-companion');
    if (platform === 'win32') {
      for (const file of ['LICENSE-AGY', 'NOTICE.md', 'plugin.json', 'sidecars/bridge/main.mjs', 'sidecars/bridge/sidecar.json'])
        await fs.access(path.join(plugin, file));
    } else {
      await assert.rejects(fs.access(path.join(application, 'integrations')), { code: 'ENOENT' });
    }
  }
});
