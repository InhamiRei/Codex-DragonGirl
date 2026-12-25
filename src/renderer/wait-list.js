import { locale, t, useLanguage } from '../shared/i18n.js';
import { roundedRectContains } from '../shared/hit-test.js';
import { WAIT_LIST } from '../shared/wait-layout.js';
import { translateDocument } from './i18n-dom.js';

const bridge = window.dragonGirl;
const items = document.getElementById('items');
const template = document.getElementById('entry');
let waits = [], interactive = false, clock;

// 阴影和圆角之外保持穿透，避免透明窗口截获角色或编辑器的点击。
function routeCursor(point) {
  const { inset, radius } = WAIT_LIST;
  const inside = roundedRectContains(point, {
    x: inset, y: inset, width: innerWidth - inset * 2, height: innerHeight - inset * 2,
  }, radius);
  if (inside === interactive && !point.refresh) return;
  interactive = inside;
  bridge.interactive(inside);
}

// 展开期间只更新相对时间，收起后不再轮询。完整本地时间可悬停查看。
function updateTimes() {
  clearTimeout(clock);
  if (!waits.length) return;
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'always', style: 'short' });
  for (const node of items.querySelectorAll('time')) {
    const minutes = Math.floor((Date.now() - Date.parse(node.dateTime)) / 60000);
    node.textContent = minutes < 1 ? t('wait.now') : minutes < 60 ? formatter.format(-minutes, 'minute')
      : minutes < 1440 ? formatter.format(-Math.floor(minutes / 60), 'hour') : formatter.format(-Math.floor(minutes / 1440), 'day');
  }
  if (!document.hidden) clock = setTimeout(updateTimes, 15000);
}

// 通过稳定编号复用行。移除仅作用于按下时的卡片，快速连点不能顺带清掉下一条。
function createRow(id) {
  const row = template.content.firstElementChild.cloneNode(true);
  row.dataset.id = String(id);
  // 一次点击只发送一个本机编号。
  row.querySelector('.dismiss').onclick = event => {
    if (event.detail <= 1) bridge.dismissWait(id);
  };
  return row;
}

// 名称使用纯文本，标题栏关闭和单条移除采用不同的按钮、提示与 IPC。
function render(next) {
  waits = next;
  const previous = new Map([...items.children].map(row => [Number(row.dataset.id), row]));
  // 切换语言时只替换文案，保留卡片与原来的编号。
  const rows = waits.map(({ id, event, name, time, instanceName }) => {
    const row = previous.get(id) ?? createRow(id);
    row.dataset.event = event;
    // 单实例或分开显示时不留空位。别名与对话名均按纯文本处理，长名称可悬停查看。
    const source = row.querySelector('.instance');
    source.hidden = !instanceName;
    source.textContent = source.title = instanceName ?? '';
    const label = row.querySelector('strong');
    label.textContent = label.title = name;
    row.querySelector('.meta span').textContent = t(event === 'question' ? 'wait.question' : 'wait.approval');
    const stamp = row.querySelector('time');
    stamp.dateTime = new Date(time).toISOString();
    stamp.title = new Date(time).toLocaleString(locale);
    const button = row.querySelector('.dismiss');
    button.title = t('wait.dismiss');
    button.setAttribute('aria-label', [button.title, instanceName, name].filter(Boolean).join(' · '));
    return row;
  });
  const offset = items.scrollTop;
  items.replaceChildren(...rows);
  items.scrollTop = offset;
  updateTimes();
}

// 原生窗口和页面共用尺寸，切换语言时保留已有提醒。
async function start() {
  const model = await bridge.bootstrap();
  useLanguage(model.language);
  translateDocument();
  for (const [key, value] of Object.entries(WAIT_LIST))
    document.documentElement.style.setProperty('--' + key, value + 'px');
  // 语言改变时同时更新标题、按钮说明和相对时间。
  bridge.onLocale(language => { useLanguage(language); translateDocument(); render(waits); });
  bridge.onWaitList(render);
  bridge.onCursor(routeCursor);
  bridge.onInputState(value => { interactive = value; });
  // 按钮和键盘收起都不消耗提醒。
  document.getElementById('close').onclick = () => bridge.closeWaits();
  document.addEventListener('visibilitychange', updateTimes);
  window.addEventListener('pointermove', event => routeCursor({ x: event.clientX, y: event.clientY }));
  window.addEventListener('pointerleave', () => routeCursor({ x: -1, y: -1 }));
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') bridge.closeWaits();
  });
  bridge.ready();
}

start().catch(error => console.error('待处理列表初始化失败：', error));
