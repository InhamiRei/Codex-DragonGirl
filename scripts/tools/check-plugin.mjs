import { readPluginFolder, readPluginZip } from '../../src/core/plugin-package.js';

// 作者可以离线检查文件夹或 ZIP，与龙娘实际导入使用同一个解析器。
const file = process.argv[2];
if (!file) throw Error('用法 / Usage: npm run check:plugin -- <folder|plugin.zip>');
try {
  const pkg = await (/\.zip$/i.test(file) ? readPluginZip(file) : readPluginFolder(file));
  console.log(pkg.manifest.id + ' · v' + pkg.manifest.version + ' · schema ' + pkg.manifest.schemaVersion);
  for (const field of pkg.warnings) console.warn('未知设置 / Unknown setting: ' + field);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
