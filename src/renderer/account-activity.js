import { defaultText, diagnosticText, t } from '../shared/i18n.js';
import { activityAccounts, localActivityOnly, mergeActivity } from '../shared/activity.js';
import { instanceLabel, planLabel } from '../shared/presentation.js';
import { syncSelects } from './select.js';

const $ = selector => document.querySelector(selector);
const CACHE_MS = 5 * 60 * 1000;

// 仅在当前账本窗口内复用已确认身份的日用量，关闭窗口后不留第二份持久账本。
export class AccountActivityView {
  // 页头的选择作用于整个账本。图表切换只改变显示方式，不额外发起官方查询。
  constructor(command, render, selectAccount) {
    this.command = command;
    this.render = render;
    this.accounts = [];
    this.cache = new Map();
    this.running = 0;
    this.select = $('#activity-account');
    this.select.addEventListener('change', () => {
      this.account = this.select.value;
      this.home = '';
      selectAccount();
    });
  }

  // 目录增删、切换登录及用户筛选同步到同一份选择列表；后台切换前台窗口不抢选。
  sync(state, filter, active) {
    this.active = active;
    const home = filter.home || '';
    this.filtered = localActivityOnly(filter);
    // 只对明确属于 API Key 或网关的目录放行未绑定账户的用量。
    this.apiHomes = new Set(state.instances
      .filter(item => item.account?.type === 'apiKey' || item.quota?.gatewayUsage)
      .map(item => item.id));
    const groups = activityAccounts(state.instances);
    const cache = new Map();
    const options = [['', t('activity.all')]];
    for (const { item, identity, ids } of groups) {
      const name = instanceLabel(item, state.settings);
      const plan = item.account?.planType;
      const label = [name, ids.length > 1 ? t('activity.shared', { count: ids.length }) : plan && planLabel(plan)];
      options.push([identity, label.filter(Boolean).join(' · ')]);
      const previous = this.cache.get(identity);
      cache.set(identity, previous?.id === item.id ? previous : { id: item.id, identity });
    }
    this.cache = cache;
    const matched = groups.find(group => group.ids.includes(home));
    if (home !== this.home || (home && this.account !== matched?.identity)) {
      this.home = home;
      this.account = matched?.identity || '';
    }
    if (!cache.has(this.account)) this.account = '';
    // 筛选到 API Key 或未登录目录时，不展示其他账户的合计。仍可用页头切回全部账户。
    this.localOnly = !!home && !matched;
    if (this.localOnly) options.push(['local', t('activity.local')]);
    const value = this.localOnly ? 'local' : this.account;
    const signature = JSON.stringify(options);
    if (this.options !== signature || value !== this.select.value) {
      this.options = signature;
      this.select.replaceChildren(...options.map(([value, text]) => new Option(text, value)));
      this.select.value = value;
      this.select.disabled = !groups.length;
      syncSelects(this.select.parentElement);
    }
    this.update();
  }

  // 切换图表和日期复用已验证的账户数据。仅本机支持的筛选不触发额外请求。
  update(force = false) {
    const records = this.filtered ? [] : this.account ? [this.cache.get(this.account)] : [...this.cache.values()];
    const changed = records.length !== this.accounts.length || records.some((entry, i) => this.accounts[i] !== entry);
    this.accounts = records;
    if (!this.active) return;
    if (force) for (const record of records) if (!record.pending) record.attemptedAt = 0;
    if (this.pump() || changed || force) this.render();
  }

  // 多开时同时最多启动两次只读查询。每份应答回来后再按当前选择补查，不拉取已经移除的目录。
  pump() {
    let started = false;
    for (const entry of this.accounts) {
      if (!this.active || this.running >= 2) break;
      if (entry.pending || (entry.attemptedAt && Date.now() - entry.attemptedAt < CACHE_MS)) continue;
      started = true;
      void this.fetch(entry);
    }
    return started;
  }

  // 结果绑定请求时的账户对象，退登、切换和超时不能把旧结果拼入新的合计。
  async fetch(entry) {
    this.running++;
    entry.pending = true;
    entry.attemptedAt = Date.now();
    try {
      const result = await this.command('account-activity', { id: entry.id, identity: entry.identity });
      entry.error = result.error;
      // 短时网络故障沿用已核验的日记录。登录失效、账户变动或接口不可用时立即丢弃。
      if (!result.error) entry.daily = result.daily;
      else if (['activity.changed', 'activity.unavailable', defaultText('diagnostic.login'),
        defaultText('diagnostic.unsupported')].includes(result.error)) entry.daily = null;
    } catch {
      entry.error = 'diagnostic.query';
    } finally {
      this.running--;
      entry.pending = false;
      const started = this.pump();
      if (this.active && (started || this.accounts.includes(entry))) this.render();
    }
  }

  // 卡片只展示一行来源，查询异常放在悬停提示中，两个图表使用同一份结果。
  display(report, bounds) {
    const result = mergeActivity(this.accounts, report, bounds, this.apiHomes);
    const { latest, cached } = result;
    const error = result.error || this.accounts.find(entry => entry.error)?.error;
    const pending = this.accounts.filter(entry => entry.pending || !entry.attemptedAt).length;
    const size = this.accounts.length;
    // 日期指官方最近一条记录，补缺的来源说明只保留在悬停提示中。
    const note = pending ? t('activity.progress', { count: size - pending, size })
      : cached ? t('activity.cached')
        : latest ? t('activity.latest', { day: latest.slice(5).replace('-', '/') }) : t('activity.local');
    const title = [latest && t('activity.official-note'), error && diagnosticText(t(error))].filter(Boolean).join('\n');
    return { ...result, note, title };
  }
}
