export const LINUX_STARTUP_WATCH = '--dg-linux-startup-watch';

// 登录直接启动桌宠，随 Codex 启动则先在独立进程中等待宿主。
export function linuxStartupArguments({ mode, revision }) {
  return [mode === 'codex' ? LINUX_STARTUP_WATCH : '--dg-startup=login', '--dg-startup-revision=' + revision];
}

// Desktop Entry 先解码字符串，再解析 Exec 引号。两层都要转义反斜线。
function desktopArgument(value) {
  if (/[\x00-\x1f\x7f]/.test(value)) throw new Error('启动路径或参数包含控制字符。');
  return ('"' + value.replace(/["\\$\x60]/g, '\\$&').replace(/%/g, '%%') + '"').replace(/\\/g, '\\\\');
}

// Exec 按参数编码，不通过 shell 执行。TryExec 防止软件移除后留下无效启动请求。
export function linuxAutostartEntry(config) {
  const args = [config.executable, ...linuxStartupArguments(config)];
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=GPT龙娘',
    'Icon=dragongirl',
    'Terminal=false',
    'Exec=' + args.map(desktopArgument).join(' '),
    'TryExec=' + config.executable.replace(/\\/g, '\\\\'),
    '',
  ].join('\n');
}
