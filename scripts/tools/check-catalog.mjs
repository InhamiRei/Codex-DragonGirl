import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { OFFICIAL_PLUGINS, readPluginFolder } from '../../src/core/plugin-package.js';
import { officialFiles } from '../../src/core/official-plugins.js';

// 发布前验证实际插件目录与注册表双向对应，防止新插件遗漏注册或只在源码可用。
export async function checkCatalog(root) {
  const folders = await fs.readdir(path.join(root, 'plugins'), { withFileTypes: true });
  assert.deepEqual(folders.filter(f => f.isDirectory()).map(f => f.name).sort(), Object.values(OFFICIAL_PLUGINS).sort());
  for (const [id, folder] of Object.entries(OFFICIAL_PLUGINS)) {
    const pkg = await readPluginFolder(path.join(root, 'plugins', folder, 'package'), id);
    assert.deepEqual(pkg.warnings, []);
  }
  for (const file of officialFiles) assert.ok((await fs.lstat(path.join(root, file))).isFile(), file);
  for (const name of ['eye-break', 'focus']) {
    const sample = await readPluginFolder(path.join(root, 'examples/plugins', name));
    assert.deepEqual(sample.warnings, []);
  }
}
