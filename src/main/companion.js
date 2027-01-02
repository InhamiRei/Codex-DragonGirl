import { CompanionWindows } from './companion/windows.js';
import { withBubbles } from './companion/bubbles.js';
import { withInteraction } from './companion/interaction.js';
import { withMenus } from './companion/menus.js';
import { ROOT, ORIGIN, RECT_KEYS } from './companion/constants.js';
import { t } from '../shared/i18n.js';
import { Tray, nativeImage, screen, powerMonitor, globalShortcut } from 'electron';
import path from 'node:path';
import { characterSize, stageBounds, capturePlacement, restorePlacement, placeBubble } from '../shared/geometry.js';
import { DragGesture } from '../shared/gesture.js';
import { StateStore } from './state-store.js';
import { EYE_ARTWORK } from '../shared/gaze.js';
import { shouldFaceLeft } from '../shared/facing.js';
import { CHARACTERS, characterByAsset, characterById, isDragonAsset } from '../shared/characters.js';
import { packOutfit } from '../shared/character-packs.js';
import { dragonHairstyle } from '../shared/dragon-gear.js';
import { isWorkAction } from '../shared/work-actions.js';
import { FEMME, FEMME_MANUAL, isFemme } from '../shared/femme-actions.js';
import { DRAGON_ACTIONS, isDragonFace } from '../shared/expression.js';

const SHORTCUT = 'CommandOrControl+Shift+Alt+D';
// 启动、切换角色和多实例共用素材规则，所选发型用于内置龙娘，自定义图片优先。
export function companionAppearance(settings, assetDirectory, status = 'idle', characters = CHARACTERS) {
  const character = characters.find(item => item.id === settings.characterId) ?? characterById('dragon');
  // 插件图片只经内部协议读取，不把用户填写的标识拼成磁盘路径。
  if (character.pack && !settings.characterAsset) {
    const { portrait, layers } = packOutfit(character, settings.packGear?.[character.id]);
    const { width, height, id, name, dialogue } = character;
    return { settings, status, asset: ORIGIN + '/' + portrait.idle,
      pack: { id, name, dialogue, width, height, portrait, layers } };
  }
  const image = character.id === 'dragon' ? dragonHairstyle(settings.dragonHairstyleId).image : character.image;
  const custom = settings.characterAsset;
  return {
    settings,
    // 按需安装的官方角色使用包内原图尺寸，磁盘上不需要存在内置副本。
    ...(character.size && !custom ? { size: character.size, revision: character.revision } : {}),
    asset: custom ? ORIGIN + '/user-assets/' + custom : ORIGIN + '/' + image,
    assetPath: custom ? path.join(assetDirectory, custom) : character.size ? null : path.join(ROOT, image),
    status,
  };
}

// 各模块只扩展原有方法，不创建额外的角色实例、窗口或生命周期。
const CompanionBase = withMenus(withInteraction(withBubbles(CompanionWindows)));

// 桌面层只负责窗口、手势与持久化，角色绘制和气泡内容各自独立。
export class Companion extends CompanionBase {
  static registry = new Set();
  // 附着在 Codex 输入栏的透明统计窗口也属于本应用，不能参与其他角色的遮挡判断。
  static auxiliaryWindows = new Set();
  static ipcRegistered = false;
  // 所有运行数据都留在本应用目录，测试时可以完全隔离。
  constructor(dataDirectory, { testMode = false, secondary = false, delegate = null, initiallySuppressed = false, appearance = {} } = {}) {
    super();
    this.secondary = secondary;
    this.delegate = delegate;
    this.appearance = appearance;
    this.facingLeft = false;
    Companion.registry.add(this);
    this.store = new StateStore(path.join(dataDirectory, 'preferences.json'));
    this.testMode = testMode;
    this.gesture = new DragGesture();
    this.windows = new Map();
    this.interactive = new Map();
    this.cursorPositions = new Map();
    this.ready = new Set();
    this.lastCharacterVisibility = null;
    this.character = null;
    this.visible = true;
    // 角色以独立桌面状态初始化，首次确认同一模式时保留用户已经开始的手势。
    this.followMode = false;
    this.suppressedByFollow = initiallySuppressed;
    this.bubbleVisible = false;
    this.pluginBubbleVisible = false;
    // 信封画在角色窗口里，列表仅在用户首次点开时创建。
    this.waits = [];
    this.waitListOpen = false;
    // 层级只属于当前桌宠的这一对气泡，不随加载顺序或其他实例改变。
    this.frontBubble = null;
    this.pluginBubbleModel = { text: '', plugin: null, revision: 0, measuredRevision: -1 };
    this.dialogueCounts = new Map();
    this.bubbleKind = null;
    this.completionClick = null;
    this.bubbleModel = {
      text: '',
      usage: null,
      completion: null,
      kind: 'speech',
      typingId: null,
      showId: 0,
      revision: 0,
      measuredRevision: -1,
      ...this.bubbleLimits(),
      side: 'above',
      horizontal: 'left',
      tailX: 152,
    };
    this.stopping = false;
  }

