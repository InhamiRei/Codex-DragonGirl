import { t, useLanguage } from '../shared/i18n.js';
import { translateDocument } from './i18n-dom.js';
import { BUBBLE_SIZE } from '../shared/geometry.js';
import { drawBubbleOutline, hitBubbleOutline } from './bubble-outline.js';

const bridge = window.dragonGirl;
const canvas = document.getElementById('canvas');
const outline = document.getElementById('outline');
const outlinePath = document.getElementById('outline-path');
const tail = document.getElementById('tail');
const card = document.getElementById('plugin-card');
const message = document.getElementById('plugin-message');
const buttons = document.getElementById('plugin-buttons');
let revision = -1;
let renderedToken;
let lastButtonToken;
let lastCursor;
let interactive = false;

// 插件沿用原版椭圆笔画的命中计算，透明区域与思绪泡继续穿透。
function routeCursor(point, refresh = false) {
  lastCursor = point;
  const enabled = document.body.dataset.ready === 'true' && hitBubbleOutline(outlinePath, point);
  if (enabled === interactive && !refresh) return;
  interactive = enabled;
  bridge.interactive(enabled);
}

// 每次提醒只从宿主收到文本与按钮编号，网页不执行插件包内的内容。
function render(model) {
  if (model.revision < revision || !model.plugin) return;
  document.body.dataset.side = model.side;
  // 同一条提醒跟随窗口移动时也要更新可读范围，不能只在换内容时检查边缘。
  card.style.setProperty('--clip-left', (model.clipLeft ?? 0) + 'px');
  card.style.setProperty('--clip-right', (model.clipRight ?? 0) + 'px');
  if (model.revision !== revision) {
    // 同一条提醒只变更比例时保留滚动位置和已聚焦的按钮，避免重排后重复打卡。
    const sameReminder = renderedToken != null && renderedToken === model.plugin.token;
    const scrollTop = sameReminder ? message.scrollTop : 0;
    renderedToken = model.plugin.token;
    revision = model.revision;
    document.body.dataset.ready = 'false';
    document.documentElement.style.setProperty('--bubble-scale', String(model.scale));
    message.textContent = model.text;
    if (!sameReminder) {
      buttons.replaceChildren();
      for (const { key, label } of model.plugin.buttons) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'plugin-action';
        button.textContent = button.title = label;
        // 动作只发送本轮编号，点击按钮不会冒泡关闭提醒。
        button.onclick = (event) => {
          event.stopPropagation();
          // 下层首次点击只置顶，紧接的第二次仍可操作同一张卡。连点不能穿到下一张卡。
          if (event.detail > 1 && lastButtonToken !== model.plugin.token) return;
          lastButtonToken = model.plugin.token;
          bridge.pluginAction({ id: model.plugin.id, token: model.plugin.token, key });
        };
        buttons.append(button);
      }
    }
    buttons.hidden = !buttons.childElementCount;
    message.scrollTop = scrollTop;
    // 回传原版固定画布的尺寸，而非台词或按钮的实际内容尺寸。
    bridge.measureBubble({ revision, width: model.maxWidth, height: model.maxHeight });
  }
  // 贴边后可用宽度变小，文字换行可能让原本无需滚动的气泡变得可滚动。
  const label = t('ui.click-to-dismiss');
  card.setAttribute('aria-label', message.scrollHeight > message.clientHeight + 1
    ? t('bubble.scroll-to-read-more', { 0: label }) : label);
  drawBubbleOutline(canvas, outlinePath, tail, model);
  const ready = model.measuredRevision === revision;
  document.body.dataset.ready = String(ready);
  if (ready && lastCursor) routeCursor(lastCursor, true);
}

// 较长台词在固定内容区内部滚动，键盘阅读不会收起提醒或影响按钮默认行为。
function scrollMessage(event) {
  if (event.target !== card || message.scrollHeight <= message.clientHeight + 1) return false;
  const steps = { ArrowDown: 24, ArrowUp: -24, PageDown: message.clientHeight, PageUp: -message.clientHeight };
  if (Object.hasOwn(steps, event.key)) message.scrollTop += steps[event.key];
  else if (event.key === 'Home') message.scrollTop = 0;
  else if (event.key === 'End') message.scrollTop = message.scrollHeight;
  else return false;
  event.preventDefault();
  return true;
}

// 等字体和来源验证完成再显示，控制台仅记录本地渲染异常。
async function start() {
  await document.fonts.ready;
  document.documentElement.style.setProperty('--max-width', `${BUBBLE_SIZE.width}px`);
  document.documentElement.style.setProperty('--max-height', `${BUBBLE_SIZE.height}px`);
  bridge.onBubble(render);
  const model = await bridge.bootstrap();
  useLanguage(model.language);
  translateDocument();
  render(model);
  bridge.onLocale(language => { useLanguage(language); translateDocument(); });
  bridge.onCursor(point => routeCursor(point, point.refresh));
  bridge.onInputState(value => { interactive = value; });
  window.addEventListener('pointermove', event => routeCursor({ x: event.clientX, y: event.clientY }));
  window.addEventListener('pointerleave', () => routeCursor({ x: -1, y: -1 }));
  // 点击正文和边框由主进程决定置前或关闭，Esc 始终直接关闭。
  card.addEventListener('click', () => bridge.advanceBubble());
  outline.addEventListener('click', () => bridge.advanceBubble());
  card.addEventListener('keydown', event => {
    if (scrollMessage(event)) return;
    if (event.key === 'Escape' || (event.target === card && ['Enter', ' '].includes(event.key))) {
      event.preventDefault();
      bridge.closeBubble();
    }
  });
  bridge.ready();
}

start().catch(error => console.error('插件气泡初始化失败：', error));
