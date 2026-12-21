import { t } from '../shared/i18n.js';

const OPENAI = 'https://api.openai.com/v1/organization/';
const MAX_RESPONSE = 512 * 1024;
const TYPES = new Set(['sub2api', 'new-api-key', 'new-api', 'custom', 'openai']);
const AUTH_MODES = new Set(['bearer', 'header', 'query', 'none']);
const BLOCKED_HEADERS = /^(?:host|cookie|content-length|content-type|connection|transfer-encoding|proxy-.*|sec-.*|origin|referer|forwarded|x-forwarded-.*)$/i;

// 表单校验和密文索引共用一份来源清单，新增模板不会导致重启后整份配置无法读取。
export function isApiUsageType(type) {
  return TYPES.has(type);
}

// 官方报表、轮询和缓存共用 UTC 账期，不随界面语言和本地时区改变。
export function utcUsageMonth(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 7);
}

// 错误只带界面消息键，避免把查询地址、凭据和服务端响应写到日志或 IPC。
function failure(kind) {
  return Object.assign(new Error(t(`api-usage.error-${kind}`)), { kind });
}

// 统一处理表单和磁盘数据，拒绝不适合 HTTP 请求的控制字符。
function field(value, max = 240) {
  const result = typeof value === 'string' ? value.trim() : '';
  if (result.length > max || /[\u0000-\u001f\u007f]/.test(result)) throw failure('settings');
  return result;
}

// HTTPS 用于真实账户，回环地址保留本地网关和隔离测试所需的 HTTP。
function endpoint(value, custom) {
  let url;
  try { url = new URL(field(value, 4096)); } catch { throw failure('endpoint'); }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    || url.username || url.password || url.hash || (!custom && url.search)) throw failure('endpoint');
  return url;
}

// 字段路径只读取 JSON 本身的数据属性，支持对象和数组下标。
function fieldPath(value) {
  const result = field(value);
  if (result && !/^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)*$/u.test(result)) throw failure('settings');
  return result;
}

// 验证配置并生成固定查询规则；自定义来源使用字段映射，不执行站方脚本。
export function normalizeApiUsage(input) {
  const type = input?.type;
  if (!isApiUsageType(type)) throw failure('settings');
  if (type === 'openai') {
    const projectId = field(input.projectId);
    if (projectId && !/^proj_[A-Za-z0-9_-]+$/.test(projectId)) throw failure('settings');
    return { type, projectId };
  }
  const address = endpoint(input.url, type === 'custom');
  const url = address.href;
  if (type === 'sub2api') return { type, url };
  if (type === 'new-api' || type === 'new-api-key') {
    const account = type === 'new-api';
    const userId = account ? field(input.userId) : '';
    if (account && !/^\d+$/.test(userId)) throw failure('settings');
    // 保存过的换算值继续生效。未明确换算的来源统一使用站点原始点数。
    const identity = { type, url, ...(account ? { userId } : {}) };
    const raw = typeof input.divisor === 'number' ? input.divisor : field(input.divisor);
    const unit = field(input.unit, 12);
    if (raw === '' && !unit) return identity;
    const divisor = apiMetricNumber(raw);
    if (!(divisor > 0) || !unit) throw failure('conversion');
    return { ...identity, divisor, unit };
  }
  const auth = input.auth || 'bearer';
  const authName = auth === 'header' || auth === 'query' ? field(input.authName) : '';
  if (!AUTH_MODES.has(auth) || ((auth === 'header' || auth === 'query') && !authName)
    || (auth === 'header' && (!/^[A-Za-z0-9_-]+$/.test(authName) || BLOCKED_HEADERS.test(authName)))
    || (auth === 'query' && !/^[A-Za-z0-9_.-]+$/.test(authName))) throw failure('settings');
  // 查询参数中的认证值只从凭据栏注入，剔除粘贴完整地址时夹带的同名密钥。
  if (auth === 'query') address.searchParams.delete(authName);
  const method = input.method || 'GET';
  if (!['GET', 'POST'].includes(method)) throw failure('settings');
  // POST 仅传送用户明示配置的 JSON，避免隐式拼接路径或正文结构。
  let body = '';
  if (method === 'POST') {
    const json = typeof input.body === 'string' ? input.body.trim() : '';
    if (json.length > 16384) throw failure('settings');
    try { body = JSON.stringify(JSON.parse(json || '{}')); } catch { throw failure('settings'); }
  }
  const balance = fieldPath(input.balance), used = fieldPath(input.used), limit = fieldPath(input.limit),
    requests = fieldPath(input.requests), tokens = fieldPath(input.tokens);
  if (!balance && !used && !limit && !requests && !tokens) throw failure('settings');
  // 自定义接口的原有字段仍可展示，只有用户确认过的累计值或无窗口余额才参加差分。
  const meter = input.meter || '', scope = input.scope || '';
  if (!['', 'used', 'balance', 'used-balance'].includes(meter) || !['', 'account', 'key'].includes(scope)
    || (meter.includes('used') && (!used || [requests, tokens].includes(used)))
    || (meter.includes('balance') && (!balance || [requests, tokens].includes(balance)))) throw failure('settings');
  return { type, url: address.href, auth, authName, method, body, balance, used, limit, requests, tokens,
    unit: field(input.unit, 12), ...(meter ? { meter } : {}), ...(scope ? { scope } : {}) };
}

