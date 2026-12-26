import { releaseUrl } from '../../shared/releases.js';
import { t } from '../../shared/i18n.js';
import { shell } from 'electron';

// 处理公告、更新、测智与用量来源，继续核对实例和外部地址。
export async function servicesCommand(dashboard, command, value) {
  // 只从固定项目读取历史，外部地址通过版本标签生成。
  if (command === 'release-history') return (await dashboard.releaseHistory?.read()) ?? [];
  if (command === 'open-release-history') return shell.openExternal(releaseUrl(value));
  // 公告页面只传开关和记录编号，外部地址从已校验的来源记录取出。
  if (command === 'reset-view') {
    dashboard.viewingResets = value === true;
    return dashboard.resets?.setVisible(dashboard.viewingResets && !!dashboard.window?.isVisible() && !dashboard.window.isMinimized());
  }
  if (command === 'reset-refresh') return dashboard.resets?.refresh();
  if (command === 'reset-reminders') return dashboard.resets?.setReminders(value === true);
  if (command === 'reset-source' && dashboard.resets) return shell.openExternal(dashboard.resets.sourceUrl);
  if (command === 'reset-post') {
    const url = dashboard.resets?.postUrl(value);
    if (url) return shell.openExternal(url);
    return;
  }
  // 更新命令不接受界面指定的 URL、安装路径或命令行参数。
  if (command === 'update-status') return dashboard.sendUpdateState(dashboard.updates.state);
  if (command === 'update-check') return dashboard.updates.check();
  if (command === 'update-download') return dashboard.updates.download();
  if (command === 'update-apply') return dashboard.updates.apply();
  if (command === 'update-release') return dashboard.updates.visitRelease();
  if (command === 'test-models') return dashboard.tests.models(value);
  if (command === 'test-start') return dashboard.tests.start(value);
  if (command === 'test-cancel') return dashboard.tests.cancel(value);
  if (command === 'test-list') return dashboard.tests.list(value);
  if (command === 'test-read') return dashboard.tests.read(value);
  if (command === 'test-delete') return dashboard.tests.remove(value);
  if (command === 'test-retry') return dashboard.tests.retry(value || {});
  if (command === 'test-export') return dashboard.exportTest(value || {});
  // 外部计量配置只允许绑定此刻已发现的实例，所有查询与密文保存均由主进程完成。
  if (['api-usage-editor', 'api-usage-save', 'api-usage-remove'].includes(command)) {
    const id = value?.id;
    const apiUsage = dashboard.monitor.apiUsage;
    if (!apiUsage || !dashboard.monitor.instances.some((instance) => instance.id === id))
      throw new Error(t('api-usage.error-instance'));
    if (command === 'api-usage-editor') return apiUsage.editor(id);
    if (command === 'api-usage-remove') return apiUsage.remove(id);
    await apiUsage.save(id, value.config);
    // 设置页面也要反馈首次查询结果，只返回公开读数和错误类别。
    await apiUsage.refreshOne(id, true);
    return apiUsage.snapshot(id);
  }
}
