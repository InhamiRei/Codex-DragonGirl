import { basicExpressionEnabled } from '../../shared/status-expressions.js';
import { activeActions, FEMME, isFemme } from '../../shared/femme-actions.js';
import { screen } from 'electron';
import { characterSize, clamp, constrainCharacter, snapCharacter, capturePlacement, resizeCharacter, containsPoint } from '../../shared/geometry.js';
import { eyeTrackingEnabled } from '../../shared/gaze.js';
import { characterByAsset } from '../../shared/characters.js';
// 在当前角色上组合拖动、缩放和鼠标穿透逻辑。
export function withInteraction(Base) {
  // 复用角色本身的生命周期和窗口状态。
  return class extends Base {
    // 拖动跨显示器时根据光标选择目标工作区，保持角色可见。
    moveGesture(point) {
      const update = this.gesture.move(point);
      if (!update || update.kind !== 'drag') return;
      const firstMove = !this.dragging;
      this.dragging = true;
      this.display = screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) });
      this.character = constrainCharacter(update.rect, this.display.workArea);
      if (firstMove) {
        this.hideBubble();
        this.hidePluginBubble();
        this.windows.get('character').webContents.send('dg:dragging', true);
      }
      this.applyCharacter();
    }

    // 松手后由手势状态机区分点击与拖动，只有轻点会触发开心和独立气泡。
    endGesture(point) {
      const result = this.gesture.end(point);
      this.dragging = false;
      if (!result) return;
      if (result.kind === 'drag') {
        this.display = screen.getDisplayNearestPoint({ x: Math.round(point.x), y: Math.round(point.y) });
        this.character = snapCharacter(result.rect, this.display.workArea, this.state.snapEnabled);
        if (this.followMode && this.followTarget) {
          // 将拖动终点和宿主换到同一坐标系，跨 DPI 拖动时也能反算相同的相对位置。
          const host = this.followTarget.physicalBounds || this.followTarget;
          const rect = this.followTarget.physicalBounds ? screen.dipToScreenRect(null, this.character) : this.character;
          this.setFollowOffset({
            x: host.width > rect.width ? clamp((rect.x - host.x) / (host.width - rect.width), 0, 1) : this.followOffset.x,
            y: host.height > rect.height ? clamp((rect.y - host.y) / (host.height - rect.height), 0, 1) : this.followOffset.y,
          });
        } else if (!this.followMode) {
          this.state.placement = capturePlacement(this.character, this.display, this.state.snapEnabled);
          this.applyCharacter();
          this.persist();
        }
      } else {
        this.toggleBubble();
        // 轻戳与任务完成使用不同通道。插件语录拥有表情时让位，拖动和取消均不会进入这里。
        const settings = activeActions(this.appearance.settings);
        const tap = !this.pluginBubbleVisible && basicExpressionEnabled(settings, 'tap');
        const dragon = characterByAsset(this.appearance.asset)?.id === 'dragon';
        if (dragon && !this.appearance.pack && isFemme(settings)) {
          if (tap && settings.expressionsEnabled !== false)
            this.windows.get('character').webContents.send('dg:poke', FEMME);
        } else {
          if (dragon) this.windows.get('character').webContents.send('dg:poke', 'dragon');
          if (tap) this.showExpression('happy');
        }
      }
      this.windows.get('character').webContents.send('dg:dragging', false);
      this.pollCursor(true);
    }

    // 中断时恢复按下前的位置，绝不保存系统取消产生的坐标。
    cancelGesture() {
      const result = this.gesture.cancel();
      this.dragging = false;
      if (!result) return;
      this.character = result.rect;
      this.display = screen.getDisplayMatching(this.character);
      this.applyCharacter();
      if (this.ready.has('character')) this.windows.get('character')?.webContents.send('dg:cancelled');
    }

    // 更改大小时固定底部及吸附边，正在显示的气泡随角色的新宽度同步排版。
    setScale(scale) {
      this.cancelGesture();
      this.state.scale = scale;
      if (this.followMode) this.applyFollowPlacement(true);
      else {
        const size = characterSize(scale, this.display.workArea, this.imageRatio);
        this.character = resizeCharacter(this.character, size, this.state.placement, this.display.workArea);
        this.state.placement = capturePlacement(this.character, this.display, this.state.snapEnabled);
        this.applyCharacter();
      }
      this.persist();
      this.updateMenu();
    }

    // 显隐来自主进程，已隐藏的页面即使有迟到命中消息也不能重新占用鼠标。
    canInteract(view) {
      const window = this.windows.get(view);
      return this.ready.has(view) && this.visible && !this.suppressedByFollow && !this.stopping && (view !== 'bubble' || this.bubbleVisible)
        && (view !== 'plugin-bubble' || this.pluginBubbleVisible)
        && (view !== 'wait-list' || this.waitListOpen)
        && window && !window.isDestroyed() && window.isVisible();
    }

    // 手势和原生菜单展开期间保留输入，移出角色后仍能悬停子菜单。
    setInteractive(view, enabled) {
      const window = this.windows.get(view);
      if (!window || window.isDestroyed()) return;
      const next = !!((enabled || view === 'character' && (this.gesture.active || this.contextMenu)) && this.canInteract(view));
      if (this.interactive.get(view) === next) {
        // 被隐藏状态否决的迟到消息也要回执，否则渲染端可能一直认为鼠标已经启用。
        if (enabled !== next && this.ready.has(view)) window.webContents.send('dg:input-state', next);
        return;
      }
      this.interactive.set(view, next);
      if (!next) this.cursorPositions.delete(view);
      // Windows 的转发会在主线程安装全局低级鼠标钩子，穿透时改用现有的光标轮询。
      window.setIgnoreMouseEvents(!next, { forward: process.platform !== 'win32' });
      // 原生轮询或隐藏操作可能主动释放输入，回传实际状态避免渲染层缓存过期后无法重新进入。
      if (this.ready.has(view)) window.webContents.send('dg:input-state', next);
    }

    // 复用全局光标轮询驱动视线；仅在位置变化时发消息，隐藏角色与静止鼠标不增加绘制。
    pollCursor(force = false) {
      if (this.stopping) return;
      clearTimeout(this.cursorTimer);
      // 菜单自行追踪鼠标；全局轮询此时不能把所属窗口重新设为穿透。
      if (this.contextMenu) return;
      let point;
      let nearby = false;
      let followingEyes = false;
      for (const [view, window] of this.windows) {
        if (window.isDestroyed() || !this.ready.has(view)) continue;
        const visible = window.isVisible();
        // macOS 原生显示可能先于 Electron 的 show 通知完成，不能让可见角色一直保留隐藏标记。
        if (view === 'character' && visible !== this.lastCharacterVisibility) this.sendCharacterLayout();
        if (!visible) continue;
        // 两扇窗口都已隐藏时无需查询全局光标；显示后的第一次采样仍会立即命中。
        point ??= screen.getCursorScreenPoint();
        const bounds = window.getBounds();
        const inside = containsPoint(bounds, point);
        const followEyes = view === 'character' &&
          eyeTrackingEnabled(this.appearance.asset, this.appearance.settings, this.appearance.pack);
        followingEyes ||= followEyes;
        nearby ||= inside;
        if (!inside && !(view === 'character' && this.gesture.active)) this.setInteractive(view, false);
        const local = { x: point.x - bounds.x, y: point.y - bounds.y };
        const previous = this.cursorPositions.get(view);
        if ((inside || force || followEyes) && !(view === 'character' && this.gesture.active)
          && (force || previous?.x !== local.x || previous?.y !== local.y)) {
          this.cursorPositions.set(view, local);
          // 强制采样也要重查渲染端命中缓存，处理原生显示与网页完成排版先后不固定的情况。
          window.webContents.send('dg:cursor', view !== 'character' && (force || !previous) ? { ...local, refresh: true } : local);
        }
      }
      this.cursorTimer = setTimeout(() => this.pollCursor(), nearby ? 24 : followingEyes ? 33 : 100);
      this.cursorTimer.unref();
    }
  };
}
