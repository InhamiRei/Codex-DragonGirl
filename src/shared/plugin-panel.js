import { t } from './i18n.js';
import { parameter } from './plugins.js';

// 所有交互只允许修改已声明控件。预览和主进程使用相同的状态转换。
export const MAX_TASKS = 100;

// 计时长度只在新一轮开始时读取，修改默认设置不会缩短进行中的一轮。
export function timerDuration(control, settings) {
  return parameter(control.minutes, settings) * 60000;
}

// 计时器到期与手动暂停共用绝对时间，页面关闭期间不依赖渲染帧。
export function timeLeft(timer, now) {
  return timer.deadline == null ? timer.remaining : Math.max(0, timer.deadline - now);
}

// 状态按类型和稳定标识存放，避免升级时把旧列表解释为另一个控件。
export function controlKey(control) {
  return control.type + ':' + control.id;
}

// 控件以外的历史数据留在本机。只把当前面板用到的值发送到界面。
export function panelValues(panel, saved = {}) {
  const entries = [];
  for (const control of panel) {
    const key = controlKey(control);
    if (Object.hasOwn(saved, key)) entries.push([key, saved[key]]);
  }
  return Object.fromEntries(entries);
}

// 只有主进程能产生真实的行编号，预览在自己的内存中生成临时编号。
export function changeControl(control, saved, settings, request, now, makeId) {
  const { operation, row, text } = request;
  if (control.type === 'list') {
    const items = saved ?? [];
    if (operation === 'add') {
      if (items.length >= MAX_TASKS) throw Error(t('panel.full'));
      if (typeof text === 'string' && text.trim() && text.length <= 120 && !/[\x00-\x1f]/.test(text))
        return [...items, { id: makeId(), text: text.trim(), done: false }];
    } else if (items.some(item => item.id === row)) {
      if (operation === 'remove') return items.filter(item => item.id !== row);
      if (operation === 'check' && typeof request.done === 'boolean')
        return items.map(item => item.id === row ? { ...item, done: request.done } : item);
    }
  } else if (control.type === 'timer') {
    const completed = saved?.completed ?? 0;
    const duration = timerDuration(control, settings);
    if (operation === 'start' && (!saved || saved.status === 'done' || saved.status === 'idle'))
      return { status: 'running', duration, remaining: duration, deadline: now + duration, completed };
    if (operation === 'pause' && saved?.status === 'running') return settleTimer(saved, now, true);
    if (operation === 'resume' && saved?.status === 'paused')
      return { ...saved, status: 'running', deadline: now + saved.remaining };
    if (operation === 'reset') return { status: 'idle', duration, remaining: duration, completed };
  }
  throw Error(t('plugins.invalid', { field: 'panel.' + control.id }));
}

// 到期后删除截止时间，重复唤醒或重启不会再次结算。
export function settleTimer(timer, now, pause = false) {
  if (timer?.status !== 'running') return timer;
  const remaining = timeLeft(timer, now);
  if (remaining && !pause) return timer;
  return {
    status: remaining ? 'paused' : 'done', duration: timer.duration, remaining,
    completed: timer.completed + (remaining ? 0 : 1),
  };
}
