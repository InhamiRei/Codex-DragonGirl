import { t } from '../../shared/i18n.js';
import { dialog, app } from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';

// 备份、重建、导入导出和诊断均经用户选择的对话框。
export async function dataCommand(dashboard, command, value) {
  if (command === 'export-json' || command === 'export-csv')
    return dashboard.exportData(command.endsWith('csv') ? 'csv' : 'json', value || {});
  if (command === 'export-settings') {
    const r = await dialog.showSaveDialog(dashboard.window, { defaultPath: t('dashboard.dragongirl-settings-json') });
    if (r.canceled) return false;
    await fs.writeFile(r.filePath, JSON.stringify(dashboard.monitor.settings, null, 2));
    return true;
  }
  if (command === 'import-settings') {
    const r = await dialog.showOpenDialog(dashboard.window, {
      properties: ['openFile'],
      filters: [{ name: t('dashboard.settings'), extensions: ['json'] }],
    });
    if (r.canceled) return null;
    const stat = await fs.stat(r.filePaths[0]);
    if (stat.size > 1024 * 1024) throw new Error(t('dashboard.settings-file-too-large'));
    return JSON.parse(await fs.readFile(r.filePaths[0], 'utf8'));
  }
  if (command === 'rebuild') {
    const answer = await dialog.showMessageBox(dashboard.window, {
      type: 'question',
      buttons: [t('ui.cancel'), t('ui.back-up-and-rebuild')],
      defaultId: 0,
      cancelId: 0,
      message: t('dashboard.rebuild-the-local-usage-index'),
      detail: t('dashboard.back-up-the-database-and-rebuild-it'),
    });
    if (answer.response !== 1) return false;
    return dashboard.monitor.request('rebuild');
  }
  if (command === 'backup') {
    const r = await dialog.showSaveDialog(dashboard.window, { defaultPath: t('dashboard.dragongirl-usage-backup-sqlite') });
    if (r.canceled) return false;
    return dashboard.monitor.request('backup', { path: r.filePath });
  }
  if (command === 'diagnostics') {
    const data = {
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      screenPermission: dashboard.monitor.screenPermission,
      nativeError: dashboard.monitor.nativeError,
      indexError: dashboard.monitor.indexError,
      progress: dashboard.monitor.progress,
      instances: dashboard.monitor.snapshot().instances.map((i, index) => ({
        instance: index + 1,
        running: i.running,
        source: i.origin,
        plan: i.account?.planType,
        quotaSource: i.quota?.source,
        capturedAt: i.quota?.capturedAt,
        error: i.error,
      })),
    };
    const r = await dialog.showSaveDialog(dashboard.window, { defaultPath: t('dashboard.dragongirl-diagnostics-json') });
    if (!r.canceled) await fs.writeFile(r.filePath, JSON.stringify(data, null, 2));
    return !r.canceled;
  }
}
