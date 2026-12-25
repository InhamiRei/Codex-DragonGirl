import { PluginManager } from './plugins.js';
import { applyLanguage, languageFor, languageOptions } from '../core/locales.js';
import { releaseUrl } from '../shared/releases.js';
import { locale, t } from '../shared/i18n.js';
import { dayKey } from '../shared/time.js';
import { verifyAudioLibrary, downloadAudioLibrary } from '../core/audio-library-store.js';
import { BrowserWindow, ipcMain, dialog, app, Notification, nativeImage, nativeTheme, screen, powerMonitor, shell } from 'electron';
import { importAudioClip, listAudioClips, renameAudioClip, resolveClipFolder } from '../core/custom-audio-store.js';
import fs from 'node:fs/promises';
import { on } from 'node:events';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { DEFAULT_SETTINGS, isQuiet, normalizeSettings } from '../core/settings.js';
import { LINUX_APP_ICON } from '../core/platform.js';
import { completionBubble, planLabel, instanceLabel, quotaAvailableWindows, quotaDisplayWindows, windowLabel } from '../shared/presentation.js';
import { Companion, companionAppearance } from './companion.js';
import { ComposerOverlay } from './composer-overlay.js';
import { followWindowFrame, followProcess } from '../shared/follow-window.js';
import { clamp } from '../shared/geometry.js';
import { COMPANION_SWITCHES } from '../shared/state.js';
import { recoverWindowRenderer } from './window-recovery.js';
import { AccountTests } from '../core/account-tests.js';
import { extractTestHtml } from '../shared/account-tests.js';
import { CHARACTERS } from '../shared/characters.js';
import { ART_STYLE_KEYS } from '../shared/art-styles.js';
import { DRAGON_GEAR, parseDragonEyeColor } from '../shared/dragon-gear.js';
import { kannaOutfit } from '../shared/kanna-outfits.js';
import { findMaroOutfit } from '../shared/maro-outfits.js';
import { resolveDashboardTheme } from '../shared/dashboard-theme.js';
import { resetPostUrl } from '../shared/reset-history.js';
import { apiUsageBubbleText, apiUsageEstimateDisplay, apiUsageFor, apiUsageLabel, apiUsageReadingText } from '../shared/api-usage-display.js';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DASHBOARD_URL = 'dragon://app/src/renderer/dashboard.html';
// 用量气泡沿用自己的紧凑数字精度，同一进程中的多个角色共用格式器。
let bubbleTokenLocale, bubbleTokens;

// 中转站差值和本轮 Tokens 使用各自的计量，普通提醒沿用原有台词与格式。
function completionContent(completion, text, source) {
  const relay = apiUsageEstimateDisplay(source, true);
  if (!relay) return completion ?? text;
  return { text, completion: { title: text, metrics: [], ...completion?.completion,
    relay: { ...relay, note: [apiUsageLabel(source), relay.note, relay.readingStatus].filter(Boolean).join(' · ') } } };
}

// Windows 缩放时边框和内容分别取整，可能多占 1–4 个逻辑像素。
// 仅收紧最小尺寸和越界时的目标尺寸，正常居中与用户已有的窗口大小不变。
function dashboardLimits({ workArea, scaleFactor }) {
  const reserve = process.platform === 'win32' && scaleFactor > 1 ? 4 : 0;
  const maxWidth = Math.max(1, workArea.width - reserve);
  const maxHeight = Math.max(1, workArea.height - reserve);
  return { maxWidth, maxHeight, minWidth: Math.min(880, maxWidth), minHeight: Math.min(660, maxHeight) };
}

// 文件写完当前块后才向界面要下一块，提前关闭端口会触发导入回滚。
async function* audioChunks(port, signal) {
  const messages = on(port, 'message', { close: ['close'], signal });
  port.start();
  try {
    port.postMessage('next');
    for await (const [message] of messages) {
      if (message.data === null) return;
      yield message.data;
      port.postMessage('next');
    }
    throw new Error(t('dashboard.sound-transfer-interrupted'));
  } finally {
    await messages.return();
  }
}

// 角色跟随与祈祷特效共用宿主几何，Windows 的物理坐标只在这里转成逻辑坐标。
function codexWindowFrame(codexProcess) {
  const frame = followWindowFrame(codexProcess);
  if (frame && codexProcess.coordinateSpace === 'physical' && process.platform === 'win32')
    return { ...frame, ...screen.screenToDipRect(null, frame), physicalBounds: frame };
  return frame;
}

