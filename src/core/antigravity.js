import fs from 'node:fs/promises';
import path from 'node:path';
import { dayKey, midnight } from '../shared/time.js';

export const ANTIGRAVITY = 'antigravity';
export const ANTIGRAVITY_SOURCE = 'Antigravity';
export const ANTIGRAVITY_POLL_MS = 2000;
export const ANTIGRAVITY_FRESH_MS = 25000;
const WINDOW_MINUTES = new Map([['每周', 10080], ['5 小时', 300]]);
const SNAPSHOT_FILE = 'sidecar_data/gemini-companion/bridge/data/snapshot.json';

// Sidecar publishes the file atomically. Import only the fields used by the app.
export async function readAntigravitySnapshot(home, now = Date.now()) {
  const { updatedAt, active, quota, usage } = JSON.parse(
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
  const counts = usage.map((row) => {
    if (!row || typeof row.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(row.day)
      || typeof row.model !== 'string' || !row.model.trim() || row.model.length > 120
      || ![row.input, row.cache, row.output].every((count) => Number.isSafeInteger(count) && count >= 0)
      || !Number.isSafeInteger(row.input + row.cache + row.output))
      throw new Error('Antigravity 用量格式无效');
    const date = new Date(`${row.day}T00:00:00Z`);
    if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== row.day || date.getUTCFullYear() === 0)
      throw new Error('Antigravity 用量日期无效');
    return { day: row.day, model: row.model.trim(), input: row.input, cache: row.cache, output: row.output };
  });
  return {
    updatedAt,
    quota: buckets.size ? { capturedAt: updatedAt, source: 'Gemini Companion', buckets: [...buckets.values()] } : null,
    usage: counts,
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

// Sidecar dates and model totals don't include request timestamps or session totals.
export function antigravityUsageRows(home, rows, { timezone, retentionDays }) {
  const earliest = retentionDays ? dayKey(Date.now() - retentionDays * 86400000, timezone) : '';
  const dates = new Map();
  return rows.filter(({ day }) => day >= earliest).map(({ day, model, input, cache, output }) => {
    if (!dates.has(day)) dates.set(day, midnight(day, timezone));
    return {
      key: `antigravity:${JSON.stringify([home, day, model])}`,
      home, account: '', thread: day, parent: '', turn: '', time: dates.get(day),
      model, tier: '', project: ANTIGRAVITY_SOURCE, source: ANTIGRAVITY_SOURCE, kind: 'aggregate',
      input_tokens: input + cache, cached_input_tokens: cache, cache_write_input_tokens: 0,
      output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + cache + output,
    };
  });
}
