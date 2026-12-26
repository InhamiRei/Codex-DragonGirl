import { parameter } from '../shared/plugins.js';
import { activeWindow, calendar, MINUTE } from './plugin-clock.js';

// 缺失和无限额度都不能参与数值比较。
function compare(n, op, target) {
  if (!Number.isFinite(n)) return false;
  switch (op) {
    case 'lt':
      return n < target;
    case 'lte':
      return n <= target;
    case 'eq':
      return n === target;
    case 'gte':
      return n >= target;
    case 'gt':
      return n > target;
    default:
      return false;
  }
}

// 每个事件只判断一次。显式的冷却和每日上限始终约束自动提醒。
export function matchesRule(rule, settings, context, stats, random = Math.random) {
  const { now, zone, metrics, quota, character } = context;
  const when = calendar(now, zone);
  if (!activeWindow(rule, settings, when)) return false;
  const results = [];
  for (const condition of rule.conditions ?? []) {
    const { type, op } = condition;
    const value = parameter(condition.value, settings);
    const daily = stats?.day === when.day ? stats.hits : 0;
    if (type === 'enabled') results.push(value === true);
    else if (type === 'cooldown' && !op) {
      if (stats && now - stats.last < value * MINUTE) return false;
    } else if (type === 'daily' && !op) {
      if (daily >= value) return false;
    } else if (type === 'hours' || type === 'days') results.push(activeWindow(condition, settings, when));
    else if (type === 'character') results.push(character === value);
    else if (type === 'chance') results.push(random() * 100 < value);
    else if (type === 'quota') results.push(compare(quota, op ?? 'lte', value));
    else if (type === 'cooldown') results.push(!stats || compare((now - stats.last) / MINUTE, op, value));
    else if (type === 'daily') results.push(compare(daily, op, value));
    else results.push(compare(metrics[type], op ?? 'gte', value));
  }
  return !results.length || (rule.match === 'any' ? results.some(Boolean) : results.every(Boolean));
}

// 真实窗口按额度桶和重置周期区分，避免展示时合成的无限值参与判断。
export function quotaWindows(quota, now = Date.now()) {
  if (!Number.isFinite(quota?.capturedAt) || now - quota.capturedAt > 120000) return [];
  return quota.buckets.flatMap((bucket) =>
    bucket.windows
      .filter((w) => !w.isUnlimited && Number.isFinite(w.remaining))
      .map((w) => ({ window: [quota.accountId, bucket.id, w.id, w.resetsAt], value: w.remaining }))
  );
}

// 低额度首次满足后锁定当前周期，恢复留出三个百分点缓冲，避免阈值附近反复弹出。
export function quotaChanged(rule, settings, prior, current) {
  const conditions = rule.conditions?.filter((c) => c.type === 'quota') ?? [];
  if (!conditions.length) return prior.value !== undefined && prior.value !== current;
  let crossed = false;
  prior.locks ??= [];
  for (const [i, c] of conditions.entries()) {
    const limit = parameter(c.value, settings);
    const op = c.op ?? 'lte';
    if (compare(current, op, limit)) {
      if (!prior.locks[i]) crossed = true;
      prior.locks[i] = true;
    } else if (op === 'eq' || Math.abs(current - limit) > 3) prior.locks[i] = false;
  }
  return crossed;
}
