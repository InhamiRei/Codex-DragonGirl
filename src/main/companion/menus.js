import { locale, t } from '../../shared/i18n.js';
import { Menu, screen, app } from 'electron';
import { CHARACTERS, characterByAsset } from '../../shared/characters.js';
import { WORK_ACTIONS, isWorkAction } from '../../shared/work-actions.js';
import { DRAGON_ACTIONS, DRAGON_FACE_EXPRESSIONS } from '../../shared/expression.js';
import { pluginText } from '../../shared/plugins.js';
import { FEMME_DANCES, FEMME_FACES, FEMME_IDLE, FEMME_TASKS, FEMME_RESULTS, isFemme } from '../../shared/femme-actions.js';
// 动作菜单根据角色已有的表情与动作素材提供预览。
const TASK_ACTIONS = [['companion.complete', 'happy'], ['companion.failure', 'sad']];
// 同一菜单收纳手持道具与工作手势，不把手势加入待机循环。
const DRAGON_MENU = [...DRAGON_ACTIONS, ...WORK_ACTIONS.map(name => ['companion.' + name, name])];
const CHARACTER_ACTIONS = {
  dragon: [['companion.glow', 'happy'], ['companion.cry', 'sad'], ...DRAGON_FACE_EXPRESSIONS.filter(([,name])=>name!=='omurice')],
  maro: [...TASK_ACTIONS, ['companion.brush-hair', 'hair']],
  kokkoro: TASK_ACTIONS,
  kanna: TASK_ACTIONS,
};

