import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { OFFICIAL_PLUGINS, readPluginFolder } from '../../src/core/plugin-package.js';
import { publicFiles, privateFiles } from '../../plugins/match3/shared/resources.js';
import { CHARACTERS } from '../../src/shared/characters.js';

// 发布前验证实际插件目录与注册表双向对应，防止新插件遗漏注册或只在源码可用。
export async function checkCatalog(root) {
  const folders = await fs.readdir(path.join(root, 'plugins'), { withFileTypes: true });
  const required = new Set([...Object.values(OFFICIAL_PLUGINS), ...CHARACTERS.slice(1).map(role => role.id)]);
  const seen = new Set();
  // 新版官方插件由目录发现，兼容旧角色及旧存档的历史编号不可丢失。
  for (const folder of folders.filter(file => file.isDirectory())) {
    const { id } = JSON.parse(await fs.readFile(path.join(root, 'plugins', folder.name, 'package/manifest.json')));
    assert.equal(id, 'official.' + folder.name);
    assert.ok(!seen.has(id), id);
    seen.add(id);
    required.delete(folder.name);
  }
  assert.deepEqual([...required], []);
  for (const [id, folder] of Object.entries(OFFICIAL_PLUGINS)) {
    const pkg = await readPluginFolder(path.join(root, 'plugins', folder, 'package'), id);
    assert.deepEqual(pkg.warnings, []);
  }
  for (const file of [...publicFiles, ...privateFiles]) assert.ok((await fs.lstat(path.join(root, file))).isFile(), file);
  for (const name of ['eye-break', 'focus', 'character']) {
    const sample = await readPluginFolder(path.join(root, 'examples/plugins', name));
    assert.deepEqual(sample.warnings, []);
  }
}
