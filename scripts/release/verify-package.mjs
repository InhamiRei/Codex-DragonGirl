import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { verifyMacBundleVersion, verifyReleaseFile, verifyReleasePayload } from './release-payload.mjs';
import { requireTestDesktop } from '../test-environment.mjs';

// 单独验签不启动桌面应用。完整验收必须在读取清单和挂载映像前通过环境检查。
const archivesOnly = process.argv.includes('--archives-only');
if (!archivesOnly) requireTestDesktop();
const root = process.cwd(),
  output = path.join(root, 'output'),
  manifest = JSON.parse(await fs.readFile(path.join(output, 'release-manifest.json'), 'utf8')),
  temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dragongirl-install-check-'));
let mounted = false;
// 每个外部工具都使用独立参数数组，保存输出便于检查失败原因。
function run(command, args, env = process.env) {
  const result = spawnSync(command, args, { encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0)
    throw new Error(`${path.basename(command)}: ${result.stderr || result.stdout}`);
  return result.stdout;
}
// CI 校验发行文件与签名，完整桌面场景继续使用同一个已解压的成品。
const archiveChecks = [
  'ZIP 与 DMG SHA-256',
  '安装包源码一致',
  '深度签名校验',
  'DMG 完整性与只读挂载',
  'Applications 安装入口',
  '磁盘映像中英文安装说明',
  '应用和两个原生组件包含 ARM64',
];

// 完整验收从解包成品启动原生窗口，插件与棋盘测试使用各自的隔离用户目录。
function verifyDesktop(exe) {
  const env = { ...process.env, DRAGONGIRL_TEST_EXECUTABLE: exe };
  for (const script of [
    'official-channel-smoke.mjs', 'character-pack-smoke.mjs', 'plugins-smoke.mjs', 'app-smoke.mjs', 'account-activity-smoke.mjs', 'theme-smoke.mjs', 'startup-smoke.mjs', 'startup-open-smoke.mjs', 'position-smoke.mjs', 'bubble-smoke.mjs',
    'update-smoke.mjs', 'follow-smoke.mjs', 'bubble-refresh-smoke.mjs', 'facing-smoke.mjs', 'menu-smoke.mjs',
    'eyes-smoke.mjs', 'blink-smoke.mjs', 'expression-smoke.mjs', 'sad-smoke.mjs', 'account-tests-smoke.mjs',
    'performance-smoke.mjs', 'audio-library-smoke.mjs', 'character-smoke.mjs', 'dragon-config-smoke.mjs',
    'maro-frame-audit.mjs', 'maro-interaction-smoke.mjs', 'maro-gaze-audit.mjs', 'portrait-interaction-smoke.mjs',
  ]) console.log(run(process.execPath, [path.join(root, 'scripts/smoke', script)], env).trim());
  // 五种 API 来源与真实会话结算使用独立夹具，直接在同一成品上验收。
  console.log(run(process.execPath, [path.join(root, 'scripts/smoke', 'app-smoke.mjs'), '--api-sources-only'], env).trim());
  return [
    '脱离工程目录启动',
    '官方插件安装、打卡、统计及社区 ZIP 离线预览和更新',
    '官方消消乐素材、旧档迁移、离线游玩与卸载重装',
    '主题切换、保存重启和 macOS 原生按钮安全区',
    '五实例完整界面测试',
    '本机累计、独立官方日用量、账户切换与热力图和折线图',
    '原生启动助手完整性与静默联动入口',
    '位置保存与重启恢复、内置音效离线可用',
    '三分钟音效导入、波形裁剪与播放、修复及升级后保留音效分配',
    '中转站凭据配置、主任务自动结算、账户总览及两种用量气泡',
    '四档显示比例下双额度完整且无原生滚动条',
    '周额度耗尽时 5h 同步归零、按桶隔离并在恢复后回升，月日使用点号',
    '跟随窗口遮挡与最小化恢复、连续置前无闪烁',
    '气泡刷新保持连续显示、文字位置与长内容阅读进度',
    '拖拽松手自动朝向、镜像命中与动画偏好',
    '安装包成功与失败表情、素材加载和自动恢复',
    '原生菜单四角完整展开、二级输入与人物窗口几何稳定',
    '账号测智界面与本地协议',
    '后台刷新复用节点与菜单、常驻气泡和账号状态及时更新',
    '首次默认龙娘、角色切换与工作中手动捋发',
    '实际安装包侧栏版本、陪伴配置切换与原版部件、龙娘瞳色与重启恢复',
    '更新窗口、百分比同步与后台下载完成',
    '重置卡悬停、滚动跟随、键盘访问、滚出视口与后台刷新',
    '三十帧原生 1254 像素、配色与尺寸一致、低头抬头平滑',
    '四个角色的眨眼与视线、麻吕眼眶和脸部逐像素保持固定',
    '可可萝和康娜的完成、失败与任务台词',
  ];
}

try {
  for (const file of manifest.files) await verifyReleaseFile(output, file);
  const zip = manifest.files.find((f) => f.name.endsWith('.zip')),
    dmg = manifest.files.find((f) => f.name.endsWith('.dmg'));
  // 直接核对压缩包目录，解压之后便无法可靠发现构建机的附属元数据是否被一同分发。
  const entries = run('/usr/bin/unzip', ['-Z1', path.join(output, zip.name)]).split('\n');
  if (entries.some((entry) => entry.startsWith('__MACOSX/'))) throw new Error('ZIP 包含多余的 macOS 附属元数据');
  run('/usr/bin/ditto', ['-x', '-k', path.join(output, zip.name), temp]);
  const application = path.join(temp, 'Codex 龙娘.app'),
    code = path.join(application, 'Contents/Resources/app');
  verifyMacBundleVersion(application, manifest.version);
  await verifyReleasePayload(root, code, manifest.version);
  const exe = path.join(application, 'Contents/MacOS/CodexDragonGirl');
  // 先传文件再传架构，兼容 CI 上 Xcode 16 的 lipo 与本机较新的工具链。
  for (const binary of [exe, path.join(code, 'native/bin/dragongirl-native'), path.join(code, 'native/bin/dragongirl-startup')])
    run('/usr/bin/lipo', [binary, '-verify_arch', 'arm64']);
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', application]);
  run('/usr/bin/hdiutil', ['verify', path.join(output, dmg.name)]);
  const mount = path.join(temp, 'mounted');
  await fs.mkdir(mount);
  run('/usr/bin/hdiutil', [
    'attach',
    path.join(output, dmg.name),
    '-readonly',
    '-nobrowse',
    '-mountpoint',
    mount,
  ]);
  mounted = true;
  verifyMacBundleVersion(path.join(mount, 'Codex 龙娘.app'), manifest.version);
  await verifyReleasePayload(root, path.join(mount, 'Codex 龙娘.app/Contents/Resources/app'), manifest.version);
  await fs.access(path.join(mount, 'Codex 龙娘.app/Contents/MacOS/CodexDragonGirl'));
  if ((await fs.readlink(path.join(mount, 'Applications'))) !== '/Applications')
    throw new Error('安装快捷入口错误');
  // 从只读挂载点检查真实交付的说明，避免打包时遗漏语言入口或签名提示。
  const guide = await fs.readFile(path.join(mount, 'README.txt'), 'utf8');
  for (const text of ['Codex 龙娘.app', 'Applications', 'Interface language', '界面语言', 'not been notarized', '未经过 Apple 公证']) {
    if (!guide.includes(text)) throw new Error('macOS 安装说明缺少 ' + text);
  }
  run('/usr/bin/codesign', ['--verify', '--deep', '--strict', path.join(mount, 'Codex 龙娘.app')]);
  run('/usr/bin/hdiutil', ['detach', mount]);
  mounted = false;
  const result = {
    passed: true,
    version: manifest.version,
    signature: 'ad-hoc verified',
    notarized: false,
    scope: archivesOnly ? 'archives' : 'desktop',
    checks: archivesOnly ? archiveChecks : [...archiveChecks, ...verifyDesktop(exe)],
  };
  await fs.writeFile(
    path.join(output, 'installation-verification.json'),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
} finally {
  if (mounted)
    try {
      run('/usr/bin/hdiutil', ['detach', path.join(temp, 'mounted')]);
    } catch {}
  await fs.rm(temp, { recursive: true, force: true });
}
