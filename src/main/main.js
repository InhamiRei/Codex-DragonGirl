import { t } from '../shared/i18n.js';
import { applyLanguage, systemLocaleFor } from '../core/locales.js';
import { ReleaseHistory } from '../core/release-history.js';
import { app, protocol, net, dialog, shell, safeStorage } from 'electron';
import path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import { OfficialChannel } from '../core/official-channel.js';
import { PluginStore } from '../core/plugin-store.js';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Monitor } from './monitor.js';
import { Dashboard } from './dashboard.js';
import { Companion, companionAppearance } from './companion.js';
import { resolveResourcePath } from './resources.js';
import { createLaunchReporter } from './launcher-status.js';
import { resolveAudioPath } from '../core/audio-library-store.js';
import { resolveCustomAudio } from '../core/custom-audio-store.js';
import { accountTestPreview } from './test-preview.js';
import { StartupController } from './startup.js';
import { startupReason } from '../core/startup-policy.js';
import { LINUX_STARTUP_WATCH } from '../core/linux-autostart.js';
import { StartupRegistration } from '../core/startup-registration.js';
import { linuxLaunchPath, superviseLinuxStartup } from './linux-startup.js';
import { SettingsStore } from '../core/settings.js';
import { AppUpdates } from '../core/app-updates.js';
import { ResetTracker } from '../core/reset-tracker.js';
import { ApiUsageSources } from '../core/api-usage-sources.js';
import { fetchUpdateResource, markUpdateDownload, launchWindowsUpdate } from './update-platform.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const testMode = process.env.DRAGONGIRL_TEST === '1';
const reportLaunch = createLaunchReporter(ROOT, process.env.DRAGONGIRL_LAUNCH_STATUS);
app.setName('Codex DragonGirl');
// Windows 通知与托盘使用稳定的应用标识，避免被识别成通用 Electron。
if (process.platform === 'win32') app.setAppUserModelId('com.inhamirei.dragongirl');
// 角色拖拽、气泡定位和全局视线需要屏幕坐标，Linux 默认走 X11 或 XWayland。
if (process.platform === 'linux' && !app.commandLine.hasSwitch('ozone-platform'))
  app.commandLine.appendSwitch('ozone-platform', 'x11');
if (testMode && path.isAbsolute(process.env.DRAGONGIRL_DATA_DIR || ''))
  app.setPath('userData', process.env.DRAGONGIRL_DATA_DIR);

