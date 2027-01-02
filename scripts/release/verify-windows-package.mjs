import '../require-test-desktop.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { waitForTestExit } from '../test-process.mjs';
import { windowsCases, windowsInputs } from './windows-groups.mjs';
import { fileURLToPath } from 'node:url';
import { extract } from '@electron-internal/extract-zip';
import { verifyReleaseFile, verifyReleasePayload } from './release-payload.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const output = path.join(root, 'output');
const manifest = JSON.parse(await fs.readFile(path.join(output, 'release-manifest-Windows-x64.json'), 'utf8'));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), '龙娘 安装验证-'));
let verificationError;

// 仅读取 DOS 文件头和 PE 签名、架构字段，校验 Electron 主程序无需整份载入。
async function peMachine(file) {
  const handle = await fs.open(file, 'r');
  try {
    const header = Buffer.alloc(64), signature = Buffer.alloc(6);
    const dos = await handle.read(header, 0, header.length, 0);
    if (dos.bytesRead !== header.length || header.toString('ascii', 0, 2) !== 'MZ') throw new Error('DOS 文件头无效：' + file);
    const pe = await handle.read(signature, 0, signature.length, header.readUInt32LE(0x3c));
    if (pe.bytesRead !== signature.length || signature.readUInt32LE(0) !== 0x4550) throw new Error('PE 文件头无效：' + file);
    return signature.readUInt16LE(4);
  } finally { await handle.close(); }
}

