import { BUILTIN_PRICES } from '../shared/pricing.js';
import { createHash } from 'node:crypto';
import { quotaFromEvent } from './quota.js';
// 账本任务状态与实时提醒识别同一组日志结果。
export const TASK_END_EVENTS = Object.freeze(['task_complete', 'turn_aborted', 'error', 'task_failed']);
const FIELDS = [
  'input_tokens',
  'cached_input_tokens',
  'cache_write_input_tokens',
  'output_tokens',
  'reasoning_output_tokens',
  'total_tokens',
];
// 用稳定摘要保存内部身份，账本无需保存原始账户标识。
export function digest(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}
// 完整保留 token 的包含关系，缓存和推理只作分项，不重复加入总量。
export function tokens(raw = {}) {
  const value = {};
  for (const k of FIELDS) value[k] = Number.isSafeInteger(raw[k]) && raw[k] >= 0 ? raw[k] : 0;
  if (!Object.hasOwn(raw, 'total_tokens')) value.total_tokens = value.input_tokens + value.output_tokens;
  return value;
}
// 文件偏移的配套解析状态可持久化，恢复扫描时不会丢失模型或累计基线。
export function parserState() {
  return {
    thread: '',
    session: '',
    parent: '',
    account: '',
    model: '未知模型',
    tier: 'unknown',
    project: '',
    source: '主任务',
    started: 0,
    boundary: null,
    total: null,
    turn: '',
    latestTurn: '',
    latestTurnAt: 0,
    latestTurnBoundary: false,
    status: 'unknown',
    lastAt: 0,
    quota: null,
    issues: 0,
  };
}
// Codex 为进行中的父轮次补写中断边界时，只带开始时间，不写结束时间、耗时或错误。
function isForkInterruption(p) {
  return p.type === 'turn_aborted' && p.reason === 'interrupted'
    && p.completed_at == null && p.duration_ms == null && p.error == null;
}
// 用子代理起始序号、会话创建时间和轮次原始时间识别继承记录。
export function isInheritedEvent(event, state, timestamp = Date.parse(event?.timestamp)) {
  if (state.boundary !== null && Number(event?.ordinal) < state.boundary) return true;
  if (!state.parent) return false;
  if (timestamp < state.started) return true;
  if (state.source !== '主任务' || event?.type !== 'event_msg') return false;
  const p = event?.payload;
  if (p?.type !== 'task_started' && p?.type !== 'task_complete' && p?.type !== 'turn_aborted') return false;
  // 旧式分支会重写日志外层时间，协议内部的时间仍是父轮次的原始 Unix 秒数。
  const occurredAt = p.completed_at ?? p.started_at;
  if (!Number.isSafeInteger(occurredAt) || occurredAt <= 0) return false;
  const createdAt = Math.floor(state.started / 1000);
  // 同秒的真实停止带结束时间，只有补写的中断边界可在同秒认定为继承。
  return occurredAt < createdAt || (occurredAt === createdAt && isForkInterruption(p));
}
// 当前轮次以实际开始或轮次上下文为准，迟到的旧请求不能覆盖已经开始的新任务。
function observeLatestTurn(state, turn, timestamp, boundary = false) {
  if (!turn || !Number.isFinite(timestamp)) return;
  if (state.latestTurnBoundary && !boundary) return;
  if ((boundary && !state.latestTurnBoundary) || timestamp >= (state.latestTurnAt || 0)) {
    state.latestTurn = String(turn);
    state.latestTurnAt = timestamp;
    state.latestTurnBoundary = boundary;
  }
}
// 合法时间戳外的记录不参加日统计，避免被误放到今天。
export function parseUsageEvent(event, state, homeId) {
  const p = event?.payload || {},
    timestamp = Date.parse(event?.timestamp),
    kind = event?.type;
  if (kind === 'session_meta') {
    const thread = String(p.id || p.thread_id || p.session_id || '');
    // 旧式分支会在自己的首行后复制父会话元数据，账本需要保留分支的身份和创建时间。
    if (state.thread && state.parent && thread !== state.thread) return {};
    state.thread = thread;
    state.session = String(p.session_id || state.thread);
    state.parent = String(p.parent_thread_id || p.forked_from_id || '');
    state.account = p.creator_account_id ? digest(p.creator_account_id) : '';
    state.project = typeof p.cwd === 'string' ? p.cwd : '';
    state.started = Date.parse(p.timestamp || event.timestamp) || 0;
    state.boundary = Number.isFinite(p.subagent_history_start_ordinal)
      ? p.subagent_history_start_ordinal
      : null;
    state.source = typeof p.source === 'object' ? '子代理' : '主任务';
    return {};
  }
  if (kind === 'turn_context') {
    if (p.model) state.model = p.model;
    if (p.turn_id) state.turn = p.turn_id;
    if (p.service_tier) state.tier = p.service_tier;
    if (!isInheritedEvent(event, state, timestamp)) observeLatestTurn(state, p.turn_id, timestamp, true);
    return {};
  }
  if (p.type === 'thread_settings_applied') {
    const settings = p.thread_settings || {};
    if (settings.model) state.model = settings.model;
    if (settings.service_tier) state.tier = settings.service_tier;
    return {};
  }
  const inherited = isInheritedEvent(event, state, timestamp);
  if (Number.isFinite(timestamp) && !inherited) state.lastAt = Math.max(state.lastAt || 0, timestamp);
  if (p.type === 'task_started') {
    if (!inherited) {
      state.turn = String(p.turn_id || '');
      observeLatestTurn(state, state.turn, timestamp, true);
      state.status = 'working';
    }
    return {};
  }
  if (TASK_END_EVENTS.includes(p.type)) {
    if (inherited) {
      // 同秒复制的开始记录可能先标记为运行中，补写边界只撤销同一父轮次的状态。
      if (state.parent && state.source === '主任务' && state.status === 'working'
        && p.turn_id && p.turn_id === state.turn && isForkInterruption(p)) state.status = 'unknown';
      return {};
    }
    state.status =
      p.type === 'task_complete' ? 'complete' : p.type === 'turn_aborted' ? 'cancelled' : 'error';
    observeLatestTurn(state, p.turn_id || state.turn, timestamp);
    return {
      task: {
        thread: state.thread,
        turn: p.turn_id || state.turn,
        status: state.status,
        time: timestamp,
        model: state.model,
        project: state.project,
        parent: state.parent,
        source: state.source,
      },
    };
  }
  let raw, recordKind, id;
  let turn = state.turn;
  if (kind === 'token_usage_record' && p.usage) {
    raw = tokens(p.usage);
    recordKind = p.turn_token_usage && p.thread_token_usage ? 'canonical' : 'request';
    id = p.response_id
      ? `response:${p.response_id}`
      : `record:${state.thread}:${event.ordinal ?? timestamp}`;
    if (p.thread_id && state.thread && p.thread_id !== state.thread) return {};
    // 请求按自身轮次入账。已有明确开始边界时，迟到的旧请求不能改写后续累计快照的轮次。
    if (p.turn_id) turn = String(p.turn_id);
    if (!inherited) {
      observeLatestTurn(state, p.turn_id, timestamp);
      if (!state.latestTurnBoundary && state.latestTurn) state.turn = state.latestTurn;
    }
  } else if (p.type === 'token_count') {
    const quota = quotaFromEvent(event);
    if (quota && (!state.quota || quota.capturedAt > state.quota.capturedAt)) state.quota = quota;
    const total = p.info?.total_token_usage;
    if (!total) return {};
    const next = tokens(total),
      previous = state.total;
    state.total = next;
    if (previous && next.total_tokens === previous.total_tokens) return {};
    const reset = previous && next.total_tokens < previous.total_tokens;
    if (reset) state.issues++;
    raw = Object.fromEntries(
      FIELDS.map((k) => [k, Math.max(0, next[k] - (previous && !reset ? previous[k] : 0))]),
    );
    recordKind = 'delta';
    id = `delta:${state.thread}:${state.turn}:${timestamp}:${next.total_tokens}`;
  } else return {};
  if (inherited || !Number.isFinite(timestamp) || !raw.total_tokens) return {};
  return {
    usage: {
      key: digest(`${state.account || homeId}:${id}`),
      home: homeId,
      account: state.account,
      thread: state.thread,
      parent: state.parent,
      turn,
      time: timestamp,
      model: state.model,
      tier: state.tier,
      project: state.project,
      source: state.model === 'codex-auto-review' ? '自动审核' : state.source,
      kind: recordKind,
      ...raw,
    },
  };
}
// 日志可能用不同名称记录相同速度。未记录档位只在估价时按标准档处理。
const FAST_TIERS = ['priority', 'fast'];
const STANDARD_TIERS = ['default', 'auto', 'standard'];
// 筛选使用与计价相同的别名集合，保留导出所需的原始速度名称。
export function matchingTiers(tier) {
  if (FAST_TIERS.includes(tier)) return FAST_TIERS;
  if (STANDARD_TIERS.includes(tier)) return STANDARD_TIERS;
  return [tier];
}

