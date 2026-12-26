import { MATCH3_ID } from '../../../src/shared/plugins.js';
import { Match3View } from './match3.js';

// 静态模板随签入的游戏代码分发，所有可变文案由龙娘的多语言模块填入。
function mount() {
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('./match3.css', import.meta.url).href;
  document.head.append(sheet);
  document.querySelector('#title').insertAdjacentHTML('beforebegin', `
    <!-- 动态龙娘在游戏标题左侧，使用固定的图片槽位并随窗口宽度缩放。 -->
    <picture id="match3-dance" aria-hidden="true" hidden>
      <source media="(prefers-reduced-motion: reduce)" srcset="../../plugins/match3/assets/images/dragon-dance-still.webp" />
      <img src="../../plugins/match3/assets/images/dragon-dance.webp" alt="" />
    </picture>`);
  document.querySelector('#subtitle').insertAdjacentHTML('beforeend', `
    <!-- 累计得分紧跟游戏副标题，与左侧标题使用同一行文字布局。 -->
    <span id="match3-header-total" class="match3-total" hidden>
      <span data-i18n="match3.score"></span>
      <strong id="match3-score" aria-live="polite">0</strong>
    </span>`);
  document.querySelector('#plugin-import').insertAdjacentHTML('afterend', `
    <!-- 游戏页头只提供防老板开关和返回入口。 -->
    <div id="match3-actions" hidden>
      <label class="match3-boss-toggle">
        <input id="match3-boss-mode" type="checkbox" class="switch" role="switch" checked disabled />
        <span data-i18n="match3.bossMode"></span>
        <kbd>Esc</kbd>
      </label>
      <button id="match3-back" type="button" data-i18n="plugins.back"></button>
    </div>`);
  document.querySelector('#plugin-list').insertAdjacentHTML('afterend', `
    <!-- 棋盘和计分区随管理窗口缩放，分数和存档不依赖账户面板。 -->
    <section id="match3" aria-labelledby="title" hidden>
      <!-- 空提示时仍保留一行，状态区域始终可向辅助技术宣读新内容。 -->
      <div class="match3-notice">
        <div id="match3-status" role="status"></div>
        <div id="match3-feedback" role="status" aria-live="polite" aria-atomic="true"><span></span></div>
      </div>
      <div class="match3-frame">
        <span class="match3-horn" aria-hidden="true"></span>
        <span class="match3-horn" aria-hidden="true"></span>
        <div id="match3-board" role="group" inert data-i18n-aria-label="match3.controls">
          <div id="match3-effects" aria-hidden="true"></div>
        </div>
      </div>
      <div class="match3-info">
        <!-- 右侧卡片只展示当前关卡的目标和本关进度。 -->
        <div class="match3-card match3-stats">
          <h2 id="match3-level"></h2>
          <div class="match3-target">
            <div class="match3-target-row">
              <label for="match3-progress" data-i18n="match3.progress"></label>
              <strong id="match3-points"></strong>
            </div>
            <progress id="match3-progress" value="0" max="2500"></progress>
          </div>
        </div>
        <div class="match3-card match3-guide">
          <h2 data-i18n="match3.special"></h2>
          <div>
            <span class="match3-guide-icon"><img src="../../plugins/match3/assets/images/dragon-dash.webp" alt="" /></span>
            <div><strong data-i18n="match3.dragon-dash"></strong><p data-i18n="match3.line"></p></div>
          </div>
          <div>
            <span class="match3-guide-icon match3-guide-blessing"><img src="../../plugins/match3/assets/images/dragon-girl.webp" alt="" /></span>
            <div><strong data-i18n="match3.dragon-girl"></strong><p data-i18n="match3.same"></p></div>
          </div>
          <div>
            <span class="match3-guide-icon match3-guide-flame"><img src="../../plugins/match3/assets/images/sun-seal.webp" alt="" /></span>
            <div><strong data-i18n="match3.sun-seal"></strong><p data-i18n="match3.area"></p></div>
          </div>
        </div>
        <button id="match3-restart" class="primary" disabled>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/></svg>
          <span data-i18n="match3.restart"></span>
        </button>
      </div>
      <dialog id="match3-confirm" aria-labelledby="match3-question">
        <form method="dialog">
          <h2 id="match3-question" data-i18n="match3.restart"></h2>
          <p data-i18n="match3.confirm"></p>
          <!-- 重玩操作靠右排列，默认聚焦取消，防止误清本关进度。 -->
          <div class="button-group">
            <button value="cancel" data-i18n="ui.cancel" autofocus></button>
            <button value="restart" class="primary" data-i18n="match3.restart"></button>
          </div>
        </form>
      </dialog>
    </section>`);
  document.querySelector('#chart-tooltip').insertAdjacentHTML('beforebegin', `
    <!-- 顶层遮罩覆盖侧栏与游戏区，进度仅在页面内模拟。 -->
    <dialog id="match3-boss-cover" aria-labelledby="match3-boss-title">
      <div class="match3-boss-panel">
        <h2 id="match3-boss-title" data-i18n="match3.updating"></h2>
        <progress id="match3-boss-progress" value="0" max="100" aria-labelledby="match3-boss-title"></progress>
        <span id="match3-boss-percent">0%</span>
      </div>
    </dialog>`);
}

// 会话、卡片和页头使用同一入口，管理页只维护导航。
export const match3Page = {
  id: MATCH3_ID,
  title: ['match3.title', 'match3.subtitle'],
  removal: 'match3.remove',
  mount,

  // 仅显示主进程已授权的安装实例。
  entry(item) {
    if (!item.match3) return null;
    return { label: item.match3.saved ? 'match3.continue' : 'match3.start', session: item.match3.session };
  },

  // 退出页面时连同标题、分数和快捷键一起隐藏。
  display(active) {
    for (const id of ['match3', 'match3-actions', 'match3-header-total', 'match3-dance'])
      document.getElementById(id).hidden = !active;
    document.querySelector('.page-header').classList.toggle('match3-header', active);
  },

  // 返回按钮的焦点由宿主恢复到对应的卡片。
  back() {
    return document.getElementById('match3-back');
  },

  // 棋盘只在第一次进入时创建。
  create(command, sound) {
    return new Match3View(command, sound);
  },

  // 预热本插件的音效。
  warm(sound) {
    sound.warmEffects('match3');
  },
};