// 同一主机可托管不同租户，只有相同的查询地址、认证方式与账户才能复用凭据。
export function apiUsageCredentialScope(config) {
  if (config.type === 'openai') return OPENAI;
  return JSON.stringify([config.type, config.url, config.method, config.auth, config.authName, config.userId]);
}

// 保证凭据为可传送的 HTTP 字符串，拒绝可能破坏请求头的注入字符。
export function apiUsageSecret(config, value) {
  if (config.auth === 'none') return '';
  const secret = field(value, 8192);
  const format = config.auth === 'header' ? /^[\x20-\x7e]+$/ : /^[\x21-\x7e]+$/;
  if (!format.test(secret)) throw failure('credential');
  return secret;
}

// 支持 API 返回数值及十进制字符串，缺失或非数值字段保留未知状态。
export function apiMetricNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

// 按实际返回的字段取值，避免访问继承属性。
function atPath(data, path) {
  if (!path) return null;
  return path.split('.').reduce((node, step) => node && typeof node === 'object' && Object.hasOwn(node, step) ? node[step] : null, data);
}

// 过滤未知指标，保留账户负余额和明确返回的零值。
function metrics(items) {
  return items.flatMap(([kind, raw, unit = '', window]) => {
    if (kind === 'unlimited') return [{ kind, ...(window ? { window } : {}) }];
    const value = apiMetricNumber(raw);
    return value === null || (['requests', 'tokens'].includes(kind) && (!Number.isSafeInteger(value) || value < 0))
      ? [] : [{ kind, value, unit, ...(window ? { window } : {}) }];
  });
}

// 服务返回的单位只有短文本会进入界面，预设来源使用各自声明的计量单位。
function responseUnit(unit, fallback) {
  return typeof unit === 'string' && /^[\p{L}\p{N}\p{Sc}% ._-]{1,12}$/u.test(unit.trim()) ? unit.trim() : fallback;
}

// 规范化预设供应商地址，与带或不带 /v1 的 Codex Base URL 兼容。
function presetUrl(config, pathname) {
  const url = new URL(config.url);
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '') + pathname;
  return url;
}

// New API 的调用 Key 只能保证查询自身额度。后台令牌使用独立的账户接口，二者不自动互换。
function newApiMetrics(config, response) {
  const data = response.data;
  if (!data || typeof data !== 'object' || response.code === false) throw failure('data');
  const unit = config.unit || 'points';
  // 额度点数可由站点自定义换算。空字段不做除法，保留真实的零值和欠费余额。
  const amount = (raw) => {
    const value = apiMetricNumber(raw);
    return value === null ? null : value / (config.divisor ?? 1);
  };
  if (config.type === 'new-api') {
    if (response.success !== true) throw failure('data');
    return metrics([['balance', amount(data.quota), unit], ['used', amount(data.used_quota), unit]])
      .map((item) => ({ ...item, scope: 'account' }));
  }
  if (response.code !== true && response.success !== true && data.object !== 'token_usage') throw failure('data');
  // 无上限令牌的剩余和上限是占位值；旧 credit_summary 的已用字段也是占位值。
  const key = data.object === 'credit_summary' ? [] : [['used', amount(data.total_used), unit]];
  if (data.unlimited_quota === true) key.unshift(['unlimited']);
  else if (data.unlimited_quota === false) {
    key.unshift(['remaining', amount(data.total_available), unit]);
    key.push(['limit', amount(data.total_granted), unit]);
  }
  // 只有站点授权时才有 user_quota。独立标明账户口径，避免把共享钱包和 Key 限额相加。
  const wallet = data.user_quota;
  return [
    ...metrics(key).map((item) => ({ ...item, scope: 'key' })),
    ...metrics([['balance', amount(wallet?.total_available), unit], ['used', amount(wallet?.total_used), unit]])
      .map((item) => ({ ...item, scope: 'account' })),
  ];
}