// 用同一条计价路径生成金额与缺价原因，确保账本明细能解释汇总金额。
export function priceUsage(row, prices = {}) {
  const history = Object.hasOwn(BUILTIN_PRICES, row.model) ? BUILTIN_PRICES[row.model] : null;
  const configured = Object.hasOwn(prices, row.model) ? prices[row.model] : null;
  if (!history && !configured) {
    if (row.model === 'codex-auto-review') return { amount: null, reason: 'auto-review' };
    if (!row.model || row.model === '未知模型') return { amount: null, reason: 'missing-model' };
    return { amount: null, reason: 'missing-price' };
  }
  // 选择请求发生时的历史费率。指定了生效日期的用户费率仍只覆盖生效后的用量。
  const builtin = history?.find((rate) =>
    row.time >= Date.parse(rate.effective) && (!rate.until || row.time < Date.parse(rate.until)),
  );
  const custom = configured?.effective && row.time < Date.parse(configured.effective) ? null : configured;
  const price = custom ? { ...(builtin || history?.at(-1)), ...custom } : builtin;
  if (!price) return { amount: null, reason: 'price-period' };
  const long = price.longThreshold && row.input_tokens > price.longThreshold;
  const fast = FAST_TIERS.includes(row.tier);
  // 已知档位按各自上线日期核对，自定义快速倍率可以覆盖内置规则。
  const tierFrom = row.tier === 'ultrafast'
    ? price.ultrafastFrom
    : fast && custom?.fast === undefined
      ? (long && price.fastLongFrom) || price.fastFrom
      : undefined;
  if (tierFrom && row.time < tierFrom) return { amount: null, reason: 'tier-price' };
  // 按用量发生的时间计算极速优惠，过期后查看历史仍使用当时的倍率。
  const promotion = price.ultrafastPromotion;
  const ultrafast = promotion && row.time < promotion.endsAt ? promotion.multiplier : price.ultrafast;
  // 默认选择和缺失记录允许按标准档估算，明确记录的其他档位需要适用费率。
  const standard = !row.tier || row.tier === 'unknown' || STANDARD_TIERS.includes(row.tier);
  // Batch 和 Flex 各自匹配费率，避免把批处理的折扣套到 Flex 请求上。
  const discounted = row.tier === 'batch' || row.tier === 'flex';
  const multiplier =
    row.tier === 'ultrafast'
      ? ultrafast
      : fast
        ? price.fast
        : discounted
          ? price[row.tier]
          : standard ? 1 : undefined;
  if (multiplier === undefined) return { amount: null, reason: 'tier-price' };
  const amount =
    ((Math.max(0, row.input_tokens - row.cached_input_tokens - row.cache_write_input_tokens) *
      price.input *
      (long ? 2 : 1) +
      row.cached_input_tokens * price.cached * (long ? 2 : 1) +
      row.cache_write_input_tokens * (price.cacheWrite ?? price.input) * (long ? 2 : 1) +
      row.output_tokens * price.output * (long ? 1.5 : 1)) /
      1e6) *
    (multiplier ?? 1);
  return { amount, reason: null };
}
// 保留直接查询金额的接口，无法估算时返回 null。
export function estimateCost(row, prices = {}) {
  return priceUsage(row, prices).amount;
}
