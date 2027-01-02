import { t } from '../../shared/i18n.js';
import { dialog } from 'electron';
import fs from 'node:fs/promises';
import { COMPANION_SWITCHES } from '../../shared/state.js';
import { ART_STYLE_KEYS } from '../../shared/art-styles.js';

// 集中处理设置草稿、角色外观和手动目录，保留并发更新。
export async function preferencesCommand(dashboard, command, value) {
  if (command === 'settings' || command === 'replace-settings') {
    const wasComposerEnabled = dashboard.monitor.settings.showComposerUsage;
    // 普通表单保留最新的拖动位置和桌宠外观，避免旧草稿覆盖刚应用的装备。
    const persist = (settings) => dashboard.monitor.saveSettings(command === 'replace-settings'
      ? settings : (current) => ({
          ...settings,
          // 添加目录单独即时保存，普通表单的旧草稿不能撤销它。导入和重置仍可整体替换。
          manualHomes: current.manualHomes,
          followOffsets: current.followOffsets,
          packGear: current.packGear,
          kannaOutfitId: current.kannaOutfitId,
          maroOutfitId: current.maroOutfitId,
          dragonHairstyleId: current.dragonHairstyleId,
          dragonOutfitId: current.dragonOutfitId,
          dragonCosplayId: current.dragonCosplayId,
          // 旧表单可能在首次穿上之前已打开，不允许缺失的字段抹掉刚初始化的第二套偏好。
          femmeActions: settings.femmeActions ?? current.femmeActions,
          ...Object.fromEntries(Object.values(ART_STYLE_KEYS).map(key => [key, current[key]])),
          dragonEyeId: current.dragonEyeId,
          dragonEyeColor: current.dragonEyeColor,
        }));
    const saved = await (dashboard.startup
      ? dashboard.startup.save(value, persist)
      : persist(value));
    // 用户首次保存开启时主动引导授权，后台刷新和重新启动不反复打开系统设置。
    if (!wasComposerEnabled && saved.showComposerUsage && dashboard.composerOverlay.capturePermission() !== 'granted')
      void dashboard.composerOverlay.requestPermission().catch(error => console.warn('打开输入栏录屏权限失败：', error.message));
    return saved;
  }
  if (command === 'appearance') {
    // 切换多开模式可能正在加载附属角色，等各自的偏好读完再应用本次改动。
    await dashboard.petUpdate;
    const switches = COMPANION_SWITCHES.filter(key => typeof value?.[key] === 'boolean');
    // 按开关单独记住已应用的全局选择，不扫描或改写暂时关闭的实例目录。
    const primary = dashboard.primary.state;
    if (switches.length) primary.sharedSwitches = [...new Set([...(primary.sharedSwitches ?? []), ...switches])];
    for (const pet of [dashboard.primary, ...dashboard.pets.values()]) {
      for (const key of switches) {
        pet.state[key] = value[key];
        if (key === 'speechEnabled' && !value[key]) {
          if (pet.bubbleVisible && pet.bubbleKind !== 'prayer') pet.hideBubble();
          pet.hidePluginBubble();
        }
      }
      // 已统一的开关以主偏好为准，只有大小变化才需重算位置并分别写盘。
      if (Number.isFinite(value?.scale) && pet.state.scale !== value.scale) pet.setScale(value.scale);
      else if (pet === dashboard.primary && switches.length) pet.persist();
    }
    // 持久化失败时交给表单提示，保留草稿供重试。
    if (switches.length) await dashboard.primary.store.flush().catch(() => {
      throw new Error(t('companion.dragongirl-settings-could-not-be-saved-check'));
    });
    return primary;
  }
  if (command === 'add-home') {
    const result = await dialog.showOpenDialog(dashboard.window, {
      properties: ['openDirectory'],
      message: t('dashboard.select-a-codex-data-folder-containing-sessions'),
    });
    if (result.canceled || !result.filePaths.length) return false;
    // 隐藏列表和实例发现使用真实路径，选择目录链接时也应能恢复显示。
    const home = await fs.realpath(result.filePaths[0]);
    await dashboard.monitor.saveSettings((current) => ({
      ...current,
      manualHomes: [...current.manualHomes, home],
      hiddenHomes: current.hiddenHomes.filter((h) => h !== home),
    }));
    return home;
  }
  if (command === 'import-character') return dashboard.importCharacter();
}