// 总览窗口统一管理 N 个采集源，桌宠窗口只负责各自展示和交互。
export class Dashboard {
  // 绑定主角色、采集器和经过来源校验的界面命令。
  constructor(monitor, primary, startup = null, updates = null, releaseHistory = null, systemLocale, resets = null) {
    this.monitor = monitor;
    this.primary = primary;
    this.startup = startup;
    this.updates = updates;
    this.releaseHistory = releaseHistory;
    this.resets = resets;
    // 每份公开快照仅发送给管理窗口，公告通知独立于正在显示的账户。
    resets?.on('change', (state) => {
      if (this.window && !this.window.isDestroyed()) this.window.webContents.send('dg:reset-tracker', state);
    });
    resets?.on('announcement', (record) => this.notifyReset(record));
    resets?.setLocale(locale);
    // 独立推送更新进度，关闭面板时由主进程继续管理下载。
    updates?.on('change', (state) => this.sendUpdateState(state));
    this.pets = new Map();
    this.composerOverlay = new ComposerOverlay(monitor, status => {
      if (this.window && !this.window.isDestroyed()) this.window.webContents.send('dg:composer-status', status);
    });
    // 插件独立于管理窗口实例，整个进程只创建一份。
    // 官方目录下的包由插件管理器按固定白名单加载。
    this.plugins = new PluginManager(this, path.join(ROOT, 'assets/plugins'));
    this.pendingFollowOffsets = new Map();
    this.assetDirectory = path.join(monitor.directory, 'assets');
    this.bundledAudioDirectory = path.join(ROOT, 'assets/audio');
    this.soundDirectory = path.join(monitor.directory, 'sound-library');
    this.tests = new AccountTests(monitor.directory, {
      getInstances: () => monitor.snapshot().instances,
      getSettings: () => monitor.settings,
      getRuntime: (id) => {
        const instance = monitor.instances.find((item) => item.id === id);
        const runtime = monitor.processes.find((item) => item.home === instance?.home) || instance?.processes?.[0];
        return { appPath: runtime?.appPath, networkEnv: runtime?.networkEnv || {} };
      },
    });
    this.tests.on('update', (run) => {
      if (this.window && !this.window.isDestroyed()) this.window.webContents.send('dg:account-tests', run);
    });
    this.delegate = {
      openDashboard: () => this.open(),
      // 插件命令由主进程校验来源和当前气泡，不能直接执行外部代码。
      pluginSpeak: pet=>this.plugins.speak(pet),
      pluginMenu: pet=>this.plugins.menu(pet),
      pluginMenuKey: ()=>this.plugins.menuKey(),
      pluginAction: (pet,choice)=>this.plugins.interact(pet,choice.id,choice.key,choice.token),
      // 编号仅对应当前运行中的一条提醒，移除操作不会访问 Codex。
      dismissWait: id => monitor.dismissWait(id),
      refresh: () => void monitor.refreshAll().catch(() => {}),
      bubbleFor: (c) => this.bubbleFor(c),
      saveFollowOffset: (c, offset) => this.saveFollowOffset(c, offset),
      stackWindows: (host, overlays, owned) => monitor.stackWindows(host, overlays, owned),
      // 完成气泡只返回该角色当前跟随的窗口。
      focusCompletedHost: (pid, host, bubble) => monitor.focusCompletedHost(pid, host, bubble),
      prayerWaveTarget: (c) => this.prayerWaveTarget(c),
      selectCharacter: (id) => this.selectCharacter(id),
    };
    primary.delegate = this.delegate;
    // 普通命令与分块导入都只接受管理窗口的主文档。
    const fromDashboard = (event) => this.window && !this.window.isDestroyed()
      && event.sender === this.window.webContents && event.senderFrame === event.sender.mainFrame
      && event.senderFrame.url === DASHBOARD_URL;
    ipcMain.handle('dg:command', (event, command, value) => {
      if (!fromDashboard(event)) throw new Error(t('dashboard.invalid-interface-source'));
      return this.command(command, value);
    });
    this.imports = new Set();
    this.abortImports = new AbortController();
    this.onImportAudio = (event, label) => {
      const [port] = event.ports;
      if (!port) return;
      if (this.stopping || !fromDashboard(event)) {
        port.postMessage({ error: t('dashboard.invalid-interface-source') });
        port.close();
        return;
      }
      const job = importAudioClip(this.soundDirectory, { label, chunks: audioChunks(port, this.abortImports.signal) })
        .then((clip) => port.postMessage({ clip }), (error) => port.postMessage({ error: error.message }))
        .finally(() => { port.close(); this.imports.delete(job); });
      this.imports.add(job);
    };
    ipcMain.on('dg:import-audio', this.onImportAudio);
    // 设置保存成功时同步主进程语言，再通知管理窗口和所有桌宠。
    monitor.on('locale', (value) => {
      const previous = locale;
      const language = applyLanguage(value, systemLocale);
      if (language.locale === previous) return;
      if (this.window && !this.window.isDestroyed()) this.window.webContents.send('dg:locale', language);
      this.resets?.setLocale(language.locale);
      for (const pet of [this.primary, ...this.pets.values()]) pet.updateLanguage(language);
      this.composerOverlay.layout();
    });
    monitor.on('update', (snapshot) => {
      // 数据刷新通常不改变外观，只有已保存的主题变化时才读取原生窗口底色。
      const themeChanged = this.latest?.settings.dashboardTheme !== snapshot.settings.dashboardTheme;
      this.latest = snapshot;
      this.plugins.sync(snapshot.settings);
      this.composerOverlay.sync();
      if (this.window && !this.window.isDestroyed()) {
        if (themeChanged) this.syncWindowBackground();
        this.window.webContents.send('dg:monitor', snapshot);
      }
      void this.updatePets().catch((error) => console.error('同步角色失败：', error.message));
    });
    monitor.on('windows', () => { this.follow(); this.composerOverlay.sync(); });
    // 休眠后的任务日志补查独立于账本，退出时移除监听。
    this.onResume = () => {
      this.plugins.resume();
      this.composerOverlay.resume();
      monitor.apiUsage?.resume();
      monitor.reconcileTaskLogs();
      this.resets?.schedule();
    };
    this.onSuspend = () => { this.plugins.pause(); this.composerOverlay.suspend(); };
    powerMonitor.on('suspend', this.onSuspend);
    powerMonitor.on('resume', this.onResume);
    // 规则只消费监控器已核验的额度变化。
    monitor.on('plugin-quota',(home,quota)=>this.plugins.quota(home,quota));
    // 信封立即更新，声音单独排队。等待不再占用普通气泡、任务插件或系统通知。
    monitor.on('waits-changed', () => this.syncWaitLists());
    monitor.on('wait-sound', (home, event) => {
      // 提示音仍可提醒后台实例；切换信封时不再补播。
      if (!this.stopping) (this.petForHome(home) ?? this.primary).notify(event);
    });
    monitor.on('notice', (notice) => {
      if (this.stopping) return;
      const pet = this.petForHome(notice.home) ?? this.primary;
      // 气泡与系统通知共用本轮数据，缺少数据时沿用当前角色的完成台词。
      const completion = notice.turnUsage ? completionBubble(notice.turnUsage) : null;
      const text = completion?.text ?? (notice.dialogueKind ? pet.nextDialogue(notice.dialogueKind) : notice.text);
      // 提醒、表情和插件立即派送，晚到的费用只更新此气泡的内容。
      const bubble = pet.notify(notice.event, completionContent(completion, text, notice.relay?.view()),
        { focusOnClick: notice.dialogueKind === 'complete' && pet.instanceId === notice.home });
      if (bubble && notice.relay) notice.relay.onUpdate = (source) => pet.updateNoticeBubble(bubble, completionContent(completion, text, source));
      if (notice.expression) pet.showExpression(notice.expression);
      this.plugins.task(notice);
      if (notice.system && Notification.isSupported()) {
        const n = new Notification({ title: t('dashboard.gpt-dragongirl', { 0: notice.name }), body: text, silent: true });
        n.on('click', () => {
          monitor.focus(notice.home, pet.followPID);
          this.open();
        });
        n.show();
      }
    });
  }

  // 只返回绑定同一实例的角色。同目录的多个进程只显示一份信封。
  petForHome(home) {
    return [this.primary, ...this.pets.values()].find(pet => !pet.stopping && pet.instanceId === home);
  }

  // 角色创建与信封分配共用同一条规则。独立桌面始终只有主角色。
  get separatePets() {
    const { mode, multiplePets } = this.monitor.settings;
    return mode === 'follow' && multiplePets;
  }

  // 汇总时沿用管理页显示名，重名实例加上各自在实例列表中的序号，不向列表传目录或账户资料。
  waitInstanceNames() {
    const instances = this.latest?.instances ?? this.monitor.instances;
    const labels = new Map();
    if (this.separatePets || instances.length < 2 || !this.monitor.pendingWaits.size) return labels;
    const names = instances.map(instance => instanceLabel(instance, this.monitor.settings));
    const duplicates = new Set(names.filter((name, i) => names.indexOf(name) !== i));
    instances.forEach(({ id }, i) => {
      labels.set(id, duplicates.has(names[i]) ? `#${i + 1} · ${names[i]}` : names[i]);
    });
    return labels;
  }

