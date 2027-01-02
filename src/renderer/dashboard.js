import { bindStatusSettings } from './dashboard/status-settings.js';
import { DEFAULT_BUBBLE_TEMPLATE, SYSTEM_LOCALE, locale, t, useLanguage } from '../shared/i18n.js';
import { translateDocument } from './i18n-dom.js';
import { PluginsView } from './plugins.js';
import { pluginText } from '../shared/plugins.js';
import { ChangelogView } from './changelog.js';
import { ResetTrackerView } from './reset-tracker.js';
import { bindSidebarSnow } from './sidebar-snow.js';
import { SoundLibraryView } from './sound-library.js';
import { enhanceSelects, syncSelects, closeSelects } from './select.js';
import { compactTokens as compact, instanceLabel, modelLabel } from '../shared/presentation.js';
import { SoundEngine } from './audio.js';
import { dayKey, midnight, formatterForZone, resolveTimeZone, SYSTEM_TIMEZONE } from '../shared/time.js';
import { ledgerQuery, projectOptions, rangeDays } from '../shared/ledger-filter.js';
import { activityCalendar } from '../shared/activity.js';
import { activityLineAnchor, renderActivityLine, renderHeatmap } from './activity-chart.js';
import { AccountActivityView } from './account-activity.js';
import { CHARACTERS } from '../shared/characters.js';
import { COMPANION_SWITCHES, DEFAULT_STATE } from '../shared/state.js';
import { PRICE_DATE } from '../shared/pricing.js';
import { AccountTestsView } from './account-tests.js';
import { CompanionConfigView } from './companion-config.js';
import { bindAppUpdates } from './app-updates.js';
import { DASHBOARD_THEMES, SYSTEM_DASHBOARD_THEME } from '../shared/dashboard-theme.js';
import { bindDashboardTheme } from './dashboard-theme.js';
import { ApiUsageEditor } from './api-usage.js';
import { $, node, metrics, chart, chartHint, hideChartTooltip, syncAccountTooltip, tooltipTarget } from './dashboard/elements.js';
import { createAccounts } from './dashboard/accounts.js';
import { createLedgerView } from './dashboard/ledger.js';
import { createSettingsViews } from './dashboard/settings.js';
import { bindAutoResume } from './dashboard/auto-resume.js';
import { RESUME_DEFAULTS } from '../shared/auto-resume.js';

const bridge = window.dragonGirl,
  sound = new SoundEngine();
const applyDashboardTheme = bindDashboardTheme(bridge.onDashboardSystemTheme);
let state,
  draft,
  appearance,
  activeTab = 'overview',
  activeSettingsTab = 'appearance',
  report,
  filter = {},
  toastTimer,
  replaceSettings = false,
  reportLoading = false,
  reportRequest = 0,
  failedReportScope,
  activityMode = 'heatmap',
  activityYear,
  activityScope,
  refreshing = false;
let plugins, accountTests, companionConfig, soundLibrary, changelog, resetTracker, paintUpdate, apiUsageEditor;
let sidebarSnow, dashboardVisible, activityView;
let autoResume;
let roomShortcut, roomRequest;

// 视图通过读取函数取得当前快照，不持有过期的设置、报表或播放器。
const { renderAccounts, accountCards } = createAccounts({
  call, resetFilters, switchTab, reportingZone, resetText, resetCreditText,
  getState: () => state, getClocks: () => ({ readingDate, readingClock }),
  openApi: (id, label) => apiUsageEditor.open(id, label),
});
const { renderReport, renderThreads, renderLedgerMetrics, setThreadPage } = createLedgerView({
  money, pricingCoverage, renderActivity, getReport: () => report, getState: () => state,
  formatDate: time => activityDate(reportingZone()).format(time),
});
const { renderInstanceSettings, renderPrices, renderSoundSettings, receiveAudioRepair, refreshAudioStatus } = createSettingsViews({
  getState: () => state, getDraft: () => draft, getLibrary: () => soundLibrary,
  sound, call, markDirty, updateRange, updateSelect, toast,
});

