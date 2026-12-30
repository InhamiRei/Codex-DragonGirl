import './require-test-desktop.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { waitForTestExit } from './test-process.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const artifacts = path.join(root, '.artifacts/project-audit');
await fs.mkdir(artifacts, { recursive: true });
// 同一台桌面保持串行，托管机可按组独立运行。默认命令仍执行当前平台的全部用例。
const core = [
  ['syntax', ['scripts/check.mjs']],
  ['unit', ['scripts/test.mjs', '--require-desktop']],
];
const interaction = [], characters = [], plugins = [];
// Linux 独立桌面在 X11 下做窗口与统计联动验收，使用系统原生桥的平台继续跑完整桌面套件。
if (process.platform === 'linux') core.push(['linux', ['scripts/smoke/linux-smoke.mjs']]);
else {
  // Windows 的输入栏定位可在托管机测试。macOS 实际窗口捕获需另用已获录屏权限的独立测试机。
  core.push(...(process.platform === 'win32' ? [
    ['windows', ['scripts/smoke/windows-smoke.mjs']], ['composer', ['scripts/smoke/composer-usage-smoke.mjs']],
  ] : [
    ['desktop', ['scripts/smoke/desktop-smoke.mjs']], ['app', ['scripts/smoke/app-smoke.mjs']],
  ]));
  core.push(...['update', 'startup', 'position', 'follow', 'bubble', 'bubble-refresh']
    .map((name) => [name, [`scripts/smoke/${name}-smoke.mjs`]]));
  interaction.push(...['facing', 'eyes', 'blink', 'expression', 'typing', 'menu', 'sad', 'account-tests', 'performance', 'audio-library']
    .map((name) => [name, [`scripts/smoke/${name}-smoke.mjs`]]));
  // 新角色从默认选择、逐帧几何与配色到眼部像素都进入正式发布验收。
  characters.push(...['character-smoke', 'dragon-config-smoke', 'maro-frame-audit', 'maro-interaction-smoke', 'maro-gaze-audit',
    'portrait-interaction-smoke']
    .map((name) => [name, [`scripts/smoke/${name}.mjs`]]));
}

// 在隔离用户目录验收插件安装和预览，以及消消乐的输入、迁移和续玩。
plugins.push(['plugins', ['scripts/smoke/plugins-smoke.mjs']], ['match3', ['scripts/smoke/match3-smoke.mjs']]);
// 同时运行独立目录、单图角色及隔离页面的跨版本替换测试。
plugins.push(['build-plugins', ['scripts/release/plugin-dist.mjs']], ['official-channel', ['scripts/smoke/official-channel-smoke.mjs']],
  ['character-pack', ['scripts/smoke/character-pack-smoke.mjs']], ['plugin-update', ['scripts/smoke/plugin-update-smoke.mjs']]);
// 五种 API 来源都在测试目录使用模拟数据，涵盖 Linux 和 Windows 的管理窗口。
plugins.push(['api-usage', ['scripts/smoke/app-smoke.mjs', '--api-sources-only']]);
// 官方账户活动使用隔离账户和日记录，核对日期缺口、零值、自动补缺和两种图表。
plugins.push(['account-activity', ['scripts/smoke/account-activity-smoke.mjs']]);
// 四角色画风也适用于 Linux 独立桌面，不依赖原生跟随桥。
plugins.push(['art-styles', ['scripts/smoke/art-styles-smoke.mjs']]);
// 各平台验收主题切换、六语运行和长文本排版，原生隐藏和最小化另由飘雪专项覆盖。
plugins.push(['theme', ['scripts/smoke/theme-smoke.mjs']], ['i18n', ['scripts/smoke/i18n-smoke.mjs']], ['layout', ['scripts/smoke/layout-smoke.mjs']]);
if (process.platform === 'darwin') plugins.push(['sidebar-snow', ['scripts/smoke/sidebar-snow-smoke.mjs']]);

// 未知或平台不支持的分组须明确报错，防止空跑被当作通过。
const groups = { core, interaction, characters, plugins };
const selection = process.argv[2] ?? 'all';
const suite = selection === 'all' ? Object.values(groups).flat() : groups[selection];
if (!Array.isArray(suite) || !suite.length) throw Error('无效的桌面验收分组 ' + selection);

// 桌面检查串行运行，避免测试窗口互抢焦点；独立检查失败后仍继续收集其他结果。
async function verify(name, args) {
  const started = Date.now();
  console.log('开始验收', name);
  // 直接写入单项日志。即使 Electron 的后代进程仍持有输出描述符，也不会阻止父任务结束。
  const file = path.join(artifacts, `${name}.log`);
  const output = await fs.open(file, 'w', 0o600);
  let result;
  try {
    const child = spawn(process.execPath, args, { cwd: root, env: process.env, stdio: ['ignore', output.fd, output.fd] });
    result = await waitForTestExit(child);
  } finally {
    await output.close();
  }
  if (result.timedOut) console.error('单项验收超过四分钟', name);
  const passed = !result.timedOut && result.code === 0;
  console.log(`${passed ? '✓' : '✗'} ${name} · ${((Date.now() - started) / 1000).toFixed(1)} 秒`);
  if (!passed) console.error((await fs.readFile(file, 'utf8')).slice(-4000) || result.error || result.signal);
  return { name, passed, ...result, milliseconds: Date.now() - started };
}

const results = [];
// 每个步骤结束立即保存，运行器如被中止，已完成项仍可核查。缺项永远不能通过。
let passed = false;
for (const [name, args] of suite) {
  results.push(await verify(name, args));
  passed = results.length === suite.length && results.every((result) => result.passed);
  await fs.writeFile(path.join(artifacts, 'verification.json'), JSON.stringify({
    passed, platform: process.platform, selection, expected: suite.length, results,
  }, null, 2));
}
console.log(`项目检查${passed ? '全部通过' : '存在失败'}：${results.filter((result) => result.passed).length} / ${results.length}，日志位于 .artifacts/project-audit/。`);
if (!passed) process.exitCode = 1;
