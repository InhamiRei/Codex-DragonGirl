// 夹具与跨平台发布工具共用同一个 ZIP 写入器。
export { pluginZip } from '../../scripts/tools/plugin-zip.mjs';

// 将官方示例改成独立的测试作者包，用来测试身份、版本和更新。
export function communityFiles(pkg, version = '1.0.0') {
  const files = new Map(pkg.files);
  files.set(
    'manifest.json',
    Buffer.from(JSON.stringify({ ...pkg.manifest, id: 'sample.break', name: '活动一下', version }))
  );
  return files;
}