// 使用本地自定义协议加载模块，页面不能读取主进程源码或任意磁盘文件。
protocol.registerSchemesAsPrivileged([
  { scheme: 'dragon', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  { scheme: 'dragon-preview', privileges: { standard: true, secure: true } },
  { scheme: 'dg-module', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
let companion, monitor, dashboard, startup, installerOnQuit;
let quitAfterSave = false,
  closing = false;

// 正式包固定信任根。开发版和三端验收可用本地镜像，镜像无法覆盖公钥。
async function pluginChannel() {
  const built = path.join(ROOT, 'plugin-channel.json');
  const dev = process.env.DG_PLUGIN_DEV_DIRECTORY;
  if (!app.isPackaged && !dev) return null;
  const file = app.isPackaged ? built : path.join(dev, 'plugin-channel.json');
  const config = JSON.parse(await fs.readFile(file, 'utf8'));
  let mirror;
  if (testMode && process.env.DG_PLUGIN_MIRROR) mirror = process.env.DG_PLUGIN_MIRROR;
  else if (!app.isPackaged && dev) mirror = path.join(dev, 'public');
  else if (!config.baseURL && !testMode) {
    // 无线上地址的验收包允许使用旁置目录。只读取签名目录和摘要命名的 ZIP，不从旁置目录取公钥。
    const location = process.platform === 'darwin' ? path.resolve(process.execPath, '../../../..')
      : path.dirname(process.env.APPIMAGE || process.execPath);
    const adjacent = path.join(location, 'official-plugins');
    mirror = existsSync(path.join(adjacent, 'catalog.json')) ? adjacent : path.join(app.getPath('userData'), 'official-plugins');
  }
  const channel = new OfficialChannel(config, {
    directory: app.getPath('userData'), hostVersion: app.getVersion(), mirror,
  });
  channel.manual = testMode && !mirror;
  return channel;
}

// Linux 先验证系统密钥库，避免 Electron 在无系统后端时退回固定密码。
function linuxApiVaultReady() {
  const backend = safeStorage.getSelectedStorageBackend();
  return safeStorage.isEncryptionAvailable() && !['basic_text', 'unknown'].includes(backend);
}

// Windows 和 macOS 通过异步系统保护处理凭据，磁盘只保存完整配置的密文。
async function sealApiSource(text) {
  if (process.platform === 'linux') {
    if (!linuxApiVaultReady()) throw new Error('系统密钥库不可用');
    return safeStorage.encryptString(text).toString('base64');
  }
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error('系统密钥库不可用');
  return (await safeStorage.encryptStringAsync(text)).toString('base64');
}

// 解密在主进程内完成，IPC 永远不回传保存的凭据。
async function unsealApiSource(ciphertext) {
  const bytes = Buffer.from(ciphertext, 'base64');
  if (process.platform === 'linux') {
    if (!linuxApiVaultReady()) throw new Error('系统密钥库不可用');
    return safeStorage.decryptString(bytes);
  }
  return (await safeStorage.decryptStringAsync(bytes)).result;
}

// Linux 监督进程有独立的单例锁，不创建角色、管理窗口、托盘或统计 Worker。
async function startLinuxWatcher() {
  const prefix = '--dg-startup-revision=';
  const revision = process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
  if (!app.isPackaged || !/^[0-9a-f-]{36}$/.test(revision || '')) return;
  const directory = app.getPath('userData');
  const registration = new StartupRegistration({ root: ROOT, directory, executable: linuxLaunchPath(process.execPath) });
  const lockDirectory = path.join(registration.directory, 'watchers', revision);
  mkdirSync(lockDirectory, { recursive: true, mode: 0o700 });
  app.setPath('userData', lockDirectory);
  app.disableHardwareAcceleration();
  if (app.requestSingleInstanceLock()) await superviseLinuxStartup(registration, revision);
}

// 安装器输入来自校验通过的本地缓存，渲染窗口只能请求执行已准备好的更新。
async function openUpdateFile(file, format) {
  if (format === 'setup') {
    if (process.platform !== 'win32' || !app.isPackaged) throw new Error(t('main.install-this-update-from-the-windows-release'));
    installerOnQuit = file;
    setImmediate(() => app.quit());
    return;
  }
  const error = await shell.openPath(file);
  if (error) throw new Error(t('main.couldn-t-open-the-downloaded-file') + error);
}

if (process.platform === 'linux' && process.argv.includes(LINUX_STARTUP_WATCH)) {
  void startLinuxWatcher().catch((error) => console.error('Linux 启动助手退出：', error.message)).finally(() => app.quit());
} else if (!app.requestSingleInstanceLock()) {
  // 第二次启动成功通知现有实例后再反馈，启动器不会把正常去重当成异常退出。
  void reportLaunch('ready').finally(() => app.quit());
} else {
  // 重复启动只叫出已有角色，不创建两份叠在一起的桌宠。
  app.on('second-instance', (_event, argv) => {
    if (startupReason(argv) !== 'manual' || closing) return;
    startup?.retain();
    if (!companion?.stopping) companion?.show();
    void dashboard?.open();
  });
  app.on('activate', () => {
    if (!dashboard || closing) return;
    startup?.retain();
    if (!companion?.stopping) companion?.show();
  });
  app.on('window-all-closed', () => {});

  // 显式等待异步配置写入结束，拖动后立刻退出仍可正确恢复位置。
  app.on('before-quit', (event) => {
    if (quitAfterSave || !startup) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    void (async () => {
      await startup.prepareQuit().catch((error) => console.error('暂停自动启动失败：', error.message));
      // 某一模块清理失败仍继续回收其他模块，避免后台进程和位置保存被跳过。
      for (const [name, controller] of [['管理窗口', dashboard], ['统计采集', monitor], ['桌面角色', companion]])
        await controller?.stop().catch((error) => console.error(`结束${name}失败：`, error.message));
    })().finally(() => {
      void startup.stop().catch((error) => console.error('结束启动联动失败：', error.message)).finally(async () => {
        if (installerOnQuit) {
          try { await launchWindowsUpdate(installerOnQuit); }
          catch (error) {
            dialog.showErrorBox(t('main.couldn-t-start-the-update'), t('main.the-current-version-will-reopen') + error.message);
            app.relaunch();
          }
        }
        quitAfterSave = true;
        app.quit();
      });
    });
  });

  // 应用只注册运行所需的文件白名单，不提供外部网络或通用文件读取入口。
  app
    .whenReady()
    .then(async () => {
      // 生成内容使用独立来源，主页面仍只允许项目脚本，且保留严格的资源白名单。
      protocol.handle('dragon-preview', (request) => accountTestPreview(request.url, dashboard?.tests));
      protocol.handle('dragon', async (request) => {
        // 可选立绘从已验证的当前版本读取，保持原来的眼区、动作与服装路径。
        if (request.url.startsWith('dragon://app/assets/characters/') && channel?.store) {
          const file = new URL(request.url).pathname.slice(1);
          const content = channel.store.portraitResource(file);
          if (content !== undefined) return content ? new Response(content, { headers: {
            'Content-Type': file.endsWith('.png') ? 'image/png' : 'image/webp',
            'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          } }) : new Response(null, { status: 404 });
        }
        // 仅按当前插件版本的内部编号返回二进制素材，不能借此读取磁盘路径。
        if (request.url.startsWith('dragon://app/plugin-assets/')) {
          const bytes = dashboard?.plugins.resource(request.url);
          const type = {png:'image/png',webp:'image/webp',wav:'audio/wav',mp3:'audio/mpeg'}[request.url.split('.').pop()];
          return bytes && type ? new Response(bytes,{headers:{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}})
            : new Response('Not found',{status:404});
        }
        let resolved = resolveResourcePath(ROOT, request.url);
        const userAsset = /^dragon:\/\/app\/user-assets\/([a-f0-9]{32}\.(png|webp|wav|mp3|ogg))$/.exec(
          request.url,
        );
        // 用户音效从应用包外的稳定目录解析，修复原声使用另一份白名单。
        const clip = /^dragon:\/\/app\/sound-library\/(clip-[a-f0-9]{32})\.wav$/.exec(request.url);
        if (clip) resolved = await resolveCustomAudio(path.join(app.getPath('userData'), 'sound-library'), clip[1]);
        if (userAsset) {
          const directory = path.join(app.getPath('userData'), 'assets');
          // 原声地址兼容旧版已安装的文件，新电脑则直接读取安装包内经过校验的副本。
          resolved = /\.(wav|mp3|ogg)$/.test(userAsset[1])
            ? await resolveAudioPath(directory, userAsset[1], path.join(ROOT, 'assets/audio'))
            : path.join(directory, userAsset[1]);
        }
        if (!resolved) return new Response('Not found', { status: 404 });
        const source = await net.fetch(pathToFileURL(resolved).href);
        const headers = new Headers(source.headers);
        if (userAsset || clip) headers.set('Cache-Control', 'no-store');
        headers.set(
          'Content-Security-Policy',
          "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; media-src 'self'; frame-src dragon-preview:; base-uri 'none'; form-action 'none'",
        );
        const types = {
          '.html': 'text/html; charset=utf-8',
          '.json': 'application/json; charset=utf-8',
          '.js': 'text/javascript; charset=utf-8',
          '.css': 'text/css; charset=utf-8',
          '.png': 'image/png',
          '.webp': 'image/webp',
          '.wav': 'audio/wav',
          '.mp3': 'audio/mpeg',
          '.ogg': 'audio/ogg',
        };
        if (types[path.extname(resolved)]) headers.set('Content-Type', types[path.extname(resolved)]);
        return new Response(source.body, { status: source.status, headers });
      });
      app.dock?.hide();
      // 首次创建托盘、桌宠和管理窗口前解析系统语言，Linux 兼容 AppImage 审核的 C 环境。
      const systemLocale = systemLocaleFor(app.getPreferredSystemLanguages()[0] || app.getLocale(),
        process.platform === 'linux' ? process.env : undefined);
      const initialSettings = await new SettingsStore(app.getPath('userData')).load();
      const channel = await pluginChannel();
      applyLanguage(initialSettings.locale, systemLocale);
      startup = new StartupController({ app, root: ROOT, directory: app.getPath('userData'), testMode });
      if (!(await startup.start(initialSettings))) {
        startup.hostExit = true;
        app.quit();
        return;
      }
      // 首帧只读取本机已安装的包，网络检查推迟到桌宠可见以后。
      if (channel) {
        channel.store = new PluginStore(app.getPath('userData'), null, channel);
        await channel.store.load();
      }
      companion = new Companion(app.getPath('userData'), {
        // 跟随模式等首份宿主快照后再显示，手动启动时也不会短暂浮在其他应用上方。
        testMode, initiallySuppressed: initialSettings.mode === 'follow' && (!testMode || process.env.DRAGONGIRL_MONITOR_TEST === '1'),
        // 内置角色首帧使用已保存的角色和瞳色，导入图片继续走原有恢复流程。
        appearance: initialSettings.characterAsset ? undefined
          : companionAppearance(initialSettings, path.join(app.getPath('userData'), 'assets'), 'idle',
            channel?.store.originalCharacters()),
      });
      if (testMode) globalThis.__dragonGirlTest = companion;
      await companion.start();
      if (!testMode || process.env.DRAGONGIRL_MONITOR_TEST === '1') {
        const directory = app.getPath('userData');
        const apiUsage = new ApiUsageSources(directory, {
          seal: sealApiSource, unseal: unsealApiSource, fetch: testMode ? null : (url, options) => net.fetch(url, options),
        });
        monitor = new Monitor(directory, {
          testMode: testMode && process.env.DRAGONGIRL_LIVE_VERIFY !== '1',
          apiUsage,
        });
        const updates = new AppUpdates({ current: app.getVersion(), directory: path.join(app.getPath('userData'), 'updates'),
          installed: process.platform === 'win32' && existsSync(path.join(path.dirname(process.execPath), 'Uninstall DragonGirl.exe')),
          fetch: fetchUpdateResource, markDownload: markUpdateDownload, openFile: openUpdateFile, openPage: (url) => shell.openExternal(url) });
        // 公告和统计只请求第三方公开数据，隔离测试通过主进程注入应答。
        const resets = new ResetTracker(app.getPath('userData'), { fetch: testMode ? null : (url, options) => net.fetch(url, options) });
        dashboard = new Dashboard(monitor, companion, startup, updates, new ReleaseHistory(testMode ? null : fetchUpdateResource), systemLocale, resets, channel);
        // 隔离桌面测试自行注入发布数据，正常启动及长期运行自动检测新版本。
        if (!testMode) updates.start();
        globalThis.__dragonGirlApp = { monitor, dashboard, companion, startup };
        await monitor.start();
        await dashboard.plugins.start();
        await resets.start();
        if (startup.reason === 'manual') await dashboard.open();
      }
      await reportLaunch('ready');
      // 原生实点验收只从源码运行，发行包不携带调试脚本。
      if (
        testMode &&
        !app.isPackaged &&
        process.argv.includes('--native-preview') &&
        path.isAbsolute(process.env.DRAGONGIRL_NATIVE_REPORT || '')
      ) {
        const { startNativeHarness } = await import('../../scripts/smoke/native-harness.mjs');
        await startNativeHarness(companion, process.env.DRAGONGIRL_NATIVE_REPORT);
      }
    })
    .catch(async (error) => {
      console.error(error);
      // 应用启动器负责显示握手错误；命令行直接启动时保留 Electron 原生错误框。
      const reported = await reportLaunch('error', error.message);
      if (!reported && startupReason(process.argv) === 'manual') dialog.showErrorBox(t('main.dragongirl-couldn-t-start'), error.message);
      app.quit();
    });
}