  // 单角色汇总所有实例，多个角色各自接收对应实例的待办。切换前台不会消费或重播提醒。
  syncWaitLists() {
    if (this.stopping) return;
    const lists = new Map();
    const names = this.waitInstanceNames();
    for (const { id, home, event, name, time } of this.monitor.pendingWaits.values()) {
      const pet = this.separatePets ? this.petForHome(home) : this.primary;
      // 分开显示时没有对应角色的待办留在监控器里，直到关联角色重新出现。
      if (!pet) continue;
      if (!lists.has(pet)) lists.set(pet, []);
      const instanceName = names.get(home);
      lists.get(pet).push({ id, event, name, time, ...(instanceName ? { instanceName } : {}) });
    }
    for (const pet of [this.primary, ...this.pets.values()])
      pet.setWaits((lists.get(pet) || []).sort((a, b) => b.time - a.time || b.id - a.id));
  }
  // 工作区缩小或所在显示器断开时，让标题栏和底部操作都留在可访问范围内。
  fitWindow(window, initialDisplay) {
    if (window.isDestroyed() || window.isMinimized() || window.isMaximized() || window.isFullScreen()) return;
    const bounds = window.getBounds();
    const display = initialDisplay ?? screen.getDisplayMatching(bounds);
    const area = display.workArea;
    const { minWidth, minHeight, maxWidth, maxHeight } = dashboardLimits(display);
    const [oldWidth, oldHeight] = window.getMinimumSize();
    if (oldWidth !== minWidth || oldHeight !== minHeight) window.setMinimumSize(minWidth, minHeight);
    // 用户横跨两屏摆放的窗口仍有可见标题栏时，保留其摆放意图。
    const displays = screen.getAllDisplays().filter(({ workArea: a }) => bounds.x < a.x + a.width && bounds.x + bounds.width > a.x
      && bounds.y < a.y + a.height && bounds.y + bounds.height > a.y);
    if (!initialDisplay && displays.length > 1 && displays.some(({ workArea: a }) => bounds.y >= a.y && bounds.y + 32 <= a.y + a.height)) return;
    const width = bounds.width > area.width ? maxWidth : Math.max(bounds.width, minWidth);
    const height = bounds.height > area.height ? maxHeight : Math.max(bounds.height, minHeight);
    const x = bounds.width > area.width ? area.x : clamp(bounds.x, area.x, area.x + area.width - width);
    const y = bounds.height > area.height ? area.y : clamp(bounds.y, area.y, area.y + area.height - height);
    if (x !== bounds.x || y !== bounds.y || width !== bounds.width || height !== bounds.height)
      window.setBounds({ x, y, width, height });
  }

  // 原生窗口底色跟随后续启动要用的已保存主题，覆盖加载和重载时的首帧。
  syncWindowBackground() {
    const window = this.window;
    if (!window || window.isDestroyed()) return;
    const { background } = resolveDashboardTheme(this.monitor.settings.dashboardTheme, nativeTheme.shouldUseDarkColors);
    if (window.getBackgroundColor().toLowerCase() !== background) window.setBackgroundColor(background);
  }

