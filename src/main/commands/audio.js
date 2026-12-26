import { verifyAudioLibrary, downloadAudioLibrary } from '../../core/audio-library-store.js';
import { listAudioClips, renameAudioClip } from '../../core/custom-audio-store.js';

// 音效库与修复任务独立于普通表单的保存周期。
export async function audioCommand(dashboard, command, value) {
  // 音效库独立于设置草稿，导入、重命名和升级都沿用同一个片段编号。
  if (command === 'list-audio-clips') return listAudioClips(dashboard.soundDirectory);
  if (command === 'rename-audio-clip') return renameAudioClip(dashboard.soundDirectory, value.id, value.label);
  if (command === 'remove-audio-clip') return dashboard.removeAudioClip(value);
  if (command === 'audio-status')
    return verifyAudioLibrary(dashboard.assetDirectory, dashboard.bundledAudioDirectory);
  // 离线优先修复，文件核验成功或失败都通知各播放器重新建立设备和预热。
  if (command === 'install-audio') {
    if (!dashboard.audioInstall)
      dashboard.audioInstall = (async () => {
        const repairId = dashboard.audioRepairId = (dashboard.audioRepairId || 0) + 1;
        let status;
        try {
          status = { ...await downloadAudioLibrary(dashboard.assetDirectory, fetch, dashboard.bundledAudioDirectory), repairId };
          return status;
        } finally {
          const windows = [
            dashboard.window,
            ...[dashboard.primary, ...dashboard.pets.values()].map((pet) => pet.windows.get('character')),
          ];
          for (const window of windows)
            if (window && !window.isDestroyed() && !window.webContents.isDestroyed())
              window.webContents.send('dg:audio-ready', status ?? null);
        }
      })().finally(() => { dashboard.audioInstall = null; });
    return dashboard.audioInstall;
  }
}
