import { languageFor } from '../../core/locales.js';
import { locale, t } from '../../shared/i18n.js';
import { BrowserWindow, ipcMain, screen } from 'electron';
import path from 'node:path';
import { createRequire } from 'node:module';
import { characterSize, STAGE_PADDING, constrainCharacter } from '../../shared/geometry.js';
import { waitListBounds } from '../../shared/wait-layout.js';
import { followWindowStack, followWindowFloating, followDisplayFrame } from '../../shared/follow-window.js';
import { recoverWindowRenderer } from '../window-recovery.js';
import { ROOT, ORIGIN, RECT_KEYS } from './constants.js';

const require = createRequire(import.meta.url);

// 管理窗口创建、来源校验、等待列表、层级与窗口跟随。
export class CompanionWindows {
  // 只创建角色附近的小窗口，气泡不占用角色窗口的几何范围。
  createWindow(view, bounds) {
    const window = new BrowserWindow({
      ...bounds,
      show: false,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      // Explorer 重建任务栏时会重新枚举窗口。用 WS_EX_TOOLWINDOW 持续排除悬浮窗。
      ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
      skipTaskbar: true,
      focusable: false,
      acceptFirstMouse: true,
      backgroundColor: '#00000000',
      title: view === 'character' ? t('ui.dragongirl') : t('ui.dragongirl-bubble'),
      webPreferences: {
        preload: path.join(ROOT, 'src/main/preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webSecurity: true,
        // 跟随宿主切换时，透明角色小窗可能仍可见却暂时收不到绘制帧。
        // 真正隐藏时仍由 visible 布局显式暂停动画。
        backgroundThrottling: !(process.platform === 'win32' && view === 'character'),
      },
    });
    // Windows 的角色窗口会丢弃部分后台按下。显示前接管原生鼠标激活，角色仍不抢焦点。
    if (process.platform === 'win32' && view === 'character') {
      try {
        const input = require(path.join(ROOT, 'native/bin/dragongirl-mouse.node'));
        input.keepMouseActivationInactive(window.getNativeWindowHandle());
      } catch (error) {
        window.destroy();
        throw error;
      }
    }
    window.setAlwaysOnTop(!(this.followMode || this.suppressedByFollow), 'floating');
    if (process.platform === 'darwin')
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    // Windows 的系统关闭命令交给各窗口的收起流程，退出时仍能销毁窗口。
    if (process.platform === 'win32') window.on('close', (event) => this.closeOverlay(event, view));
    recoverWindowRenderer(window, `${ORIGIN}/src/renderer/${view}.html`, () => this.stopping, () => {
      this.ready.delete(view);
      this.cursorPositions.delete(view);
      if (view === 'character') {
        this.contextMenu?.closePopup(window);
        this.cancelGesture();
        this.setInteractive(view, false);
        this.hideWindow(view);
      }
      // 重新启动的气泡从关闭状态开始；角色的主动隐藏偏好由原来的用户操作决定。
      if (view === 'wait-list') this.closeWaitList();
      else if (view === 'plugin-bubble') this.hidePluginBubble();
      else {
        this.hideBubble();
        if (view === 'character') {
          this.hidePluginBubble();
          this.closeWaitList();
        }
      }
    });
    // 原生透明窗口的隐藏不总会触发页面可见性事件，显式同步显示状态以暂停视线动画。
    if (view === 'character') for (const event of ['show', 'hide']) window.on(event, () => this.sendCharacterLayout());
    window.on('hide', () => this.cursorPositions.delete(view));
    // 鼠标静止时新出现的气泡也要重新命中。macOS 在原生显示操作完成后再排序。
    window.on('show', () => {
      if (process.platform !== 'darwin') this.syncWindowStacking(true);
      this.pollCursor(true);
    });
    this.windows.set(view, window);
    // 初始穿透和后续切换共用同一套平台设置，窗口首次显示前就应用。
    this.setInteractive(view, false);
    return window;
  }

  // 两种气泡各自收起。只有主角色可从托盘恢复，因此附属角色保留原显隐状态。
  closeOverlay(event, view) {
    if (this.stopping) return;
    event.preventDefault();
    if (view === 'wait-list') this.closeWaitList();
    else if (view === 'plugin-bubble') this.hidePluginBubble();
    else if (view === 'bubble') this.hideBubble();
    else if (!this.secondary) this.hide();
  }

  // 只接受对应本地页面主框架发来的 IPC，预加载脚本不暴露任意通道。
  accepts(event, view) {
    const window = this.windows.get(view);
    return (
      !!window &&
      !window.isDestroyed() &&
      event.sender === window.webContents &&
      event.senderFrame === window.webContents.mainFrame &&
      event.senderFrame.url === `${ORIGIN}/src/renderer/${view}.html`
    );
  }

  // 所有输入都有固定通道和校验；原生窗口位置由桌面层统一计算。
  registerIpc() {
    if (this.constructor.ipcRegistered) return;
    this.constructor.ipcRegistered = true;
    // 按消息发送窗口定位所属角色，任意多个实例共用受限 IPC 而不串号。
    const registry = this.constructor.registry;
    // IPC 的长期监听器只引用注册表，已销毁的首个角色可正常回收。
    const locate = (event, view) => [...registry].find(c => c.accepts(event, view));
    ipcMain.handle('dg:bootstrap', (event) => {
      const c = locate(event, 'character');
      if (c) return { ...c.characterModel(), language: languageFor(locale) };
      const b = locate(event, 'bubble');
      if (b) return { ...b.bubbleModel, language: languageFor(locale) };
      const plugin = locate(event, 'plugin-bubble');
      if (plugin) return { ...plugin.pluginBubbleModel, language: languageFor(locale) };
      const inbox = locate(event, 'wait-list');
      if (inbox) return { language: languageFor(locale) };
      throw new Error(t('companion.invalid-window-source'));
    });
    ipcMain.on('dg:ready', (event) => {
      for (const view of ['character', 'bubble', 'plugin-bubble', 'wait-list']) {
        const c = locate(event, view);
        if (!c) continue;
        c.ready.add(view);
        if (view === 'character' && c.visible && !c.suppressedByFollow) {
          c.showWindowInactive(c.windows.get(view));
          // macOS 首次显示可能收回屏幕边缘的透明边距，重新发送实际坐标以保持气泡与可见角色对齐。
          c.sendCharacterLayout();
        }
        if (view === 'plugin-bubble') c.presentPluginBubble();
        if (view === 'wait-list') c.positionWaitList(true);
        if (c.ready.has('character') && c.ready.has('bubble')) {
          clearTimeout(c.startupTimer);
          c.resolveReady?.();
        }
      }
    });
    ipcMain.on('dg:interactive', (event, value) => {
      if (typeof value !== 'boolean') return;
      for (const view of ['character', 'bubble', 'plugin-bubble', 'wait-list']) locate(event, view)?.setInteractive(view, value);
    });
    // 仅角色可以展开列表。移除时核对所属窗口和当前条目，拒绝迟到或跨实例的请求。
    ipcMain.on('dg:toggle-waits', event => locate(event, 'character')?.toggleWaitList());
    // 只接受当前角色窗口的测量值，限制在立绘的透明边距以内。
    ipcMain.on('dg:wait-badge-measured', (event, overhang) => {
      const pet = locate(event, 'character');
      if (!pet?.waits.length || !Number.isInteger(overhang) || overhang < 0 || overhang > STAGE_PADDING) return;
      pet.waitBadgeOverhang = overhang;
      if (pet.waitListOpen) pet.positionWaitList();
    });
    ipcMain.on('dg:close-waits', event => locate(event, 'wait-list')?.closeWaitList());
    ipcMain.on('dg:dismiss-wait', (event, id) => {
      const pet = locate(event, 'wait-list');
      if (pet?.canInteract('wait-list') && Number.isSafeInteger(id) && pet.waits.some(wait => wait.id === id))
        pet.delegate?.dismissWait?.(id);
    });
    ipcMain.on('dg:gesture-start', (event, point) => {
      const c = locate(event, 'character');
      if (c?.validPoint(point) && !c.contextMenu && c.canInteract('character')) {
        c.closeWaitList();
        c.gesture.begin(point, c.character);
        c.setInteractive('character', true);
      }
    });
    ipcMain.on('dg:gesture-move', (event, point) => {
      const c = locate(event, 'character');
      if (c?.validPoint(point)) c.moveGesture(point);
    });
    ipcMain.on('dg:gesture-end', (event, point) => {
      const c = locate(event, 'character');
      if (c?.validPoint(point)) c.endGesture(point);
    });
    ipcMain.on('dg:gesture-cancel', (event) => locate(event, 'character')?.cancelGesture());
    ipcMain.on('dg:menu', (event, point) => {
      const c = locate(event, 'character');
      if (c) c.showMenu(point);
    });
    // 发饰菜单复用原生定位和来源校验，不扩大透明角色窗口。
    ipcMain.on('dg:character-menu', (event, point) => {
      const c = locate(event, 'character');
      if (c?.delegate?.selectCharacter) c.showMenu(point, true);
    });
    // 只接受当前可见气泡发出的操作，不能用旧按钮触发新提醒。
    ipcMain.on('dg:plugin-action', (event, choice) => {
      if (typeof choice?.token === 'string' && choice.token) locate(event, 'plugin-bubble')?.clickPluginBubble(choice);
    });
    ipcMain.on('dg:close-bubble', (event) => {
      locate(event, 'bubble')?.hideBubble();
      locate(event, 'plugin-bubble')?.hidePluginBubble();
    });
    // 推进消息只路由到发送它的气泡实例，角色页或其他窗口不能跨实例触发对话。
    ipcMain.on('dg:advance-bubble', (event) => {
      const pet = locate(event, 'bubble');
      if (pet) void pet.clickBubble();
      else locate(event, 'plugin-bubble')?.clickPluginBubble();
    });
    // 只有所属气泡正常播完才释放震荡波，上一轮的完成消息无效。
    ipcMain.on('dg:prayer-typed', (event, typingId) => locate(event, 'bubble')?.finishPrayerTyping(typingId, true));
    ipcMain.on('dg:bubble-measured', (event, measurement) => {
      locate(event, 'bubble')?.resizeBubble(measurement);
      locate(event, 'plugin-bubble')?.resizePluginBubble(measurement);
    });
    ipcMain.on('dg:asset-error', (event) => locate(event, 'character')?.hide());
  }

  // 限制 IPC 坐标必须是有限屏幕坐标，拒绝异常值污染窗口状态。
  validPoint(point) {
    return (
      point &&
      Number.isFinite(point.x) &&
      Number.isFinite(point.y) &&
      Math.abs(point.x) < 100000 &&
      Math.abs(point.y) < 100000
    );
  }

  // AppKit 可在发出 show 事件后继续置前窗口，等原生调用返回再恢复相对宿主的层级。
  showWindowInactive(window) {
    window.showInactive();
    this.syncCompletionFocusable();
    if (process.platform === 'darwin') this.syncWindowStacking(true);
    if (!this.followMode) this.restoreDesktopOrder(window);
  }

  // 原生显示已把目标窗口置前，点下层则要连同目标一起移动。信封消失时两扇气泡都要恢复到角色上方。
  restoreDesktopOrder(target, include = false) {
    const layers = this.orderedWindows();
    const start = target ? layers.indexOf(target) + (include ? 0 : 1) : 1;
    for (const window of layers.slice(start)) {
      if (!window.isDestroyed() && window.isVisible()) window.moveTop();
    }
  }

  // Windows 有时会在 showInactive 返回后重新排列置顶窗。只在自家可见窗口确实错序时请求校正。
  checkDesktopOrder(order) {
    if (!order?.length || this.followMode || !this.visible || this.contextMenu || this.stopping ||
        !(this.bubbleVisible || this.pluginBubbleVisible || this.waitListOpen)) return;
    const ids = this.orderedWindows().filter(window => !window.isDestroyed() && window.isVisible())
      .map(window => window.getMediaSourceId().split(':')[1]);
    if (ids.length < 2) return;
    // 系统枚举从前到后，桥接层按从后到前摆放。快照未包含新窗口时等下一次心跳。
    const positions = ids.map(id => order.indexOf(Number(id)));
    if (positions.includes(-1)) return;
    if (positions.some((position, i) => i > 0 && position > positions[i - 1]))
      this.delegate?.stackWindows?.(0, ids, []);
  }

  // 待办独立于气泡计时和角色外观。没有变化的后台快照不触发布局或滚动重置。
  setWaits(waits) {
    if (this.stopping || (waits.length === this.waits.length && waits.every((wait, i) =>
      wait.id === this.waits[i].id && wait.instanceName === this.waits[i].instanceName))) return;
    const visibilityChanged = Boolean(waits.length) !== Boolean(this.waits.length);
    this.waits = waits;
    if (!waits.length) this.releaseWaitList();
    else if (this.waitListOpen) this.positionWaitList(true);
    this.sendCharacterLayout();
    // 空间不足时侧面的气泡可能延伸到信封处。首条到达和最后一条移除时同步调整顺序。
    if (visibilityChanged && (this.bubbleVisible || this.pluginBubbleVisible)) {
      if (this.followMode) this.syncWindowStacking(true);
      else this.restoreDesktopOrder();
    }
    if (this.started) this.pollCursor(true);
  }

  // 打开列表不改变角色手势或气泡内容，也不激活正在后台执行的 Codex。
  toggleWaitList() {
    if (this.waitListOpen) return this.closeWaitList();
    if (!this.waits.length || !this.canInteract('character') || this.gesture.active || this.contextMenu) return;
    this.waitListOpen = true;
    this.sendCharacterLayout();
    if (this.windows.has('wait-list')) return this.positionWaitList(true);
    const window = this.createWindow('wait-list', this.waitBounds());
    void window.loadURL(`${ORIGIN}/src/renderer/wait-list.html`).catch(error => {
      if (this.windows.get('wait-list') !== window || this.stopping) return;
      console.error('待处理列表加载失败：', error.message);
      this.releaseWaitList();
      this.sendCharacterLayout();
    });
  }

  // 多实例汇总时给实例名留出额外宽度，窄屏继续受工作区约束。
  waitBounds() {
    return waitListBounds(this.character, this.display.workArea, this.waits.length,
      this.waits.some(wait => wait.instanceName), this.waitBadgeOverhang);
  }

  // 等待窗口使用独立层级。只有内容发生变化或重新展开时才传送列表。
  positionWaitList(update = false) {
    const window = this.windows.get('wait-list');
    if (!this.waitListOpen || !this.ready.has('wait-list') || !window || window.isDestroyed()) return;
    const bounds = this.waitBounds();
    const current = window.getBounds();
    if (RECT_KEYS.some(key => current[key] !== bounds[key])) window.setBounds(bounds, false);
    if (update) window.webContents.send('dg:wait-list', this.waits);
    if (!window.isVisible()) {
      if (process.platform === 'darwin') this.syncWindowStacking();
      this.showWindowInactive(window);
    }
    if (update) this.pollCursor(true);
  }

  // 处理完最后一条或加载失败时释放窗口和命中缓存，不在空闲时额外保留列表进程。
  releaseWaitList() {
    this.waitListOpen = false;
    this.waitBadgeOverhang = undefined;
    const window = this.windows.get('wait-list');
    this.windows.delete('wait-list');
    this.ready.delete('wait-list');
    this.interactive.delete('wait-list');
    this.cursorPositions.delete('wait-list');
    if (window && !window.isDestroyed()) window.destroy();
  }

  // 收起只隐藏列表，不改变计数，也不影响已有的普通气泡或插件。
  closeWaitList() {
    if (!this.waitListOpen) return;
    this.waitListOpen = false;
    this.setInteractive('wait-list', false);
    this.hideWindow('wait-list');
    this.sendCharacterLayout();
  }

  // 已收起的窗口不重复向系统发隐藏命令，避免 AppKit 释放另一扇角色窗口正在使用的鼠标捕获。
  hideWindow(view) {
    const window = this.windows.get(view);
    if (window && !window.isDestroyed() && window.isVisible()) window.hide();
  }

  // 信封与角色同窗。存在待办时两者在气泡前，列表最前，透明区域仍穿透到下层按钮。
  orderedWindows() {
    const front = this.windows.get(this.frontBubble);
    const list = this.windows.get('wait-list');
    const character = this.waits?.length && this.windows.get('character');
    const windows = [...this.windows.values()].filter(window => window !== front && window !== list && window !== character);
    if (front) windows.push(front);
    if (character) windows.push(character);
    if (list) windows.push(list);
    return windows;
  }

  // 跟随模式交由宿主决定层级，独立桌面模式继续置顶；只在模式切换时重设默认窗口属性。
  setFollowMode(enabled) {
    if (this.followMode === enabled) return;
    if (this.gesture?.active) this.cancelGesture();
    this.followMode = enabled;
    this.syncCompletionFocusable();
    this.contextMenu?.closePopup(this.windows.get('character'));
    const windows = this.orderedWindows();
    for (const window of windows) window.setAlwaysOnTop(!enabled, 'floating');
    if (!enabled && this.waits?.length) this.restoreDesktopOrder();
    // 同一管道中的桌面恢复命令会覆盖尚未执行的旧跟随请求，避免切换后被迟到请求降级。
    if (!enabled && process.platform === 'win32') this.delegate?.stackWindows?.(0,
      windows.filter((window) => !window.isDestroyed()).map((window) => window.getMediaSourceId().split(':')[1]), []);
  }

  // 桌宠自己的透明窗口和临时震荡波都参与层级判断，不能把彼此当成其他应用的遮挡。
  static ownedWindowIds() {
    const pets = [...this.registry].flatMap((pet) => [...pet.windows.values(), pet.prayerWave?.window]);
    return [...pets, ...this.auxiliaryWindows]
      .filter((window) => window && !window.isDestroyed()).map((window) => window.getMediaSourceId().split(':')[1]);
  }

  // 使用原生窗口编号直接调整相对层级，不截屏、不聚焦宿主，也不把后台角色提升到其他应用上方。
  syncWindowStacking(force = false) {
    const hostId = this.followTarget?.id;
    if (!this.followMode || this.suppressedByFollow || this.stopping || this.contextMenu || !Number.isSafeInteger(hostId) || hostId <= 0) return;
    if (this.followOrder && !this.followOrder.some((id) => String(id) === String(hostId))) { this.followFrame(null); return; }
    const owned = this.constructor.ownedWindowIds();
    const wave = this.prayerWave?.hostId === hostId ? this.prayerWave.window : null;
    const hasWave = wave && !wave.isDestroyed() && wave.isVisible();
    const group = [...(hasWave ? [wave] : []), ...this.orderedWindows()].filter(window => !window.isDestroyed());
    // Windows 由原生桥按实时句柄排序，避免 Electron 对普通宿主的相对排序隐式改变置顶组。
    if (process.platform === 'win32') {
      const overlays = group.map(window => window.getMediaSourceId().split(':')[1]);
      this.delegate?.stackWindows?.(hostId, overlays, owned);
      return;
    }
    const regions = [this.character, ...(hasWave ? [this.followTarget] : []), ...(this.bubbleVisible ? [this.windows.get('bubble').getBounds()] : []),
      ...(this.waitListOpen && this.windows.has('wait-list') ? [this.windows.get('wait-list').getBounds()] : []),
      ...(this.pluginBubbleVisible && this.windows.has('plugin-bubble') ? [this.windows.get('plugin-bubble').getBounds()] : [])];
    const floating = process.platform === 'darwin' && followWindowFloating(this.followNormalWindows, this.followTarget, owned, regions);
    let levelChanged = false;
    // 前台只比普通窗口高一级，重新显示角色与气泡时也会留在浮动菜单后面。
    if (process.platform === 'darwin') {
      const normalIds = new Set(this.followNormalWindows?.map(({ id }) => String(id)));
      for (const window of group) {
        // 系统快照给出实际所在的普通层，Electron 可能仍记着显示前的浮动层状态。
        const stillNormal = floating && normalIds.has(window.getMediaSourceId().split(':')[1]);
        if (!stillNormal && window.isAlwaysOnTop() === floating) continue;
        window.setAlwaysOnTop(floating, 'normal', 1);
        levelChanged = true;
      }
    }
    const overlays = group.filter(window => window.isVisible());
    const sources = new Map(overlays.map((window) => [window.getMediaSourceId().split(':')[1], window]));
    if (!sources.size) return;
    const [baseId, ...upperIds] = sources.keys();
    // 浮动层已天然高于宿主，只维护组内波纹、角色和气泡的前后顺序。
    const localOrder = this.followOrder?.some((id) => String(id) === baseId) ? this.followOrder : null;
    const moves = floating
      ? followWindowStack(localOrder, baseId, upperIds, force || levelChanged)
      : followWindowStack(this.followOrder, hostId, [...sources.keys()], force || levelChanged);
    if (!moves) { this.followFrame(null); return; }
    try {
      for (const { id, above } of moves) {
        const window = sources.get(id);
        window.moveAbove(`window:${above}:0`);
      }
    } catch {
      // 宿主可能在本次快照后关闭；先收起窗口，等下一份有效快照重新绑定。
      this.followFrame(null);
    }
  }

  // 保留当前宿主和相对锚点，显示器事件到达时无需等待下一份原生快照。
  followFrame(frame, offset = { x: 1, y: 1 }, { order = null, normalWindows = null } = {}) {
    // 独立桌面的菜单忽略宿主坐标，避免菜单关闭后的屏幕重排使用跟随位置。
    if (this.contextMenu && frame && !this.followMode) return;
    this.followOrder = order;
    this.followNormalWindows = normalWindows;
    if (this.gesture.active && this.followTarget?.id !== frame?.id) this.cancelGesture();
    this.followTarget = frame;
    this.followOffset = offset;
    this.applyFollowPlacement();
    this.syncCompletionFocusable();
  }

  // 手动拖动和菜单重置共用宿主锚点，立即应用，再由管理层按账户保存。
  setFollowOffset(offset) {
    this.followOffset = offset;
    this.delegate?.saveFollowOffset?.(this, offset);
    this.applyFollowPlacement(true);
  }

  // 宿主或所在屏幕不可见时先收起角色和气泡，保留用户主动隐藏的状态。
  hideForFollow() {
    this.suppressedByFollow = true;
    this.closeWaitList();
    this.contextMenu?.closePopup(this.windows.get('character'));
    this.cancelGesture();
    this.hideBubble();
    this.hidePluginBubble();
    this.setInteractive('character', false);
    this.hideWindow('character');
  }

  // 原生窗口快照和屏幕重排共用宿主坐标，不能回退到独立桌面的位置。
  applyFollowPlacement(refresh = false) {
    const offset = this.followOffset;
    const target = this.followTarget && followDisplayFrame(this.followTarget, offset, screen);
    if (!target) {
      this.hideForFollow();
      return;
    }
    if (!this.character) return;
    const { frame, display } = target;
    this.followTarget = frame;
    if (this.gesture.active) {
      this.syncWindowStacking();
      return;
    }
    // 菜单展开时保留角色位置；宿主消失或显示器断开已在上方处理。
    if (this.contextMenu) return;
    const size = characterSize(this.state.scale, display.workArea, this.imageRatio);
    const next = constrainCharacter(
      {
        ...size,
        x: frame.x + Math.max(0, frame.width - size.width) * offset.x,
        y: frame.y + Math.max(0, frame.height - size.height) * offset.y,
      },
      display.workArea,
    );
    // 即使角色本身没有移动，工作区变化也可能需要重新摆放气泡。
    const layoutChanged = refresh || this.suppressedByFollow || RECT_KEYS.some((key) =>
      next[key] !== this.character[key] || display.workArea[key] !== this.display.workArea[key]);
    this.display = display;
    this.suppressedByFollow = false;
    if (layoutChanged) {
      this.character = next;
      this.applyCharacter();
    } else if (this.updateFacing()) this.sendCharacterLayout();
    this.syncWindowStacking();
    if (this.visible && !this.suppressedByFollow && this.ready.has('character') && !this.windows.get('character').isVisible())
      this.showWindowInactive(this.windows.get('character'));
  }
}