  // 连续点击托盘时共用一次页面加载；最小化的管理窗口先恢复，再请求键盘焦点。
  async open() {
    // close 到 closed 之间旧窗口尚未销毁，托盘重开不能再复用它。
    while (this.closing) await this.closing;
    if (this.stopping) return;
    this.startup?.retain();
    // 新开或切回管理窗口时检查过期的发布信息。
    this.updates?.checkOnOpen();
    if (this.window && !this.window.isDestroyed()) {
      if (this.opening) return this.opening;
      if (this.window.isMinimized()) this.window.restore();
      this.fitWindow(this.window);
      this.window.show();
      this.window.focus();
      return;
    }
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const area = display.workArea;
    const { minWidth, minHeight } = dashboardLimits(display);
    const width = Math.min(1160, area.width), height = Math.min(820, area.height);
    const theme = resolveDashboardTheme(this.monitor.settings.dashboardTheme, nativeTheme.shouldUseDarkColors);
    const window = this.window = new BrowserWindow({
      x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2),
      width, height, minWidth, minHeight,
      title: t('ui.gpt-dragongirl-usage-manager'),
      // macOS 保留原生窗口按钮，由管理页面绘制标题栏并使用系统给出的安全区。
      ...(process.platform === 'darwin' ? { titleBarStyle: 'hidden', titleBarOverlay: true } : {}),
      // X11 任务栏即使未找到启动器，也能从实际窗口取得龙娘图标。
      ...(process.platform === 'linux' ? { icon: path.join(ROOT, LINUX_APP_ICON) } : {}),
      backgroundColor: theme.background,
      show: false,
      webPreferences: {
        preload: path.join(ROOT, 'src/main/preload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    window.setMenuBarVisibility(false);
    // 初次创建的边框尺寸可能与请求值不同，在首次显示前校正。
    if (process.platform === 'win32') this.fitWindow(window, display);
    // 原生隐藏和最小化时立即通知页面，页面可见性可能因系统或调试焦点而延迟变化。
    const publishVisibility = () => {
      const visible = window.isVisible() && !window.isMinimized();
      if (!window.webContents.isDestroyed()) window.webContents.send('dg:dashboard-visibility', visible);
      this.resets?.setVisible(visible && !!this.viewingResets);
    };
    for (const event of ['show', 'hide', 'minimize', 'restore']) window.on(event, publishVisibility);
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    // 生成页面只能在受限预览协议内导航，脚本和链接不能跳到网络或本地文件。
    window.webContents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame || !event.url.startsWith('dragon-preview://test/')) event.preventDefault();
    });
    // 最小化、最大化或全屏期间推迟的工作区调整，在恢复常规窗口时补做。
    const fit = () => this.fitWindow(window);
    for (const event of ['restore', 'unmaximize', 'leave-full-screen']) window.on(event, fit);
    let displayId = display.id;
    window.on('moved', () => {
      const next = screen.getDisplayMatching(window.getBounds()).id;
      if (next !== displayId) { displayId = next; fit(); }
    });
    screen.on('display-removed', fit);
    screen.on('display-metrics-changed', fit);
    // 用同一份系统外观同步原生底色和管理页面，事件仅发给当前窗口。
    const publishSystemTheme = () => {
      this.syncWindowBackground();
      if (!window.webContents.isDestroyed())
        window.webContents.send('dg:dashboard-system-theme', nativeTheme.shouldUseDarkColors);
    };
    nativeTheme.on('updated', publishSystemTheme);
    // 主动关闭和取消关闭都需要唤醒等待重开的调用者。
    let finishClose;
    const releaseClose = () => {
      finishClose?.();
      finishClose = null;
      if (this.window === window) this.closing = null;
    };
    window.on('close', event => {
      if (this.window !== window || this.closing) return;
      this.closing = new Promise(resolve => { finishClose = resolve; });
      // 关闭被后续监听器取消时仍可使用原窗口。
      queueMicrotask(() => { if (event.defaultPrevented) releaseClose(); });
    });
    window.once('closed', () => {
      releaseClose();
      screen.removeListener('display-removed', fit);
      screen.removeListener('display-metrics-changed', fit);
      nativeTheme.removeListener('updated', publishSystemTheme);
      if (this.window === window) {
        this.plugins.discard();
        this.window = null;
        this.opening = null;
        this.viewingResets = false;
        this.resets?.setVisible(false);
      }
    });
    // 主动关闭会中断导航，loadURL 可能在原生窗口发出 closed 之前就以 ERR_FAILED 结束。
    const inactive = () => !!this.closing || this.stopping || this.window !== window || window.isDestroyed();
    this.opening = window.loadURL(DASHBOARD_URL).then(async () => {
      if (inactive()) return;
      recoverWindowRenderer(window, DASHBOARD_URL, inactive);
      window.show();
      // Windows 的 SW_HIDE 启动参数可能覆盖首次 show()，即使 Electron 已发出 show 事件。
      if (process.platform !== 'win32' || inactive() || window.isVisible() || window.isMinimized()) return;
      await new Promise(resolve => setImmediate(resolve));
      if (!inactive() && !window.isVisible() && !window.isMinimized()) window.show();
    }).catch(error => {
      if (inactive()) return;
      window.destroy();
      throw error;
    }).finally(() => {
      if (this.window === window) this.opening = null;
    });
    return this.opening;
  }
  // 选定目录优先；未固定时跟随当前前台 Codex，切到其他应用时保留最近实例。
  selected() {
    const instances = this.latest?.instances || [];
    const selected =
      instances.find((i) => i.home === this.monitor.settings.selectedHome) ||
      instances.find((i) => i.frontmost) ||
      instances.find((i) => i.id === this.primary.instanceId) ||
      instances[0];
    return selected;
  }
  // 气泡模板只有固定占位符，用户输入不会被当作 HTML 或脚本执行。
  bubbleFor(companion) {
    const i = this.latest?.instances.find((i) => i.id === companion.instanceId) || this.selected();
    if (!i) return t('dashboard.no-app-instances-found-right-click-to');
    const planType = i.account?.type === 'apiKey'
      ? 'apiKey' : i.account?.planType || i.quota?.buckets[0]?.plan;
    // 先在各额度桶内计算可用量，再汇总展示，避免一个桶的周限制误伤其他桶。
    const quotas = i.stale ? [] : (i.quota?.buckets || []).flatMap((bucket) =>
      quotaAvailableWindows(bucket.windows).map((window) => ({
        ...window,
        label: i.quota.buckets.length > 1 ? `${bucket.name} · ${windowLabel(window.minutes)}` : windowLabel(window.minutes),
        low: window.remaining <= this.monitor.settings.lowQuota,
      })),
    );
    const source = apiUsageFor(i);
    const relay = apiUsageEstimateDisplay(source);
    const apiText = apiUsageBubbleText(source);
    const quota = i.quotaUnavailable ? t('dashboard.instance-quota-unavailable')
      : i.stale ? t('dashboard.quota-refresh-pending') : quotas.map((window) =>
        `${window.label} ${window.remaining > 0 && window.remaining < 1 ? '<1' : Math.round(window.remaining)}%`,
      ).join(' · ') || t('dashboard.no-quota-data');
    if (bubbleTokenLocale !== locale) {
      bubbleTokenLocale = locale;
      bubbleTokens = new Intl.NumberFormat(locale, { notation: 'compact' });
    }
    const vars = {
      name: instanceLabel(i, this.monitor.settings),
      plan: !i.account && !planType && (i.quotaUnavailable || apiText) ? t('api-usage.provider') : planLabel(planType),
      quota: relay || (!quotas.length && apiText) ? apiText : quota,
      tokens: bubbleTokens.format(this.latest?.today?.homes[i.id] || 0),
      status:
        i.taskState === 'working'
          ? t('dashboard.working-2')
          : i.taskState === 'complete'
            ? t('dashboard.task-completed')
            : i.taskState === 'error'
              ? t('dashboard.task-failed')
              : t('dashboard.waiting-for-an-update'),
    };
    Object.assign(vars, {
      实例: vars.name,
      套餐: vars.plan,
      额度: vars.quota,
      今日用量: vars.tokens,
      任务状态: vars.status,
    });
    const isDefault = this.monitor.settings.bubbleTemplate === DEFAULT_SETTINGS.bubbleTemplate;
    const template = isDefault ? t('bubble.default-template') : this.monitor.settings.bubbleTemplate;
    const text = template
      .replace(/\{([^{}\s]+)\}/g, (text, key) => vars[key] ?? text)
      .slice(0, relay ? 1000 : 220);
    // 仅默认模板展示结构化用量，自定义模板始终保留用户自己的纯文本排版。
    return {
      text,
      usage: isDefault
        ? {
            plan: vars.plan,
            quotas: quotaDisplayWindows(quotas, planType, this.monitor.settings.showProFiveHourQuota),
            quotaNote: relay ? (source.relay.balance ? relay.readingStatus : apiUsageReadingText(source))
              : apiText || (quotas.length ? '' : quota),
            relay,
            tokens: vars.tokens,
            timezone: this.monitor.timezone,
          }
        : null,
    };
  }
  // 一个运行进程一个跟随角色，统计仍按规范目录和账户去重。
  updatePets() {
    if (this.stopping || this.monitor.stopped) return Promise.resolve();
    if (this.petUpdate) {
      this.petUpdateAgain = true;
      return this.petUpdate;
    }
    this.petUpdate = (async () => {
      do {
        this.petUpdateAgain = false;
        await this.syncPets();
      } while (this.petUpdateAgain && !this.stopping && !this.monitor.stopped);
    })().finally(() => { this.petUpdate = null; });
    return this.petUpdate;
  }

  // 串行创建和回收角色；创建期间到达的新快照在下一轮使用，不会丢失。
  async syncPets() {
    const settings = this.monitor.settings,
      selected = this.selected();
    // 开启分实例或重新绑定角色时先收起旧列表，单只龙娘在实例间移动时仍保留汇总。
    if (this.separatePets && (this.primary.instanceId !== selected?.id || this.primary.waits?.[0]?.instanceName))
      this.primary.setWaits([]);
    this.primary.instanceId = selected?.id;
    this.primary.home = selected?.home;
    // 共用账户目录的多个进程失去前台时，继续跟随刚才使用的那一个。
    const primaryProcess = followProcess(this.monitor.processes, selected?.home, this.primary.followPID);
    this.primary.followPID = primaryProcess?.pid;
    const extra =
      this.separatePets
        ? this.monitor.processes.filter(
            (p) =>
              p.pid !== primaryProcess?.pid && this.latest?.instances.some((i) => i.home === p.home),
          )
        : [];
    // 进程号可能被另一实例复用，此时不能继续使用旧目录的状态和位置。
    for (const [pid, pet] of this.pets)
      if (!extra.some((p) => p.pid === pid && p.home === pet.home)) {
        await pet.stop();
        this.pets.delete(pid);
      }
    for (const process of extra)
      if (!this.pets.has(process.pid)) {
        if (this.stopping || this.monitor.stopped) return;
        const i = this.latest.instances.find((i) => i.home === process.home);
        const pet = new Companion(path.join(this.monitor.directory, 'pets', i.id), {
          secondary: true,
          initiallySuppressed: true,
          delegate: this.delegate,
          appearance: settings.characterAsset ? undefined : companionAppearance(settings, this.assetDirectory, i.taskState),
        });
        pet.instanceId = i.id;
        pet.instanceName = instanceLabel(i, settings);
        pet.home = i.home;
        pet.followPID = process.pid;
        this.pets.set(process.pid, pet);
        // 附属角色只完成一半加载时回收已创建的窗口，下次同步仍可重新创建该实例。
        try { await pet.start(this.primary.state); }
        catch (error) { this.pets.delete(process.pid); await pet.stop(); throw error; }
      }
    if (this.stopping || this.monitor.stopped) return;
    for (const pet of [this.primary, ...this.pets.values()]) {
      const i = this.latest?.instances.find((i) => i.id === pet.instanceId);
      pet.instanceName = i ? instanceLabel(i, settings) : undefined;
      const appearance = companionAppearance(settings, this.assetDirectory, i?.taskState || 'idle');
      const key = JSON.stringify(appearance);
      if (key !== pet.appearanceKey) {
        pet.appearanceKey = key;
        pet.setAppearance(appearance);
      }
      pet.updateMenu();
      pet.refreshUsageBubble();
    }
    this.syncWaitLists();
    this.follow();
  }
  // 菜单和陪伴配置使用相同的角色设置，切换时保留位置和其他偏好。
  async selectCharacter(id) {
    if (!CHARACTERS.some((character) => character.id === id)) return false;
    await this.monitor.saveSettings((current) => ({ ...current, characterId: id, characterAsset: '' }), { refreshUsage: false });
    await this.updatePets();
    return true;
  }

