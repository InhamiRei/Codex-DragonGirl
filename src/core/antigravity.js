import fs from 'node:fs/promises';
import path from 'node:path';
import { dayKey, midnight } from '../shared/time.js';

export const ANTIGRAVITY = 'antigravity';
export const ANTIGRAVITY_SOURCE = 'Antigravity';
export const ANTIGRAVITY_POLL_MS = 2000;
export const ANTIGRAVITY_FRESH_MS = 25000;
const WINDOW_MINUTES = new Map([['每周', 10080], ['5 小时', 300]]);
const SNAPSHOT_FILE = 'sidecar_data/gemini-companion/bridge/data/snapshot.json';

function usageCounts(row) {
  const { input, cache, output } = row ?? {};
  if (![input, cache, output].every((count) => Number.isSafeInteger(count) && count >= 0)
    || !Number.isSafeInteger(input + cache + output))
    throw new Error('Antigravity 用量格式无效');
  return { input, cache, output };
}

function timedUsage(row) {
  if (!row || typeof row.model !== 'string' || !row.model.trim() || row.model.length > 120)
    throw new Error('Antigravity 模型格式无效');
  const model = row.model.trim();
  const counts = usageCounts(row);
  if (row.buckets !== undefined) {
    if (!Array.isArray(row.buckets)) throw new Error('Antigravity 用量分桶无效');
    const times = new Set();
    const buckets = row.buckets.map((bucket) => {
      const time = bucket?.time;
      if (!Number.isSafeInteger(time) || time <= 0 || time > 8.64e15 || times.has(time))
        throw new Error('Antigravity 用量时间无效');
      times.add(time);
      return { time, model, ...usageCounts(bucket) };
    });
    for (const field of ['input', 'cache', 'output'])
      if (buckets.reduce((total, bucket) => total + bucket[field], 0) !== counts[field])
        throw new Error('Antigravity 用量分桶与总量不符');
    return buckets;
  }
  if (typeof row.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.day))
    throw new Error('Antigravity 用量日期无效');
  const date = new Date(`${row.day}T00:00:00Z`);
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== row.day || date.getUTCFullYear() === 0)
    throw new Error('Antigravity 用量日期无效');
  return [{ day: row.day, model, ...counts }];
}

// Sidecar publishes the file atomically. Import only the fields used by the app.
export async function readAntigravitySnapshot(home, now = Date.now()) {
  const { updatedAt, active, quota, usage, usageComplete, usageSessions, recentSessions } = JSON.parse(
    await fs.readFile(path.join(home, SNAPSHOT_FILE), 'utf8'),
  );
  if (!Number.isSafeInteger(updatedAt) || updatedAt <= now - ANTIGRAVITY_FRESH_MS
    || updatedAt > now + ANTIGRAVITY_POLL_MS || !Array.isArray(quota) || !Array.isArray(usage))
    throw new Error('Antigravity 快照缺失或已过期');

  const buckets = new Map();
  for (const row of quota) {
    if (!row || typeof row.group !== 'string' || !row.group || typeof row.window !== 'string'
      || !row.window || !Number.isFinite(row.remaining) || row.remaining < 0 || row.remaining > 1) continue;
    if (!buckets.has(row.group)) buckets.set(row.group, { id: row.group, name: row.group, windows: [] });
    const windows = buckets.get(row.group).windows;
    if (windows.some(({ id }) => id === row.window)) continue;
    windows.push({
      id: row.window,
      label: row.window,
      minutes: WINDOW_MINUTES.get(row.window) ?? null,
      remaining: row.remaining * 100,
      usedPercent: (1 - row.remaining) * 100,
      resetsAt: Number.isSafeInteger(row.resetAt) && row.resetAt > 0 && row.resetAt < 8.64e15 ? row.resetAt : null,
    });
  }
  // Older sidecars publish session counts but lack the explicit stale-data flag.
  const complete = (usageComplete === true || usageComplete === undefined)
    && Number.isSafeInteger(usageSessions) && usageSessions >= 0 && usageSessions === recentSessions;
  return {
    updatedAt,
    quota: buckets.size ? { capturedAt: updatedAt, source: 'Gemini Companion', buckets: [...buckets.values()] } : null,
    usage: complete ? usage.flatMap(timedUsage) : null,
    task: typeof active?.id === 'string' && active.id
      ? { thread: active.id, status: antigravityTaskState(active), lastAt: updatedAt } : null,
  };
}

function antigravityTaskState({ status, waitingForUser, terminationReason }) {
  if (waitingForUser === true || (typeof status === 'string' && status.includes('WAITING'))) return 'waiting';
  if (status === 'CASCADE_RUN_STATUS_RUNNING') return 'working';
  const reason = String(terminationReason ?? '').replace(/^EXECUTOR_TERMINATION_REASON_/, '');
  if (['ERROR', 'MAX_TOKEN_BUDGET_EXCEEDED'].includes(reason)) return 'error';
  if (['NO_TOOL_CALL', 'TERMINAL_STEP_TYPE'].includes(reason)) return 'complete';
  return 'unknown';
}

export function antigravityRetentionCutoff(days, timezone, now = Date.now()) {
  const date = new Date(`${dayKey(now, timezone)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return midnight(date.toISOString().slice(0, 10), timezone);
}

export function antigravityUsageRows(home, rows, { timezone = 'Asia/Shanghai', retentionDays }) {
  // Daily totals from the original sidecar cannot be split across a different time zone.
  if (rows.some(({ day }) => day !== undefined)) {
    const systemZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (Intl.DateTimeFormat('en', { timeZone: timezone }).resolvedOptions().timeZone !== systemZone)
      return null;
  }
  const earliest = retentionDays > 0 ? antigravityRetentionCutoff(retentionDays, timezone) : -Infinity;
  const dates = new Map();
  return rows.flatMap(({ day, time, model, input, cache, output }) => {
    if (day !== undefined) {
      if (!dates.has(day)) dates.set(day, midnight(day, timezone));
      time = dates.get(day);
    }
    if (time < earliest) return [];
    return [{
      key: `antigravity:${JSON.stringify([home, time, model])}`,
      home, account: '', thread: '', parent: '', turn: '', time,
      model, tier: '', project: ANTIGRAVITY_SOURCE, source: ANTIGRAVITY_SOURCE, kind: 'aggregate',
      input_tokens: input + cache, cached_input_tokens: cache, cache_write_input_tokens: 0,
      output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + cache + output,
    }];
  });
}
