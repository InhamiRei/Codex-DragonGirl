import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copyReleasePayload, readReleaseVersion, verifyReleasePayload } from '../scripts/release-payload.mjs';
import { characterById } from '../src/shared/characters.js';
import { COMPANION_GEAR } from '../src/shared/companion-gear.js';

const root = fileURLToPath(new URL('../', import.meta.url));

test('Linux 发布目录包含 Gemini 与 Claude 的装备、演出素材和署名', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-companion-release-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const application = path.join(directory, 'resources', 'app');
  const version = await readReleaseVersion(root);
  await copyReleasePayload(root, application, null);
  await verifyReleasePayload(root, application, version, null);

  const artwork = ['gemini', 'claude'].flatMap((id) => {
    const { image, avatar } = characterById(id);
    const gear = COMPANION_GEAR.get(id).flatMap(({ choices }) =>
      choices.flatMap(({ icon, image }) => image ? [icon, image] : [icon]));
    return [image, avatar, ...gear];
  });
  for (const file of [
    ...artwork,
    'assets/characters/gemini/bump-impact.webp',
    'assets/characters/gemini/gear/pixel/spin.webp',
    'assets/characters/claude/gear/death-note/ryuk.webp',
    'assets/characters/claude/CREDITS.txt',
  ]) await fs.access(path.join(application, file));
  await assert.rejects(fs.access(path.join(application, 'native')), { code: 'ENOENT' });
});
