import fs from 'node:fs/promises';
import path from 'node:path';
import { dayKey, normalizeTimeZone } from '../shared/time.js';

const NON_SPEND_UNIT = /%|percent|tokens?|tkns?|requests?|令牌|トークン|토큰/i;
const MAX_SAMPLES = 16;

// 从钱包和 Key 总额度中提取可信读数，窗口、占位值与请求计数继续保留在原报表中。
function relayReading(config, metrics) {
  const custom = config.type === 'custom';
  const usable = metrics.filter(({ kind, unit, window, scope, value }) => !window && !NON_SPEND_UNIT.test(unit)
    && (kind === 'balance' || value >= 0)
    && (custom ? config.meter?.includes(kind === 'remaining' ? 'balance' : kind) : !!scope));
  const wallet = usable.find(({ kind }) => kind === 'balance');
  const remaining = usable.find(({ kind, scope }) => kind === 'remaining' && scope === 'key');
  // 有些 New API 站点同时返回账户钱包和 Key 数据，优先使用 Key 自身的累计值。
  const used = usable.find(({ kind, scope }) => kind === 'used' && scope === 'key') || usable.find(({ kind }) => kind === 'used');
  const counter = used || remaining || wallet;
  const limit = counter?.kind === 'remaining' ? metrics.find((item) => item.kind === 'limit' && !item.window
    && item.scope === counter.scope && item.unit === counter.unit)?.value : undefined;
  return { counter: counter && { ...counter, ...(limit !== undefined ? { limit } : {}) }, balance: wallet || remaining || null };
}

// 同日小计只合并计量方法、范围和单位相同的已观测增量。
function sameMeter(before, after) {
  return before && after && before.kind === after.kind && before.scope === after.scope && before.unit === after.unit
    && before.basis === after.basis;
}

// 累计回退、余额上涨、Key 上限或计量变化只建立新基线，避免把重置或充值当消费。
function difference(before, after) {
  if (!sameMeter(before, after) || before.limit !== after.limit) return null;
  const value = (after.value - before.value) * (after.kind === 'used' ? 1 : -1);
  return Number.isFinite(value) && value >= 0 ? { ...after, value: Math.max(0, value) } : null;
}

// 请求完成时间用于开始基线，查询发出时间用于确认请求位于完成边界之后。
export function observeRelay(state, config, reading, since, zone) {
  const { counter, balance } = relayReading(config, reading.metrics);
  const { capturedAt: at } = reading;
  const previous = state.sample;
  const delta = previous && since >= previous.at && at >= since ? difference(previous.counter, counter) : null;
  const sample = { counter: counter || null, since, at, zone, series: (previous?.series || 0) + (delta ? 0 : 1) };
  const day = dayKey(at, zone);
  const today = state.today;
  if (today && (today.zone !== zone || today.day !== day || (counter && !sameMeter(today.amount, counter))))
    state.today = null;
  // 任一个查询跨过午夜时无法定位差值发生的日期，留给同日的下一对读数。
  if (delta && previous.zone === zone && previous.since >= (state.dailyAfter || 0)
    && dayKey(previous.since, zone) === day && dayKey(since, zone) === day) {
    const value = (state.today?.amount.value ?? 0) + delta.value;
    if (Number.isFinite(value)) state.today = { zone, day, amount: { ...delta, value } };
  }
  state.balance = balance;
  state.sample = sample;
  // 仅在内存里保留短序列，为较晚到达的开始事件找回真正开始前的读数。
  state.samples = [...(state.samples || (previous ? [previous] : [])), sample].slice(-MAX_SAMPLES);
  return sample;
}

// 轮次之间有重置、单位变化或读数中断时，不能从两个刚好同名的端点推导消费。
export function relayTurnAmount(baseline, sample) {
  if (!baseline || !sample || baseline.series !== sample.series) return null;
  const amount = difference(baseline.counter, sample.counter);
  // 累计未变化时服务商可能还没记账，完成通知可显示未知，后续轮询继续更新今日观测。
  return amount?.value > 0 ? amount : null;
}

// 今日估算只在其原统计时区和日期内可见，最近一轮仍可在跨日后查看。
export function relayEstimate(state, now, zone) {
  const { today, last, balance } = state;
  return {
    last: last || null,
    today: today?.zone === zone && today.day === dayKey(now, zone) ? today.amount : null,
    balance: balance || null,
  };
}

// 只恢复可公开的数值字段，旧版或损坏的可选观测记录不会妨碍正常查询。
function savedMetric(metric, kinds) {
  if (!kinds.includes(metric?.kind) || !Number.isFinite(metric.value)
    || typeof metric.unit !== 'string' || metric.unit.length > 12 || NON_SPEND_UNIT.test(metric.unit)
    || (metric.scope !== undefined && !['key', 'account'].includes(metric.scope))) return null;
  const { kind, value, unit, scope, limit, basis } = metric;
  return { kind, value, unit, ...(scope ? { scope } : {}), ...(basis === 'actual-cost' ? { basis } : {}),
    ...(Number.isFinite(limit) ? { limit } : {}) };
}

// 本地时钟和值均从观测文件读取时校验，不把不完整的记录当作新读数。
function savedTimestamp(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 8.64e15;
}

// 按密文版本绑定小型观测缓存，即使更换或删除来源后退出也不会串用旧读数。
export async function loadRelayObservations(file, entries) {
  const data = JSON.parse(await fs.readFile(file, 'utf8'));
  if (data?.version !== 1 || !data.sources || typeof data.sources !== 'object' || Array.isArray(data.sources))
    throw new Error('无效的中转站观测缓存版本');
  for (const [id, entry] of entries) {
    if (!entry.relay) continue;
    const saved = data.sources[id];
    if (saved?.stamp !== entry.stamp) continue;
    const { sample, today, last } = saved;
    const kinds = ['used', 'balance', 'remaining'];
    const counter = savedMetric(sample?.counter, kinds);
    if (savedTimestamp(sample?.since) && savedTimestamp(sample.at) && sample.at >= sample.since
      && Number.isSafeInteger(sample.series) && normalizeTimeZone(sample.zone) !== 'system') {
      const { since, at, zone, series } = sample;
      entry.relay.sample = { since, at, zone, series, counter };
    }
    const daily = savedMetric(today?.amount, kinds);
    if (daily?.value >= 0 && normalizeTimeZone(today.zone) !== 'system' && /^\d{4}-\d{2}-\d{2}$/.test(today.day)) {
      entry.relay.today = { zone: today.zone, day: today.day, amount: daily };
    }
    const turn = savedMetric(last?.amount, kinds);
    if (savedTimestamp(last?.endedAt) && ['unknown', 'unavailable', 'estimated'].includes(last.status)) {
      entry.relay.last = { endedAt: last.endedAt, status: turn?.value > 0 ? 'estimated'
        : last.status === 'unavailable' ? 'unavailable' : 'unknown', amount: turn?.value > 0 ? turn : null };
    }
    entry.relay.balance = savedMetric(saved.balance, ['balance', 'remaining']);
  }
}

// 只写本日、最近一轮和一条基线。磁盘文件不含地址、凭据、会话标识或模型价格。
export async function saveRelayObservations(file, entries) {
  const sources = {};
  for (const [id, { stamp, relay }] of entries) {
    if (!relay?.sample && !relay?.last) continue;
    const { sample, today, last, balance } = relay;
    sources[id] = { stamp, sample, today, last, balance };
  }
  const temporary = file + '.tmp';
  try {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    await fs.writeFile(temporary, JSON.stringify({ version: 1, sources }), { mode: 0o600, flush: true });
    await fs.rename(temporary, file);
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
