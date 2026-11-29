import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const address = process.env.ANTIGRAVITY_LS_ADDRESS;
const token = process.env.ANTIGRAVITY_CSRF_TOKEN;
const dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
if (!address || !token || !dataDir) {
  console.error('请通过 Antigravity 启动 Gemini 桌宠 sidecar。');
  process.exit(1);
}

const languageServer = new URL('http://' + address);
if (!['127.0.0.1', 'localhost', '[::1]'].includes(languageServer.hostname) ||
    !languageServer.port || languageServer.username || languageServer.password ||
    languageServer.pathname !== '/' || languageServer.search || languageServer.hash) {
  console.error('Antigravity 提供的语言服务地址应为本机回环地址。');
  process.exit(1);
}

async function rpc(method, body = {}) {
  const endpoint = new URL('/exa.language_server_pb.LanguageServerService/' + method, languageServer);
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-codeium-csrf-token': token },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error(method + ' HTTP ' + response.status);
  return response.json();
}

function collectQuotas(value, group = '') {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(item => collectQuotas(item, group));

  const label = value.displayName || value.name || value.title || group;
  if ('remainingFraction' in value) {
    const fraction = value.remainingFraction;
    const remaining = fraction == null || fraction === '' ? NaN : Number(fraction);
    if (value.disabled || !Number.isFinite(remaining) || remaining < 0 || remaining > 1) return [];
    const duration = value.window ?? value.windowDuration ?? value.period ?? value.resetPeriod ?? value.duration;
    const windowSeconds = typeof duration === 'object' ? Number(duration?.seconds) : NaN;
    const hint = [typeof duration === 'object' ? '' : duration, label, value.bucketId, value.quotaBucketKey].join(' ');
    let window = label === group ? '额度' : label || '额度';
    if (windowSeconds === 18000 || /(?:5[\s_-]*(?:h|hour)|18000s|300m|五小时|5\s*小时)/i.test(hint)) {
      window = '5 小时';
    } else if (windowSeconds === 604800 || /(?:week|604800s|10080m|7[\s_-]*d|周)/i.test(hint)) {
      window = '每周';
    }
    return [{ group: group || label || 'Antigravity', window, remaining, resetAt: Date.parse(value.resetTime) || null }];
  }

  return Object.values(value).flatMap(child => collectQuotas(child, label));
}

async function readAccountState() {
  const [user, quota] = await Promise.all([
    rpc('GetUserStatus').catch(() => null),
    (async () => {
      for (const method of ['RetrieveUserQuotaSummary', 'GetUserQuotaSummary']) {
        const buckets = collectQuotas(await rpc(method).catch(() => null));
        if (buckets.length) return buckets;
      }
      return [];
    })(),
  ]);
  const configs = user?.userStatus?.cascadeModelConfigData?.clientModelConfigs ?? [];
  const labels = new Map();
  const modelQuotas = [];
  for (const config of configs) {
    const id = config.modelOrAlias?.model ?? config.modelOrAlias?.alias;
    const label = config.label ?? config.displayName;
    if (id && label) labels.set(id, label);
    if (label && config.quotaInfo) modelQuotas.push(...collectQuotas(config.quotaInfo, label));
  }
  return { quota: quota.length ? quota : modelQuotas, labels };
}

const localDay = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });

function addUsage(target, time, model, input, cache, output) {
  const key = time + '\u0000' + model;
  const row = target.get(key);
  if (row) {
    row.input += input;
    row.cache += cache;
    row.output += output;
  } else {
    target.set(key, { time, model, input, cache, output });
  }
}

function readTrajectory(steps) {
  const usage = new Map();
  for (const step of steps) {
    const model = step.metadata?.modelUsage;
    const timestamp = Date.parse(step.metadata?.createdAt);
    if (!model || !Number.isFinite(timestamp)) continue;

    const input = Number(model.inputTokens ?? 0);
    const cache = Number(model.cacheReadTokens ?? model.cacheReadInputTokens ?? 0);
    const output = Number(model.outputTokens ?? 0);
    if (![input, cache, output].every(value => Number.isSafeInteger(value) && value >= 0) ||
        input + cache + output === 0) continue;
    // Keep minute totals so the ledger can apply its own time zone.
    addUsage(usage, Math.floor(timestamp / 60000) * 60000,
      model.model ?? step.metadata?.generatorModel ?? '未知模型', input, cache, output);
  }
  return usage;
}

