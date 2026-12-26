import { locale, t } from '../../shared/i18n.js';
import { placeBubble, bubbleDimensions, bubbleBodiesOverlap, placePluginBubble } from '../../shared/geometry.js';
import { dialogueLine, prayerText } from '../../shared/dialogue.js';
import { pluginText } from '../../shared/plugins.js';
import { characterByAsset } from '../../shared/characters.js';
import { PRAYER_PALM } from '../../shared/prayer-wave.js';
import { PrayerWave } from '../prayer-wave.js';
import { ORIGIN, RECT_KEYS } from './constants.js';

// 等待之前的查询和新一次结算各最多十五秒，给等待中的完成气泡留出读数时间。
const RELAY_NOTICE_WAIT_MS = 33000;

// 系统气泡和插件气泡共享同一角色的定位、遮挡与点击规则。
export function withBubbles(Base) {
  // 复用角色本身的生命周期和窗口状态。
  return class extends Base {
    // 连续轻点头像依次打开用量、显示一句语录、收起；中间也可以改点气泡。
    toggleBubble() {
      if (this.bubbleVisible) {
        this.advanceBubble();
        return;
      }
      if (!this.state.speechEnabled) return;
      this.showBubble(this.delegate?.bubbleFor?.(this) || this.nextDialogue('chat'), 'usage');
    }

    // 文本、额度与本轮用量共用内容版本，迟到的测量不能覆盖新消息。
    setBubbleContent(content, kind = this.bubbleKind) {
      this.bubbleKind = kind;
      const plainText = typeof content === 'string';
      const wasTyping = this.bubbleModel.typingId !== null;
      const revision = this.bubbleModel.revision + 1;
      this.bubbleModel = {
        ...this.bubbleModel,
        text: plainText ? content : content.text,
        usage: plainText ? null : content.usage,
        completion: plainText ? null : content.completion,
        kind,
        // 逐字播放编号只在换内容时变化，移动气泡或重新测量不会重新打字。
        typingId: kind === 'prayer' ? revision : null,
        revision,
        measuredRevision: -1,
      };
      if (wasTyping !== (this.bubbleModel.typingId !== null)) this.sendCharacterLayout();
    }

    // 所有气泡共用显示和计时逻辑，内容来源用于避免通知被后台数据覆盖。
    showBubble(content, kind, { focusOnClick = false } = {}) {
      if (!this.visible || this.suppressedByFollow || !this.ready.has('bubble')) return;
      this.cancelPrayerWave();
      const opening = !this.bubbleVisible;
      this.setBubbleContent(content, kind);
      // 通知内容即使经过重新测量，也保留此次显示的身份以接收异步费用结果。
      this.noticeBubble = kind === 'notice' ? { instanceId: this.instanceId } : null;
      this.bubbleModel.noticeId = this.noticeBubble ? this.bubbleModel.revision : null;
      // 显示轮次独立于内容版本，后台额度更新与气泡内换句不能被当作重新打开。
      if (opening) this.bubbleModel.showId += 1;
      this.frontBubble ??= 'bubble';
      this.bubbleVisible = true;
      // 每条完成通知有独立的点击状态，迟到的聚焦结果不能收起后来出现的气泡。
      this.completionClick = focusOnClick ? { instanceId: this.instanceId, pending: false } : null;
      this.positionBubble(true);
      this.syncCompletionFocusable();
      this.scheduleBubbleHide(kind, !!content?.completion?.relay?.pending);
      return this.noticeBubble;
    }

    // 常驻和祈祷维持原收起策略。等待结算的完成通知也可以随时手动收起。
    scheduleBubbleHide(kind, waitingForRelay = false) {
      clearTimeout(this.bubbleTimer);
      // 祷文由释放震荡波的流程收起，普通气泡仍使用各自的自动关闭设置。
      if (kind !== 'prayer' && !this.appearance.settings?.pinnedBubble) {
        const duration = (this.appearance.settings?.bubbleSeconds || 7) * 1000;
        this.bubbleTimer = setTimeout(() => this.hideBubble(), waitingForRelay ? Math.max(duration, RELAY_NOTICE_WAIT_MS) : duration);
      }
    }

    // 只更新仍显示的同一条通知；读数落定后按用户的气泡显示时长保留结果。
    updateNoticeBubble(notice, content) {
      if (!notice || this.stopping || !this.bubbleVisible || this.noticeBubble !== notice || notice.instanceId !== this.instanceId) return;
      const settled = this.bubbleModel?.completion?.relay?.pending && !content?.completion?.relay?.pending;
      this.setBubbleContent(content);
      this.positionBubble(true);
      if (settled) this.scheduleBubbleHide('notice');
    }

    // 台词按当前画面上的角色选择，自定义图片使用默认文案。
    get dialogueCharacterId() {
      return this.appearance.pack?.id ?? characterByAsset(this.appearance.asset)?.id ?? 'dragon';
    }

    // 各角色的日常、完成、取消和失败分别轮换，切回来从原来的顺序接着说。
    nextDialogue(kind) {
      const characterId = this.dialogueCharacterId;
      const key = `${characterId}:${kind}`;
      const index = this.dialogueCounts.get(key) ?? 0;
      this.dialogueCounts.set(key, index + 1);
      const lines = this.appearance.pack?.dialogue?.[kind];
      if (lines?.length) return pluginText(lines[index % lines.length]);
      return dialogueLine(kind, index, characterId);
    }

    // 主动互动共用当前角色的语录顺序，菜单入口不受“点击时显示气泡”开关限制。
    speak() {
      this.show();
      if (!this.delegate?.pluginSpeak?.(this)) this.showBubble(this.nextDialogue('chat'), 'speech');
    }

    // 主动祈祷只在本地播放，气泡打字期间让龙娘保持合掌。
    prayForCode() {
      if (this.stopping || characterByAsset(this.appearance.asset)?.id !== 'dragon') return;
      this.show();
      this.showBubble(prayerText(), 'prayer');
    }

    // 正常结束后先释放震荡波，手动收起只取消本轮打字。
    finishPrayerTyping(typingId, completed = false) {
      if (typingId == null || typingId !== this.bubbleModel.typingId) return;
      this.bubbleModel.typingId = null;
      const window = this.windows.get('bubble');
      if (this.ready.has('bubble') && window && !window.isDestroyed()) window.webContents.send('dg:bubble', this.bubbleModel);
      if (completed && this.bubbleVisible) {
        this.releasePrayer();
      } else {
        this.sendCharacterLayout();
      }
    }

    // 震荡波沿用宿主的几何和层级，开场时同步收起气泡并让龙娘放下双手。
    releasePrayer() {
      const target = this.delegate?.prayerWaveTarget?.(this);
      const settings = this.appearance.settings;
      if (this.stopping || !target || settings?.motion === false || settings?.expressionsEnabled === false) {
        this.sendCharacterLayout();
        this.hideBubble();
        return;
      }
      const wave = this.prayerWave = new PrayerWave(target.frame.id, {
        getTarget: () => this.delegate?.prayerWaveTarget?.(this),
        getOrigin: () => ({
          x: this.character.x + this.character.width * PRAYER_PALM.x,
          y: this.character.y + this.character.height * PRAYER_PALM.y,
        }),
        ownedWindowIds: () => this.constructor.ownedWindowIds(),
        stackWithCompanion: (host, id, force) => {
          if (this.followMode && this.followTarget?.id === host && !this.contextMenu) {
            // 跟随快照已按波纹、角色、气泡整组排序；特效首次显示时补排新窗口。
            if (force) this.syncWindowStacking(true);
            return true;
          }
          if (process.platform !== 'win32') return false;
          // 独立桌面的置顶角色也是特效的遮挡者，单排波纹时只排除波纹自身。
          this.delegate?.stackWindows?.(host, [id], [id]);
          return true;
        },
        onStart: () => {
          this.hideBubble({ keepWave: true });
          this.sendCharacterLayout();
        },
        onFinish: () => {
          if (this.prayerWave !== wave) return;
          this.prayerWave = null;
          // 特效在开场前结束时，补做气泡和合掌的收尾。
          if (this.bubbleVisible) {
            this.hideBubble();
            this.sendCharacterLayout();
          }
        },
      });
      void wave.play();
    }

    // 跟随快照更新时只维护正在播放的特效，宿主不再有效就收起。
    syncPrayerWave() {
      this.prayerWave?.update(this.delegate?.prayerWaveTarget?.(this));
    }

    // 先清空引用再销毁窗口，防止旧一轮的完成回调关闭新气泡。
    cancelPrayerWave() {
      const wave = this.prayerWave;
      if (!wave) return;
      this.prayerWave = null;
      wave.close();
      if (!wave.started) this.sendCharacterLayout();
    }

    // 用量气泡切换为一条语录，其余气泡点击收起；迟到点击不能重新叫出已隐藏的角色或气泡。
    advanceBubble() {
      if (this.stopping || !this.visible || this.suppressedByFollow || !this.bubbleVisible) return;
      if (this.bubbleKind === 'usage') {
        if (!this.delegate?.pluginSpeak?.(this)) this.showBubble(this.nextDialogue('chat'), 'speech');
      }
      else this.hideBubble();
    }

    // 只在两扇窗口实际可见且椭圆主体相交时拦截点击，透明窗口的外接矩形不能代表遮挡。
    coveredBubble(view) {
      if (this.frontBubble === view || !this.bubbleVisible || !this.pluginBubbleVisible ||
        !this.canInteract('bubble') || !this.canInteract('plugin-bubble')) return false;
      return bubbleBodiesOverlap(
        { bounds: this.windows.get('bubble').getBounds(), side: this.bubbleModel.side },
        { bounds: this.windows.get('plugin-bubble').getBounds(), side: this.pluginBubbleModel.side },
        this.bubbleModel.scale,
      );
    }

    // 第一次点下层只交换顺序，保持内容和原有计时。跟随时由宿主排序，避免盖过其他应用。
    raiseCoveredBubble(view) {
      if (!this.coveredBubble(view)) return false;
      this.frontBubble = view;
      this.syncCompletionFocusable();
      if (this.followMode) this.syncWindowStacking(true);
      else this.restoreDesktopOrder(this.windows.get(view), true);
      return true;
    }

    // 点下层按钮也要先置前，不能提前消耗打卡编号。前台按钮仍走插件自身的防重复检查。
    clickPluginBubble(choice) {
      if (!this.canInteract('plugin-bubble') || (choice && choice.token !== this.pluginBubbleModel.plugin?.token)) return;
      if (this.raiseCoveredBubble('plugin-bubble')) return;
      if (choice) this.delegate?.pluginAction?.(this, choice);
      else this.hidePluginBubble();
    }

    // 仅当 Windows 完成气泡仍属于当前跟随实例，且有可定位的宿主时，允许点击激活。
    canFocusCompletion() {
      const hostId = this.followTarget?.id;
      return process.platform === 'win32' && this.followMode === true && !this.suppressedByFollow
        && !!this.completionClick && this.completionClick.instanceId === this.instanceId
        && !!this.delegate?.focusCompletedHost && Number.isSafeInteger(this.followPID) && this.followPID > 0
        && Number.isSafeInteger(hostId) && hostId > 0;
    }

    // 完成气泡仍通过 showInactive 静默弹出，只有用户点击时才可激活窗口。
    syncCompletionFocusable() {
      if (process.platform !== 'win32') return;
      const window = this.windows.get('bubble');
      const focusable = this.canFocusCompletion() && !this.coveredBubble('bubble');
      if (!window || window.isDestroyed() || window.isFocusable() === focusable) return;
      window.setFocusable(focusable);
      // Electron 会随激活能力调用 AddTab，恢复跳过任务栏，同时保留构造时设置的工具窗样式。
      if (focusable) window.setSkipTaskbar(true);
    }

    // 点击完成气泡时把焦点交回宿主，同一条通知的重复点击合并为一次。
    async clickBubble() {
      if (this.raiseCoveredBubble('bubble')) return;
      const completion = this.completionClick;
      if (completion?.pending) return;
      if (!this.canFocusCompletion()) {
        this.advanceBubble();
        return;
      }
      if (!this.canInteract('bubble')) return;
      completion.pending = true;
      clearTimeout(this.bubbleTimer);
      try {
        const bubbleId = this.windows.get('bubble').getMediaSourceId().split(':')[1];
        await this.delegate.focusCompletedHost(this.followPID, this.followTarget.id, bubbleId);
      } catch (error) {
        console.error('返回跟随窗口失败：', error.message);
      } finally {
        // 宿主关闭或系统拒绝切换时也允许收起被点击的气泡。
        if (this.completionClick === completion) this.advanceBubble();
      }
    }

    // 系统与插件窗口共用画布比例，切换显示器或保存气泡大小时一起重排。
    bubbleLimits() {
      const { width, height, scale } = bubbleDimensions(this.character?.width, this.display?.workArea, this.appearance.settings?.bubbleScale);
      return { maxWidth: width, maxHeight: height, scale };
    }

    // 界面消息只确认当前内容已经排版，原生窗口始终使用固定尺寸，不能被正文长度改写。
    resizeBubble(measurement) {
      if (
        !measurement ||
        measurement.revision !== this.bubbleModel.revision ||
        measurement.revision === this.bubbleModel.measuredRevision ||
        !Number.isFinite(measurement.width) ||
        !Number.isFinite(measurement.height) ||
        measurement.width <= 0 ||
        measurement.height <= 0 ||
        measurement.width > this.bubbleModel.maxWidth ||
        measurement.height > this.bubbleModel.maxHeight
      ) return;
      this.bubbleModel.measuredRevision = measurement.revision;
      this.positionBubble(true);
      const window = this.windows.get('bubble');
      if (this.bubbleVisible && !window.isVisible()) {
        // 气泡范围可能碰到前方应用，先按新范围更新层级，再把小窗交给 AppKit 显示。
        if (process.platform === 'darwin') this.syncWindowStacking();
        this.showWindowInactive(window);
        this.cursorPositions.delete('bubble');
        this.pollCursor(true);
      }
    }

    // 托盘菜单、桌宠和气泡同步新语言，已打开的用量气泡更新额度文案。
    updateLanguage(language) {
      this.tray?.setToolTip(t('companion.dragongirl-right-click-the-companion-to-open'));
      this.updateMenu();
      for (const window of this.windows.values()) {
        if (!window.isDestroyed()) window.webContents.send('dg:locale', language);
      }
      this.refreshUsageBubble();
    }

    // 实际窗口随角色移动；只有内容、测量状态或窗口内的图形变化时才通知渲染端。
    positionBubble(notify = false) {
      const limits = this.bubbleLimits();
      if (limits.scale !== this.bubbleModel.scale || limits.maxWidth !== this.bubbleModel.maxWidth || limits.maxHeight !== this.bubbleModel.maxHeight) {
        this.bubbleModel = {
          ...this.bubbleModel,
          ...limits,
          revision: this.bubbleModel.revision + 1,
          measuredRevision: -1,
        };
        notify = true;
      }
      const layout = placeBubble(this.character, this.display.workArea, {
        width: limits.maxWidth, height: limits.maxHeight, scale: limits.scale,
      });
      const { side, horizontal, tailX } = layout;
      if (this.bubbleModel.side !== side || this.bubbleModel.horizontal !== horizontal || this.bubbleModel.tailX !== tailX) {
        Object.assign(this.bubbleModel, { side, horizontal, tailX });
        notify = true;
      }
      const window = this.windows.get('bubble');
      const current = window.getBounds();
      // 原生窗口位置不变时不重复定位，避免在透明窗口上制造无意义的重绘与位置回跳。
      if (RECT_KEYS.some(key => current[key] !== layout.bounds[key]))
        window.setBounds(layout.bounds, false);
      if (notify) window.webContents.send('dg:bubble', this.bubbleModel);
    }

    // 首次使用插件时才创建独立透明窗口，系统气泡与其他实例均无需额外渲染进程。
    showPluginBubble(content) {
      if (this.stopping || !this.visible || this.suppressedByFollow || !this.state.speechEnabled) return;
      const limits = this.bubbleLimits();
      this.pluginBubbleModel = { ...this.pluginBubbleModel, ...content, ...limits,
        revision: this.pluginBubbleModel.revision + 1, measuredRevision: -1 };
      this.frontBubble ??= 'plugin-bubble';
      this.pluginBubbleVisible = true;
      // 新提醒布局完成前先释放旧鼠标命中状态，外框尺寸由宿主固定。
      this.setInteractive('plugin-bubble', false);
      let window = this.windows.get('plugin-bubble');
      if (!window || window.isDestroyed()) {
        const layout = placePluginBubble(this.character, this.display.workArea, {
          width: limits.maxWidth, height: limits.maxHeight, scale: limits.scale,
        });
        window = this.createWindow('plugin-bubble', layout.bounds);
        this.positionPluginBubble();
        void window.loadURL(`${ORIGIN}/src/renderer/plugin-bubble.html`).catch((error) => {
          console.error('插件气泡加载失败：', error.message);
          if (this.windows.get('plugin-bubble') === window) {
            this.hidePluginBubble();
            this.windows.delete('plugin-bubble');
            this.ready.delete('plugin-bubble');
          }
          if (!window.isDestroyed()) window.destroy();
        });
      } else this.positionPluginBubble(true);
      clearTimeout(this.pluginBubbleTimer);
      if (!this.appearance.settings?.pinnedBubble) this.pluginBubbleTimer = setTimeout(
        () => this.hidePluginBubble(), (this.appearance.settings?.bubbleSeconds || 7) * 1000);
    }

    // 插件和系统气泡共用固定设计尺寸，原生窗口居于头顶并随角色及显示器同步移动。
    positionPluginBubble(notify = false) {
      const window = this.windows.get('plugin-bubble');
      if (!window || window.isDestroyed()) return;
      const model = this.pluginBubbleModel;
      const limits = this.bubbleLimits();
      if (limits.scale !== model.scale || limits.maxWidth !== model.maxWidth || limits.maxHeight !== model.maxHeight) {
        Object.assign(model, limits, { revision: model.revision + 1, measuredRevision: -1 });
        this.setInteractive('plugin-bubble', false);
        notify = true;
      }
      const layout = placePluginBubble(this.character, this.display.workArea, {
        width: limits.maxWidth,
        height: limits.maxHeight,
        scale: limits.scale,
      });
      // 跨屏或离开边缘时只重排插件正文，保留当前提醒、按钮编号和窗口层级。
      const { side, horizontal, tailX, clipLeft = 0, clipRight = 0 } = layout;
      if (model.side !== side || model.horizontal !== horizontal || model.tailX !== tailX ||
          model.clipLeft !== clipLeft || model.clipRight !== clipRight) {
        Object.assign(model, { side, horizontal, tailX, clipLeft, clipRight });
        notify = true;
      }
      const current = window.getBounds();
      if (RECT_KEYS.some(key => current[key] !== layout.bounds[key])) window.setBounds(layout.bounds, false);
      if (notify && this.ready.has('plugin-bubble')) window.webContents.send('dg:bubble', model);
    }

    // 回执只确认固定尺寸的画布已完成排版，拒绝渲染层改变原生窗口大小。
    resizePluginBubble(measurement) {
      const model = this.pluginBubbleModel;
      if (!measurement || measurement.revision !== model.revision || model.measuredRevision === model.revision ||
        measurement.width !== model.maxWidth || measurement.height !== model.maxHeight) return;
      model.measuredRevision = model.revision;
      this.presentPluginBubble();
    }

    // 排版和预加载均完成后才显示，重复测量和打卡反馈不改变现有层级。
    presentPluginBubble() {
      const model = this.pluginBubbleModel;
      const window = this.windows.get('plugin-bubble');
      if (!window || window.isDestroyed() || !this.ready.has('plugin-bubble') || !this.pluginBubbleVisible) return;
      this.positionPluginBubble(true);
      if (model.measuredRevision !== model.revision) return;
      if (!window.isVisible()) {
        if (process.platform === 'darwin') this.syncWindowStacking();
        this.showWindowInactive(window);
      }
      this.pollCursor(true);
    }

    // 插件收起只释放自己的窗口及计时器，系统额度和任务气泡不受影响。
    hidePluginBubble() {
      clearTimeout(this.pluginBubbleTimer);
      this.pluginBubbleVisible = false;
      this.frontBubble = this.bubbleVisible ? 'bubble' : null;
      this.setInteractive('plugin-bubble', false);
      this.hideWindow('plugin-bubble');
      this.syncCompletionFocusable();
    }

    // 隐藏气泡时释放输入区域，震荡波开场可单独收起气泡。
    hideBubble({ keepWave = false } = {}) {
      clearTimeout(this.bubbleTimer);
      this.bubbleVisible = false;
      this.frontBubble = this.pluginBubbleVisible ? 'plugin-bubble' : null;
      this.noticeBubble = null;
      this.completionClick = null;
      this.setInteractive('bubble', false);
      this.hideWindow('bubble');
      this.syncCompletionFocusable();
      if (!keepWave) this.cancelPrayerWave();
      this.finishPrayerTyping(this.bubbleModel.typingId);
    }
  };
}