  // 首次显示要等素材解码和命中图准备完成，避免短暂出现白块或不可操作的角色。
  async start(primaryState) {
    this.state = await this.store.load(primaryState);
    const defaultImage = path.join(ROOT, CHARACTERS[0].image);
    // 内置龙娘的尺寸按原画标定，窗口布局可以直接使用。
    const image = nativeImage.createFromPath(isDragonAsset(this.appearance.asset) ? defaultImage : this.appearance.assetPath || defaultImage);
    if (image.isEmpty())
      throw new Error(t('companion.dragongirl-artwork-could-not-be-read-check'));
    const dimensions = this.appearance.pack ?? this.appearance.size ?? image.getSize();
    this.imageRatio = dimensions.height / dimensions.width;
    this.restore();
    this.registerIpc();
    // 资源或预加载失败时明确结束启动，避免后台留下永远不可见的进程。
    const ready = new Promise((resolve, reject) => {
      this.resolveReady = resolve;
      this.startupTimer = setTimeout(
        () => reject(new Error(t('companion.the-companion-or-bubble-window-failed-to'))),
        15000,
      );
    });
    this.createWindow('character', this.characterBounds());
    this.createWindow('bubble', placeBubble(this.character, this.display.workArea).bounds);
    await Promise.all(
      [...this.windows.entries()].map(([view, window]) =>
        window.loadURL(`${ORIGIN}/src/renderer/${view}.html`),
      ),
    );
    await ready;
    if (!this.secondary) {
      this.tray = new Tray(image.resize({ width: 22, height: 20 }));
      this.tray.setToolTip(t('companion.dragongirl-right-click-the-companion-to-open'));
      this.updateMenu();
      this.tray.on('click', () => {
        if (this.delegate) this.delegate.openDashboard();
        else {
          this.show();
          this.toggleBubble();
        }
      });
    }
    // 工作区变化与唤醒必须沿用当前模式，不能用桌面锚点临时覆盖宿主坐标。
    this.onDisplayChanged = () => {
      this.cancelGesture();
      this.refreshPlacement();
    };
    screen.on('display-added', this.onDisplayChanged);
    screen.on('display-removed', this.onDisplayChanged);
    screen.on('display-metrics-changed', this.onDisplayChanged);
    this.onSuspend = () => this.cancelGesture();
    this.onResume = () => {
      this.refreshPlacement();
      this.pollCursor(true);
    };
    powerMonitor.on('suspend', this.onSuspend);
    powerMonitor.on('resume', this.onResume);
    // 素材加载期间工作区可能变化；监听建立后再同步一次，避免沿用启动前的边界。
    this.refreshPlacement();
    this.shortcutRegistered =
      !this.secondary && globalShortcut.register(SHORTCUT, () => this.toggleVisibility());
    this.updateMenu();
    this.pollCursor();
    this.started = true;
  }

  // 恢复独立桌面的首选位置；显示器暂时断开时不覆盖原来的显示器与锚点。
  restore() {
    this.display =
      screen
        .getAllDisplays()
        .find((display) => String(display.id) === this.state.placement?.displayId) ||
      screen.getPrimaryDisplay();
    const size = characterSize(this.state.scale, this.display.workArea, this.imageRatio);
    this.character = restorePlacement(this.state.placement, this.display, size);
    this.updateFacing();
  }