// Sub2API 的钱包、Key 总额度、订阅和速率窗口具有各自的计量范围。
function sub2ApiMetrics(data) {
  const unit = responseUnit(data.quota?.unit ?? data.unit, 'USD');
  const balance = apiMetricNumber(data.balance);
  const remaining = apiMetricNumber(data.remaining ?? data.quota?.remaining);
  const wallet = balance !== null || data.mode === 'balance';
  const cap = apiMetricNumber(data.quota?.limit);
  const key = !wallet && !data.subscription && cap > 0;
  const subscription = !wallet && (data.subscription || data.mode === 'unrestricted');
  // 订阅剩余是多个滚动窗口的最小值，只有钱包和明确的 Key 总额度可作为无窗口读数。
  const quota = metrics([[wallet ? 'balance' : 'remaining', wallet ? balance ?? remaining : remaining >= 0 ? remaining : null, unit],
    ['used', data.quota?.used, unit], ['limit', cap >= 0 ? cap : null, unit]]).map((item) => {
    if (wallet && item.kind === 'balance') return { ...item, scope: 'account' };
    if (key) return { ...item, scope: 'key' };
    return subscription ? { ...item, window: 'subscription' } : item;
  });
  const values = [];
  for (const [window, period] of [['1d', 'daily'], ['7d', 'weekly'], ['1m', 'monthly']]) {
    const limit = apiMetricNumber(data.subscription?.[`${period}_limit_usd`]);
    if (limit > 0) values.push(['used', data.subscription[`${period}_usage_usd`], 'USD', window], ['limit', limit, 'USD', window]);
  }
  if (!wallet && remaining === -1 && data.subscription && !values.length) values.push(['unlimited', null, '', 'subscription']);
  if (Array.isArray(data.rate_limits)) {
    for (const window of ['5h', '1d', '7d']) {
      const rate = data.rate_limits.find((item) => item?.window === window);
      if (rate) {
        const rateUnit = responseUnit(rate.unit, unit);
        values.push(['remaining', rate.remaining, rateUnit, window], ['limit', rate.limit, rateUnit, window]);
      }
    }
  }
  const today = data.usage?.today;
  values.push(['tokens', today?.total_tokens ?? today?.totalTokens, '', 'today'], ['requests', today?.requests, '', 'today']);
  // 支持该字段的站点会返回 Key 历史实际消耗，区别于总限额已用和普通标价。
  const charged = apiMetricNumber(data.usage?.total?.actual_cost);
  const billed = charged !== null && charged >= 0 && unit.toUpperCase() === 'USD'
    && !quota.some((item) => item.kind === 'used' && item.scope === 'key' && item.value >= 0);
  const cumulative = billed ? [{ kind: 'used', value: charged, unit: 'USD', scope: 'key', basis: 'actual-cost' }] : [];
  // 今日实扣由站点按自己的日期统计，保留其 Key 口径，和本地同日差值分开。
  const todayCharged = apiMetricNumber(today?.actual_cost);
  const dailyCost = todayCharged !== null && todayCharged >= 0 && unit.toUpperCase() === 'USD'
    ? [{ kind: 'cost', value: todayCharged, unit: 'USD', scope: 'key', window: 'today', basis: 'actual-cost' }] : [];
  return [...quota, ...cumulative, ...dailyCost, ...metrics(values)];
}

// 使用固定大小的响应和请求期限，拒绝 HTTP 重定向以免把授权发送到其他地址。
async function query(fetcher, url, options, signal, missingEndpoint = 'server') {
  let reader;
  try {
    const response = await fetcher(url.href, { ...options, redirect: 'error', credentials: 'omit', cache: 'no-store', signal });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 404 || response.status === 405) throw failure(missingEndpoint);
      throw failure([401, 403].includes(response.status) ? 'permissions' : response.status === 429 ? 'rate-limit' : 'server');
    }
    reader = response.body?.getReader();
    if (!reader) throw failure('data');
    const chunks = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_RESPONSE) throw failure('data');
      chunks.push(value);
    }
    try { return JSON.parse(Buffer.concat(chunks, total).toString('utf8')); } catch { throw failure('data'); }
  } catch (error) {
    void reader?.cancel().catch(() => {});
    throw error?.kind ? error : failure(signal.aborted ? 'timeout' : 'connection');
  } finally {
    reader?.releaseLock();
  }
}

