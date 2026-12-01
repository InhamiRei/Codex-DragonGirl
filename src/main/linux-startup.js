import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { readStartupJson, writeStartupJson } from '../core/startup-registration.js';

// 只接受官方桌面启动名和 CLI 二进制名，兼容解包后仍保留架构后缀的 CLI。
const hostName = /^(?:ChatGPT|codex(?:-(?:aarch64|x86_64)-unknown-linux-(?:gnu|musl))?)$/i;

// comm 可以包含空格或括号。跳过它后，字段 22 给出启动时刻，防止重用 PID 继承暂停。
async function statFields(proc, pid) {
  const stat = await fs.readFile(path.join(proc, pid, 'stat'), 'utf8');
  return stat.slice(stat.lastIndexOf(')') + 2).trim().split(/\s+/);
}

// 仅读取同一用户的可执行文件名、父进程与启动时刻，不读取进程参数和环境。
async function linuxCodexProcess(proc, pid, uid) {
  const directory = path.join(proc, pid);
  try {
    if ((await fs.stat(directory)).uid !== uid) return null;
    const executable = path.basename((await fs.readlink(path.join(directory, 'exe'))).replace(/ \(deleted\)$/, ''));
    if (!hostName.test(executable)) return null;
    const fields = await statFields(proc, pid);
    if (['Z', 'X'].includes(fields[0]) || !/^\d+$/.test(fields[19] || '')) return null;
    return { pid, parent: fields[1], identity: pid + ':' + fields[19] };
  } catch { return null; }
}

// npm 包装器可能在龙娘和实际 CLI 之间再启动一个 Node 进程，沿父链排除内部额度查询。
async function isChildOfApp(proc, parent, appPid) {
  for (let depth = 0; /^[1-9]\d*$/.test(parent || '') && parent !== '1' && depth < 32; depth++) {
    if (parent === String(appPid)) return true;
    const fields = await statFields(proc, parent).catch(() => []);
    parent = fields[1];
  }
  return false;
}

// Chromium 子进程和 CLI 派生进程沿用父进程的联动身份，避免后台 GPU 等进程触发重开。
export async function linuxCodexHosts(proc = '/proc', uid = process.getuid?.(), appPid) {
  const pids = (await fs.readdir(proc)).filter((name) => /^[1-9]\d*$/.test(name));
  const hosts = (await Promise.all(pids.map((pid) => linuxCodexProcess(proc, pid, uid)))).filter(Boolean);
  const hostPids = new Set(hosts.map(({ pid }) => pid));
  const roots = hosts.filter(({ parent }) => !hostPids.has(parent));
  const external = appPid ? (await Promise.all(roots.map(async (host) =>
    await isChildOfApp(proc, host.parent, appPid) ? null : host))).filter(Boolean) : roots;
  return external.map(({ identity }) => identity).sort();
}

// AppImage 在重启后从原文件重新挂载，自动启动配置不保存当次挂载的临时路径。
export function linuxLaunchPath(executable, appImage = process.env.APPIMAGE) {
  return appImage && path.isAbsolute(appImage) ? appImage : executable;
}

// 每轮核对配置修订，等待当前用户的 Codex，退出后同一批进程不会再次拉起龙娘。
export async function superviseLinuxStartup(registration, revision) {
  const pauseFile = path.join(registration.directory, 'pause.json');
  const runtimeFile = path.join(registration.directory, 'runtime.json');
  const statusFile = path.join(registration.directory, 'status.json');
  let previousHosts = '', releasedPause, attempted = 0, nextLaunch = 0, error = '';
  for (;;) {
    const config = await registration.current();
    if (config?.mode !== 'codex' || config.revision !== revision || config.executable !== registration.executable) return;

    const [pause, runtime] = await Promise.all([readStartupJson(pauseFile), readStartupJson(runtimeFile)]);
    const now = Date.now();
    const running = runtime?.version === 1 && Number.isFinite(runtime.updatedAt)
      && now >= runtime.updatedAt - 2000 && now - runtime.updatedAt < 6000;
    const hosts = await linuxCodexHosts(undefined, undefined, running ? runtime.pid : undefined);
    // 旧暂停记录按进程身份自然过期。助手不删除文件，以免覆盖用户刚写入的暂停。
    if (!hosts.length) releasedPause = pause?.createdAt;
    const paused = !!(hosts.length && pause && (pause.untilEmpty
      ? pause.createdAt !== releasedPause
      : Array.isArray(pause.hosts) && pause.hosts.some((host) => hosts.includes(host))));
    const active = hosts.join(',');
    if (active !== previousHosts || running) {
      previousHosts = active;
      attempted = 0;
      nextLaunch = 0;
      error = '';
    }
    if (!running && !paused && hosts.length && attempted < 3 && now >= nextLaunch) {
      attempted++;
      nextLaunch = now + 7000;
      try { await registration.launch(config.executable, ['--dg-startup=codex', '--dg-startup-revision=' + revision]); }
      catch { error = '无法启动龙娘，请检查安装位置。'; }
    }
    const failed = attempted === 3 && now >= nextLaunch;
    const phase = running ? 'running' : paused ? 'paused' : !hosts.length ? 'waiting' : failed ? 'error' : 'starting';
    await writeStartupJson(statusFile, { revision, hosts, phase, updatedAt: Date.now(),
      message: phase === 'waiting' ? '正在等待 Codex CLI 或 ChatGPT 桌面版。'
        : failed ? error || '龙娘未能启动，请手动打开后重试。' : '' });
    await delay(1500);
  }
}
