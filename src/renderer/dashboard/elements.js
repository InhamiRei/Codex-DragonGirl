import { t } from '../../shared/i18n.js';
import { compactTokens as compact } from '../../shared/presentation.js';

// 同时只允许一个悬浮提示占用键盘焦点说明。
export let tooltipTarget;
// 查询管理窗口内的固定控件。
export const $ = (selector) => document.querySelector(selector);
// 所有用户或日志文本以 textContent 创建，避免注入 HTML。
export function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = String(text);
  return element;
}
// 指标卡复用同一数据结构，空值不会被格式化成费用零。
export function metrics(target, items) {
  const signature = JSON.stringify(items);
  if (target.dataset.metrics === signature) return;
  target.dataset.metrics = signature;
  target.replaceChildren(
    ...items.map(([label, value, note]) => {
      const card = node('article', 'metric');
      card.append(
        node('div', 'metric-label', label),
        node('div', 'metric-value', value),
        node('div', 'metric-note', note),
      );
      return card;
    }),
  );
}
// 简洁柱图提供每日用量提示，可在无图形库的离线安装包中使用。
export function chart(target, daily, limit = 30) {
  const entries = Object.entries(daily || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-limit),
    max = Math.max(1, ...entries.map(([, v]) => v));
  const signature = JSON.stringify(entries);
  if (target.dataset.chart === signature) return;
  target.dataset.chart = signature;
  target.replaceChildren();
  if (!entries.length) {
    target.append(node('p', 'empty', t('dashboard.no-local-usage-records')));
    return;
  }
  for (const [day, value] of entries) {
    const column = node('div', 'chart-col'),
      bar = node('div', 'chart-bar');
    bar.style.height = `${Math.max(2, (value / max) * 105)}px`;
    chartHint(bar, `${day}\n${compact(value)} ${t('ui.tokens')}`);
    column.append(bar, node('span', 'chart-label', entries.length > 15 ? day.slice(8) : day.slice(5)));
    target.append(column);
  }
}
// 账户与图表共用即时提示，键盘聚焦也能查看，不依赖系统 title 延迟。
export function chartHint(element, text, key) {
  element.tabIndex = 0;
  element.dataset.tooltip = text;
  if (key) element.dataset.tooltipKey = key;
  element.setAttribute('aria-label', text.replaceAll('\n', ' · '));
  // 鼠标和键盘都结束查看时才收起，旧节点的离开事件不能关闭新的提示。
  const hide = (event) => {
    const otherState = event.type === 'blur' ? ':hover' : ':focus-visible';
    if (tooltipTarget === element && !element.matches(otherState)) hideChartTooltip();
  };
  element.addEventListener('pointerenter', () => showTooltip(element));
  // 滚动或调整窗口后继续移动鼠标，也能重新显示当前元素的提示。
  element.addEventListener('pointermove', () => {
    if (tooltipTarget !== element) showTooltip(element);
  });
  element.addEventListener('focus', () => showTooltip(element));
  element.addEventListener('pointerleave', hide);
  element.addEventListener('blur', hide);
}
// 固定提示避开视口边界，并将无障碍描述绑定到当前悬停或聚焦的元素。
export function showTooltip(element, rect = element.getBoundingClientRect()) {
  const tooltip = $('#chart-tooltip');
  // 同一徽标随列表移动时只更新位置，明细变化时才更新无障碍描述的内容。
  if (tooltipTarget !== element) {
    tooltipTarget?.removeAttribute('aria-describedby');
    tooltipTarget = element;
    element.setAttribute('aria-describedby', tooltip.id);
  }
  if (tooltip.textContent !== element.dataset.tooltip) tooltip.textContent = element.dataset.tooltip;
  tooltip.hidden = false;
  // 滚动时复用已测的徽标位置，先读完提示尺寸再写坐标，避免左右定位之间再次触发布局。
  const width = tooltip.offsetWidth, height = tooltip.offsetHeight;
  const top = rect.top > height + 16 ? rect.top - height - 8 : rect.bottom + 8;
  tooltip.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, rect.x + (rect.width - width) / 2))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, top))}px`;
}
// 收起详情时同时解除触发元素的无障碍关联。
export function hideChartTooltip() {
  $('#chart-tooltip').hidden = true;
  tooltipTarget?.removeAttribute('aria-describedby');
  tooltipTarget = null;
}
// 布局变化后，仍在悬停或聚焦的可见重置卡继续显示详情，离开可视区时收起。
export function syncAccountTooltip(badge) {
  if (badge?.matches('.reset-credits:is(:hover, :focus)')) {
    const rect = badge.getBoundingClientRect();
    const clip = $('#content-scroll').getBoundingClientRect();
    if (rect.bottom > clip.top && rect.top < clip.bottom &&
        rect.right > clip.left && rect.left < clip.right) {
      showTooltip(badge, rect);
      return;
    }
  }
  hideChartTooltip();
}
