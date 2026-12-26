import fs from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// 命令行与完整验收复用同一份递归清单，排除夹具和未命名脚本。
const cwd = fileURLToPath(new URL('../', import.meta.url));
const cases = (await Array.fromAsync(fs.glob('tests/**/*.test.js', { cwd }))).sort();
if (!cases.length) throw Error('未找到测试文件，请检查 tests 目录。');
console.log('运行测试文件数：' + cases.length);
const result = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...cases], { cwd, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