  // 重排时优先沿用已知宿主和相对锚点；等待宿主期间保持隐藏。
  refreshPlacement() {
    if (this.followTarget) this.applyFollowPlacement(true);
    else if (!this.followMode && !this.suppressedByFollow) {
      this.restore();
      this.applyCharacter();
    }
  }

  // 拖动中锁定原朝向，松手后按所属屏幕或宿主窗口更新，取消拖动会沿原位置恢复。
  updateFacing() {
    if (this.gesture.active || (this.contextMenu && this.followMode)) return false;
    const next = shouldFaceLeft(this.character, this.followTarget || this.display?.workArea, this.facingLeft);
    const changed = next !== this.facingLeft;
    this.facingLeft = next;
    return changed;
  }

  // 只在切换功能或调整布局时预留空间，播放期间不移动窗口。
  characterBounds() {
    const settings = this.appearance.settings;
    return stageBounds(this.character, isDragonAsset(this.appearance.asset) &&
      settings?.expressionsEnabled !== false && (settings?.statusSummon === true || settings?.statusCompact === true));
  }

  // 用系统实际窗口位置换算角色局部坐标，避免 macOS 收回透明边距后把角色一起顶离边缘。
  characterModel() {
    const window = this.windows.get('character');
    const bounds = window && !window.isDestroyed() ? window.getBounds() : this.characterBounds();
    const area = this.display.workArea;
    const left = Math.max(area.x, bounds.x), top = Math.max(area.y, bounds.y);
    return {
      // 角色页只拿计数与可用范围。原生窗口的透明边缘在贴屏时可能被系统裁掉。
      statusActivity: this.statusActivity,
      headroom: Math.max(0,this.character.y-top),
      mail: this.waits.length ? {
        count: this.waits.length, open: this.waitListOpen,
        visible: { x: left - bounds.x, y: top - bounds.y,
          width: Math.min(bounds.x + bounds.width, area.x + area.width) - left,
          height: Math.min(bounds.y + bounds.height, area.y + area.height) - top },
      } : null,
      rect: {
        x: this.character.x - bounds.x,
        y: this.character.y - bounds.y,
        width: this.character.width,
        height: this.character.height,
      },
      asset: this.appearance.asset || `${ORIGIN}/assets/characters/codex-dragon-girl.png`,
      visible: !!window && !window.isDestroyed() && window.isVisible(),
      praying: this.bubbleModel.typingId !== null || Boolean(this.prayerWave && !this.prayerWave.started),
      snapEnabled: this.state.snapEnabled,
      // 手动镜像作为基础方向，关闭自动朝向后仍完整保留原来的手动翻转行为。
      flipped: !!this.appearance.settings?.flip !== (this.appearance.settings?.autoFlip !== false && this.facingLeft),
      appearance: this.appearance,
    };
  }

  // 记录实际发给渲染层的可见性，原生显隐绕过窗口事件时，光标轮询也能纠正旧状态。
  sendCharacterLayout() {
    const window = this.windows.get('character');
    if (!window || window.isDestroyed() || !this.ready.has('character')) return;
    const model = this.characterModel();
    this.lastCharacterVisibility = model.visible;
    window.webContents.send('dg:layout', model);
  }

  // 所有窗口几何集中更新，气泡始终跟随角色，且只发送变化后的布局。
  applyCharacter(previousBounds) {
    this.updateFacing();
    const window = this.windows.get('character');
    if (!window || window.isDestroyed()) return;
    // 菜单期间的后台状态更新不重复改动人物窗口；用户主动改大小或恢复位置时仍正常应用。
    const menuKeepsGeometry = this.contextMenu && this.menuCharacter
      && RECT_KEYS.every((key) => this.character[key] === this.menuCharacter[key]);
    // 表情、动画和额度刷新通常只影响内容，避免重复设置边界引起原生窗口闪动。
    const nextBounds = this.characterBounds();
    if (!menuKeepsGeometry && (!previousBounds || RECT_KEYS.some(key => nextBounds[key] !== previousBounds[key])))
      window.setBounds(nextBounds, false);
    this.sendCharacterLayout();
    if (this.bubbleVisible) this.positionBubble();
    if (this.pluginBubbleVisible) this.positionPluginBubble();
    if (this.waitListOpen) this.positionWaitList();
    this.syncCompletionFocusable();
    this.pollCursor(true);
  }

