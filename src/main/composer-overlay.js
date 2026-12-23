import { BrowserWindow, ipcMain, screen, shell, systemPreferences } from 'electron';
import { Worker } from 'node:worker_threads';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { followWindowFloating, followWindowFrame } from '../shared/follow-window.js';
import { composerPlacement, nearComposerAnchor, stabilizeComposerAnchor, COMPOSER_ANCHOR_GRACE, COMPOSER_LEFT_SHIFT } from '../shared/composer-placement.js';
import { composerUsageText } from '../shared/presentation.js';
import { Companion } from './companion.js';
import { recoverWindowRenderer } from './window-recovery.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const COMPOSER_URL = 'dragon://app/src/renderer/composer-usage.html';

// 只选取已发现实例的主窗口，前台 Codex 打开模态面板时不会跳到其他账户的聊天。
function currentHost(monitor, previous) {
  const known = new Set(monitor.instances.map(instance => instance.home));
  const focused = monitor.processes.find(process => process.frontmost);
  const processes = focused ? [focused] : monitor.processes;
  const order = (monitor.windowOrder || []).map(String);
  const hosts = [];
  for (const process of processes) {
    if (!known.has(process.home)) continue;
    const frame = followWindowFrame(process);
    if (!frame) continue;
    const geometry = process.coordinateSpace === 'physical' && process.platform === 'win32'
      ? { ...frame, ...screen.screenToDipRect(null, frame), physicalBounds: frame } : frame;
    hosts.push({ home: process.home, pid: process.pid, frame: geometry });
  }
  const retained = !focused && hosts.find(host => host.pid === previous?.pid && host.frame.id === previous.frame.id);
  // 原生窗口顺序中越靠前的宿主越接近当前使用位置。
  const rank = host => { const index = order.indexOf(String(host.frame.id)); return index < 0 ? Infinity : index; };
  return retained || hosts.sort((a, b) => rank(a) - rank(b))[0] || null;
}

// 宿主几何来自原生桥，渲染层只允许回传有限数值的归一化坐标。
function validAnchor(anchor) {
  return anchor && [anchor.left, anchor.right, anchor.y, anchor.scale, anchor.width, anchor.height].every(Number.isFinite)
    && anchor.left >= 0 && anchor.right <= 1 && anchor.left < anchor.right && anchor.y > 0 && anchor.y < 1
    && anchor.width >= 240 && anchor.height >= 100 && anchor.scale >= 0.5 && anchor.scale <= 3.1
    && typeof anchor.dark === 'boolean';
}