  // 只允许装备清单中的选项；固定部件无需写入设置。
  async selectDragonGear({ slotId, itemId, color, characterId = 'dragon' } = {}) {
    const slot = DRAGON_GEAR.find(({ id }) => id === slotId);
    const item = slot?.choices.find(({ id }) => id === itemId);
    // 画风与其它装备共用提交顺序，旧版不带角色编号的画风请求只作用于龙娘。
    const style = slotId === 'white-art';
    if (!slot?.setting || !item || (style ? !Object.hasOwn(ART_STYLE_KEYS, characterId) : characterId !== 'dragon'))
      throw new Error(t(style ? 'dashboard.art-style-unavailable' : 'dashboard.dragongirl-accessory-not-found'));
    const change = { [style ? ART_STYLE_KEYS[characterId] : slot.setting]: item.id };
    if (slotId === 'eyes' && itemId === 'custom') {
      const picked = parseDragonEyeColor(color);
      if (!picked) throw new Error(t('dashboard.enter-a-six-digit-hexadecimal-eye-color'));
      change.dragonEyeColor = picked;
    }
    const settings = await this.monitor.saveSettings((current) => {
      // 以实际写入时的角色为准，拒绝切换角色或导入自定义图后迟到的画风请求。
      if (style && (current.characterId !== characterId || current.characterAsset))
        throw new Error(t('dashboard.art-style-unavailable'));
      return { ...current, ...change };
    }, { refreshUsage: false });
    await this.updatePets();
    return settings;
  }

  // 康娜的服饰单独保存，通过现有外观通道同步主桌宠和其他实例。
  async selectKannaOutfit(id) {
    const outfit = kannaOutfit(id);
    if (outfit.id !== id) throw new Error(t('dashboard.kanna-outfit-not-found'));
    const settings = await this.monitor.saveSettings((current) => ({ ...current, kannaOutfitId: outfit.id }),
      { refreshUsage: false });
    await this.updatePets();
    return settings;
  }

  // 接受旧款编号并保存对应的重绘款，通过现有外观通道同步所有窗口。
  async selectMaroOutfit(id) {
    const outfit = findMaroOutfit(id);
    if (!outfit) throw new Error(t('dashboard.maro-outfit-not-found'));
    const settings = await this.monitor.saveSettings((current) => ({ ...current, maroOutfitId: outfit.id }),
      { refreshUsage: false });
    await this.updatePets();
    return settings;
  }

  // 跟随模式取所属宿主，桌面模式优先取前台 Codex，找不到有效窗口时不创建特效层。
  prayerWaveTarget(pet) {
    const hosts = this.monitor.processes;
    const linked = hosts.find((host) => host.pid === pet.followPID && host.home === pet.home);
    const frame = pet.followMode ? codexWindowFrame(linked)
      : codexWindowFrame(hosts.find((host) => host.frontmost)) || codexWindowFrame(linked);
    return frame && { frame, order: this.monitor.windowOrder, normalWindows: this.monitor.normalWindows };
  }