try {
  const file = manifest.files.find((entry) => entry.name === `Codex-DragonGirl-${manifest.version}-Windows-x64.zip`);
  const setup = manifest.files.find((entry) => entry.name === `Codex-DragonGirl-${manifest.version}-Windows-x64-Setup.exe`);
  if (!file || !setup) throw new Error('发布清单缺少当前版本的 ZIP 或 Setup 安装包');
  // NSIS 引导程序与包内 x64 应用分别验证；引导程序本身可采用 32 位 PE 格式。
  await peMachine(await verifyReleaseFile(output, setup));
  const archive = await verifyReleaseFile(output, file);
  // 复用 Electron 下载时的 ZIP 解压库，保留中文路径，不经过系统命令的代码页转换。
  await extract(archive, { dir: temp });
  const executable = path.join(temp, manifest.executable);
  const code = path.join(path.dirname(executable), 'resources/app');
  await verifyReleasePayload(root, code, manifest.version, '.exe');
  // Windows 发行组件还需验证 PE 文件头，文件名和扩展名不能代替架构检查。
  for (const binary of [
    executable,
    ...['dragongirl-native.exe', 'dragongirl-startup.exe', 'dragongirl-mouse.node'].map(name => path.join(code, 'native/bin', name)),
  ]) {
    if (await peMachine(binary) !== 0x8664)
      throw new Error('Windows 二进制不是有效的 x64 PE 文件');
  }
  // 不同机器读取同一份 ZIP 和编译产物，每台机器串行验收一组。单机入口保持全部便携版覆盖。
  const options = process.argv.slice(2);
  if (options.length && (options.length !== 2 || options[0] !== '--group')) throw Error('用法：verify:windows [--group 分组]');
  const group = options[1];
  const cases = windowsCases(group);
  // 安装验收组直接核对解压后的说明及其编码，其他分组沿用同一个归档摘要。
  if (!group || group === 'install') {
    const guide = await fs.readFile(path.join(path.dirname(executable), 'README.txt'), 'utf8');
    if (!guide.startsWith('\ufeff')) throw new Error('Windows 双语说明缺少 UTF-8 标记');
    for (const text of ['DragonGirl.exe', 'Setup.exe', 'Interface language', '界面语言', '%APPDATA%', 'SHA-256']) {
      if (!guide.includes(text)) throw new Error('Windows 使用说明缺少 ' + text);
    }
  }
  const inputs = group ? windowsInputs(manifest) : undefined;
  const logs = path.join(root, '.artifacts/windows-audit');
  await fs.mkdir(logs, { recursive: true });
  const results = [];
  for (const [script, ...parameters] of cases) {
    const name = [script, ...parameters].join(' ');
    const log = path.join(logs, name.replaceAll(' ', '_') + '.log');
    const started = Date.now();
    console.log('验收', name);
    // 真实安装走安装器自己的进程，不能把便携版可执行文件传给安装用例。
    const env = group === 'install' ? process.env : { ...process.env, DRAGONGIRL_TEST_EXECUTABLE: executable };
    const file = await fs.open(log, 'w', 0o600);
    let result;
    try {
      const child = spawn(process.execPath, [path.join(root, 'scripts/smoke', script), ...parameters], {
        env, cwd: root, stdio: ['ignore', file.fd, file.fd],
      });
      // 常规项保持原来的两分钟上限，长流程最多四分钟。只清理本次子进程并给予五秒退出宽限。
      const long = ['official-channel-smoke.mjs', 'dragon-config-smoke.mjs', 'portrait-interaction-smoke.mjs', 'windows-update-install-smoke.mjs'];
      result = await waitForTestExit(child, long.includes(script) ? 240000 : 120000);
    } finally {
      await file.close();
    }
    const passed = result.code === 0 && !result.timedOut;
    results.push({ name, ...result, passed, milliseconds: Date.now() - started });
    const status = { group, inputs, passed: results.length === cases.length && results.every(test => test.passed), results };
    await fs.writeFile(path.join(logs, 'verification.json'), JSON.stringify(status, null, 2));
    console.log(JSON.stringify(results.at(-1)));
    if (!passed) {
      console.error((await fs.readFile(log, 'utf8')).slice(-4000));
      throw Error('Windows 成品验收失败 ' + name);
    }
  }
  // 分组只证明自身，不能提前写出整套通过的报告。
  if (group) {
    await fs.writeFile(path.join(output, 'verification-Windows-x64-' + group + '.json'),
      JSON.stringify({ group, inputs, passed: true, results }, null, 2));
  } else {
    const report = { passed: true, version: manifest.version, checks: ['ZIP SHA-256', '源码一致', 'x64 二进制', '中文空格路径解压', '脱离源码启动', '桌面功能测试', '静默启动与宿主退出', '位置恢复与内置音效', '四档显示比例与无原生滚动条', '跟随窗口遮挡层级与最小化恢复', '气泡并发刷新保持显示与阅读位置', '拖拽松手自动朝向、镜像命中与动画偏好', '成功与失败表情及素材完整性', '原生菜单与表情预览', '后台刷新性能与常驻信息更新'] };
    // 发行验收记录明确列出新角色检查，避免只有源码检查通过而成品遗漏素材。
    report.checks.push('官方插件安装、打卡、统计及社区 ZIP 离线预览和更新');
    report.checks.push('官方消消乐素材、旧档迁移、离线游玩与卸载重装');
    report.checks.push('首次默认龙娘与角色切换', '三十帧 1254 像素动作、配色和几何一致', '四个角色的眨眼与视线、麻吕眼眶和脸部逐像素保持固定');
    report.checks.push('实际安装包侧栏版本、陪伴配置切换与原版部件、龙娘瞳色与重启恢复', '可可萝和康娜的完成、失败与任务台词', '账号测智界面与本地协议');
    report.checks.push('另存为期间隐藏角色并在取消后恢复', 'Codex 失焦后单击角色仍可打开气泡');
    report.checks.push('NSIS 安装包 SHA-256', '更新提示、下载校验、关闭弹窗后继续下载与安装操作');
    report.checks.push('重置卡悬停、滚动跟随、键盘访问、滚出视口与后台刷新');
    report.checks.push('公开重置检测、方格日历、双语公告及窄窗内部滚动');
    report.checks.push('本机累计、独立官方日用量、账户切换与热力图和折线图');
    report.checks.push('三分钟音效导入、波形裁剪与播放、修复及升级后保留音效分配');
    report.checks.push('中转站凭据配置、主任务自动结算、账户总览及两种用量气泡');
    report.checks.push('主题切换、保存重启与桌宠外观隔离');
    await fs.writeFile(path.join(output, 'verification-Windows-x64.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  }
} catch (error) {
  verificationError = error;
  throw error;
} finally {
  // 超时后临时进程可能仍占用文件，同时报告清理错误和最先失败的用例。
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => {
    if (!verificationError) throw error;
    console.error('清理验收临时目录失败：' + error.message);
  });
}
