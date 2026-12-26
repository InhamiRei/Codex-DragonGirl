import { diagnosticText, t } from '../../shared/i18n.js';
import { compactTokens as compact, planLabel, instanceLabel, originLabel, quotaAvailableWindows, windowLabel } from '../../shared/presentation.js';
import { apiMetricLabel, apiUsageEstimateDisplay, apiUsageFor, apiUsageLabel } from '../../shared/api-usage-display.js';
import { $, node, chartHint, tooltipTarget, syncAccountTooltip } from './elements.js';

// 账户卡片保留自己的缓存，每次更新使用最新的实例与语言。
export function createAccounts({
  call, resetFilters, switchTab, reportingZone, resetText, resetCreditText, getState, getClocks, openApi,
}) {
  const accountCards = new Map();
  // 保留原报表及更新时间，额外展示可独立恢复的中转站观测和本轮估算状态。
  function apiUsageCard(source) {
    const { readingDate, readingClock } = getClocks();
    const reading = source.reading;
    const block = node('section', 'account-api-summary');
    const label = [apiUsageLabel(source), reading?.period ? t('api-usage.period', { 0: reading.period }) : ''].filter(Boolean).join(' · ');
    block.append(node('h3', '', label));
    const estimate = apiUsageEstimateDisplay(source);
    if (estimate) {
      const values = node('dl', 'account-api-metrics');
      for (const { name, value } of estimate.rows) {
        const row = node('div', '');
        row.append(node('dt', '', name), node('dd', '', value));
        values.append(row);
      }
      block.append(values, node('p', 'hint', estimate.note));
    }
    if (reading) {
      const values = node('dl', 'account-api-metrics');
      for (const item of reading.metrics) {
        if (estimate && source.relay.balance?.kind === item.kind && source.relay.balance?.scope === item.scope && !item.window) continue;
        if (estimate?.providerToday && item.kind === 'cost' && item.window === 'today' && item.basis === 'actual-cost') continue;
        const metric = apiMetricLabel(item);
        const row = node('div', '');
        row.append(node('dt', '', metric.name), node('dd', '', item.kind === 'tokens' ? compact(item.value) : metric.value));
        values.append(row);
      }
      // 查询时间与重置时间跟随账本时区，缓存额外写明日期，报表月份仍由来源决定。
      const time = (source.error || source.stale ? readingDate : readingClock)(reportingZone()).format(reading.capturedAt);
      const updated = t('dashboard.updated-at', { 0: time });
      const details = [source.error || source.stale ? t('api-usage.cached') : '', updated,
        reading.resetsAt ? resetText(reading.resetsAt) : ''].filter(Boolean);
      if (values.childElementCount) block.append(values);
      block.append(node('p', 'hint', details.join(' · ')));
      if (reading.reached) block.append(node('p', 'hint account-api-warning', t('api-usage.reached')));
      if (reading.partial) block.append(node('p', 'hint account-api-warning', t('api-usage.partial')));
    }
    if (source.error) block.append(node('p', 'hint account-api-warning', t(`api-usage.error-${source.error}`)));
    else if (source.loading || !reading) block.append(node('p', 'hint', t(source.loading ? 'api-usage.loading' : 'api-usage.pending')));
    return block;
  }

  // 每个实例单独显示实时性和错误，共用账户时标明共享而不合计百分比。
  function accountCard(instance) {
    const state = getState(), { readingClock } = getClocks();
    const card = node('article', 'account'),
      header = node('div', 'account-head'),
      badges = node('div', 'account-badges'),
      plan = instance.account?.planType || instance.quota?.buckets[0]?.plan || null;
    // 重置卡与套餐并排放在卡片右上角，详情只在悬停或键盘聚焦时展开。
    const credits = instance.quota?.resetCredits;
    if (credits) {
      const badge = node('span', 'reset-credits', t('dashboard.reset-credits', { 0: credits.count }));
      chartHint(badge, resetCreditText(credits, instance.stale), instance.id);
      badges.append(badge);
    }
    const api = apiUsageFor(instance);
    const provider = !instance.account && !plan && (instance.quotaUnavailable || api);
    badges.append(node('span', 'plan', provider ? t('api-usage.provider') : planLabel(instance.account?.type === 'apiKey' ? 'apiKey' : plan)));
    header.append(
      node('div', 'account-name', instanceLabel(instance, state.settings)),
      badges,
    );
    // 今日用量按当前实例统计，放到运行信息旁，避免在额度下方重复占用一整行。
    const meta = node('div', 'account-meta');
    meta.append(
      node(
        'span',
        instance.running ? 'online' : '',
        instance.running ? t('dashboard.running-processes', { 0: instance.pids.length }) : t('dashboard.stopped'),
      ),
      node('span', '', `· ${originLabel(instance.origin)}`),
      node(
        'span',
        'account-usage',
        state.today
          ? t('dashboard.tokens-today', { 0: compact(state.today.homes[instance.id]) })
          : t('dashboard.calculating-today-s-usage'),
      ),
    );
    card.append(header, meta);
    const duplicate = state.instances.find(
      (i) => i.id !== instance.id && instance.identity && i.identity === instance.identity,
    );
    if (duplicate)
      card.append(
        node(
          'div',
          'account-note',
          t('dashboard.shares-account-quota-with-local-usage-is', { 0: instanceLabel(duplicate, state.settings) }),
        ),
      );
    if (instance.quota?.buckets.length) {
      for (const bucket of instance.quota.buckets) {
        if (instance.quota.buckets.length > 1) card.append(node('span', 'muted', bucket.name));
        for (const window of quotaAvailableWindows(bucket.windows)) {
          const row = node(
              'div',
              `quota-row ${instance.stale ? 'stale' : ''} ${window.remaining <= 20 ? 'critical' : window.remaining <= 50 ? 'warning' : ''}`,
            ),
            top = node('div', 'quota-top'),
            track = node('div', 'track'),
            fill = node('div', 'fill');
          if (window.isBlockedByWeeklyLimit) row.title = t('dashboard.weekly-quota-is-exhausted-the-5-hour');
          top.append(
            node('span', '', windowLabel(window.minutes)),
            node(
              'span',
              'quota-value',
              t('dashboard.left', { 0: window.remaining > 0 && window.remaining < 1 ? t('dashboard.less-than-1') : window.remaining.toFixed(0) }),
            ),
          );
          fill.style.width = `${window.remaining}%`;
          track.append(fill);
          row.append(top, track, node('div', 'quota-reset', resetText(window.resetsAt)));
          card.append(row);
        }
      }
      if (instance.quota.allowed === false)
        card.append(node('div', 'account-note error-note', t('dashboard.the-service-reports-that-standard-quota-is')));
    } else if (!api) {
      // 额度接口未开放时使用普通说明，连接错误另由实际诊断展示。
      const note = instance.quotaUnavailable ? t('api-usage.configure-hint')
        : instance.loading ? t('dashboard.fetching-official-quota') : t('dashboard.no-quota-data-yet');
      card.append(node('div', 'account-note', note));
    }
    if (api) card.append(apiUsageCard(api));
    // 尚无订阅读数时，已配置的独立 API 来源有自己的连接状态。保留实际的 CLI 错误和过期提示。
    if (instance.error || (instance.stale && !instance.quotaUnavailable && (instance.quota || !api)))
      card.append(
        node(
          'div',
          'account-note error-note',
          diagnosticText(instance.error) || (instance.quota ? t('dashboard.last-reading-expired-refresh-pending') : t('dashboard.disconnected')),
        ),
      );
    const foot = node('div', 'account-footer'), actions = node('div', 'account-actions'),
      focus = node('button', '', instance.running ? t('dashboard.find-window') : t('dashboard.view-ledger'));
    focus.dataset.accountAction = 'focus';
    focus.addEventListener('click', () => {
      if (instance.running) void call('focus', instance.id);
      else {
        resetFilters(instance.id);
        switchTab('usage');
      }
    });
    const quotaStatus = instance.quota
      ? t('dashboard.updated-at', { 0: readingClock(reportingZone()).format(instance.quota.capturedAt) })
      : instance.quotaUnavailable || api ? '' : t('dashboard.waiting-to-connect');
    actions.append(focus);
    // 使用环境变量或站点自行认证时，Codex 可能没有账号对象，这些实例也能从总览直接配置。
    if (instance.account?.type === 'apiKey' || instance.quotaUnavailable || instance.apiUsage) {
      const configure = node('button', '', t('api-usage.configure'));
      configure.dataset.accountAction = 'api-usage';
      configure.addEventListener('click', () => void openApi(instance.id, instanceLabel(instance, state.settings)));
      actions.append(configure);
    }
    foot.append(
      node(
        'span',
        '',
        instance.loading
          ? t('dashboard.refreshing')
          : `${instance.taskState === 'working' ? t('dashboard.working') : ''}${quotaStatus}`,
      ),
      actions,
    );
    card.append(foot);
    return card;
  }
  // 更新读数时保留重置卡的真实节点，原生指针与键盘焦点不会随正文替换而丢失。
  function updateAccountCard(current, next) {
    const header = current.firstElementChild, nextHeader = next.firstElementChild;
    const badge = header.querySelector('.reset-credits'), nextBadge = nextHeader.querySelector('.reset-credits');
    const focused = current.querySelector('[data-account-action]:focus')?.dataset.accountAction;
    if (badge && nextBadge) {
      for (const selector of ['.account-name', '.plan', '.reset-credits']) {
        const before = header.querySelector(selector), after = nextHeader.querySelector(selector);
        if (before.textContent !== after.textContent) before.textContent = after.textContent;
      }
      badge.dataset.tooltip = nextBadge.dataset.tooltip;
      badge.setAttribute('aria-label', nextBadge.getAttribute('aria-label'));
      for (const child of [...current.children].slice(1)) child.remove();
      current.append(...[...next.children].slice(1));
    } else current.replaceChildren(...next.children);
    if (focused) current.querySelector(`[data-account-action="${focused}"]`)?.focus({ preventScroll: true });
  }
  // 按账号复用未变化的卡片；窗口移动不重建 DOM，保留悬停、焦点和进度条动画。
  function renderAccounts(instances) {
    const state = getState();
    const target = $('#accounts');
    const peers = instances.map((i) => [i.id, i.identity, instanceLabel(i, state.settings)]);
    const hintKey = tooltipTarget?.dataset.tooltipKey;
    const hintFocused = hintKey && document.activeElement === tooltipTarget;
    for (const [id, entry] of accountCards) if (!instances.some((i) => i.id === id)) {
      entry.card.remove();
      accountCards.delete(id);
    }
    if (instances.length) target.querySelector('.empty')?.remove();
    for (const [index, instance] of instances.entries()) {
      // 倒计时和重置卡到期可独立变化，不能被数据复用冻结。
      const clocks = (instance.quota?.buckets || []).flatMap((b) => b.windows.map((w) =>
        w.resetsAt ? Math.max(0, Math.ceil((w.resetsAt - Date.now()) / 60000)) : null));
      const expired = instance.quota?.resetCredits?.details?.map((c) => !!c.expiresAt && c.expiresAt <= Date.now());
      const key = JSON.stringify([instance, peers, state.today?.homes[instance.id], !!state.today,
        reportingZone(), clocks, expired]);
      let entry = accountCards.get(instance.id);
      if (entry?.key !== key) {
        const card = accountCard(instance);
        if (entry) updateAccountCard(entry.card, card);
        entry = { key, card: entry?.card || card };
        accountCards.set(instance.id, entry);
      }
      if (target.children[index] !== entry.card) target.insertBefore(entry.card, target.children[index] || null);
    }
    if (!instances.length && !target.children.length)
      target.append(node('div', 'panel empty', t('dashboard.no-data-folders-found-add-one-manually')));
    // 刷新后按实例找回徽标，以当前悬停和焦点决定详情是否继续显示。
    if (hintKey) {
      const badge = accountCards.get(hintKey)?.card.querySelector('.reset-credits');
      if (hintFocused && badge && document.activeElement !== badge) badge.focus({ preventScroll: true });
      syncAccountTooltip(badge);
    }
  }

  return { renderAccounts, accountCards };
}