  // 明确的用户操作才落盘；写入失败会保留当前界面并允许稍后重试。
  persist() {
    this.store.save(this.state).catch((error) => {
      console.error('位置与设置保存失败：', error.message);
      this.tray?.setToolTip(t('companion.dragongirl-settings-could-not-be-saved-check'));
    });
  }

  // 重置只影响位置，大小、气泡与吸附偏好继续保留。
  resetPosition() {
    this.cancelGesture();
    if (this.followMode) {
      this.setFollowOffset({ x: 1, y: 1 });
      this.show();
      return;
    }
    this.state.placement = null;
    this.restore();
    this.state.placement = capturePlacement(this.character, this.display, this.state.snapEnabled);
    this.applyCharacter();
    this.show();
    this.persist();
  }

  // 显示时不抢走编辑器焦点，用户可以继续输入。
  show() {
    if (this.stopping) return;
    this.visible = true;
    const window = this.windows.get('character');
    if (this.ready.has('character') && !this.suppressedByFollow && !window.isVisible()) this.showWindowInactive(window);
    this.pollCursor(true);
    this.updateMenu();
  }

  // 主动收起同时取消未完成手势，避免恢复时仍然跟随鼠标。
  hide() {
    if (this.stopping) return;
    this.contextMenu?.closePopup(this.windows.get('character'));
    this.cancelGesture();
    this.visible = false;
    this.closeWaitList();
    this.hideBubble();
    this.hidePluginBubble();
    this.setInteractive('character', false);
    this.hideWindow('character');
    this.updateMenu();
  }

  // 托盘和快捷键共用同一个显示状态入口。
  toggleVisibility() {
    if (this.stopping) return;
    if (this.visible) this.hide();
    else this.show();
  }

  // 状态变化只更新局部布局，换图时同步更新几何比例。
  setAppearance(appearance) {
    // 比较设置切换前后的预留空间。换角色、缩放、跟随和系统工作区变化仍走完整的位置更新。
    const previousBounds = this.character && this.characterBounds();
    const assetChanged = appearance.asset !== this.appearance.asset;
    const previousDialogueCharacter = this.dialogueCharacterId;
    this.appearance = appearance;
    // 换角色时收起上一位的气泡；换成自定义图片时也要结束龙娘的祷文。
    if ((this.bubbleVisible && previousDialogueCharacter !== this.dialogueCharacterId)
      || (assetChanged && this.bubbleKind === 'prayer' && characterByAsset(appearance.asset)?.id !== 'dragon'))
      this.hideBubble();
    if (this.pluginBubbleVisible && previousDialogueCharacter !== this.dialogueCharacterId) this.hidePluginBubble();
    if (this.prayerWave && (appearance.settings?.motion === false || appearance.settings?.expressionsEnabled === false))
      this.hideBubble();
    const dragon = assetChanged && isDragonAsset(appearance.asset);
    const image = assetChanged && !dragon && appearance.assetPath ? nativeImage.createFromPath(appearance.assetPath) : null;
    const dimensions = appearance.pack ?? appearance.size ?? (dragon ? EYE_ARTWORK : image && !image.isEmpty() ? image.getSize() : null);
    const ratio = dimensions ? dimensions.height / dimensions.width : this.imageRatio;
    if (ratio !== this.imageRatio) {
      this.imageRatio = ratio;
      this.refreshPlacement();
    } else this.applyCharacter(previousBounds);
    this.refreshUsageBubble();
  }

  // 常驻用量气泡跟随最新读数更新，内容不变时不重排，也不重置自动收起时间。
  refreshUsageBubble() {
    if (this.stopping || !this.bubbleVisible || this.bubbleKind !== 'usage') return;
    const content = this.delegate?.bubbleFor?.(this) || this.bubbleModel.text;
    const text = typeof content === 'string' ? content : content.text;
    const usage = typeof content === 'string' ? null : content.usage;
    if (text === this.bubbleModel.text && JSON.stringify(usage) === JSON.stringify(this.bubbleModel.usage)) return;
    this.setBubbleContent(content);
    this.positionBubble(true);
  }

