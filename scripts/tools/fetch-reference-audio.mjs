import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { AUDIO_FILES, AUDIO_SOURCE } from '../../src/shared/audio-library.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const cache = path.join(root, '.artifacts/reference-audio');

// 缓存、固定的 Git 原始对象与远端回退均要求清单中的长度和 SHA-256 完全一致。
function matches(file, bytes) {
  return bytes?.length === file.bytes && createHash('sha256').update(bytes).digest('hex') === file.sha256;
}

// 原声已在仓库中按原字节保存。按上游对象编号独立取样，避免直接把待测工作区文件当作基准。
async function reference(file) {
  if (!/^[a-f0-9]{40}$/.test(file.gitBlob)) throw Error('原声编号无效：' + file.sourceFile);
  const result = spawnSync('git', ['cat-file', 'blob', file.gitBlob], {
    cwd: root, windowsHide: true, maxBuffer: file.bytes + 1024, timeout: 10000,
  });
  if (result.status === 0) return result.stdout;
  // 没有 Git 对象库的源码归档仍可使用原先固定到上游提交的地址。
  if (process.argv.includes('--offline')) throw Error('缺少原声 Git 对象：' + file.sourceFile);
  const response = await fetch(file.sourceUrl, { redirect: 'error', signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw Error('音频下载失败：' + file.sourceFile);
  return Buffer.from(await response.arrayBuffer());
}

// 不覆盖已通过校验的缓存，也不在验证失败时留下半个音效。
await fs.mkdir(cache, { recursive: true });
for (const file of AUDIO_FILES) {
  const target = path.join(cache, file.sourceFile);
  const existing = await fs.readFile(target).catch(() => null);
  if (matches(file, existing)) continue;
  const bytes = await reference(file);
  if (!matches(file, bytes)) throw Error('音频摘要不符：' + file.sourceFile);
  const temporary = target + '.' + process.pid + '.tmp';
  await fs.writeFile(temporary, bytes, { mode: 0o600 });
  await fs.rename(temporary, target);
}
await fs.writeFile(path.join(cache, 'manifest.json'), JSON.stringify({ ...AUDIO_SOURCE, files: AUDIO_FILES }, null, 2));
console.log('原项目九个音效的长度与 SHA-256 均已核验。');
