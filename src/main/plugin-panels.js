import { randomUUID } from 'node:crypto';
import { changeControl, controlKey, panelValues, settleTimer } from '../shared/plugin-panel.js';
import { t } from '../shared/i18n.js';

// 一个宿主调度器只等待最近的倒计时，不依赖窗口或每秒磁盘写入。
export class PluginPanels {
  // 与插件安装、卸载和记录共用串行队列。
  constructor(manager) {
    this.manager = manager;
    this.store = manager.store;
  }

  // 客户端只能引用本次启用的控件，拿不到磁盘路径、旧状态或其他插件的动作。
  describe(item) {
    const controls = item?.pkg.spec.panel;
    if (!controls) return {};
    const labels = {};
    for (const c of controls) {
      if (c.type === 'button') labels[c.id] = item.pkg.spec.commands[c.command].label;
    }
    item.panelToken ??= randomUUID();
    return { panel: { controls, labels, token: item.panelToken, values: panelValues(controls, item.state.panel) } };
  }

  // 只执行经过校验的面板中绑定的命令，禁止从渲染器传入动作数组。
  async act(item, request, now = Date.now()) {
    const control = item?.pkg.spec.panel?.find(c => c.id === request.control);
    if (!control || !item.state.enabled || !item.panelToken || request.token !== item.panelToken || this.suspended)
      throw Error(t('plugins.invalid', { field: 'panel' }));
    if (control.type === 'button' && request.operation === 'invoke') {
      const actions = item.pkg.spec.commands[control.command].actions;
      await this.manager.execute(item, actions, this.manager.target({}));
    } else {
      const key = controlKey(control);
      const saved = item.state.panel ?? {};
      const value = changeControl(control, saved[key], item.state.settings, request, now, randomUUID);
      await this.store.savePanel(item, { ...saved, [key]: value });
    }
    this.schedule();
    return this.manager.describe(item.pkg, item);
  }

  // 禁用或保留卸载时冻结所有计时器。休眠与退出时只冻结未选择持续计时的控件。
  async settle(item, now, reason) {
    const saved = item.state.panel;
    if (!saved) return false;
    const next = { ...saved };
    const finished = [];
    let changed = false;
    for (const c of item.pkg.spec.panel ?? []) {
      if (c.type !== 'timer') continue;
      const key = controlKey(c);
      const timer = saved[key];
      const freeze = reason === 'disable' || (reason === 'suspend' && c.offline !== 'continue');
      const result = settleTimer(timer, now, freeze);
      if (result === timer) continue;
      next[key] = result;
      changed = true;
      if (result.status === 'done') finished.push(c);
    }
    if (changed) {
      await this.store.savePanel(item, next);
      // 只有在线自然到期才提示。重复唤醒、重启和停用只恢复状态。
      if (reason === 'tick' && !this.suspended && !this.manager.stopping)
        for (const c of finished) this.manager.timerFinished(item, c);
    }
    return changed;
  }

  // 恢复时按真实截止时间结算持续计时的轮次，单个插件写入异常不阻塞其他插件。
  async sweep(reason, now = Date.now()) {
    let changed = false;
    for (const item of this.store.items.values()) {
      if (!item.state.enabled || !item.pkg.spec.panel) continue;
      try {
        if (await this.settle(item, now, reason)) changed = true;
      } catch (error) {
        this.store.warnings.push(error.message);
      }
    }
    if (changed && !this.manager.stopping) this.manager.refresh();
    this.schedule();
  }

  // 主进程只持有一个定时器，截止点变更后重新选择最早的那一轮。
  schedule() {
    clearTimeout(this.timeout);
    if (this.suspended || this.manager.stopping) return;
    let next = Infinity;
    for (const item of this.store.items.values()) {
      if (!item.state.enabled || !item.state.panel) continue;
      for (const c of item.pkg.spec.panel ?? []) {
        const timer = item.state.panel[controlKey(c)];
        if (c.type === 'timer' && timer?.status === 'running') next = Math.min(next, timer.deadline);
      }
    }
    if (Number.isFinite(next)) {
      const delay = next - Date.now();
      this.timeout = setTimeout(() => {
        if (!this.suspended) void this.store.run(() => this.sweep('tick'));
      }, delay > 0 ? Math.min(delay, 86400000) : 1000);
      this.timeout.unref?.();
    }
  }

  // 记录收到系统通知的时间，避免排队等待磁盘时多扣专注时间。
  pause() {
    const now = Date.now();
    this.suspended = true;
    clearTimeout(this.timeout);
    return this.store.run(() => this.sweep('suspend', now));
  }

  // 恢复操作排在休眠写入之后，手动暂停的计时器保持原样。
  resume() {
    this.suspended = false;
    return this.store.run(() => this.sweep('restore'));
  }
}