// 所有 IPC 错误都显示为可见反馈，操作失败不假装保存成功。
async function call(command, value) {
  try {
    return await bridge.command(command, value);
  } catch (error) {
    toast(error.message.replace(/^Error invoking remote method [^:]+: Error: /, ''));
    throw error;
  }
}
// 轻量提示不会阻塞其他账号的数据更新。
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 5000);
}
// 复用各处既定的数字精度与日期格式，后台刷新时直接格式化最新数值。
const moneyPrecision = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
const resetFields = { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
let standardMoney, compactMoney, resetClock, creditExpiry, activityDate, readingClock, readingDate;

// 自动模式跟随主进程检测到的系统时区，设置表单保留原始偏好。
function reportingZone(preference = state.settings.timezone) {
  return resolveTimeZone(preference, state.systemZone);
}

// 首次进入设置再加载全部时区，五个常用选项保留本地化名称和靠前位置。
function fillTimeZones(preference) {
  const select = $('#timezone');
  if (!select.dataset.loaded) {
    const pinned = new Set([...select.options].map(option => option.value));
    // 部分 ICU 版本仍以旧地名枚举时区，两种英文拼写都能搜索到同一项。
    const aliases = new Map([
      ['Asia/Calcutta', 'Asia/Kolkata'], ['Asia/Katmandu', 'Asia/Kathmandu'],
      ['Europe/Kiev', 'Europe/Kyiv'], ['Asia/Rangoon', 'Asia/Yangon'],
    ]);
    const zones = Intl.supportedValuesOf('timeZone').filter(zone => !pinned.has(zone));
    select.append(...zones.map(zone => new Option(
      aliases.has(zone) ? `${aliases.get(zone)} (${zone.split('/').pop()})` : zone.replaceAll('_', ' '), zone,
    )));
    select.dataset.loaded = 'true';
  }
  // 旧版保存的合法别名可能不在本机的标准列表里，不能静默切回自动模式。
  if (![...select.options].some(option => option.value === preference)) select.add(new Option(preference, preference));
  updateSystemZone();
}

// 更新自动项的实际时区，不改动尚未提交的选择。
function updateSystemZone() {
  const option = $('#timezone').options[0];
  // 搜索具体城市时优先选中固定项，不会误选当前恰好相同的自动项。
  option.dataset.searchText = t('ui.system-time-zone', { zone: '' });
  option.textContent = t('ui.system-time-zone', { zone: reportingZone(SYSTEM_TIMEZONE) });
}

// 格式器随已选语言更新，定时刷新额度时复用同一组实例。
function applyFormats() {
  standardMoney = new Intl.NumberFormat(locale, moneyPrecision);
  compactMoney = new Intl.NumberFormat(locale, { ...moneyPrecision, notation: 'compact' });
  resetClock = formatterForZone(locale, resetFields);
  const clock = { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' };
  readingClock = formatterForZone(locale, clock);
  readingDate = formatterForZone(locale, { ...clock, year: 'numeric', month: 'short', day: 'numeric' });
  creditExpiry = formatterForZone(locale, { ...resetFields, year: 'numeric' });
  activityDate = formatterForZone(locale, { year: 'numeric', month: 'numeric', day: 'numeric' });
}

// 金额明确保留未知状态，人民币只按用户设置的参考汇率换算。
function money(value) {
  if (value === null || value === undefined) return t('dashboard.unpriced');
  const cny = state.settings.currency === 'CNY';
  const amount = value * (cny ? state.settings.exchangeRate : 1);
  const format = Math.abs(amount) >= 10000 ? compactMoney : standardMoney;
  return `${format.format(amount)} ${cny ? t('ui.cny') : t('ui.usd')}`;
}
// 覆盖率以 Tokens 为分母，空账本与尚未读完的账本分别提示。
function pricingCoverage(data) {
  if (!data) return t('dashboard.reading-local-records');
  if (!data.total) return t('dashboard.no-usage-in-this-period');
  const coverage = Math.round(data.coverage * 100);
  // 有用量缺失或仅覆盖极小一部分时，避免百分比四舍五入成 100% 或 0%。
  const displayed = coverage === 100 && data.pricedTokens < data.total ? '>99'
    : coverage === 0 && data.pricedTokens > 0 ? '<1' : coverage;
  return t('dashboard.pricing-coverage', { 0: displayed });
}
// 绝对日期和倒计时同时展示，不把计时器结束当作后台已恢复额度。
function resetText(time) {
  if (!time) return t('dashboard.reset-time-unavailable');
  const remaining = time - Date.now(),
    localTime = resetClock(reportingZone()).format(time),
    absolute = locale === 'zh-CN' ? localTime.replace('/', '.') : localTime;
  if (remaining <= 0) return t('dashboard.waiting-for-reset-confirmation', { 0: absolute });
  const minutes = Math.ceil(remaining / 60000),
    days = Math.floor(minutes / 1440),
    hours = Math.floor((minutes % 1440) / 60);
  return t('dashboard.in-h-m', { 0: days ? days + t('dashboard.d') : '', 1: hours, 2: minutes % 60, 3: absolute });
}
// 重置卡提示只展示服务返回的可用数量与到期信息，缺失明细不推测为永久有效。
function resetCreditText(credits, stale) {
  const lines = [t('dashboard.reset-credits-available', { 0: credits.count })];
  if (stale) lines.push(t('dashboard.last-reading-expired-refresh-pending'));
  if (credits.count === 0) lines.push(t('dashboard.no-reset-credits-available'));
  else if (!credits.details?.length) lines.push(t('dashboard.no-expiry-details-from-the-service'));
  else {
    const format = creditExpiry(reportingZone());
    for (const [index, credit] of credits.details.entries()) {
      const expiry = !credit.expiryKnown
        ? t('dashboard.expiry-unknown')
        : credit.expiresAt === null
          ? t('dashboard.no-expiry')
          : t('dashboard.expires', { 0: format.format(credit.expiresAt), 1: credit.expiresAt <= Date.now() ? t('dashboard.refresh-pending') : '' });
      lines.push(t('dashboard.credit', { 0: index + 1, 1: expiry }));
    }
    if (credits.details.length < credits.count) lines.push(t('dashboard.no-expiry-details-for-the-remaining-credits'));
  }
  return lines.join('\n');
}
const pageTitles = {
  overview: ['ui.account-overview', 'ui.view-quota-and-usage-for-each-instance'],
  usage: ['ui.usage-ledger', 'activity.subtitle'],
  'account-tests': ['ui.account-tests', 'dashboard.compare-answers-from-multiple-accounts-using-the'],
  'dragon-config': ['ui.companion-setup', 'dashboard.switch-companions-and-customize-their-appearance'],
  'reset-tracker': ['resets.title', 'resets.subtitle'],
  plugins: ['plugins.title','plugins.subtitle'],
  changelog: ['changelog.title'],
  settings: ['ui.system-settings', 'dashboard.manage-appearance-sounds-language-and-statistics'],
};

// 页面标题和操作跟随当前路由及语言，棋盘沿用插件页导航。
function renderPageHeader() {
  if (activeTab === 'room') {
    $('#room-name').textContent = pluginText(roomShortcut.name);
    return;
  }
  const game = activeTab === 'plugins' && !!plugins?.page;
  const [title, subtitle] = game ? plugins.page.title : pageTitles[activeTab];
  $('#title').textContent = t(title);
  $('#subtitle').hidden = !subtitle;
  $('#subtitle-copy').textContent = subtitle ? t(subtitle) : '';
  $('#toggle-filter').hidden = activeTab !== 'usage';
  $('#activity-scope').hidden = activeTab !== 'usage';
  $('#connection').hidden = activeTab === 'usage';
  const history = activeTab === 'changelog';
  const hideUsageStatus = history || activeTab === 'plugins' || activeTab === 'dragon-config' || activeTab === 'reset-tracker';
  $('.header-actions').hidden = hideUsageStatus;
  $('.page-footer').hidden = hideUsageStatus;
  const pluginPage = activeTab === 'plugins' && !game;
  // 源码版消消乐把返回和防老板控件挂在导入按钮旁，进入棋盘时只收起列表专属按钮。
  $('#plugin-actions').hidden = activeTab !== 'plugins';
  $('#plugin-import').hidden = !pluginPage;
  $('#plugin-update-status').hidden = !pluginPage || !plugins?.online || !!plugins?.detailId;
  $('#plugin-check').hidden = $('#plugin-update-status').hidden;
  $('#changelog-actions').hidden = !history;
  $('#reset-actions').hidden = activeTab !== 'reset-tracker';
  $('#index-state').hidden = hideUsageStatus || !$('#index-state').textContent;
}

// 账户选择跟随整个账本，官方查询只在用户查看官方图表时启动。
function syncLedgerActivity() {
  activityView?.sync(state, filter, activeTab === 'usage' && dashboardVisible && $('#activity-source').value === 'official');
}

// 插件页面覆盖内容区时，保留侧栏选中项及键盘可访问状态。
function selectNavigation(tab) {
  for (const button of document.querySelectorAll('.main-nav button')) {
    const selected = button.dataset.tab === tab;
    button.classList.toggle('selected', selected);
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
}

// 入口跟随安装、停用、卸载和返回操作，名称仅来自已验签的本地清单。
function syncRoomShortcut(room) {
  roomShortcut = room;
  let link = $('.main-nav [data-tab="room"]');
  if (!room) link?.remove();
  else {
    if (!link) {
      link = $('#room-link').content.firstElementChild.cloneNode(true);
      $('#room-link').after(link);
    }
    link.querySelector('span').textContent = pluginText(room.name);
  }
  // 下载和其他插件的刷新也会投递 open=false，只有已挂载的视图关闭才视作返回。
  if (activeTab !== 'room' || !roomRequest) return;
  if (!room || (roomRequest.mounted && !room.open)) {
    switchTab('plugins');
    return;
  }
  if (room.open) roomRequest.mounted = true;
  $('#room-name').textContent = pluginText(room.name);
}

// 先展示可取消的本地加载页，再打开独立视图。只处理仍属于本次点击的结果。
async function openRoom() {
  const request = { mounted: false };
  roomRequest = request;
  try {
    const opened = await plugins.openView(roomShortcut.id);
    if (roomRequest !== request) return;
    if (!opened) return switchTab('plugins');
    request.mounted = true;
    $('#room').dataset.mounted = 'true';
    $('#room').removeAttribute('aria-busy');
  } catch {
    // 通用命令桥会显示错误，打开失败时恢复原本可操作的插件列表。
    if (roomRequest === request) switchTab('plugins');
  }
}

// 路由只切换本地内容区，设置草稿不因切页丢失。
function switchTab(tab) {
  if (tab === 'room') {
    if (!roomShortcut || activeTab === 'room') return;
  } else if (!Object.hasOwn(pageTitles, tab)) return;
  // 切走即撤销等待中的请求。迟到的成功或失败都不得覆盖新的导航选择。
  if (roomRequest) {
    const needsClose = !roomRequest.mounted || roomShortcut?.open;
    roomRequest = null;
    delete $('#room').dataset.mounted;
    $('#room').removeAttribute('aria-busy');
    if (needsClose) void call('plugins', { action: 'close-view' }).catch(() => {});
  }
  if (tab !== 'settings') soundLibrary?.stopPreview();
  closeSelects();
  activeTab = tab;
  if (tab !== 'settings') syncStatusSettings?.setActive(false);
  hideChartTooltip();
  $('#content-scroll').scrollTop = 0;
  for (const section of document.querySelectorAll('.view')) section.hidden = section.id !== tab;
  selectNavigation(tab);
  $('#settings-save-bar').hidden = tab !== 'settings';
  renderPageHeader();
  syncLedgerActivity();
  if (tab === 'overview') renderOverview();
  if (tab === 'usage') {
    if (report?.revision === reportKey() && failedReportScope === undefined) renderActivity();
    else void loadReport();
  }
  if (tab === 'account-tests') void accountTests.open().catch(() => {});
  if (tab === 'dragon-config') companionConfig.open(state.settings);
  plugins?.activate(tab === 'plugins');
  resetTracker?.setActive(tab === 'reset-tracker');
  if (tab === 'room') {
    $('#room').setAttribute('aria-busy', 'true');
    void openRoom();
  }
  if (tab === 'changelog') void changelog.open();
  if (tab === 'settings') {
    if (!draft) fillSettings(state.settings);
    switchSettingsTab(activeSettingsTab);
  }
}

// 设置分类使用固定行布局，同一份草稿在分类之间保留。
function switchSettingsTab(tab) {
  closeSelects();
  if (tab !== 'sound') soundLibrary.stopPreview();
  activeSettingsTab = tab;
  for (const pane of document.querySelectorAll('[data-settings-pane]'))
    pane.hidden = pane.dataset.settingsPane !== tab;
  for (const button of document.querySelectorAll('[data-settings-tab]')) {
    const selected = button.dataset.settingsTab === tab;
    button.classList.toggle('selected', selected);
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  $('#content-scroll').scrollTop = 0;
  // 进入声音页后再读取本机库及原声状态，其他分类无需构建七组音效选项。
  if (tab === 'sound') {
    void soundLibrary.refresh().catch(() => {});
    void refreshAudioStatus();
  }
  if (tab === 'behavior') autoResume.sync();
  syncStatusSettings.setActive(tab === 'actions' && dashboardVisible !== false);
}

// 所有修改通过同一入口标记，底部保存栏准确反映草稿状态。
function markDirty() {
  $('#dirty-hint').textContent = t('dashboard.unsaved-changes');
  $('#dirty-hint').dataset.dirty = 'true';
}

// 滑块、数值和填充条同步更新，保持各行同一视觉基线。
function updateRange(input) {
  const min = Number(input.min) || 0,
    max = Number(input.max) || 1;
  input.style.setProperty(
    '--range-progress',
    `${Math.max(0, Math.min(100, ((Number(input.value) - min) / (max - min)) * 100))}%`,
  );
  if (input.name === 'scale')
    $('#scale-label').textContent = `${Math.round(Number(input.value) * 100)}%`;
  if (input.name === 'volume')
    $('#volume-label').textContent = `${Math.round(Number(input.value) * 100)}%`;
}
// 累计卡固定使用本机账本，热力图和折线图使用用户明确选中的来源。
function renderActivity() {
  const target = $('#usage-chart');
  if (target.contains(tooltipTarget)) hideChartTooltip();
  const zone = reportingZone();
  const today = dayKey(Date.now(), zone);
  const bounds = filter.range ? rangeDays(filter.range, today) : filter;
  const { scope } = ledgerSelection(zone, today);
  // 查询期间仅保留当前范围的本机记录，旧账户或旧日期的合计不能出现在新范围。
  const data = report?.scope === scope ? report : null;
  const official = $('#activity-source').value === 'official';
  const view = official ? activityView.display(bounds, scope) : { daily: data?.daily || {}, total: data?.total, latest: '' };
  const summary = $('#activity-summary');
  renderLedgerMetrics(data, failedReportScope === scope);
  // 模型、会话和费率明细必须与当前筛选范围一致，等新报告返回再显示。
  $('#model-distribution').hidden = !data;
  $('.records-panel').hidden = !data;
  $('#pricing-details').hidden = !data?.unpriced.length;
  summary.title = view.title || '';
  // 首次读取尚未完成时，活动图也不显示一个临时的零用量汇总。
  if (view.total == null) {
    target.replaceChildren();
    summary.textContent = view.note || '';
    $('.activity-legend').hidden = true;
    return;
  }
  const dates = Object.keys(view.daily);
  const years = [...new Set(dates.map(day => day.slice(0, 4)))].sort().reverse();
  if (!years.length) years.push((bounds.fromDay || bounds.toDay || today).slice(0, 4));
  // 本机与官方可能跨年且返回顺序不同。自动选择始终跟随最新年份，只有手动选择才固定。
  const year = years.includes(String(activityYear)) ? activityYear : Number(years[0]);
  const select = $('#activity-year');
  select.replaceChildren(...years.map(year => new Option(t('dashboard.label', { 0: year }), year)));
  select.value = String(year);
  syncSelects(select.parentElement);
  // 以服务返回的日期为准，跨时区时不截掉官方最新一天。
  const lastDay = view.latest > today ? view.latest : today;
  const weeks = activityCalendar(view.daily, year, lastDay, bounds);
  const days = weeks.flatMap(week => week.days);
  // 同一筛选的后台刷新保持历史阅读位置，换年、换账户或主动筛选时回到最新日期。
  const chartScope = JSON.stringify([year, activityView.account, filter, official]);
  const anchor = chartScope === activityScope ? activityLineAnchor(target) : undefined;
  activityScope = chartScope;
  target.replaceChildren();
  target.dataset.mode = activityMode;
  if (activityMode === 'heatmap') renderHeatmap(target, weeks, days, chartHint);
  else renderActivityLine(target, days, chartHint, anchor);
  const yearly = t('dashboard.tokens-active-days', {
    0: year, 1: compact(weeks.at(-1).cumulative), 2: days.filter(day => day.value > 0).length,
  });
  summary.textContent = [yearly, view.note].filter(Boolean).join(' · ');
  $('.activity-legend').hidden = activityMode !== 'heatmap';
}
// 概览仅按索引已完成的实际数据展示，并持续报告首次扫描进度。
function renderOverview() {
  const instances = state.instances || [],
    today = state.today;
  $('#instance-count').textContent = instances.length;
  metrics($('#metrics'), [
    [
      t('dashboard.local-usage-today'),
      today ? compact(today.total) : '—',
      today ? t('dashboard.indexed-records-tokens') : t('dashboard.reading-local-records'),
    ],
    [
      t('dashboard.running-instances'),
      `${instances.filter((i) => i.running).length} / ${instances.length}`,
      t('dashboard.discovered-automatically-separate-folders'),
    ],
    [
      t('dashboard.cache-hit-rate'),
      today?.input ? `${Math.round((today.cached / today.input) * 100)}%` : '—',
      t('dashboard.cache-reads-total-input'),
    ],
    [t('dashboard.est-api-cost-today'), today?.total ? money(today.cost) : '—', pricingCoverage(today)],
  ]);
  renderAccounts(instances);
  chart($('#overview-chart'), state.summary?.daily, 14);
}

// 侧栏连接数与索引状态跨页可见，独立于总览的图表和卡片更新。
function renderMonitorStatus() {
  const instances = state.instances || [];
  $('#connection').textContent = t('dashboard.instances-online', {
    0: instances.filter((i) => i.running).length, 1: instances.length,
  });
  $('#updated').textContent = state.indexedAt
    ? t('dashboard.index-updated-at', { 0: new Date(state.indexedAt).toLocaleTimeString(locale) })
    : t('dashboard.preparing-usage-statistics');
  const progress = state.progress || {};
  $('#index-state').textContent =
    state.indexError ||
    (progress.building && !progress.complete && progress.total
      ? t('dashboard.indexing-local-records-account-quotas-are-available', { 0: progress.done, 1: progress.total })
      : progress.errors?.length
        ? t('dashboard.unreadable-logs-export-diagnostics-for-details', { 0: progress.errors.length })
        : '');
  $('#index-state').hidden = ['dragon-config', 'reset-tracker', 'plugins', 'changelog'].includes(activeTab) || !$('#index-state').textContent;
}
// 选择列表更新时保留用户的筛选，不把前台实例变化当作筛选切换。
function updateSelect(selector, values, first) {
  const select = $(selector),
    previous = select.value;
  const next = [['', first], ...values];
  const current = [...select.options].map((o) => [o.value, o.label]);
  if (JSON.stringify(current) !== JSON.stringify(next)) {
    select.replaceChildren(...next.map(([value, label]) => new Option(label, value)));
    select.value = next.some(([value]) => value === previous) ? previous : '';
  }
  syncSelects(select.parentElement);
}
// 外部切换仅更新仍与原保存值一致的角色字段，保留用户显式编辑的草稿。
function syncCharacterDraft(previous, current) {
  if (!draft || replaceSettings || !previous || !current) return;
  // 衣装在陪伴配置即时保存，动作页不能等到下一次重新填表才切换。
  const costume = draft.dragonCosplayId !== current.dragonCosplayId;
  if (costume) {
    draft.dragonCosplayId = current.dragonCosplayId;
    if (current.femmeActions) draft.femmeActions ??= structuredClone(current.femmeActions);
    syncStatusSettings();
  }
  if (previous.characterId === current.characterId && previous.characterAsset === current.characterAsset) return;
  const field = $('#character-id');
  if (field.value !== previous.characterId || draft.characterAsset !== previous.characterAsset) return;
  draft.characterId = field.value = current.characterId;
  draft.characterAsset = current.characterAsset;
  syncStatusSettings();
  syncSelects(field.parentElement);
}

// 开关控制整套飘雪资源的寿命，速度和样式在同一画布内更新。
function applySnowSettings({ snowEnabled, snowSpeed, snowStyle }) {
  if (snowEnabled) {
    sidebarSnow ??= bindSidebarSnow($('.sidebar-snow'));
    sidebarSnow?.configure(snowSpeed, snowStyle, dashboardVisible);
  } else {
    sidebarSnow?.destroy();
    sidebarSnow = null;
  }
}

// 桌面后台推送同步已保存的角色，表单中正在编辑的设置继续保留。
function receive(next, refreshInstances = false) {
  const previousSettings = state?.settings;
  syncCharacterDraft(previousSettings, next.settings);
  const instancesChanged = draft && next.instances && (state.instances.length !== next.instances.length
    || next.instances.some((item, i) => item.id !== state.instances[i].id || item.name !== state.instances[i].name));
  const systemChanged = next.systemZone && next.systemZone !== state.systemZone;
  state = { ...state, ...next };
  // 后台推送的总音量和静音也立即应用到正在运行的游戏。
  if (state.settings.soundEnabled !== previousSettings?.soundEnabled || state.settings.volume !== previousSettings?.volume)
    plugins?.updatePageSound();
  if (systemChanged) updateSystemZone();
  if (draft && (refreshInstances || instancesChanged)) renderInstanceSettings();
  autoResume?.renderStatus();
  applySnowSettings(state.settings);
  renderMonitorStatus();
  renderComposerStatus();
  if (activeTab === 'overview') renderOverview();
  renderRefresh();
  syncLedgerActivity();
  accountTests?.updateAccounts();
  if (activeTab === 'dragon-config') companionConfig.update(state.settings);
  resetTracker?.setTimezone(reportingZone());
  updateSelect(
    '#filter-home',
    state.instances.map((i) => [i.id, instanceLabel(i, state.settings)]),
    t('ui.all-instances'),
  );
  updateSelect(
    '#filter-project',
    projectOptions(state.projects || []),
    t('ui.all-projects'),
  );
  updateSelect(
    '#filter-model',
    Object.keys(state.summary?.models || {})
      .sort()
      .map((m) => [m, modelLabel(m)]),
    t('ui.all-models'),
  );
  if (activeTab === 'usage' && !reportLoading && reportKey() !== report?.revision) void loadReport();
}
// 数据版本与显示偏好共同决定账本是否需要更新，空闲索引不重建热力图。
function reportKey(today = dayKey(Date.now(), reportingZone())) {
  return JSON.stringify([state.dataRevision ?? state.indexedAt, reportingZone(), filter, activityView?.account,
    state.settings.currency, state.settings.exchangeRate, state.settings.prices,
    today]);
}
// 筛选面板只是草稿；按钮标记仅由已经提交的条件决定。
function updateFilterButton() {
  const count = Object.values(filter).filter((value) => value !== '' && value !== undefined).length;
  $('#filter-button-label').textContent = count ? t('dashboard.filters-active') : t('ui.filters');
  $('#toggle-filter').classList.toggle('active', count > 0);
}
// 刷新结果区分失败、退避与成功；数值未变化时仍显示本次读取时间。
function refreshText(result) {
  if (result.running) {
    const accounts = result.accountsPending ? t('dashboard.refreshing-accounts', { 0: result.success + result.failed, 1: result.total }) : t('dashboard.account-lookup-complete');
    return `${accounts} · ${result.indexPending ? t('dashboard.updating-local-ledger') : t('dashboard.local-ledger-read-complete')}`;
  }
  if (!result.finishedAt) return '';
  const status = t('dashboard.accounts-refreshed', { 0: readingClock(reportingZone()).format(result.finishedAt),
    1: result.success, 2: result.failed ? t('dashboard.failed', { 0: result.failed }) : '',
    3: result.skipped ? t('dashboard.rate-limited', { 0: result.skipped }) : '',
    4: result.indexError || (result.scanErrors ? t('dashboard.ledger-updated-unreadable-logs', { 0: result.scanErrors }) : t('dashboard.local-ledger-updated')) });
  return result.apiIssues ? [t('api-usage.refresh-issues', { 0: result.apiIssues }), status].join(' · ') : status;
}
// 手动刷新期间禁用重复请求，菜单发起的同一轮刷新也同步到界面。
function renderRefresh() {
  const result = state.refreshState;
  const busy = refreshing || result?.running;
  $('#refresh').disabled = !!busy;
  $('#refresh').setAttribute('aria-busy', String(!!busy));
  $('#refresh-label').textContent = busy ? t('dashboard.refreshing') : t('ui.refresh-accounts');
  $('#refresh-status').hidden = !result;
  $('#refresh-status').textContent = result ? refreshText(result) : '';
  $('#refresh-status').title = $('#refresh-status').textContent;
}
// 按钮等待后台真实完成，再查询当前已应用条件，保留用户尚未提交的筛选草稿。
async function refreshAccounts() {
  if (refreshing) return;
  refreshing = true;
  renderRefresh();
  try {
    const result = await call('refresh');
    receive(await call('snapshot'));
    state.refreshState = result;
    if (activeTab === 'usage') {
      activityView.update(true);
      await loadReport();
    }
    toast(refreshText(result));
  } finally {
    refreshing = false;
    renderRefresh();
  }
}
// 切到离线实例时移除其它筛选、搜索与分页，保留目标目录。
function resetFilters(home = '') {
  for (const field of document.querySelectorAll('#filter-panel select, #filter-panel input')) field.value = '';
  $('#filter-home').value = home;
  $('#thread-search').value = '';
  syncSelects($('#filter-panel'));
  for (const button of document.querySelectorAll('[data-range]'))
    button.classList.toggle('selected', button.dataset.range === 'all');
  filter = home ? { home } : {};
  activityView.account = '';
  activityView.home = undefined;
  setThreadPage();
  activityYear = undefined;
  updateFilterButton();
}

// 主动换账户时解除已应用的实例限制，保留日期、模型等筛选及未提交的草稿。
function switchLedgerAccount() {
  if (filter.home) {
    if ($('#filter-home').value === filter.home) {
      $('#filter-home').value = '';
      syncSelects($('#filter-panel'));
    }
    delete filter.home;
    updateFilterButton();
  }
  setThreadPage();
  activityYear = undefined;
  void loadReport();
}

// 快捷范围使用本轮查询的同一天，避免跨午夜时起止日期错位。
function showRange(range, today) {
  const { fromDay, toDay } = rangeDays(range, today);
  $('#filter-from').value = fromDay;
  $('#filter-to').value = toDay;
}

// 表单与已应用的筛选分开；后台刷新不能提交用户尚在编辑的条件。
function currentFilter() {
  const range = $('[data-range].selected')?.dataset.range;
  return {
    home: $('#filter-home').value,
    model: $('#filter-model').value,
    source: $('#filter-source').value,
    project: $('#filter-project').value,
    tier: $('#filter-tier').value,
    range: range === 'all' ? undefined : range,
    fromDay: $('#filter-from').value,
    toDay: $('#filter-to').value,
  };
}

// 界面缓存与账本请求使用同一份账户、日期和细分条件，时区变化也创建新的统计范围。
function ledgerSelection(zone, today) {
  const query = ledgerQuery(filter, zone, today);
  if (activityView.account) query.account = activityView.account;
  return { query, scope: JSON.stringify([zone, query]) };
}

// 查询只在必要时执行，失败后保留上次完整结果。
async function loadReport() {
  if (!state) return;
  syncLedgerActivity();
  const request = ++reportRequest;
  const zone = reportingZone();
  const today = dayKey(Date.now(), zone);
  // 只同步当前选中的快捷范围，不覆盖正在手填的日期。
  const range = $('[data-range].selected')?.dataset.range;
  if (range) showRange(range, today);
  const indexedAt = state.indexedAt;
  const revision = reportKey(today);
  const { query, scope } = ledgerSelection(zone, today);
  let loaded = false;
  reportLoading = true;
  failedReportScope = undefined;
  $('#apply-filter').disabled = true;
  $('#export-csv').disabled = $('#export-json').disabled = true;
  if (activeTab === 'usage') renderActivity();
  try {
    const next = await call('report', query);
    if (request !== reportRequest) return;
    // 先核对日期和版本，再更新报告缓存与界面，避免重试期间露出上一范围明细。
    const staleDay = zone !== reportingZone() || today !== dayKey(Date.now(), zone);
    if (staleDay || (activeTab === 'usage' && reportKey(today) !== revision)) {
      if (activeTab === 'usage') void loadReport();
      return;
    }
    if (filter.range && report?.today !== today) activityYear = Number(today.slice(0, 4));
    report = { ...next, indexedAt, revision, scope, filter: query, today };
    loaded = true;
  } catch {
    if (request === reportRequest) failedReportScope = scope;
  } finally {
    if (request === reportRequest) {
      reportLoading = false;
      $('#apply-filter').disabled = false;
      $('#export-csv').disabled = $('#export-json').disabled = !loaded;
      if (loaded) renderReport();
      else if (activeTab === 'usage') renderActivity();
    }
  }
}
// 关闭飘雪后保留上次选项，保存前只改变表单可用状态。
function syncSnowControls(form) {
  const disabled = !form.elements.snowEnabled.checked;
  form.elements.snowSpeed.disabled = disabled;
  form.elements.snowStyle.disabled = disabled;
}

// 输入栏开关显示实际运行状态，录屏权限不足时提供独立的系统设置入口。
function renderComposerStatus() {
  const status = state?.settings?.showComposerUsage && state.composerStatus;
  const text = $('#composer-usage-status');
  const permission = $('#composer-permission');
  text.hidden = !status || status === 'disabled';
  text.textContent = text.hidden ? '' : t(`ui.composer-status-${status}`);
  permission.hidden = status !== 'permission';
}

let syncStatusSettings;
// 表单草稿与已保存设置分离，试听不会提前保存。
function fillSettings(settings) {
  draft = structuredClone(settings);
  fillTimeZones(draft.timezone);
  // 恢复、导入和默认值均由主进程规范化，再从草稿更新主题预览。
  applyDashboardTheme(draft.dashboardTheme);
  replaceSettings = false;
  const form = $('#settings-form');
  for (const [key, value] of Object.entries(draft)) {
    const field = form.elements.namedItem(key);
    if (!field) continue;
    if (field.type === 'checkbox') field.checked = value;
    // 首次设置显示当前语言的默认文案，已授权对话的实际发送内容不会因切换语言而变化。
    else if (key === 'autoResumeMessage' && !draft.autoResumeEnabled && value === RESUME_DEFAULTS.autoResumeMessage)
      field.value = t('resume.default');
    else if (key === 'bubbleTemplate' && value === DEFAULT_BUBBLE_TEMPLATE)
      field.value = t('bubble.default-template');
    else if (typeof value !== 'object') field.value = value;
  }
  renderInstanceSettings();
  autoResume.sync(true);
  form.elements.selectedHome.value = draft.selectedHome;
  syncSnowControls(form);
  syncStatusSettings.drafts.reset();
  syncStatusSettings();
  form.elements.scale.value = appearance?.scale || 1;
  // 以控件填入的值为草稿基线，保存别的设置时不会把旧的桌宠外观写回。
  form.elements.scale.defaultValue = form.elements.scale.value;
  for (const key of COMPANION_SWITCHES) {
    const field = form.elements[key];
    field.checked = appearance?.[key] ?? DEFAULT_STATE[key];
    field.defaultChecked = field.checked;
  }
  $('#scale-label').textContent = `${Math.round(form.elements.scale.value * 100)}%`;
  $('#permission-status').textContent = state.screenPermission
    ? t('dashboard.window-information-access-granted')
    : t('dashboard.check-window-permissions-if-following-fails-usage');
  renderComposerStatus();
  if (activeTab === 'settings' && activeSettingsTab === 'sound') renderSoundSettings();
  if (state.startupSupported) void refreshStartupStatus();
  renderPrices();
  syncSelects(form);
  for (const range of form.querySelectorAll('input[type=range]')) updateRange(range);
  $('#dirty-hint').textContent = t('ui.changes-take-effect-when-saved');
  $('#dirty-hint').dataset.dirty = 'false';
}
// 启动状态单独读取，查看设置不会更改系统登录项。
async function refreshStartupStatus() {
  const status = await call('startup-status');
  $('#startup-status').textContent = status.message;
  if (status.pending) setTimeout(() => void refreshStartupStatus(), 2000);
}
// 读取控件只修改草稿，不变更后台采集器。
function readDraft() {
  const form = $('#settings-form');
  for (const key of Object.keys(draft)) {
    const field = form.elements.namedItem(key);
    if (!field) continue;
    if (field.type === 'checkbox') draft[key] = field.checked;
    else if (field.type === 'number' || field.type === 'range') draft[key] = Number(field.value);
    else if (key === 'bubbleTemplate' && field.value === t('bubble.default-template'))
      draft[key] = DEFAULT_BUBBLE_TEMPLATE;
    else draft[key] = field.value;
  }
  return syncStatusSettings.drafts.store(draft);
}
// 别名和显示隐藏仅属于龙娘，不改变 Cockpit 的实例注册表。
async function addHome() {
  const home = await call('add-home');
  if (!home) return;
  if (draft) {
    // 仅合并本次添加，保留尚未保存的别名、其他隐藏选择和表单输入。
    draft.manualHomes = [...new Set([...draft.manualHomes, home])];
    draft.hiddenHomes = draft.hiddenHomes.filter(h => h !== home);
  }
  // 推送限频，主动取得已保存的快照，避免立即取消表单时又恢复旧的隐藏列表。
  receive(await call('snapshot'), true);
}

// 为普通按钮安装统一错误边界，避免 Promise 失败形成未处理异常。
function action(id, callback) {
  $(id).addEventListener('click', () =>
    Promise.resolve()
      .then(callback)
      .catch(() => {}),
  );
}
// 内置名称跟随本地语言，插件只传已安装的角色描述。
function availableCharacters(items) {
  return (items ?? CHARACTERS).map(item => {
    const original = CHARACTERS.find(role => role.id === item.id);
    return original && !item.revision ? original : item;
  });
}

// 列表变化只刷新角色下拉框，保留仍有效的草稿选择。
function renderCharacterOptions() {
  const field = $('#character-id');
  const selection = field.value || state.settings.characterId;
  const items = availableCharacters(state.characters);
  field.replaceChildren(...items.map(({ id, name }) => new Option(name, id)));
  field.value = items.some(item => item.id === selection) ? selection : 'dragon';
  syncStatusSettings?.();
}

// 静态文字与自定义下拉框在同一轮切换，其他设置保持现有草稿。
function renderLanguage() {
  applyFormats();
  translateDocument();
  updateSystemZone();
  $('#price-date').textContent = t('dashboard.built-in-rates-verified-on', { 0: PRICE_DATE });
  renderCharacterOptions();
  if (state.startupSupported && !state.nativeDesktop)
    $('#startup-description').textContent = t('dashboard.after-login-dragongirl-waits-for-codex-cli');
  renderPageHeader();
  syncSelects();
}

// 保存语言后更新各个页面及其缓存，下一次打开时仍沿用同一选择。
function changeLanguage(language) {
  if (language.locale === locale) return;
  closeSelects();
  useLanguage(language);
  accountCards.clear();
  $('#accounts').replaceChildren();
  renderLanguage();
  receive(state, true);
  updateFilterButton();
  if (report) renderReport();
  plugins.translate();
  syncRoomShortcut(roomShortcut);
  if (activeTab === 'changelog') changelog.render();
  if (activeTab === 'reset-tracker') resetTracker.render();
  paintUpdate();
  accountTests.translate();
  companionConfig.translate();
  if (draft && activeSettingsTab === 'sound') {
    soundLibrary.renderCatalog();
    void refreshAudioStatus();
  }
}

// 初始化事件只注册一次，后续实时推送不重建导航监听。
async function start() {
  // 先订阅再取快照，初始化期间发生的显示或隐藏事件优先。
  const stopVisibility = bridge.onDashboardVisibility(visible => {
    dashboardVisible = visible;
    syncStatusSettings?.setActive(visible && activeTab === 'settings' && activeSettingsTab === 'actions');
    plugins?.setVisible(visible);
    if (state) applySnowSettings(state.settings);
    syncLedgerActivity();
  });
  // 管理窗口关闭或重载时解除原生和画布订阅并释放像素缓冲。
  window.addEventListener('pagehide', () => {
    stopVisibility();
    plugins?.setVisible(false);
    applySnowSettings({ snowEnabled: false });
  }, { once: true });
  state = await call('snapshot');
  applyDashboardTheme(state.settings.dashboardTheme, state.systemDarkMode);
  dashboardVisible ??= state.dashboardVisible;
  useLanguage(state.language);
  autoResume = bindAutoResume(() => state);
  syncStatusSettings = bindStatusSettings($('#settings-form'), () => ({
    ...(replaceSettings && draft ? draft : state.settings),
    characterId: $('#character-id')?.value || state.settings.characterId,
    characterAsset: draft?.characterAsset ?? state.settings.characterAsset,
    dragonCosplayId: draft?.dragonCosplayId ?? state.settings.dragonCosplayId,
    femmeActions: draft?.femmeActions ?? state.settings.femmeActions,
  }));
  // 跟随系统使用界面译文，其余选项保留各自的本地语言名。
  const systemOption = new Option('', SYSTEM_LOCALE);
  systemOption.dataset.i18n = 'language.system';
  $('#interface-language').replaceChildren(
    systemOption,
    ...state.languages.map(({ locale, name }) => new Option(name, locale)),
  );
  // 新增主题由注册表自动加入下拉框，国际化仍走通用页面翻译。
  const themeOptions = [{ id: SYSTEM_DASHBOARD_THEME, label: 'theme.system' }, ...DASHBOARD_THEMES];
  $('#interface-theme').replaceChildren(...themeOptions.map(({ id, label }) => {
    const option = new Option('', id);
    option.dataset.i18n = label;
    return option;
  }));
  $('#interface-theme').value = state.settings.dashboardTheme;
  renderLanguage();
  enhanceSelects();
  activityView = new AccountActivityView(bridge.command, renderActivity, switchLedgerAccount);
  apiUsageEditor = new ApiUsageEditor($('#api-usage-dialog'), bridge.command, toast);
  // 仅展示当前系统可执行的窗口跟随和启动选项。
  for (const row of document.querySelectorAll('[data-native-desktop]')) row.hidden = !state.nativeDesktop;
  $('#startup-setting').hidden = !state.startupSupported;
  $('#app-version').textContent = `v${state.appVersion}`;
  plugins = new PluginsView($('#plugin-list'), { call, command: bridge.command, toast,
    // 插件卡片和侧栏共用小屋路由，其他视图维持各自的打开逻辑。
    openCard: id => roomShortcut?.id === id ? switchTab('room') : plugins.openView(id),
    renderHeader: renderPageHeader, visible: dashboardVisible, sound, settings: () => state.settings });
  $('#room-back').onclick = () => switchTab('plugins');
  // 菜单可能在管理页刚启动时请求打开历史，握手后只消费一次。
  const openPlugins = async () => {
    const id = await call('plugins',{action:'open-request'});
    if (id) {
      switchTab('plugins');
      plugins.changed(id);
    }
  };
  bridge.onPlugins(({ openId, sessions, characters, room }) => {
    if (characters) {
      state.characters = characters;
      renderCharacterOptions();
      syncSelects();
      companionConfig?.setCharacters(availableCharacters(characters));
      return;
    }
    if (room !== undefined) syncRoomShortcut(room);
    if (openId) void openPlugins();
    else plugins.changed(null, sessions);
  });
  // 启动只读取入口元数据，首次进入小屋时才创建隔离视图和图形上下文。
  void call('plugins', { action: 'room-shortcut' }).then(syncRoomShortcut).catch(() => {});
  void openPlugins();
  changelog = new ChangelogView($('#changelog'), state.appVersion, bridge.command);
  resetTracker = new ResetTrackerView($('#reset-tracker'), call, reportingZone(), state.resetReminders);
  bridge.onResetTracker((snapshot) => resetTracker.receive(snapshot));
  paintUpdate = bindAppUpdates(bridge, call);
  soundLibrary = new SoundLibraryView({ call, importClip: bridge.importAudioClip, toast, engine: sound, settings: readDraft,
    change: () => { if (draft && activeTab === 'settings' && activeSettingsTab === 'sound') renderSoundSettings(); } });
  accountTests = new AccountTestsView({ call, toast, getState: () => state });
  companionConfig = new CompanionConfigView($('#dragon-config'), {
    characters: availableCharacters(state.characters),
    // 角色切换只同步偏好草稿中未修改的角色字段。
    selectCharacter: async (id) => {
      const settings = await call('select-character', id);
      syncCharacterDraft(state.settings, settings);
      state.settings = settings;
      return settings;
    },
    // 换装独立保存，偏好页里还没提交的表单草稿不随之重置。
    saveGear: async ({ characterId, ...selection }) => {
      // 非龙娘角色的衣服用自己的换装指令，画风始终携带目标角色走共用装备指令。
      const command = selection.slotId === 'clothes' && { kanna: 'kanna-outfit', maro: 'maro-outfit' }[characterId];
      // 保存期间监控推送会替换整个 state。等回执到达再读取最新对象，避免写回旧快照。
      const settings = command
        ? await call(command, selection.itemId)
        : await call('dragon-equipment', { ...selection, characterId });
      syncCharacterDraft(state.settings, settings);
      state.settings = settings;
      return settings;
    },
    toast,
  });
  bridge.onAccountTests((run) => accountTests.receive(run));
  appearance = state.appearance;
  receive(state);
  bridge.onMonitor(receive);
  bridge.onComposerStatus(status => { state.composerStatus = status; renderComposerStatus(); });
  bridge.onLocale(changeLanguage);
  // 修复会结束当前试听并重建设备，设置草稿保持当前内容。
  bridge.onAudioReady(receiveAudioRepair);
  // 已安装插件的快捷入口可能在窗口运行期间出现。
  $('.main-nav').addEventListener('click', event => {
    const button = event.target.closest('button[data-tab]');
    if (button) switchTab(button.dataset.tab);
  });
  for (const button of document.querySelectorAll('[data-settings-tab]'))
    button.addEventListener('click', () => switchSettingsTab(button.dataset.settingsTab));
  for (const button of document.querySelectorAll('[data-insert]'))
    button.addEventListener('click', () => {
      const field = $('#bubble-template');
      const position = field.selectionStart;
      const key = locale === 'zh-CN' ? button.dataset.insertZh : button.dataset.insert;
      field.setRangeText(`{${key}}`, position, field.selectionEnd, 'end');
      field.focus();
      markDirty();
    });
  action('#refresh', refreshAccounts);
  action('#add-home', addHome);
  action('#settings-add-home', addHome);
  $('#settings-api-instance').addEventListener('change', (event) => {
    $('#settings-api-configure').disabled = !event.target.value;
  });
  action('#settings-api-configure', () => {
    const instance = state.instances.find(({ id }) => id === $('#settings-api-instance').value);
    if (instance) return apiUsageEditor.open(instance.id, instanceLabel(instance, state.settings));
  });
  action('#goto-usage', () => switchTab('usage'));
  action('#toggle-filter', () => {
    const panel = $('#filter-panel');
    panel.hidden = !panel.hidden;
    $('#toggle-filter').setAttribute('aria-expanded', String(!panel.hidden));
    closeSelects();
  });
  action('#apply-filter', async () => {
    const next = currentFilter();
    if (next.fromDay && next.toDay && next.fromDay > next.toDay) {
      toast(t('dashboard.the-start-date-must-be-on-or'));
      return;
    }
    filter = next;
    setThreadPage();
    activityYear = Number(($('#filter-from').value || $('#filter-to').value).slice(0, 4)) || undefined;
    updateFilterButton();
    await loadReport();
  });
  action('#clear-filter', async () => {
    resetFilters();
    await loadReport();
  });
  // 点击时重新核对查询范围，覆盖后台推送之前跨过零点的间隙。
  for (const format of ['csv', 'json']) action('#export-' + format, async () => {
    if (reportLoading) return;
    if (report?.revision !== reportKey()) await loadReport();
    if (!reportLoading && report?.revision === reportKey() && !$('#export-' + format).disabled)
      await call('export-' + format, report.filter);
  });
  $('#thread-search').addEventListener('input', () => {
    setThreadPage();
    if (report) renderThreads();
  });
  for (const [id, delta] of [['#threads-prev', -1], ['#threads-next', 1]])
    action(id, () => {
      setThreadPage(delta);
      renderThreads();
      $('.records-panel').scrollIntoView({ block: 'start' });
    });
  // 切换图表来源只改变图表，页头累计仍从本机账本读取。
  $('#activity-source').addEventListener('change', () => {
    syncLedgerActivity();
    renderActivity();
  });
  $('#activity-year').addEventListener('change', () => {
    activityYear = Number($('#activity-year').value);
    renderActivity();
  });
  for (const button of document.querySelectorAll('[data-activity-mode]'))
    button.addEventListener('click', () => {
      activityMode = button.dataset.activityMode;
      for (const mode of document.querySelectorAll('[data-activity-mode]')) {
        mode.classList.toggle('selected', mode === button);
        mode.setAttribute('aria-pressed', String(mode === button));
      }
      renderActivity();
    });
  // 滚动和缩放只重新定位已打开的重置卡详情，手动收起的提示不会被重新打开。
  const syncVisibleTooltip = () => {
    if (tooltipTarget) syncAccountTooltip(tooltipTarget);
  };
  document.addEventListener('scroll', syncVisibleTooltip, true);
  window.addEventListener('resize', syncVisibleTooltip);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') hideChartTooltip();
  });
  for (const b of document.querySelectorAll('[data-range]'))
    b.onclick = () => {
      showRange(b.dataset.range, dayKey(Date.now(), reportingZone()));
      for (const button of document.querySelectorAll('[data-range]'))
        button.classList.toggle('selected', button === b);
    };
  for (const date of [$('#filter-from'), $('#filter-to')])
    date.addEventListener('input', () => {
      for (const button of document.querySelectorAll('[data-range]')) button.classList.remove('selected');
    });
  $('#settings-form').addEventListener('input', (event) => {
    // API 实例选择仅用来打开独立配置弹窗，不属于系统设置草稿。
    if (event.target.id === 'settings-api-instance') return;
    markDirty();
    // 即时预览主题，仍由现有表单保存来持久化偏好。
    if (event.target.name === 'dashboardTheme') applyDashboardTheme(event.target.value);
    if (event.target.name === 'snowEnabled') syncSnowControls(event.currentTarget);
    if (event.target.type === 'range') updateRange(event.target);
  });
  // 切到其他设置页再保存时，也能看到行为页中尚未修正的输入。
  $('#resume-options').addEventListener('invalid', () => switchSettingsTab('behavior'), true);
  $('#settings-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('#save-settings').disabled = true;
    try {
      // 只提交表单里真正修改的桌宠字段，避免改主题时重新摆放桌宠。
      const { elements } = event.currentTarget;
      const { scale } = elements;
      const changes = {};
      if (scale.value !== scale.defaultValue) changes.scale = scale.valueAsNumber;
      for (const key of COMPANION_SWITCHES) {
        if (elements[key].checked !== elements[key].defaultChecked) changes[key] = elements[key].checked;
      }
      const settings = await call(replaceSettings ? 'replace-settings' : 'settings', readDraft());
      if (Object.keys(changes).length) appearance = await call('appearance', changes);
      state.settings = settings;
      resetTracker?.setTimezone(reportingZone());
      applySnowSettings(settings);
      // 让保存确认跟随新的语言，即使主进程的推送还在队列中。
      if (settings.locale !== locale) changeLanguage(await call('interface-language'));
      fillSettings(settings);
      toast(t('dashboard.settings-saved'));
    } catch {
    } finally {
      $('#save-settings').disabled = false;
    }
  });
  action('#cancel-settings', () => fillSettings(state.settings));
  action('#reset-settings', async () => {
    fillSettings(await call('default-settings'));
    // 只恢复草稿，取消时仍能取回已保存的桌宠开关。
    for (const key of COMPANION_SWITCHES) $('#settings-form').elements[key].checked = DEFAULT_STATE[key];
    replaceSettings = true;
    markDirty();
    $('#dirty-hint').textContent = t('dashboard.defaults-restored-in-the-draft-save-to');
  });
  action('#permission', () => call('permission'));
  action('#composer-permission', () => call('composer-permission'));
  // 修复优先使用内置原声，缺少可用副本时才需要下载，并显示实际失败原因。
  action('#install-audio', async () => {
    const button = $('#install-audio');
    button.disabled = true;
    button.textContent = t('dashboard.repairing-and-verifying');
    try {
      if (await receiveAudioRepair(await call('install-audio'))) toast(t('dashboard.all-nine-built-in-sounds-are-ready'));
      else toast(sound.lastError || t('dashboard.couldn-t-repair-sounds-try-again'));
    } catch (error) {
      toast(error.message || t('dashboard.couldn-t-repair-sounds-try-again'));
    } finally {
      button.disabled = false;
      button.textContent = t('ui.repair-built-in-sounds');
    }
  });
  action('#import-character', async () => {
    const name = await call('import-character');
    if (name) {
      draft.characterAsset = name;
      syncStatusSettings();
      markDirty();
      toast(t('dashboard.companion-image-imported-save-to-apply'));
    }
  });
  action('#reset-character', () => {
    draft.characterAsset = '';
    syncStatusSettings();
    markDirty();
    toast(t('dashboard.save-to-use-the-selected-built-in'));
  });
  // 选择内置角色时取消自定义图片覆盖，仍由统一保存按钮提交外观设置。
  $('#character-id').addEventListener('change', () => {
    draft.characterAsset = '';
    syncStatusSettings();
    markDirty();
  });
  action('#save-price', () => {
    const model = $('#price-model').value.trim(),
      values = ['input', 'cached', 'output'].map((k) => $('#price-' + k).value);
    if (!model || values.some((v) => v === '' || !Number.isFinite(Number(v)) || Number(v) < 0)) {
      toast(t('dashboard.enter-a-model-name-and-three-valid'));
      return;
    }
    // 计算属性作为自有字段保存，模型名不能触发 __proto__ 的特殊赋值行为。
    draft.prices = { ...draft.prices, [model]: {
      input: Number(values[0]),
      cached: Number(values[1]),
      output: Number(values[2]),
      fast: Math.max(0, Number($('#price-fast').value || 1)),
      flex: Math.max(0, Number($('#price-flex').value || 1)),
      cacheWrite:
        $('#price-write').value === ''
          ? Number(values[0])
          : Math.max(0, Number($('#price-write').value)),
      effective: $('#price-effective').value
        ? new Date(midnight($('#price-effective').value, reportingZone($('#timezone').value))).toISOString()
        : '',
    } };
    markDirty();
    renderPrices();
  });
  for (const id of ['export-settings', 'backup', 'rebuild', 'diagnostics'])
    action('#' + id, () => call(id));
  action('#import-settings', async () => {
    const imported = await call('import-settings');
    if (imported) {
      const clean = await call('normalize-settings', imported);
      fillSettings(clean);
      replaceSettings = true;
      markDirty();
      toast(t('dashboard.settings-loaded-into-the-draft-review-and'));
    }
  });
}
// 初始化失败时也打开页面的主题遮罩，让错误提示可见。
start().catch((error) => {
  applyDashboardTheme();
  toast(t('dashboard.couldn-t-initialize-the-interface') + error.message);
});
