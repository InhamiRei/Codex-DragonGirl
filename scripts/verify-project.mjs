import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, '.artifacts/project-audit');
await fs.mkdir(artifacts, { recursive: true });
const suite = [
  ['syntax', ['scripts/check.mjs']],
  ['unit', ['scripts/test.mjs']],
];
// Linux 独立桌面在 X11 下做窗口与统计联动验收，使用系统原生桥的平台继续跑完整桌面套件。
if (process.platform === 'linux') suite.push(['linux', ['scripts/smoke/linux-smoke.mjs']]);
else suite.push(
  ...(process.platform === 'win32' ? [['windows', ['scripts/smoke/windows-smoke.mjs']]] : [
    ['desktop', ['scripts/smoke/desktop-smoke.mjs']], ['app', ['scripts/smoke/app-smoke.mjs']],
  ]),
  ...['update', 'startup', 'position', 'follow', 'bubble', 'bubble-refresh', 'facing', 'eyes', 'blink', 'expression', 'menu', 'sad', 'account-tests', 'performance', 'audio-library']
    .map((name) => [name, [`scripts/smoke/${name}-smoke.mjs`]]),
  // 新角色从默认选择、逐帧几何与配色到眼部像素都进入正式发布验收。
  ...['character-smoke', 'dragon-config-smoke', 'maro-frame-audit', 'maro-interaction-smoke', 'maro-gaze-audit',
    'portrait-interaction-smoke']
    .map((name) => [name, [`scripts/smoke/${name}.mjs`]]),
);

// 在隔离用户目录验收插件安装和预览，以及消消乐的输入、迁移和续玩。
suite.push(['plugins', ['scripts/smoke/plugins-smoke.mjs']], ['match3', ['scripts/smoke/match3-smoke.mjs']]);
// 同时运行独立目录、单图角色及隔离页面的跨版本替换测试。
suite.push(['build-plugins', ['scripts/release/plugin-dist.mjs']], ['official-channel', ['scripts/smoke/official-channel-smoke.mjs']],
  ['character-pack', ['scripts/smoke/character-pack-smoke.mjs']], ['plugin-update', ['scripts/smoke/plugin-update-smoke.mjs']]);
// 五种 API 来源都在测试目录使用模拟数据，涵盖 Linux 和 Windows 的管理窗口。
suite.push(['api-usage', ['scripts/smoke/app-smoke.mjs', '--api-sources-only']]);
// 官方账户活动使用隔离账户和日记录，核对日期缺口、零值、自动补缺和两种图表。
suite.push(['account-activity', ['scripts/smoke/account-activity-smoke.mjs']]);
// 四角色画风也适用于 Linux 独立桌面，不依赖原生跟随桥。
suite.push(['art-styles', ['scripts/smoke/art-styles-smoke.mjs']]);
// 各平台验收主题切换、六语运行和长文本排版，原生隐藏和最小化另由飘雪专项覆盖。
suite.push(['theme', ['scripts/smoke/theme-smoke.mjs']], ['i18n', ['scripts/smoke/i18n-smoke.mjs']], ['layout', ['scripts/smoke/layout-smoke.mjs']]);
if (process.platform === 'darwin') suite.push(['sidebar-snow', ['scripts/smoke/sidebar-snow-smoke.mjs']]);

// 桌面检查串行运行，避免测试窗口互抢焦点；独立检查失败后仍继续收集其他结果。
async function verify(name, args) {
  const started = Date.now();
  let output = '';
  const child = spawn(process.execPath, args, { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (data) => { output += data; });
  child.stderr.on('data', (data) => { output += data; });
  const timer = setTimeout(() => child.kill(), 240000);
  let result;
  try {
    result = await new Promise((resolve) => {
      child.once('error', (error) => resolve({ code: -1, error: error.message }));
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
  } finally { clearTimeout(timer); }
  await fs.writeFile(path.join(artifacts, `${name}.log`), output);
  const passed = result.code === 0;
  console.log(`${passed ? '✓' : '✗'} ${name} · ${((Date.now() - started) / 1000).toFixed(1)} 秒`);
  if (!passed) console.error(output.slice(-4000) || result.error);
  return { name, passed, ...result, milliseconds: Date.now() - started };
}

const results = [];
for (const [name, args] of suite) results.push(await verify(name, args));
const passed = results.every((result) => result.passed);
await fs.writeFile(path.join(artifacts, 'verification.json'), JSON.stringify({ passed, platform: process.platform, results }, null, 2));
console.log(`项目检查${passed ? '全部通过' : '存在失败'}：${results.filter((result) => result.passed).length} / ${results.length}，日志位于 .artifacts/project-audit/。`);
if (!passed) process.exitCode = 1;