// 预设协议与通用字段映射使用同一查询管道，返回来源明确的余额、已用和上限。
async function relayUsage(config, secret, fetcher, signal) {
  let url;
  let headers = { Accept: 'application/json', Authorization: `Bearer ${secret}` };
  let options;
  if (config.type === 'sub2api') url = presetUrl(config, '/v1/usage');
  // 官方路由含末尾斜线，直接访问最终路径，不依赖携带凭据的重定向。
  else if (config.type === 'new-api-key') url = presetUrl(config, '/api/usage/token/');
  else if (config.type === 'new-api') {
    url = presetUrl(config, '/api/user/self');
    headers['New-Api-User'] = config.userId;
  } else {
    url = new URL(config.url);
    if (config.auth !== 'bearer') delete headers.Authorization;
    if (config.auth === 'query') url.searchParams.set(config.authName, secret);
    if (config.auth === 'header') headers = { ...headers, [config.authName]: secret };
    if (config.method === 'POST') headers['Content-Type'] = 'application/json';
    options = { method: config.method, body: config.body || undefined };
  }
  const data = await query(fetcher, url, { ...options, headers }, signal,
    config.type === 'new-api-key' ? 'key-endpoint' : 'server');
  if (!data || typeof data !== 'object' || data.success === false || data.isValid === false) throw failure('data');
  if (config.type === 'new-api' || config.type === 'new-api-key') return newApiMetrics(config, data);
  if (config.type === 'sub2api') return sub2ApiMetrics(data);
  return metrics(['balance', 'used', 'limit', 'tokens', 'requests'].map((kind) => [kind, atPath(data, config[kind]),
    ['tokens', 'requests'].includes(kind) ? '' : config.unit])).map((item) => {
    if (!config.scope || ['tokens', 'requests'].includes(item.kind)) return item;
    return { ...item, scope: config.scope, kind: config.scope === 'key' && item.kind === 'balance' ? 'remaining' : item.kind };
  });
}

// 月度账单使用 OpenAI 的 UTC 口径，分页时保留原始时间和项目范围。
async function openAiBuckets(config, secret, fetcher, signal, month, resource) {
  const url = new URL(resource, OPENAI);
  url.searchParams.set('start_time', String(Math.floor(month / 1000)));
  url.searchParams.set('bucket_width', '1d');
  url.searchParams.set('limit', '31');
  if (config.projectId) url.searchParams.set('project_ids', config.projectId);
  const seen = new Set();
  const results = [];
  while (true) {
    const page = await query(fetcher, url, { headers: { Accept: 'application/json', Authorization: `Bearer ${secret}` } }, signal);
    if (!Array.isArray(page?.data) || page.data.some((bucket) => !Array.isArray(bucket?.results))) throw failure('data');
    for (const bucket of page.data) results.push(...bucket.results);
    if (page.has_more !== true) return results;
    const next = page.next_page;
    if (typeof next !== 'string' || !next || seen.has(next) || seen.size >= 31) throw failure('data');
    seen.add(next);
    url.searchParams.set('page', next);
  }
}

// 各行均须是合法计数，不能让负数与其他日期相抵后变成看似正常的总量。
function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// 费用和用量各自使用授权报表，有一项成功时保留真实读数并标注另一项不可用。
async function openAiUsage(config, secret, fetcher, signal, now) {
  const date = new Date(now);
  const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const [spend, usage] = await Promise.allSettled([
    openAiBuckets(config, secret, fetcher, signal, month, 'costs'),
    openAiBuckets(config, secret, fetcher, signal, month, 'usage/completions'),
  ]);
  if (spend.status === 'rejected' && usage.status === 'rejected') throw spend.reason;
  const costs = new Map();
  let hasCosts = spend.status === 'fulfilled';
  for (const row of spend.value || []) {
    const unit = responseUnit(row?.amount?.currency, '').toUpperCase();
    const value = apiMetricNumber(row?.amount?.value);
    const total = (costs.get(unit) || 0) + value;
    if (!unit || value === null || !Number.isFinite(total)) { hasCosts = false; break; }
    costs.set(unit, total);
  }
  if (spend.value?.length === 0) costs.set('USD', 0);
  const values = hasCosts ? [...costs].map(([unit, value]) => ['cost', value, unit]) : [];
  let hasTokens = usage.status === 'fulfilled', hasRequests = hasTokens;
  if (usage.status === 'fulfilled') {
    let tokens = 0, requests = 0;
    for (const row of usage.value) {
      const input = apiMetricNumber(row?.input_tokens), output = apiMetricNumber(row?.output_tokens);
      const calls = apiMetricNumber(row?.num_model_requests);
      if (validCount(input) && validCount(output) && validCount(tokens + input + output)) tokens += input + output;
      else hasTokens = false;
      if (validCount(calls) && validCount(requests + calls)) requests += calls;
      else hasRequests = false;
    }
    if (hasTokens) values.push(['tokens', tokens]);
    if (hasRequests) values.push(['requests', requests]);
  }
  return { metrics: metrics(values), partial: !hasCosts || !hasTokens || !hasRequests, period: utcUsageMonth(month) };
}

// 执行一次只读查询，设置、测试和自动刷新复用这条路径。
export async function readApiUsage(config, secret, { fetch: fetcher, signal, now = Date.now() }) {
  const deadline = AbortSignal.timeout(15000);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const reading = config.type === 'openai'
    ? await openAiUsage(config, secret, fetcher, combined, now)
    : { metrics: await relayUsage(config, secret, fetcher, combined) };
  if (!reading.metrics.length) throw failure('data');
  return { ...reading, capturedAt: now };
}