function usageByDay(timedRows) {
  const daily = new Map();
  for (const { time, model, input, cache, output } of timedRows) {
    const day = localDay.format(time);
    const key = day + '\u0000' + model;
    if (!daily.has(key)) daily.set(key, { day, model, input: 0, cache: 0, output: 0, buckets: [] });
    const row = daily.get(key);
    row.input += input;
    row.cache += cache;
    row.output += output;
    row.buckets.push({ time, input, cache, output });
  }
  return [...daily.values()];
}

function recentSessions(summaries) {
  return Object.entries(summaries).map(([id, summary]) => ({
    id,
    status: summary.status || '',
    waitingForUser: (summary.waitingSteps?.length ?? 0) > 0,
    terminationReason: String(summary.latestExecutorTerminationReason || '').replace(/^EXECUTOR_TERMINATION_REASON_/, ''),
    isChild: Boolean(summary.trajectoryMetadata?.parentConversationId),
    updatedAt: Date.parse(summary.lastModifiedTime) || 0,
    focusAt: Math.max(Date.parse(summary.annotations?.lastUserViewTime) || 0, Date.parse(summary.lastUserInputTime) || 0),
    stepCount: Number(summary.stepCount || 0),
  })).sort((left, right) => right.updatedAt - left.updatedAt);
}

async function refresh() {
  const now = Date.now();
  const [response, freshAccount] = await Promise.all([
    rpc('GetAllCascadeTrajectories'),
    now >= nextQuotaCheck ? readAccountState() : null,
  ]);
  if (freshAccount) {
    account = freshAccount;
    nextQuotaCheck = now + 60000;
  }
  const sessions = recentSessions(response.trajectorySummaries ?? {});
  const active = sessions.filter(session => !session.isChild)
    .sort((left, right) => right.focusAt - left.focusAt ||
      Number(right.status === 'CASCADE_RUN_STATUS_RUNNING') - Number(left.status === 'CASCADE_RUN_STATUS_RUNNING'))[0] ?? null;
  const recent = sessions.slice(0, 80);
  const recentIds = new Set(recent.map(session => session.id));
  for (const id of usageCache.keys()) {
    if (!recentIds.has(id)) usageCache.delete(id);
  }

  const usageIsCurrent = session => {
    const entry = usageCache.get(session.id);
    return entry?.stepCount === session.stepCount && entry?.updatedAt === session.updatedAt;
  };
  const stale = recent.filter(session => !usageIsCurrent(session));
  await Promise.all(stale.slice(0, 6).map(async session => {
    try {
      const response = await rpc('GetCascadeTrajectory', { cascadeId: session.id });
      const { trajectory } = response;
      const steps = trajectory?.steps ?? (trajectory && session.stepCount === 0 ? [] : null);
      if (!Array.isArray(steps) || (!steps.length && session.stepCount > 0)) return;
      usageCache.set(session.id, {
        stepCount: session.stepCount,
        updatedAt: session.updatedAt,
        usage: readTrajectory(steps),
      });
    } catch {
      // Keep the last verified steps if this conversation can't be read yet.
    }
  }));

  const usage = new Map();
  for (const entry of usageCache.values()) {
    for (const row of entry.usage.values()) {
      const label = account.labels.get(row.model) ?? row.model.replace(/^MODEL_/, '').replaceAll('_', ' ');
      addUsage(usage, row.time, label, row.input, row.cache, row.output);
    }
  }
  const payload = {
    updatedAt: Date.now(),
    active: active && {
      id: active.id, status: active.status,
      waitingForUser: active.waitingForUser, terminationReason: active.terminationReason,
    },
    quota: account.quota.filter(bucket => bucket.resetAt == null || bucket.resetAt > now),
    usage: usageByDay(usage.values()),
    usageComplete: recent.every(usageIsCurrent),
    usageSessions: usageCache.size,
    recentSessions: recent.length,
  };
  const tmp = join(dataDir, 'snapshot.tmp');
  await writeFile(tmp, JSON.stringify(payload), 'utf8');
  await rename(tmp, join(dataDir, 'snapshot.json'));
}

let account = { quota: [], labels: new Map() };
let nextQuotaCheck = 0;
const usageCache = new Map();

await mkdir(dataDir, { recursive: true });
let disconnected = false;
while (true) {
  try {
    await refresh();
    if (disconnected) console.log('Antigravity 桌宠数据已重新连接。');
    disconnected = false;
  } catch {
    if (!disconnected) console.error('Antigravity 桌宠数据暂不可用，将自动重试。');
    disconnected = true;
  }
  await delay(2500);
}