// 右键和托盘复用同一套角色菜单与状态更新。
export function withMenus(Base) {
  // 复用角色本身的生命周期和窗口状态。
  return class extends Base {
    // 在实际右击位置打开菜单，整个生命周期保留菜单对象与鼠标输入。
    showMenu(point = screen.getCursorScreenPoint(), characterOnly = false) {
      const window = this.windows.get('character');
      if (this.stopping || this.contextMenu || !this.validPoint(point)
        || !window || window.isDestroyed() || !window.isVisible()) return;
      const menu = characterOnly ? Menu.buildFromTemplate(this.characterMenuItems()) : this.buildMenu();
      // 菜单期间保留最新宿主坐标，关闭时补上移动，不需要等待下一份快照。
      const closed = () => {
        if (this.contextMenu !== menu) return;
        this.contextMenu = null;
        this.menuCharacter = null;
        if (this.followMode && this.followTarget && !this.suppressedByFollow) this.applyFollowPlacement();
        this.pollCursor(true);
      };
      this.menuCharacter = { ...this.character };
      this.contextMenu = menu;
      clearTimeout(this.cursorTimer);
      try {
        const bounds = window.getContentBounds();
        this.setInteractive('character', true);
        // macOS 交给 AppKit 放置原生菜单，不把菜单空间换算成人物网页的尺寸与坐标。
        menu.popup({ window, frame: window.webContents.mainFrame, ...(process.platform === 'darwin' ? { positioningItem: 0 } : {}),
          x: Math.round(point.x - bounds.x), y: Math.round(point.y - bounds.y), callback: closed });
      } catch (error) {
        closed();
        throw error;
      }
    }

    // 角色入口同时用于发饰下拉框、右键和托盘，选中状态依据实际展示的内置素材。
    characterMenuItems() {
      return (this.delegate?.characters?.() ?? CHARACTERS).map((character) => ({
        label: character.name,
        type: 'radio',
        checked: (this.appearance.pack?.id ?? characterByAsset(this.appearance.asset)?.id) === character.id,
        enabled: !!this.delegate?.selectCharacter,
        click: () => void this.delegate?.selectCharacter?.(character.id)
          ?.catch((error) => console.error('切换角色失败：', error.message)),
      }));
    }

    // 原生菜单让透明挂件不必常驻额外按钮，角色本体和设置入口保持分离。
    buildMenu() {
      const characterId = characterByAsset(this.appearance.asset)?.id;
      const portrait = this.appearance.pack?.portrait;
      const wearing = characterId === 'dragon' && !this.appearance.pack && isFemme(this.appearance.settings);
      // 与托盘共用中文目录和各语言的菜单项。日常、任务及结果分组以免菜单高出小屏幕。
      const manual = name => ({
        label: t('femme.' + name),
        click: () => {
          if (!isFemme(this.appearance.settings)) return;
          this.show();
          if (this.bubbleKind === 'prayer' || this.prayerWave) this.hideBubble();
          this.showExpression(name, { preview:true });
        },
      });
      const exclusive = wearing ? [
        ...FEMME_IDLE.filter(name => !FEMME_DANCES.includes(name)).map(manual), manual('prayer'),
        {label:t('femme.dances'),submenu:FEMME_DANCES.map(manual)}, {type:'separator'},
        {label:t('status.rhythm'),submenu:[...FEMME_TASKS,'idea'].map(manual)},
        ...FEMME_RESULTS.map(manual),
      ] : [];
      const actions = portrait ? [
        ...TASK_ACTIONS.filter(([, name]) => portrait[name]),
        ...(portrait.motions ?? []).map(action => [pluginText(action.name), 'pack.' + action.id]),
      ] : CHARACTER_ACTIONS[characterId] ?? [];
      return Menu.buildFromTemplate([
        { label: this.instanceName || t('ui.dragongirl'), enabled: false },
        ...(this.delegate
          ? [
              { label: t('companion.usage-overview-settings'), click: () => this.delegate.openDashboard() },
              { label: t('companion.refresh-all-accounts'), click: () => this.delegate.refresh() },
            ]
          : []),
        { type: 'separator' },
        ...(this.delegate?.selectCharacter ? [{ label: t('companion.switch-companion'), submenu: this.characterMenuItems() }] : []),
        // 未提供的插件动作不进入右键或托盘菜单。
        ...(portrait ? [] : [{
          label: t(wearing ? 'femme.coding' : 'companion.prayer-coding'),
          enabled: characterId === 'dragon',
          click: () => this.prayForCode(),
        }]),
        { label: this.visible ? t('companion.hide-companion') : t('companion.show-dragongirl'), click: () => this.toggleVisibility() },
        {
          label: t('companion.say-something'),
          click: () => this.speak(),
        },
        // 角色有可用动作且动态表情开启时，才启用手动预览。
        ...(portrait && !actions.length ? [] : [{
          label: t(!portrait && characterId === 'dragon' ? 'companion.expressions' : 'companion.actions'),
          enabled: actions.length > 0 && this.appearance.settings?.expressionsEnabled !== false,
          submenu: wearing ? ['tap',...FEMME_FACES].map(manual) : actions.map(([label, name]) => ({
            label: name.startsWith('pack.') ? label : t(label),
            enabled: this.appearance.settings?.motion !== false
              || (name !== 'hair' && !isWorkAction(name) && !name.startsWith('pack.')),
            click: () => {
              this.show();
              this.showExpression(name, { preview: true });
            },
          })),
        }]),
        // 仅内置龙娘能使用新增动作；下载角色保留自己注册的菜单。
        ...(!portrait && characterId === 'dragon' && !this.appearance.pack ? [{
          label: t('companion.actions'),
          enabled: this.appearance.settings?.expressionsEnabled !== false,
          submenu: wearing ? exclusive : DRAGON_MENU.map(([key,name]) => ({
            enabled: !isWorkAction(name) || this.appearance.settings?.motion !== false,
            label:t(key),
            click: () => {
              this.show();
              if (this.bubbleKind === 'prayer' || this.prayerWave) this.hideBubble();
              this.showExpression(name,{preview:true});
            },
          })),
        }] : []),
        {
          label: t('companion.size'),
          submenu: [
            [t('companion.mini-50'), 0.5],
            [t('companion.compact-60'), 0.6],
            [t('companion.small-75'), 0.75],
            [t('companion.standard-100'), 1],
            [t('companion.larger-125'), 1.25],
            [t('companion.large-150'), 1.5],
          ].map(([label, scale]) => ({
            label,
            type: 'radio',
            checked: this.state.scale === scale,
            click: () => this.setScale(scale),
          })),
        },
        ...(this.delegate?.pluginMenu ? [this.delegate.pluginMenu(this)] : []),
        { label: t('companion.return-to-lower-right-corner'), click: () => this.resetPosition() },
        { type: 'separator' },
        {
          label: this.shortcutRegistered
            ? process.platform === 'darwin'
              ? t('companion.show-hide-d')
              : t('companion.show-hide-ctrl-alt-shift-d')
            : t('companion.show-dragongirl-again-from-the-menu-bar'),
          enabled: false,
        },
        { label: t('companion.quit-dragongirl'), click: () => app.quit() },
      ]);
    }

    // 仅菜单内容变化时重建托盘菜单，频繁窗口快照不会打断正在展开的菜单。
    updateMenu() {
      if (this.stopping || !this.tray || this.tray.isDestroyed()) return;
      // 捋头发、工作状态动作和插件动作随动画反馈开关同步启用。
      const key = JSON.stringify([locale, this.delegate?.characters?.().map(role => [role.id, role.name]), this.appearance.pack?.portrait, this.delegate?.pluginMenuKey?.(), this.instanceName, !!this.delegate, this.visible, this.state.scale,
        this.shortcutRegistered, this.appearance.asset, isFemme(this.appearance.settings),
        this.appearance.settings?.expressionsEnabled, this.appearance.settings?.motion]);
      if (key === this.menuKey) return;
      this.tray.setContextMenu(this.buildMenu());
      this.menuKey = key;
    }
  };
}