  // 选择文件等模态弹窗、最小化或不可见时隐藏关联角色；恢复后沿用相对位置。
  follow() {
    if (this.stopping || this.monitor.stopped) return;
    const settings = this.monitor.settings;
    if (!settings) return;
    for (const pet of [this.primary, ...this.pets.values()]) {
      if (pet.stopping) continue;
      pet.setFollowMode(settings.mode === 'follow');
      if (settings.mode === 'desktop') {
        if (pet.suppressedByFollow || pet.followTarget) {
          pet.suppressedByFollow = false;
          pet.followTarget = null;
          pet.restore();
          pet.applyCharacter();
          if (pet.visible) pet.show();
        }
        // 独立桌面的多个置顶窗口也要按系统实际顺序检查，不能只看 Electron 的置顶标记。
        if (process.platform === 'win32') pet.checkDesktopOrder(this.monitor.windowOrder);
        pet.syncPrayerWave();
        continue;
      }
      const frame = codexWindowFrame(this.monitor.processes.find((p) => p.pid === pet.followPID && p.home === pet.home));
      pet.followFrame(frame, this.pendingFollowOffsets.get(pet.home) || settings.followOffsets[pet.home] || { x: 1, y: 1 }, {
        order: this.monitor.windowOrder, normalWindows: this.monitor.normalWindows,
      });
      pet.syncPrayerWave();
    }
  }
  // 磁盘队列可能被表单保存占用；快照优先使用最新操作，较早完成的写入不能撤销后一次拖动。
  saveFollowOffset(pet, offset) {
    if (this.monitor.stopped || this.monitor.settings.mode !== 'follow' || !pet.home) return;
    const home = pet.home;
    this.pendingFollowOffsets.set(home, offset);
    void this.monitor
      .saveSettings((current) => ({
        ...current,
        followOffsets: { ...current.followOffsets, [home]: offset },
      }), { refreshUsage: false })
      .then(() => {
        if (this.pendingFollowOffsets.get(home) === offset) this.pendingFollowOffsets.delete(home);
      })
      .catch(() => {
        this.monitor.nativeError = t('dashboard.unable-to-save-the-follow-position-check');
        this.monitor.publish();
      });
  }
  // 文件对话框由用户明确操作触发，所有导入内容复制到应用独立资源目录。
  async importCharacter() {
    const result = await dialog.showOpenDialog(this.window, {
      properties: ['openFile'],
      filters: [
        {
          name: t('dashboard.transparent-companion-image'),
          extensions: ['png', 'webp'],
        },
      ],
    });
    if (result.canceled) return null;
    const source = result.filePaths[0],
      stat = await fs.stat(source);
    if (stat.size > 15 * 1024 * 1024) throw new Error(t('dashboard.the-image-must-be-15-mib-or'));
    {
      const image = nativeImage.createFromPath(source);
      if (image.isEmpty()) throw new Error(t('dashboard.couldn-t-read-the-image'));
      const size = image.getSize();
      if (size.width > 4096 || size.height > 4096) throw new Error(t('dashboard.the-image-s-longest-edge-must-be'));
      const pixels = image.toBitmap();
      let clear = false,
        opaque = false;
      for (let i = 3; i < pixels.length; i += 4) {
        clear ||= pixels[i] === 0;
        opaque ||= pixels[i] > 24;
      }
      if (!clear || !opaque) throw new Error(t('dashboard.choose-a-visible-character-on-a-transparent'));
    }
    await fs.mkdir(this.assetDirectory, { recursive: true });
    const name = randomBytes(16).toString('hex') + path.extname(source).toLowerCase();
    await fs.copyFile(source, path.join(this.assetDirectory, name));
    return name;
  }
  // 导出通过系统保存框选择目标，CSV 对电子表格公式前缀做转义。
  async exportData(type, filter) {
    // 保存对话框可能跨过午夜或系统切换时区，沿用打开时对应的统计口径。
    const timezone = this.monitor.timezone;
    const result = await dialog.showSaveDialog(this.window, {
      defaultPath: t('dashboard.dragongirl-usage', { 0: dayKey(Date.now(), timezone), 1: type }),
      filters: [{ name: type === 'csv' ? t('dashboard.spreadsheet') : t('dashboard.data-file'), extensions: [type] }],
    });
    if (result.canceled) return false;
    const rows = await this.monitor.request('rows', { filter });
    let body = JSON.stringify(
      {
        scope: t('dashboard.local-usage'),
        timezone,
        exportedAt: new Date().toISOString(),
        rows,
      },
      null,
      2,
    );
    if (type === 'csv') {
      const keys = [
        'home',
        'thread',
        'time',
        'model',
        'tier',
        'project',
        'source',
        'input_tokens',
        'cached_input_tokens',
        'cache_write_input_tokens',
        'output_tokens',
        'reasoning_output_tokens',
        'total_tokens',
      ];
      const cell = (value) => {
        let s = String(value ?? '');
        if (/^[\t\r\n ]*[=+@-]/.test(s)) s = "'" + s;
        return '"' + s.replaceAll('"', '""') + '"';
      };
      body =
        '\ufeff' +
        keys.join(',') +
        '\n' +
        rows
          .map((r) =>
            keys.map((k) => cell(k === 'time' ? new Date(r[k]).toISOString() : r[k])).join(','),
          )
          .join('\n');
    }
    await fs.writeFile(result.filePath, body);
    return true;
  }
  // 初始快照和随后变化走同一条有序消息通道，避免迟到的查询结果覆盖新进度。
  sendUpdateState(state) {
    if (this.window && !this.window.isDestroyed()) this.window.webContents.send('dg:update-state', state);
  }

  // 插件通知不绑定账号，也不在点击时抢占 Codex 窗口。
  notifyPlugin(title,body) {
    if (!this.stopping && Notification.isSupported()) new Notification({title,body,silent:true}).show();
  }

  // 通知沿用系统开关与免打扰，点击只打开已校验的 Tibo 原帖。
  notifyReset(record) {
    const settings = this.monitor.settings;
    if (this.stopping || !settings?.notifications || isQuiet(settings) || !Notification.isSupported()) return;
    const url = resetPostUrl(record.url);
    if (!url) return;
    const title = Object.hasOwn(record, 'plannedAt') ? t('resets.scheduled')
      : t(record.kind === 'banked' ? 'resets.banked' : 'resets.confirmed');
    const notice = new Notification({ title, body: t('resets.notice'), silent: true });
    notice.on('click', () => void shell.openExternal(url).catch(() => {}));
    notice.show();
  }

