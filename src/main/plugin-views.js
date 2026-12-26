import * as electron from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { t, locale } from '../shared/i18n.js';
import { resolveDashboardTheme } from '../shared/dashboard-theme.js';
import { MATCH3_ID } from '../shared/plugins.js';

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg' };
const policy = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; media-src 'self'; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

// 不复用管理窗口的预加载脚本、资源协议或会话。每次只读取刚验证过的包内字节。
function isolatedView(files) {
  const token = randomUUID();
  const origin = 'dg-module://' + token + '/';
  const scope = electron.session.fromPartition('dg-module-' + token, { cache: false });
  scope.setPermissionRequestHandler((_, __, respond) => respond(false));
  scope.setPermissionCheckHandler(() => false);
  scope.on('will-download', event => event.preventDefault());
  scope.webRequest.onBeforeRequest((details, next) => next({ cancel: !details.url.startsWith(origin) }));
  scope.protocol.handle('dg-module', request => {
    const file = request.url.slice(origin.length);
    const type = types[path.extname(file)];
    const bytes = files.get(file);
    if (request.method !== 'GET' || !request.url.startsWith(origin) || !bytes || !type) return new Response(null, { status: 404 });
    return new Response(bytes, { headers: { 'Content-Type': type, 'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' } });
  });
  const view = new electron.WebContentsView({ webPreferences: { sandbox: true, nodeIntegration: false,
    contextIsolation: true, session: scope, webSecurity: true, webviewTag: false,
    preload: fileURLToPath(new URL('./plugin-preload.cjs', import.meta.url)) } });
  const wc = view.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.on('will-attach-webview', event => event.preventDefault());
  wc.once('destroyed', () => {
    scope.protocol.unhandle('dg-module');
    scope.webRequest.onBeforeRequest(null);
  });
  return { view, wc, url: origin + 'index.html' };
}

// 仅把图片交给临时会话，使用与桌宠一致的 Chromium 解码器逐张核验，避免一张坏图替换掉可用版本。
export async function validatePortrait(pkg) {
  if (!pkg.role && !pkg.manifest.character) return;
  const source = pkg.artwork ?? pkg.files;
  const files = new Map();
  for (const [name, bytes] of source) {
    if (/\.(webp|png)$/i.test(name)) files.set(files.size + path.extname(name).toLowerCase(), bytes);
  }
  // 图片只使用生成的序号，清单中的名称和路径不会进入脚本、HTML 或 IPC 命令。
  files.set('images.json', Buffer.from(JSON.stringify([...files.keys()])));
  files.set('index.html', Buffer.from('<!doctype html><title>Image check</title>'));
  const { wc, url } = isolatedView(files);
  let timer;
  try {
    await wc.loadURL(url);
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(t('plugins.badPackage'))), 45000);
    });
    // 代码固定且不插入任何包内输入。解码后立即释放位图，避免长动作占满内存。
    const decode = wc.executeJavaScript(`(async () => {
      for (const name of await (await fetch('./images.json')).json()) {
        const bitmap = await createImageBitmap(await (await fetch(name)).blob());
        bitmap.close();
      }
      return true;
    })()`);
    await Promise.race([decode, timeout]);
  } catch {
    throw Error(t('plugins.badPackage'));
  } finally {
    clearTimeout(timer);
    if (!wc.isDestroyed()) wc.close();
  }
}

// 不信任页面提交的对象原型和尺寸，仅保存有界 JSON。
function safeData(value) {
  const text = JSON.stringify(value);
  if (!text || text.length > 524288) throw Error(t('plugins.badPackage'));
  return JSON.parse(text);
}

// 管理窗口里的官方模块视图，主程序不导入插件的任何脚本。
export class PluginViews {
  // 主程序只持有当前可见页面及安装试运行所需的短期实例。
  constructor(dashboard) {
    this.dashboard = dashboard;
    this.store = dashboard.plugins.store;
  }

  // 只下发面板展示所需的通用偏好，不传账户或全局配置。
  state() {
    const win = this.dashboard.window, settings = this.dashboard.monitor.settings;
    return { visible: !!win && !win.isDestroyed() && win.isVisible() && !win.isMinimized(),
      dark: resolveDashboardTheme(settings.dashboardTheme, electron.nativeTheme.shouldUseDarkColors).id === 'dark',
      volume: settings.soundEnabled ? Math.max(0, Math.min(1, settings.volume ?? 0.35)) : 0 };
  }

