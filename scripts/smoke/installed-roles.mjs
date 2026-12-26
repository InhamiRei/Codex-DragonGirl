import fs from 'node:fs/promises';
import path from 'node:path';
import { OfficialChannel } from '../../src/core/official-channel.js';
import { PluginStore } from '../../src/core/plugin-store.js';
import { out } from '../release/plugin-dist.mjs';

// 对照旧版全部造型的用例明确准备三位已安装角色。全新安装由独立目录用例验证。
export async function installRoleFixtures(env) {
  const directory = env.DRAGONGIRL_DATA_DIR;
  if (!env.DRAGONGIRL_TEST_EXECUTABLE && !env.DG_PLUGIN_DEV_DIRECTORY) return;
  const config = JSON.parse(await fs.readFile(path.join(out, 'plugin-channel.json')));
  const mirror = path.join(out, 'public');
  env.DG_PLUGIN_MIRROR = mirror;
  const channel = new OfficialChannel(config, { hostVersion: '1.10.6', directory, mirror });
  const store = new PluginStore(directory, null, channel);
  await store.load();
  for (const entry of channel.entries.values()) {
    if (entry.kind !== 'portrait' || store.items.has(entry.id)) continue;
    const pkg = await channel.download(entry, AbortSignal.timeout(30000));
    await store.install(pkg, true);
  }
}