// 输入栏统计与桌宠的摆放方式独立，默认关闭时不启动捕获器、日志 Worker 或透明窗口。
export class ComposerOverlay {
  // 所有窗口和账号切换都通过世代号隔离，拒绝已经过期的渲染和日志结果。
  constructor(monitor, onStatus = () => {}) {
    this.monitor = monitor;
    this.onStatus = onStatus;
    this.status = 'disabled';
    this.generation = this.captureGeneration = 0;
    this.contentRevision = 0;
    this.lastConfirmedAnchorAt = 0;
    this.onAnchor = (event, message) => {
      if (!this.fromRenderer(event) || !this.target || message?.generation !== this.captureGeneration) return;
      const candidate = validAnchor(message.anchor) ? message.anchor : null;
      const now = Date.now();
      // 交互问答和临时工具栏可能生成一次错误的远距离定位，连续两帧核验后才移动。
      if (candidate && !candidate.obscured && this.anchor && candidate.width === this.anchor.width
        && candidate.height === this.anchor.height && !nearComposerAnchor(this.anchor, candidate, 20)) {
        if (!nearComposerAnchor(this.pendingAnchor, candidate, 5)) {
          this.pendingAnchor = candidate;
          this.layout();
          return;
        }
      }
      this.pendingAnchor = null;
      const hovering = this.cursorOverOverlay();
      this.anchor = stabilizeComposerAnchor(this.anchor, candidate, hovering, this.lastConfirmedAnchorAt, now);
      if (candidate && (!candidate.obscured || hovering && this.anchor)) this.lastConfirmedAnchorAt = now;
      this.layout();
    };
    // 文字的实际宽度与最近一次内容版本绑定，旧渲染结果不能改变新窗口的尺寸。
    this.onMeasured = (event, value) => {
      if (!this.fromRenderer(event) || !this.target || value?.revision !== this.contentRevision
        || !Number.isFinite(value.width) || value.width < 1 || value.width > 2000 || typeof value.fits !== 'boolean') return;
      // 数字持续增长时预留少量像素，避免每个字符变化都重新调整透明原生窗口。
      const preferred = Math.ceil(value.width / 8) * 8;
      if (this.preferredWidth == null || preferred > this.preferredWidth || this.preferredWidth - preferred >= 16)
        this.preferredWidth = preferred;
      const bounds = this.window.getContentBounds();
      if (Math.abs(bounds.width - value.viewportWidth) <= 4 && Math.abs(bounds.height - value.viewportHeight) <= 4)
        this.textFits = value.fits;
      this.layout();
    };
    ipcMain.on('dg:composer-anchor', this.onAnchor);
    ipcMain.on('dg:composer-measured', this.onMeasured);
    this.onDisplayChange = () => this.sync();
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, this.onDisplayChange);
  }

  // 两个渲染报告都只接受当前独立悬浮窗的主文档。
  fromRenderer(event) {
    return this.window && !this.window.isDestroyed() && event.sender === this.window.webContents
      && event.senderFrame === event.sender.mainFrame && event.senderFrame.url === COMPOSER_URL;
  }

  // 透明窗口依然保持鼠标穿透；只读取系统光标位置来识别用户正在悬停的区域。
  cursorOverOverlay() {
    if (!this.window || this.window.isDestroyed() || !this.window.isVisible()) return false;
    const { x, y } = screen.getCursorScreenPoint(), bounds = this.window.getBounds();
    return x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
  }

  // 实际视频捕获由 Electron 负责，原生窗口桥的窗口信息权限不能替代它的录屏授权。
  capturePermission() {
    return process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted';
  }

  // 用户主动授权时先向 macOS 登记录屏申请，再打开设置；未申请过的应用也能进入权限列表。
  async requestPermission() {
    if (this.capturePermission() === 'granted') { this.sync(); return; }
    if (process.platform !== 'darwin') return;
    if (!this.permissionRequest) {
      this.permissionRequest = (async () => {
        await this.monitor.requestPermission();
        if (this.capturePermission() !== 'granted')
          await shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
        this.sync();
      })().finally(() => { this.permissionRequest = null; });
    }
    return this.permissionRequest;
  }

  // 状态改变时才更新设置提示，正常用量刷新不会反复重绘管理界面。
  setStatus(status) {
    if (this.status === status) return;
    this.status = status;
    this.onStatus(status);
  }

  // 只在设置开启且有明确宿主时启动资源，权限不足及其他等待原因会显示在设置中。
  sync() {
    if (this.stopping) return;
    const enabled = this.monitor.nativeDesktop && this.monitor.settings?.showComposerUsage === true;
    if (!enabled) { this.deactivate(true); this.setStatus('disabled'); return; }
    if (this.suspended) { this.deactivate(true); this.setStatus('waiting-host'); return; }
    if (Date.now() < (this.retryAfter || 0)) return;
    try { this.syncHost(); }
    catch (error) {
      // 捕获窗口或 Worker 无法启动时不影响龙娘，其余功能照常工作。
      this.deactivate(true);
      this.setStatus('unavailable');
      this.retryAfter = Date.now() + 2000;
      console.warn('输入栏统计暂时无法启动：', error.message);
      this.workerRetry = setTimeout(() => this.sync(), 2000);
    }
  }

  // 宿主、视频分辨率和会话 Worker 同步只在功能实际开启时执行。
  syncHost() {
    if (this.capturePermission() !== 'granted') {
      this.deactivate(false);
      this.setStatus('permission');
      return;
    }
    const target = currentHost(this.monitor, this.target);
    if (!target) { this.deactivate(false); this.setStatus('waiting-host'); return; }
    const previous = this.target;
    const changed = !previous || previous.frame.id !== target.frame.id || previous.pid !== target.pid || previous.home !== target.home;
    this.target = target;
    if (changed) {
      this.generation++;
      this.usage = this.thread = null;
    }
    this.ensureWorker(changed);
    // 先由只读账本确认当前对话。首页、远程会话和缺少日志的页面都无需采集窗口画面。
    if (!this.usage) {
      this.pauseCapture();
      this.setStatus('waiting-data');
      return;
    }
    this.ensureWindow();
    const width = Math.max(320, Math.min(3200, Math.round(target.frame.width)));
    const height = Math.max(240, Math.min(2400, Math.round(target.frame.height)));
    const capture = this.capture;
    // 明显的尺寸变化重新协商视频分辨率，小幅变化由同一条视频流自动调整。
    if (!capture || Math.abs(width / capture.width - 1) > 0.18 || Math.abs(height / capture.height - 1) > 0.18) {
      this.anchor = null;
      this.pendingAnchor = null;
      this.lastConfirmedAnchorAt = 0;
      this.capture = { generation: ++this.captureGeneration, sourceId: `window:${target.frame.id}:0`, width, height };
      this.sendTarget();
    }
    this.layout();
  }

  // 创建鼠标完全穿透的小窗口；渲染器可在隐藏期间识别输入框，不影响宿主的键盘焦点。
  ensureWindow() {
    if (this.window && !this.window.isDestroyed()) return;
    const window = new BrowserWindow({ width: 240, height: 24, show: false, transparent: true,
      frame: false, hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, focusable: false, backgroundColor: '#00000000',
      ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
      webPreferences: { preload: path.join(ROOT, 'src/main/composer-preload.cjs'), contextIsolation: true,
        nodeIntegration: false, sandbox: true, webSecurity: true, backgroundThrottling: false },
    });
    window.setIgnoreMouseEvents(true);
    if (process.platform === 'darwin') window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    Companion.auxiliaryWindows.add(window);
    this.window = window;
    this.ready = false;
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    window.webContents.on('did-finish-load', () => {
      if (this.window !== window) return;
      this.ready = true; this.contentKey = ''; this.preferredWidth = this.textFits = null;
      this.sendTarget(); this.layout();
    });
    recoverWindowRenderer(window, COMPOSER_URL, () => this.stopping || this.window !== window, () => {
      this.ready = false; this.anchor = this.pendingAnchor = null; this.lastConfirmedAnchorAt = 0; this.hide();
    });
    window.once('closed', () => {
      Companion.auxiliaryWindows.delete(window);
      if (this.window === window) { this.window = null; this.ready = false; this.anchor = this.pendingAnchor = null; this.lastConfirmedAnchorAt = 0; }
    });
    void window.loadURL(COMPOSER_URL).catch(() => { if (!window.isDestroyed()) window.destroy(); });
  }

  // 运行中的 Worker 只索引选中的会话；退出或崩溃先清空显示，再由下次同步恢复。
  ensureWorker(changed) {
    if (!this.worker) {
      const worker = new Worker(new URL('../workers/composer-worker.js', import.meta.url));
      this.worker = worker;
      changed = true;
      worker.on('message', message => {
        if (this.worker !== worker || !this.target || message.generation !== this.generation) return;
        const availabilityChanged = !!this.usage !== !!message.usage;
        this.thread = message.thread;
        this.usage = message.usage;
        // 仅在有无用量发生切换时重新检查宿主和采集权限，普通计数更新只重排文字。
        if (availabilityChanged) this.sync();
        else this.layout();
      });
      // exit 统一处理重启，避免 error 与 exit 两次释放同一 Worker。
      worker.on('error', () => {});
      worker.on('exit', () => {
        if (this.worker !== worker) return;
        this.worker = null; this.usage = null; this.pauseCapture();
        this.setStatus('unavailable');
        this.retryAfter = Date.now() + 1500;
        clearTimeout(this.workerRetry);
        this.workerRetry = setTimeout(() => this.sync(), 1500);
      });
    }
    if (changed) this.worker.postMessage({ generation: this.generation, home: this.target.home });
  }

  // 页面加载后才把当前目标交给指定窗口捕获器，停用也通过此通道停止视频轨道。
  sendTarget() {
    if (this.ready && this.window && !this.window.isDestroyed()) this.window.webContents.send('dg:composer-target', this.capture || null);
  }

  // 输入栏坐标随着宿主移动、缩放和模型选择器变化而更新，不重建透明窗口。
  layout() {
    if (!this.target) { this.hide(); return; }
    if (!this.usage) { this.hide(); this.setStatus('waiting-data'); return; }
    // 视频流彻底停滞时也要结束短暂的容错等待，避免在旧输入栏位置一直显示数据。
    if (this.anchor && this.lastConfirmedAnchorAt > 0 && Date.now() - this.lastConfirmedAnchorAt > COMPOSER_ANCHOR_GRACE) {
      this.anchor = this.pendingAnchor = null;
    }
    if (!this.ready || !this.window || this.window.isDestroyed() || !this.anchor) { this.hide(); this.setStatus('waiting-anchor'); return; }
    const base = composerPlacement(this.target.frame, this.anchor, screen);
    if (!base) {
      this.hide();
      this.setStatus((this.anchor.right - this.anchor.left) * this.anchor.width < (65 + COMPOSER_LEFT_SHIFT) * this.anchor.scale ? 'waiting-space' : 'waiting-anchor');
      return;
    }
    const window = this.window;
    // 字号可以取整以减轻抖动，捕获字形的遮罩必须保留视频像素与窗口逻辑像素的真实比例。
    const content = { text: composerUsageText(this.usage), scale: Math.round(base.scale * 50) / 50,
      captureRatio: this.anchor.scale / base.scale, dark: this.anchor.dark,
      centerOffset: Math.round(base.centerOffset * 4) / 4 };
    const key = JSON.stringify(content);
    if (key !== this.contentKey) {
      this.contentKey = key; this.textFits = null;
      window.webContents.send('dg:composer-content', { ...content, revision: ++this.contentRevision });
    }
    // 使用文字尺寸收紧透明窗，同时保持右边缘紧贴同一上下文圆环锚点。
    const { bounds } = composerPlacement(this.target.frame, this.anchor, screen, this.preferredWidth) || base;
    const current = window.getBounds();
    if (bounds.width !== current.width || bounds.height !== current.height) this.textFits = null;
    if (Object.keys(bounds).some(key => bounds[key] !== current[key])) window.setBounds(bounds);
    if (this.textFits === false) { this.hide(); this.setStatus('waiting-space'); return; }
    const owned = Companion.ownedWindowIds();
    const region = this.target.frame.physicalBounds ? screen.dipToScreenRect(null, bounds) : bounds;
    // 任何覆盖输入栏的宿主弹窗或其他应用都会让悬浮条收起，不能浮到它们上面。
    if (!followWindowFloating(this.monitor.normalWindows, this.target.frame, owned, [region])) { this.hide(); this.setStatus('covered'); return; }
    if (process.platform === 'darwin' && !window.isAlwaysOnTop()) window.setAlwaysOnTop(true, 'normal', 1);
    // 新内容绘制完成后才重新显示隐藏的窗口，切换对话时不会闪过上一轮文字。
    if (!window.isVisible()) {
      if (this.textFits !== true) return;
      window.showInactive();
    }
    if (process.platform === 'win32') this.monitor.stackWindows(this.target.frame.id, [window.getMediaSourceId().split(':')[1]], owned);
    this.setStatus('ready');
  }

  // 保持捕获环境可重用，但失去明确定位时隐藏所有可见内容。
  hide() { if (this.window && !this.window.isDestroyed() && this.window.isVisible()) this.window.hide(); }

  // 停止当前视频轨道并丢弃旧定位和测量结果，保留路由监听以便返回聊天后自动恢复。
  pauseCapture() {
    this.hide();
    if (!this.capture) return;
    this.capture = this.anchor = this.pendingAnchor = null;
    this.lastConfirmedAnchorAt = 0;
    this.preferredWidth = this.textFits = null;
    this.contentKey = '';
    this.contentRevision++;
    this.captureGeneration++;
    this.sendTarget();
  }

  // 失去宿主立即暂停观察；关闭设置或休眠时完整回收窗口和后台索引。
  deactivate(destroy) {
    this.pauseCapture();
    if (this.target) {
      this.target = this.usage = this.thread = null;
      this.generation++;
      this.worker?.postMessage({ generation: this.generation, home: null });
    }
    if (destroy) {
      clearTimeout(this.workerRetry);
      const window = this.window, worker = this.worker;
      this.window = this.worker = null; this.ready = false;
      if (window && !window.isDestroyed()) window.destroy();
      return worker?.terminate().catch(() => {});
    }
  }

  // 唤醒前释放捕获，显示器及宿主恢复后重新识别工具栏。
  suspend() { this.suspended = true; this.sync(); }
  // 恢复时重新检查当前捕获权限、宿主与会话。
  resume() { this.suspended = false; this.sync(); }

  // 随管理窗口控制器退出，移除全部监听并等待日志 Worker 结束。
  async stop() {
    this.stopping = true;
    ipcMain.removeListener('dg:composer-anchor', this.onAnchor);
    ipcMain.removeListener('dg:composer-measured', this.onMeasured);
    for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.removeListener(event, this.onDisplayChange);
    await this.deactivate(true);
  }
}
