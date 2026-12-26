import { t } from '../shared/i18n.js';
import { pluginMessage, pluginText, parameter } from '../shared/plugins.js';
import { changeControl, controlKey, settleTimer, timeLeft, timerDuration } from '../shared/plugin-panel.js';

// 控件只创建宿主选定的标签。作者文字和用户输入均以纯文本显示。
function node(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// 倒计时向上取整，最后一秒仍显示 00:01。
function clock(ms) {
  const seconds = Math.ceil(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

// 预览的记录和计时器完全驻留在内存里，不发送系统通知或命令。
export function previewPanel(data) {
  const values = {};
  const records = [];
  const labels = {};
  for (const c of data.spec.panel) {
    if (c.type === 'button') labels[c.id] = data.spec.commands[c.command].label;
  }
  const item = { ...data, enabled: true, panel: { controls: data.spec.panel, values, labels },
    metrics: { count: 0, total: 0, amount: 0, unit: data.manifest.unit ?? '' } };
  // 命令只模拟统计和气泡反馈，操作不会跨越预览边界。
  return new PluginPanel(item, (control, request) => {
    if (control.type === 'button') {
      const { actions } = data.spec.commands[control.command];
      simulateRecords(actions, records, data.settings);
      Object.assign(item.metrics, previewMetrics(records));
      const bubble = actions.find(a => a.type === 'bubble');
      item.feedback = bubble && pluginMessage(bubble.text, item.metrics, Math.random, item.settings);
    } else {
      const key = controlKey(control);
      values[key] = changeControl(control, values[key], item.settings, request, Date.now(), () => crypto.randomUUID());
    }
    return item;
  }, true);
}

// 自动规则和点击命令都先写入模拟记录，再计算气泡里的统计数字。
export function simulateRecords(actions, records, settings) {
  const write = actions.find(action => action.type === 'record');
  if (write) records.push(parameter(write.amount ?? 1, settings));
  if (actions.some(action => action.type === 'undo')) records.pop();
}

// 预览只包含当前演示产生的数值。
export function previewMetrics(records) {
  return { count: records.length, total: records.reduce((sum, value) => sum + value, 0), amount: records.at(-1) ?? 0 };
}

// 面板保留输入框与焦点。刷新计时器只更新数值，不重画整张表单。
export class PluginPanel {
  // 控件结构随版本固定，外部刷新只替换状态。
  constructor(item, send, preview = false) {
    this.item = item;
    this.send = send;
    this.preview = preview;
    this.root = node('div', 'plugin-panel');
    this.status = node('p', 'plug-meta');
    this.status.setAttribute('role', 'status');
    this.rows = [];
    for (const c of item.panel.controls) {
      const box = node('section', 'panel-' + c.type);
      box.dataset.control = c.id;
      this.root.append(box);
      const row = { box, c, key: controlKey(c) };
      this.rows.push(row);
      if (c.label) box.append(node('strong', 'panel-label', pluginText(c.label)));
      if (c.type === 'button') {
        box.append(this.button(row, 'invoke', pluginText(item.panel.labels[c.id]), 'primary'));
      } else if (c.type === 'list') this.list(row);
      else if (c.type === 'progress' || c.type === 'timer') {
        row.value = node('span', 'panel-value');
        row.bar = node('progress', 'panel-meter');
        row.bar.setAttribute('aria-label', pluginText(c.label));
        box.append(row.value, row.bar);
        if (c.type === 'timer') {
          const controls = node('div', 'plug-controls');
          row.action = this.button(row, 'start', '', 'primary');
          row.count = node('span', 'plug-meta');
          controls.append(row.action, this.button(row, 'reset', t('panel.reset')), row.count);
          // 导入预览和运行面板同时告知用户，离开电脑是否仍计时。
          controls.append(node('span', 'plug-meta', t(c.offline === 'continue' ? 'panel.keepTime' : 'panel.freeze')));
          box.append(controls);
        }
      }
    }
    this.root.append(this.status);
    this.update(item);
  }

  // 在途操作串行化，旧页面的响应不会写进新实例。
  async perform(row, operation, extra = {}) {
    if (this.busy || !this.item.enabled || this.closed) return false;
    this.busy = true;
    this.root.setAttribute('aria-busy', 'true');
    try {
      const item = await this.send(row.c, { control: row.c.id, operation, ...extra });
      if (this.closed) return false;
      this.status.textContent = item.feedback ?? '';
      this.update(item);
      return true;
    } catch (error) {
      this.status.textContent = error.message;
      return false;
    } finally {
      this.busy = false;
      this.root.removeAttribute('aria-busy');
    }
  }

  // 按钮只发送声明好的控件标识与当前操作。
  button(row, operation, label, cls = '') {
    const button = node('button', cls, label);
    button.type = 'button';
    button.dataset.operation = operation;
    button.onclick = () => this.perform(row, button.dataset.operation);
    return button;
  }

  // 只有提交成功后才移除草稿，后台统计刷新不会覆盖正在输入的内容。
  list(row) {
    const form = node('form', 'panel-add');
    const input = node('input', 'panel-input');
    input.maxLength = 120;
    input.placeholder = t('panel.placeholder');
    input.setAttribute('aria-label', pluginText(row.c.label));
    input.required = true;
    const submit = node('button', 'primary', t('panel.add'));
    form.append(input, submit);
    form.onsubmit = async event => {
      event.preventDefault();
      const text = input.value;
      if (await this.perform(row, 'add', { text }) && input.value === text) input.value = '';
    };
    row.list = node('ul', 'panel-tasks');
    row.box.append(form, row.list);
  }

  // 行号由宿主生成。重复提交勾选操作时使用目标值而不是再次反转。
  tasks(row, items) {
    const fragment = document.createDocumentFragment();
    for (const item of items) {
      const li = node('li', '');
      const label = node('label', '');
      const check = node('input', '');
      check.type = 'checkbox';
      check.checked = item.done;
      check.onchange = async () => {
        if (!await this.perform(row, 'check', { row: item.id, done: check.checked })) check.checked = item.done;
      };
      label.append(check, node('span', '', item.text));
      const remove = node('button', 'text-button', t('panel.remove'));
      remove.type = 'button';
      remove.onclick = () => this.perform(row, 'remove', { row: item.id });
      li.append(label, remove);
      fragment.append(li);
    }
    row.list.replaceChildren(fragment);
  }

  // 进度与文本只读取当前插件的单日指标和配置。
  update(item) {
    this.item = item;
    for (const row of this.rows) {
      const { c, box, key } = row;
      const value = item.panel.values[key];
      if (c.type === 'text') box.textContent = pluginMessage(c.text, item.metrics, Math.random, item.settings);
      if (c.type === 'list') this.tasks(row, value ?? []);
      if (c.type === 'progress') {
        const total = item.metrics[c.metric];
        const target = parameter(c.target, item.settings);
        row.value.textContent = total + ' / ' + target;
        row.bar.max = target;
        row.bar.value = total;
      }
    }
    this.tick();
    for (const control of this.root.querySelectorAll('input, button')) control.disabled = !item.enabled;
  }

  // 一秒只更新可见页面的数字。正式结算由主进程完成，预览则本地模拟。
  tick() {
    clearTimeout(this.timeout);
    if (this.closed) return;
    const now = Date.now();
    let running = false;
    for (const row of this.rows) {
      if (row.c.type !== 'timer') continue;
      const values = this.item.panel.values;
      let timer = values[row.key];
      if (this.preview && timer) timer = values[row.key] = settleTimer(timer, now);
      // 尚未开始的轮次即时反映新设置，进行中和暂停的轮次保留原时长。
      const idle = !timer || timer.status === 'idle';
      const duration = idle ? timerDuration(row.c, this.item.settings) : timer.duration;
      const remaining = idle ? duration : timeLeft(timer, now);
      const action = timer?.status === 'running' ? 'pause' : timer?.status === 'paused' ? 'resume' : 'start';
      row.action.dataset.operation = action;
      row.action.textContent = t('panel.' + action);
      row.value.textContent = clock(remaining);
      row.bar.max = duration;
      row.bar.value = duration - remaining;
      row.count.textContent = t('panel.completed', { count: timer?.completed ?? 0 });
      running ||= action === 'pause';
    }
    if (running && !this.hidden) this.timeout = setTimeout(() => this.tick(), 1000);
  }

  // 离开页签或关闭预览后立即回收本地刷新。
  close() {
    this.closed = true;
    clearTimeout(this.timeout);
  }
}