  // 读取旧版独立游戏存档。只有官方消消乐能接收这个特定的旧数据。
  async saved(pkg, item) {
    if (item?.state?.save !== undefined) return item.state.save;
    if (pkg.manifest.id !== MATCH3_ID) return null;
    const locations = [item?.folder, this.dashboard.monitor.directory].filter(Boolean);
    for (const directory of locations) {
      const file = path.join(directory, 'match3.json');
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size > 524288) throw Error(t('plugins.badPackage'));
        return JSON.parse(await fs.readFile(file, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    return null;
  }

  // 验签后的候选版本先在隐藏沙箱迁移副本，成功后才由安装器提交。
  async probe(pkg, existing) {
    const item = existing && !existing.state ? await this.store.readItem(existing.folder) : existing;
    const handle = await this.launch(pkg, item, true);
    try { return handle.hadSave ? handle.save : undefined; } finally { this.dispose(handle); }
  }

  // 实例身份由绑定的 WebContents 决定，调用方没有指定其他编号或路径的能力。
  async launch(pkg, item, probe) {
    if (!pkg.view || !pkg.entry) throw Error(t('plugins.badSignature'));
    const save = await this.saved(pkg, item);
    const handle = { ...isolatedView(pkg.view), id: pkg.manifest.id, save, item, probe, hadSave: save !== null };
    const { wc, url, id } = handle;
    const ready = Promise.withResolvers();
    const failed = () => ready.reject(Error(t('plugins.badPackage') + ' ' + id));
    const timer = setTimeout(failed, 12000);
    wc.ipc.on('dg:isolated-failure', failed);
    wc.ipc.on('dg:isolated-close', () => { if (handle === this.active) this.close(); });
    wc.once('render-process-gone', () => {
      failed();
      if (this.active === handle) this.close();
    });
    wc.ipc.handle('dg:isolated', async (event, action, data) => {
      if (handle.closed || event.senderFrame !== wc.mainFrame || event.senderFrame.url !== url)
        throw Error(t('plugins.badSignature'));
      if (action === 'ready') { ready.resolve(); return; }
      if (action === 'load') return { ...this.state(), probe, locale, save: handle.save, settings: item?.state.settings ?? pkg.defaults };
      if (action === 'save' && probe) { handle.save = safeData(data); return; }
      if (probe) throw Error(t('plugins.badPackage'));
      return this.store.run(async () => {
        if (handle.closed || this.store.items.get(id) !== item || !item.state.enabled) throw Error(t('plugins.versionError'));
        if (action === 'save') {
          const snapshot = safeData(data);
          await this.store.saveView(item, snapshot);
          handle.save = snapshot;
          return;
        }
        if (action === 'preference' && Object.hasOwn(pkg.manifest.settings ?? {}, data.key)) {
          const settings = { ...item.state.settings, [data.key]: safeData(data.value) };
          return this.store.save(item, { settings });
        }
        throw Error(t('plugins.badPackage'));
      });
    });
    try {
      await Promise.all([wc.loadURL(url), ready.promise]);
      return handle;
    } catch (error) {
      this.dispose(handle);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  // 视图填充管理窗口内容区，保留侧栏与系统标题栏。
  async open(id, bounds) {
    const item = this.store.items.get(id), win = this.dashboard.window;
    if (!win || !item?.pkg.view || !item.state.enabled) throw Error(t('plugins.badPackage'));
    this.close();
    const serial = this.serial;
    const current = await this.launch(item.pkg, item, false);
    if (serial !== this.serial || win.isDestroyed() || this.store.items.get(id) !== item || !item.state.enabled) {
      this.dispose(current);
      return false;
    }
    this.active = current;
    const x = Math.max(0, Math.round(bounds?.x) || 0);
    const y = Math.max(0, Math.round(bounds?.y) || 0);
    // 管理页和原生视图都按窗口内容区域的逻辑像素布局。
    current.fit = () => {
      if (win.isDestroyed()) return;
      const [width, height] = win.getContentSize();
      current.view.setBounds({ x, y, width: Math.max(1, width - x), height: Math.max(1, height - y) });
    };
    current.parent = win;
    win.contentView.addChildView(current.view);
    win.on('resize', current.fit);
    current.fit();
    current.wc.focus();
    this.sync();
    return true;
  }

  // 最小化、静音和恢复只更新本轮页面状态。
  sync() {
    const wc = this.active?.wc;
    if (wc && !wc.isDestroyed()) wc.send('dg:isolated-state', this.state());
  }

  // 关闭视图时撤销会话，独立清理页面与所有旧监听。
  dispose(handle) {
    handle.closed = true;
    const win = handle.parent;
    if (win && !win.isDestroyed()) {
      win.off('resize', handle.fit);
      win.contentView.removeChildView(handle.view);
    }
    if (!handle.wc.isDestroyed()) handle.wc.close();
  }

  // 对局期间推迟的更新在当前视图关闭后重新检查。
  close() {
    this.serial = (this.serial ?? 0) + 1;
    const current = this.active;
    if (!current) return;
    this.active = null;
    this.dispose(current);
    const manager = this.dashboard.plugins;
    if (!manager.stopping) {
      manager.refresh();
      if (manager.updater && !this.store.channel.manual) void manager.updater.check();
    }
  }
}