  // 固定命令表只暴露统计和本应用设置，禁止渲染层调用任意命令或修改 Codex 资料。
  async command(command, value) {
    if (this.stopping) throw new Error(t('dashboard.the-app-is-closing'));
    // 保存到新目录并生成不同的社区标识，避免误把示例当成已有插件更新。
    if (command === 'plugins' && value?.action==='kit') {
      const result = await dialog.showOpenDialog(this.window,{properties:['openDirectory','createDirectory']});
      if (result.canceled || this.stopping) return false;
      const folder = await fs.mkdtemp(path.join(result.filePaths[0],'DragonGirl-Plugins-'));
      for (const relative of ['docs/plugins','examples/plugins/eye-break','assets/plugins/water'])
        await fs.cp(path.join(ROOT,relative),path.join(folder,relative),{recursive:true});
      const sample = path.join(folder,'examples/plugins/eye-break/manifest.json');
      const manifest = JSON.parse(await fs.readFile(sample,'utf8'));
      manifest.id = 'example.eye-break-'+randomBytes(4).toString('hex');
      await fs.writeFile(sample,JSON.stringify(manifest,null,2)+'\n');
      // 海外用户直接看到英文指南，中文界面打开中文指南，两份文档都随模板导出。
      shell.showItemInFolder(path.join(folder, 'docs/plugins', locale.startsWith('zh-') ? 'README.md' : 'README.en.md'));
      return true;
    }
    // 只有本机文件选择器能提供 ZIP 路径，渲染页不能传入任意路径。
    if (command === 'plugins' && value?.action==='choose') {
      const owner = this.window;
      const chosen = await dialog.showOpenDialog(owner,{properties:['openFile'],filters:[{name:'ZIP',extensions:['zip']}]});
      if (chosen.canceled || owner!==this.window || this.stopping) return null;
      const result = await this.plugins.previewZip(chosen.filePaths[0]);
      if (owner===this.window && !this.stopping) return result;
      this.plugins.discard(result.token);
      return null;
    }
    if (command === 'plugins') return this.plugins.command(value?.action,value);
    // 只从固定项目读取历史，外部地址通过版本标签生成。
    if (command === 'release-history') return (await this.releaseHistory?.read()) ?? [];
    if (command === 'open-release-history') return shell.openExternal(releaseUrl(value));
    // 公告页面只传开关和记录编号，外部地址从已校验的来源记录取出。
    if (command === 'reset-view') {
      this.viewingResets = value === true;
      return this.resets?.setVisible(this.viewingResets && !!this.window?.isVisible() && !this.window.isMinimized());
    }
    if (command === 'reset-refresh') return this.resets?.refresh();
    if (command === 'reset-reminders') return this.resets?.setReminders(value === true);
    if (command === 'reset-source' && this.resets) return shell.openExternal(this.resets.sourceUrl);
    if (command === 'reset-post') {
      const url = this.resets?.postUrl(value);
      if (url) return shell.openExternal(url);
      return;
    }
    // 更新命令不接受界面指定的 URL、安装路径或命令行参数。
    if (command === 'update-status') return this.sendUpdateState(this.updates.state);
    if (command === 'update-check') return this.updates.check();
    if (command === 'update-download') return this.updates.download();
    if (command === 'update-apply') return this.updates.apply();
    if (command === 'update-release') return this.updates.visitRelease();
    if (command === 'test-models') return this.tests.models(value);
    if (command === 'test-start') return this.tests.start(value);
    if (command === 'test-cancel') return this.tests.cancel(value);
    if (command === 'test-list') return this.tests.list(value);
    if (command === 'test-read') return this.tests.read(value);
    if (command === 'test-delete') return this.tests.remove(value);
    if (command === 'test-retry') return this.tests.retry(value || {});
    if (command === 'test-export') return this.exportTest(value || {});
    // 外部计量配置只允许绑定此刻已发现的实例，所有查询与密文保存均由主进程完成。
    if (['api-usage-editor', 'api-usage-save', 'api-usage-remove'].includes(command)) {
      const id = value?.id;
      const apiUsage = this.monitor.apiUsage;
      if (!apiUsage || !this.monitor.instances.some((instance) => instance.id === id))
        throw new Error(t('api-usage.error-instance'));
      if (command === 'api-usage-editor') return apiUsage.editor(id);
      if (command === 'api-usage-remove') return apiUsage.remove(id);
      await apiUsage.save(id, value.config);
      // 设置页面也要反馈首次查询结果，只返回公开读数和错误类别。
      await apiUsage.refreshOne(id, true);
      return apiUsage.snapshot(id);
    }
    if (command === 'default-settings') return normalizeSettings(undefined, this.monitor.capabilities);
    if (command === 'interface-language') return languageFor(locale);
    if (command === 'startup-status') return this.startup?.snapshot() || { message: '' };
    if (command === 'normalize-settings') return normalizeSettings(value, this.monitor.capabilities);
    // 配置页与原生角色菜单共用切换入口，预览以实际保存的角色为准。
    if (command === 'select-character') {
      if (!(await this.selectCharacter(value))) throw new Error(t('dashboard.built-in-companion-not-found'));
      return this.monitor.settings;
    }
    if (command === 'dragon-equipment') return this.selectDragonGear(value ?? undefined);
    if (command === 'kanna-outfit') return this.selectKannaOutfit(value);
    if (command === 'maro-outfit') return this.selectMaroOutfit(value);
    // 界面版本来自当前运行的应用元数据，发行升级后无需再手动修改页面文案。
    if (command === 'snapshot') return {
      ...this.monitor.snapshot(),
      composerStatus: this.composerOverlay.status,
      appearance: this.primary.state,
      appVersion: app.getVersion(),
      dashboardVisible: !!this.window?.isVisible() && !this.window.isMinimized(),
      systemDarkMode: nativeTheme.shouldUseDarkColors,
      language: languageFor(locale),
      resetReminders: this.resets ? this.resets.remindersSince !== null : false,
      languages: languageOptions(),
    };
    if (command === 'refresh') return this.monitor.refreshAll();
    // 本机账本复用总览的汇总缓存，官方图表单独读取账户日用量。
    if (command === 'account-activity') return this.monitor.readDailyActivity(value);
    if (command === 'report') return this.monitor.request('report', { filter: value || {} });
    if (command === 'focus') {
      this.monitor.focus(value, this.primary.followPID);
      return true;
    }
    if (command === 'permission') {
      this.monitor.requestPermission();
      return true;
    }
    // 输入栏录屏权限有独立的授权入口，与原生窗口跟随权限区别判断。
    if (command === 'composer-permission') return this.composerOverlay.requestPermission();
    if (command === 'settings' || command === 'replace-settings') {
      const wasComposerEnabled = this.monitor.settings.showComposerUsage;
      // 普通表单保留最新的拖动位置和桌宠外观，避免旧草稿覆盖刚应用的装备。
      const persist = (settings) => this.monitor.saveSettings(command === 'replace-settings'
        ? settings : (current) => ({
            ...settings,
            // 添加目录单独即时保存，普通表单的旧草稿不能撤销它。导入和重置仍可整体替换。
            manualHomes: current.manualHomes,
            followOffsets: current.followOffsets,
            kannaOutfitId: current.kannaOutfitId,
            maroOutfitId: current.maroOutfitId,
            dragonHairstyleId: current.dragonHairstyleId,
            dragonOutfitId: current.dragonOutfitId,
            ...Object.fromEntries(Object.values(ART_STYLE_KEYS).map(key => [key, current[key]])),
            dragonEyeId: current.dragonEyeId,
            dragonEyeColor: current.dragonEyeColor,
          }));
      const saved = await (this.startup
        ? this.startup.save(value, persist)
        : persist(value));
      // 用户首次保存开启时主动引导授权，后台刷新和重新启动不反复打开系统设置。
      if (!wasComposerEnabled && saved.showComposerUsage && this.composerOverlay.capturePermission() !== 'granted')
        void this.composerOverlay.requestPermission().catch(error => console.warn('打开输入栏录屏权限失败：', error.message));
      return saved;
    }
    if (command === 'appearance') {
      // 切换多开模式可能正在加载附属角色，等各自的偏好读完再应用本次改动。
      await this.petUpdate;
      const switches = COMPANION_SWITCHES.filter(key => typeof value?.[key] === 'boolean');
      // 按开关单独记住已应用的全局选择，不扫描或改写暂时关闭的实例目录。
      const primary = this.primary.state;
      if (switches.length) primary.sharedSwitches = [...new Set([...(primary.sharedSwitches ?? []), ...switches])];
      for (const pet of [this.primary, ...this.pets.values()]) {
        for (const key of switches) {
          pet.state[key] = value[key];
          if (key === 'speechEnabled' && !value[key]) {
            if (pet.bubbleVisible && pet.bubbleKind !== 'prayer') pet.hideBubble();
            pet.hidePluginBubble();
          }
        }
        // 已统一的开关以主偏好为准，只有大小变化才需重算位置并分别写盘。
        if (Number.isFinite(value?.scale) && pet.state.scale !== value.scale) pet.setScale(value.scale);
        else if (pet === this.primary && switches.length) pet.persist();
      }
      // 持久化失败时交给表单提示，保留草稿供重试。
      if (switches.length) await this.primary.store.flush().catch(() => {
        throw new Error(t('companion.dragongirl-settings-could-not-be-saved-check'));
      });
      return primary;
    }
    if (command === 'add-home') {
      const result = await dialog.showOpenDialog(this.window, {
        properties: ['openDirectory'],
        message: t('dashboard.select-a-codex-data-folder-containing-sessions'),
      });
      if (result.canceled || !result.filePaths.length) return false;
      // 隐藏列表和实例发现使用真实路径，选择目录链接时也应能恢复显示。
      const home = await fs.realpath(result.filePaths[0]);
      await this.monitor.saveSettings((current) => ({
        ...current,
        manualHomes: [...current.manualHomes, home],
        hiddenHomes: current.hiddenHomes.filter((h) => h !== home),
      }));
      return home;
    }
    if (command === 'import-character') return this.importCharacter();
    // 音效库独立于设置草稿，导入、重命名和升级都沿用同一个片段编号。
    if (command === 'list-audio-clips') return listAudioClips(this.soundDirectory);
    if (command === 'rename-audio-clip') return renameAudioClip(this.soundDirectory, value.id, value.label);
    if (command === 'remove-audio-clip') return this.removeAudioClip(value);
    if (command === 'audio-status')
      return verifyAudioLibrary(this.assetDirectory, this.bundledAudioDirectory);
    // 离线优先修复，文件核验成功或失败都通知各播放器重新建立设备和预热。
    if (command === 'install-audio') {
      if (!this.audioInstall)
        this.audioInstall = (async () => {
          const repairId = this.audioRepairId = (this.audioRepairId || 0) + 1;
          let status;
          try {
            status = { ...await downloadAudioLibrary(this.assetDirectory, fetch, this.bundledAudioDirectory), repairId };
            return status;
          } finally {
            const windows = [
              this.window,
              ...[this.primary, ...this.pets.values()].map((pet) => pet.windows.get('character')),
            ];
            for (const window of windows)
              if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
                window.webContents.send('dg:audio-ready', status ?? null);
          }
        })().finally(() => { this.audioInstall = null; });
      return this.audioInstall;
    }
    if (command === 'export-json' || command === 'export-csv')
      return this.exportData(command.endsWith('csv') ? 'csv' : 'json', value || {});
    if (command === 'export-settings') {
      const r = await dialog.showSaveDialog(this.window, { defaultPath: t('dashboard.dragongirl-settings-json') });
      if (r.canceled) return false;
      await fs.writeFile(r.filePath, JSON.stringify(this.monitor.settings, null, 2));
      return true;
    }
    if (command === 'import-settings') {
      const r = await dialog.showOpenDialog(this.window, {
        properties: ['openFile'],
        filters: [{ name: t('dashboard.settings'), extensions: ['json'] }],
      });
      if (r.canceled) return null;
      const stat = await fs.stat(r.filePaths[0]);
      if (stat.size > 1024 * 1024) throw new Error(t('dashboard.settings-file-too-large'));
      return JSON.parse(await fs.readFile(r.filePaths[0], 'utf8'));
    }
    if (command === 'rebuild') {
      const answer = await dialog.showMessageBox(this.window, {
        type: 'question',
        buttons: [t('ui.cancel'), t('ui.back-up-and-rebuild')],
        defaultId: 0,
        cancelId: 0,
        message: t('dashboard.rebuild-the-local-usage-index'),
        detail: t('dashboard.back-up-the-database-and-rebuild-it'),
      });
      if (answer.response !== 1) return false;
      return this.monitor.request('rebuild');
    }
    if (command === 'backup') {
      const r = await dialog.showSaveDialog(this.window, { defaultPath: t('dashboard.dragongirl-usage-backup-sqlite') });
      if (r.canceled) return false;
      return this.monitor.request('backup', { path: r.filePath });
    }
    if (command === 'diagnostics') {
      const data = {
        version: app.getVersion(),
        platform: process.platform,
        arch: process.arch,
        screenPermission: this.monitor.screenPermission,
        nativeError: this.monitor.nativeError,
        indexError: this.monitor.indexError,
        progress: this.monitor.progress,
        instances: this.monitor.snapshot().instances.map((i, index) => ({
          instance: index + 1,
          running: i.running,
          source: i.origin,
          plan: i.account?.planType,
          quotaSource: i.quota?.source,
          capturedAt: i.quota?.capturedAt,
          error: i.error,
        })),
      };
      const r = await dialog.showSaveDialog(this.window, { defaultPath: t('dashboard.dragongirl-diagnostics-json') });
      if (!r.canceled) await fs.writeFile(r.filePath, JSON.stringify(data, null, 2));
      return !r.canceled;
    }
    throw new Error(t('dashboard.unsupported-operation'));
  }
  // 只把用户确认的闲置片段移入系统废纸篓，已分配的片段须先在事件表里换掉。
  async removeAudioClip(id) {
    const folder = await resolveClipFolder(this.soundDirectory, id);
    if (!folder) throw new Error(t('dashboard.sound-clip-not-found'));
    const inUse = () => Object.values(this.monitor.settings.eventSounds).includes(id);
    if (inUse()) throw new Error(t('dashboard.this-sound-is-in-use-change-the'));
    const result = await dialog.showMessageBox(this.window, {
      type: 'question', buttons: [t('ui.cancel'), t('dashboard.remove-sound')], defaultId: 0, cancelId: 0,
      message: t('dashboard.move-this-clip-to-the-system-trash'), detail: t('dashboard.the-original-audio-file-stays-where-it'),
    });
    if (result.response !== 1) return false;
    if (inUse()) throw new Error(t('dashboard.this-sound-has-been-assigned-to-an'));
    await shell.trashItem(folder);
    return true;
  }