  // 表情与声音独立；只接受已知表情，隐藏或拖动期间不积压表情消息。
  showExpression(name, { preview = false } = {}) {
    const window = this.windows.get('character');
    const characterId = characterByAsset(this.appearance.asset)?.id;
    const exclusive = characterId === 'dragon' && !this.appearance.pack && isFemme(this.appearance.settings);
    // 新的五官贴图只适用于龙娘原画，仍由右键和托盘使用同一预览通道。
    const supported = ['happy', 'sad'].includes(name)
      || (exclusive && preview && FEMME_MANUAL.includes(name))
      || this.appearance.pack?.portrait.motions?.some(motion => 'pack.' + motion.id === name)
      || (name === 'hair' && characterId === 'maro')
      || (characterId === 'dragon' && !this.appearance.pack && (DRAGON_ACTIONS.some(([, id]) => id === name) || name === 'stopped' || isDragonFace(name)
        || (isWorkAction(name) && (preview || name === 'celebrate'))));
    // 按下时结果仍应被接收，只有真正的拖动会阻止新的手动请求。
    if (!supported || this.stopping || (this.gesture.active && (!exclusive || preview)) || this.appearance.settings?.expressionsEnabled === false
      || !this.ready.has('character') || !window || window.isDestroyed() || !window.isVisible()) return;
    // 先同步当前可见性，再发出表情；正常桌面点击不能因渲染层残留的隐藏状态而被丢弃。
    this.sendCharacterLayout();
    // 传递当次装扮，换装后迟到的专属手势不能落到另一张脸上。
    if (exclusive) {
      const source = preview ? 'preview' : ['celebrate','sad','stopped'].includes(name) ? 'task' : 'dialogue';
      window.webContents.send('dg:expression', { name, source, outfit: FEMME });
      return;
    }
    // 动作菜单的请求统一带预览来源，供渲染器选择手动播放姿态。
    window.webContents.send('dg:expression', preview || name === 'hair' || name === 'celebrate'
      ? { name, source: preview ? 'preview' : name === 'celebrate' ? 'task' : 'idle' } : name);
  }

  // 显示文本或本轮用量时，沿用通知的音效与点击聚焦行为。
  notify(event, content, { focusOnClick = false } = {}) {
    // 信封提示只传声音事件，不占用正在显示的气泡。
    if (event) this.windows.get('character')?.webContents.send('dg:sound', event);
    // 祷文与震荡波期间暂停显示任务通知，提示音仍然照常播放。
    if (content && this.state.speechEnabled && !this.prayerWave && !(this.bubbleVisible && this.bubbleKind === 'prayer'))
      return this.showBubble(content, 'notice', { focusOnClick });
  }

  // 测试只读快照包含窗口布局和当前开关，不暴露任意系统操作。
  snapshot() {
    return {
      state: structuredClone(this.state),
      character: { ...this.character },
      windows: Object.fromEntries([...this.windows].map(([view, window]) => [view, window.getBounds()])),
      interactive: Object.fromEntries(this.interactive),
      ready: [...this.ready],
      visible: this.visible,
      bubbleVisible: this.bubbleVisible,
      pluginBubbleVisible: this.pluginBubbleVisible,
      dragging: !!this.dragging,
    };
  }

  // 退出前停止轮询、注销快捷键并等待保存，避免留下后台观察进程。
  async stop() {
    this.stopping = true;
    this.started = false;
    this.cancelPrayerWave();
    this.contextMenu?.closePopup(this.windows.get('character'));
    Companion.registry.delete(this);
    clearTimeout(this.cursorTimer);
    clearTimeout(this.bubbleTimer);
    clearTimeout(this.pluginBubbleTimer);
    clearTimeout(this.startupTimer);
    if (this.shortcutRegistered) globalShortcut.unregister(SHORTCUT);
    if (this.onDisplayChanged)
      for (const event of ['display-added', 'display-removed', 'display-metrics-changed'])
        screen.removeListener(event, this.onDisplayChanged);
    if (this.onSuspend) powerMonitor.removeListener('suspend', this.onSuspend);
    if (this.onResume) powerMonitor.removeListener('resume', this.onResume);
    await this.store.flush().catch((error) => console.error('退出前保存失败：', error.message));
    this.tray?.destroy();
    this.tray = null;
    if (this.secondary)
      for (const window of this.windows.values()) if (!window.isDestroyed()) window.destroy();
  }
}
