import { locale, t } from '../../shared/i18n.js';
import { compactTokens as compact, instanceLabel, modelLabel, usageSourceLabel } from '../../shared/presentation.js';
import { projectName } from '../../shared/ledger-filter.js';
import { $, node, metrics } from './elements.js';

// 账本负责价格、线程索引与分页，查询生命周期由管理窗口协调。
export function createLedgerView({
  money, pricingCoverage, renderActivity, getReport, getState, formatDate,
}) {
  let threadPage = 1;
  const THREAD_PAGE_SIZE = 20;
  let indexedReport, threadChildren;
  // 子树合计只计算显式父子关系，并通过 visited 防止损坏关系形成循环。
  function subtree(thread, children) {
    const visited = new Set(), pending = [thread];
    let total = 0;
    // 显式栈同时覆盖很深的派生链与循环关系，避免会话多时耗尽调用栈。
    while (pending.length) {
      const current = pending.pop(), id = `${current.home}:${current.thread}`;
      if (visited.has(id)) continue;
      visited.add(id);
      total += current.tokens;
      for (const child of children.get(id) || []) pending.push(child);
    }
    return total;
  }
  // 总量、输入、输出、缓存、推理和估价均使用同一次本机账本查询。
  function renderLedgerMetrics(data, failed) {
    const dash = '—';
    const note = failed ? t('monitor.couldn-t-refresh-the-local-ledger')
      : data ? t('activity.local') : t('dashboard.reading-local-records');
    metrics($('#usage-metrics'), [
      [t('activity.tokens'), data ? compact(data.total) : dash, note],
      [t('dashboard.input-tokens'), data ? compact(data.input) : dash,
        data ? t('activity.output', { output: compact(data.output) }) : dash],
      [t('dashboard.cache-hit-rate'), data?.input ? Math.round(data.cached / data.input * 100) + '%' : dash,
        data ? t('activity.details', { cached: compact(data.cached), reasoning: compact(data.reasoning) }) : dash],
      [t('dashboard.estimated-api-cost'), data?.total ? money(data.cost) : dash, data ? pricingCoverage(data) : dash],
    ]);
    const cards = $('#usage-metrics').children;
    for (const card of cards) card.title = t('activity.local');
    if (data) cards[1].title += ' · ' + t('dashboard.requests-incremental-records', { 0: data.requests.toLocaleString(locale) });
  }

  // 账本模型分布和会话明细来自同一次本机查询。
  function renderReport() {
    const report = getReport();
    if (!report) return;
    renderPricingDetails();
    renderActivity();
    const models = $('#model-bars');
    models.replaceChildren();
    for (const [model, count] of Object.entries(report.models)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)) {
      const row = node('div', 'model-row'),
        labels = node('div'),
        track = node('div', 'track'),
        fill = node('div', 'fill');
      labels.append(node('span', '', modelLabel(model)), node('span', '', compact(count)));
      fill.style.width = `${(count / Math.max(report.total, 1)) * 100}%`;
      track.append(fill);
      row.append(labels, track);
      models.append(row);
    }
    renderThreads();
  }
  // 缺价明细沿用账本筛选和紧凑用量格式，保留完整模型名和用量日期。
  function renderPricingDetails() {
    const report = getReport();
    const descriptions = {
      'auto-review': t('dashboard.no-api-price-for-auto-review'),
      'missing-model': t('dashboard.model-missing-from-the-log'),
      'missing-price': t('dashboard.no-model-price'),
      'price-period': t('dashboard.no-price-for-this-date'),
      'tier-price': t('dashboard.no-price-for-this-speed-tier'),
    };
    const rows = document.createDocumentFragment();
    for (const entry of report.unpriced) {
      const row = node('tr');
      const model = node('td', '', modelLabel(entry.model));
      model.title = model.textContent;
      row.append(
        model,
        node('td', '', descriptions[entry.reason]),
        node('td', 'numeric', compact(entry.tokens)),
        node('td', '', entry.firstDay === entry.lastDay ? entry.firstDay : t('dashboard.to', { 0: entry.firstDay, 1: entry.lastDay })),
      );
      rows.append(row);
    }
    $('#pricing-rows').replaceChildren(rows);
  }
  // 搜索只展示项目名与会话标识，账本从不存储提示词或模型回答。
  function renderThreads() {
    const state = getState(), report = getReport();
    // 每份报告建立一次父子索引，分页和搜索不再为每个子节点扫描完整会话列表。
    if (indexedReport !== report) {
      threadChildren = new Map();
      for (const thread of report.threads) {
        const key = `${thread.home}:${thread.parent}`;
        if (!threadChildren.has(key)) threadChildren.set(key, []);
        threadChildren.get(key).push(thread);
      }
      indexedReport = report;
    }
    const search = $('#thread-search').value.toLowerCase(),
      threads = report.threads.filter((t) => `${t.project} ${t.thread}`.toLowerCase().includes(search));
    const body = $('#thread-rows');
    body.replaceChildren();
    const pages = Math.max(1, Math.ceil(threads.length / THREAD_PAGE_SIZE));
    threadPage = Math.max(1, Math.min(threadPage, pages));
    const start = (threadPage - 1) * THREAD_PAGE_SIZE;
    for (const thread of threads.slice(start, start + THREAD_PAGE_SIZE)) {
      const row = node('tr'),
        name = node('td', '', `${thread.parent ? '↳ ' : ''}${projectName(thread.project) || t('dashboard.unknown-project')}`);
      name.title = thread.project;
      name.append(node('small', 'thread-sub', thread.thread.slice(0, 18)));
      // 同一会话可能同时有已估算与未估算的请求，金额只代表已覆盖部分。
      const cost = node('td', '', thread.pricedTokens ? thread.cost.toFixed(4) : t('dashboard.unpriced'));
      if (thread.pricedTokens > 0 && thread.pricedTokens < thread.tokens)
        cost.append(node('small', 'thread-sub', t('dashboard.partial-estimate')));
      row.append(
        name,
        node(
          'td',
          '',
          instanceLabel(
            state.instances.find((i) => i.id === thread.home) || { name: t('dashboard.historical-instance') },
            state.settings,
          ),
        ),
        node('td', '', usageSourceLabel(thread.source)),
        node('td', '', compact(thread.tokens)),
        node('td', '', compact(subtree(thread, threadChildren))),
        cost,
        node('td', '', formatDate(thread.lastAt)),
      );
      body.append(row);
    }
    if (!threads.length) {
      const row = node('tr');
      const empty = node('td', 'empty', t('dashboard.no-matching-sessions'));
      empty.colSpan = 7;
      row.append(empty);
      body.append(row);
    }
    $('#row-count').textContent =
      t('dashboard.sessions-per-page', { 0: threads.length, 1: THREAD_PAGE_SIZE, 2: threads.length ? t('dashboard.showing', { 0: start + 1, 1: Math.min(start + THREAD_PAGE_SIZE, threads.length) }) : '' });
    $('#thread-page').textContent = `${threadPage} / ${pages}`;
    $('#threads-prev').disabled = threadPage <= 1;
    $('#threads-next').disabled = threadPage >= pages;
  }

  // 翻页和变更筛选时保持索引与当前报告一致。
  function setThreadPage(delta = 0) {
    threadPage = delta ? threadPage + delta : 1;
  }

  return { renderReport, renderThreads, renderLedgerMetrics, setThreadPage };
}