  // 退出前关闭所有附属角色，取消后台窗口资源。
  async stop() {
    this.stopping = true;
    await this.composerOverlay.stop().catch(error => console.error('关闭输入栏统计失败：', error.message));
    powerMonitor.removeListener('suspend',this.onSuspend);
    await this.plugins.stop();
    await this.resets?.stop();
    await this.releaseHistory?.stop();
    ipcMain.removeListener('dg:import-audio', this.onImportAudio);
    this.abortImports.abort();
    await Promise.allSettled(this.imports);
    await this.updates?.stop();
    powerMonitor.removeListener('resume', this.onResume);
    await this.petUpdate?.catch(() => {});
    await this.tests.stop().catch((error) => console.error('结束账号测试失败：', error.message));
    for (const pet of this.pets.values())
      await pet.stop().catch((error) => console.error('关闭附属角色失败：', error.message));
    this.pets.clear();
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    ipcMain.removeHandler('dg:command');
  }

  // 导出只读取用户选择的测试记录，不包含账号目录、代理和认证信息。
  async exportTest({ id, instanceId, format = 'json' }) {
    const run = await this.tests.read(id);
    const result = run.results.find((item) => item.instanceId === instanceId);
    if (!['json', 'html', 'text'].includes(format)) throw new Error(t('dashboard.unsupported-export-format'));
    let body;
    if (format === 'json') body = JSON.stringify(run, null, 2);
    else {
      if (!result) throw new Error(t('dashboard.no-result-found-for-this-account'));
      body = format === 'html' && result.status === 'completed' ? extractTestHtml(result.text) : result.text;
      if (!body || (format === 'html' && result.status !== 'completed')) throw new Error(t('dashboard.no-complete-result-to-export'));
    }
    const extension = format === 'text' ? 'txt' : format;
    const choice = await dialog.showSaveDialog(this.window, {
      defaultPath: t('dashboard.dragongirl-account-test', { 0: id.slice(0, 8), 1: extension }),
      filters: [{ name: format === 'html' ? t('dashboard.html-page') : format === 'text' ? t('dashboard.text') : t('dashboard.test-data'), extensions: [extension] }],
    });
    if (choice.canceled) return false;
    await fs.writeFile(choice.filePath, body, { mode: 0o600 });
    return true;
  }
}
