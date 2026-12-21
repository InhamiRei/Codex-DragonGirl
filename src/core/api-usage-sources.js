import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { apiUsageCredentialScope, apiUsageSecret, isApiUsageType, normalizeApiUsage, readApiUsage, utcUsageMonth } from './api-usage.js';
import { loadRelayObservations, observeRelay, relayEstimate, relayTurnAmount, saveRelayObservations } from './relay-observations.js';
import { t } from '../shared/i18n.js';
import { resolveTimeZone } from '../shared/time.js';

const REFRESH_MS = 180000;
const BACKOFF_MS = 300000;
const TURN_REFRESH_GAP_MS = 1000;
const TURN_AFTER_MS = 120000;
const INSTANCE_ID = /^[a-f0-9]{20}$/;

// 配置版本关联的是密文摘要，观测缓存无需保存明文地址或认证数据。
function sourceEntry(type, sealed, decoded) {
  const lifetime = new AbortController();
  const relay = type === 'openai' ? null : {};
  const stamp = relay ? createHash('sha256').update(sealed).digest('hex') : null;
  return { type, sealed, lifetime, relay, stamp, decoded };
}

// 开始和结束共用 Codex 原有的实例、会话和轮次身份。
export function usageTurnKey({ home, thread, turn, time }) {
  return JSON.stringify([home, thread, turn || time]);
}

// 同一站点的不同 Key 可能共用钱包，无法确认独立时保守处理重叠轮次。
function mayShareWallet(one, two) {
  if (one === two) return true;
  const a = one.decoded?.config.url, b = two.decoded?.config.url;
  return !a || !b || new URL(a).origin === new URL(b).origin;
}

// 每个 Codex 目录独立配置外部用量，账本、普通配置导出和账户快照不保存凭据。
export class ApiUsageSources extends EventEmitter {
  // 加解密和 HTTP 由主进程注入，隔离测试不读取系统钥匙串或真实账户。
  constructor(directory, { seal, unseal, fetch, clock = Date.now, timezone } = {}) {
    super();
    this.file = path.join(directory, 'api-usage-sources.json');
    this.observationsFile = path.join(directory, 'api-usage-observations.json');
    this.seal = seal;
    this.unseal = unseal;
    this.fetch = fetch;
    this.clock = clock;
    this.entries = new Map();
    this.saved = Promise.resolve();
    this.observationsSaved = Promise.resolve();
    this.timezone = resolveTimeZone(timezone);
    this.turns = new Map();
    this.endedTurns = new Set();
    this.observeAfter = 0;
    this.closing = false;
  }

  // 读取加密记录，实际需要配置或刷新时再访问系统密钥库。
  async load() {
    try {
      const data = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (data?.version !== 1 || !data.sources || typeof data.sources !== 'object' || Array.isArray(data.sources))
        throw new Error('无效的 API 用量配置版本');
      const entries = new Map();
      for (const [id, record] of Object.entries(data.sources)) {
        if (!INSTANCE_ID.test(id) || typeof record?.sealed !== 'string' || !record.sealed
          || !isApiUsageType(record.type)) throw new Error('无效的 API 用量配置记录');
        entries.set(id, sourceEntry(record.type, record.sealed));
      }
      this.entries = entries;
    } catch (error) {
      // 保留无法读取的原文件，后续保存不能用空记录覆盖它。
      if (error.code !== 'ENOENT') this.loadFailure = true;
    }
    if (this.entries.size) {
      try { await loadRelayObservations(this.observationsFile, this.entries); }
      catch (error) {
        // 不能读取的观测文件不覆盖。只有估算缓存受影响，配置和用量仍可使用。
        if (error.code !== 'ENOENT') this.observationsReadFailed = true;
      }
    }
  }

  // 合并短时间内的观测写入，按最新状态原子替换。写盘错误与查询状态无关。
  saveObservations() {
    if (this.observationsReadFailed) return;
    this.observationsDirty = true;
    if (this.savingObservations) return;
    this.savingObservations = true;
    this.observationsSaved = (async () => {
      while (this.observationsDirty) {
        this.observationsDirty = false;
        await saveRelayObservations(this.observationsFile, this.entries).catch(() => {});
      }
      this.savingObservations = false;
    })();
  }

  // 换统计时区后重新建立今日基线，历史轮次仍可查看。
  setTimezone(timezone) {
    if (this.timezone === timezone) return;
    this.timezone = timezone;
    for (const entry of this.entries.values()) if (entry.relay) {
      entry.relay.today = null;
      entry.relay.dailyAfter = this.clock();
    }
    if ([...this.entries.values()].some((entry) => entry.relay?.sample)) this.saveObservations();
  }

  // 系统休眠可能丢失边界或延迟记账，唤醒后开始的新轮次需要新的基线。
  resume() {
    this.observeAfter = this.clock();
    for (const turn of this.turns.values()) this.invalidateTurn(turn);
  }

  // 仅在本进程内缓存已解密的凭据，面板和通知只读取公开数据。
  async unlocked(entry) {
    if (entry.decoded) return entry.decoded;
    try {
      const raw = JSON.parse(await this.unseal(entry.sealed));
      const config = normalizeApiUsage(raw.config);
      if (config.type !== entry.type) throw new Error('API 用量来源类型不符');
      return entry.decoded = { config, secret: apiUsageSecret(config, raw.secret) };
    } catch {
      throw Object.assign(new Error(t('api-usage.error-storage')), { kind: 'storage' });
    }
  }

  // 编辑对话框只接收能公开的字段，凭据输入框始终保持空白。
  async editor(id) {
    if (this.loadFailure) throw new Error(t('api-usage.error-store-file'));
    const entry = this.entries.get(id);
    if (!entry) return { config: null, hasCredential: false };
    try {
      const { config, secret } = await this.unlocked(entry);
      return { config: { ...config }, hasCredential: !!secret };
    } catch {
      return { config: { type: entry.type }, hasCredential: false, locked: true };
    }
  }

  // 原子替换磁盘文件后才发布新配置，多实例同时保存时按顺序提交。
  commit(operation) {
    const job = this.saved.then(async () => {
      if (this.loadFailure) throw new Error(t('api-usage.error-store-file'));
      if (this.closing) throw new Error(t('dashboard.the-app-is-closing'));
      const { id, next, unchanged } = await operation();
      if (unchanged) return;
      const entries = new Map(this.entries);
      if (next) entries.set(id, next);
      else entries.delete(id);
      const sources = Object.fromEntries([...entries].map(([key, { type, sealed }]) => [key, { type, sealed }]));
      try {
        await fs.mkdir(path.dirname(this.file), { recursive: true, mode: 0o700 });
        await fs.writeFile(this.file + '.tmp', JSON.stringify({ version: 1, sources }), { mode: 0o600, flush: true });
        await fs.rename(this.file + '.tmp', this.file);
      } catch {
        await fs.rm(this.file + '.tmp', { force: true }).catch(() => {});
        throw new Error(t('api-usage.error-store-file'));
      }
      const previous = this.entries.get(id);
      this.entries = entries;
      previous?.lifetime.abort();
      if (previous?.relay) {
        for (const [key, turn] of this.turns) if (turn.entry === previous) {
          this.turns.delete(key);
          turn.ticket?.onUpdate?.(null);
        }
        previous.closedTurn?.ticket.onUpdate?.(null);
        this.saveObservations();
      }
      this.emit('update');
    });
    this.saved = job.catch(() => {});
    return job;
  }

  // 只接受已发现实例的标识，来源或认证范围变更时需要相应的新凭据。
  save(id, input) {
    return this.commit(async () => {
      if (!INSTANCE_ID.test(id)) throw new Error(t('api-usage.error-settings'));
      const config = normalizeApiUsage(input);
      const previous = this.entries.get(id);
      let candidate = typeof input.secret === 'string' ? input.secret.trim() : '';
      const reuse = !candidate && config.auth !== 'none';
      const old = previous?.type === config.type ? await this.unlocked(previous).catch((error) => {
        if (reuse) throw error;
        return null;
      }) : null;
      if (reuse && old && apiUsageCredentialScope(old.config) === apiUsageCredentialScope(config)) candidate = old.secret;
      const secret = apiUsageSecret(config, candidate);
      if (old?.secret === secret && JSON.stringify(old.config) === JSON.stringify(config)) return { unchanged: true };
      let sealed;
      try { sealed = await this.seal(JSON.stringify({ config, secret })); }
      catch { throw new Error(t('api-usage.error-storage')); }
      return { id, next: sourceEntry(config.type, sealed, { config, secret }) };
    });
  }

  // 移除只删除本地配置，也能清理由系统密钥库暂时无法解锁的记录。
  remove(id) {
    return this.commit(async () => ({ id, next: null }));
  }

  // 只向监控发布计量结果和稳定的错误类别。
  snapshot(id) {
    const entry = this.entries.get(id);
    if (!entry) return null;
    const reading = entry.reading || null;
    const now = this.clock();
    // 休眠恢复或 UTC 月份切换后，在新读数到达前明确标记缓存，避免把上月账单当成本月。
    const stale = !!reading && (now - reading.capturedAt > 2 * REFRESH_MS || now < reading.capturedAt
      || (entry.type === 'openai' && reading.period !== utcUsageMonth(now)));
    return {
      type: entry.type, scoped: !!entry.decoded?.config.projectId, reading, stale,
      loading: !!entry.pending, error: entry.error || null,
      ...(entry.relay ? { relay: { ...relayEstimate(entry.relay, now, this.timezone),
        enabled: entry.type !== 'custom' || !!(entry.decoded?.config.meter || entry.relay.sample?.counter),
        ...(entry.lastPending ? { last: { status: 'loading' } } : {}) } } : {}),
    };
  }

  // 锁定日志开始前最近的可信读数，之后的周期轮询只更新今日观测。
  beginTurn(task, entry, key) {
    const { time, home, thread } = task;
    const samples = entry.relay.samples || [entry.relay.sample];
    const baseline = samples.findLast((sample) => sample?.counter && sample.at <= time
      && sample.since >= this.observeAfter && time - sample.at <= 2 * REFRESH_MS
      && sample.at > (entry.failedAt ?? -1));
    const turn = { home, thread, entry, key, start: time, baseline, ambiguous: !baseline || !task.turn, unkeyed: !task.turn };
    // 在途的上一轮查询如果也会读到本轮消费，双方都失去独立差分的依据。
    for (const other of this.turns.values()) {
      if (!mayShareWallet(entry, other.entry)) continue;
      if (other.end === undefined || !baseline || other.end >= baseline.since) turn.ambiguous = true;
      // 同批的前后轮次之间已有可信读数时保留该读取边界，否则两轮无法拆分。
      const after = other.entry.relay.samples?.findLast((sample) => sample.since > other.end && sample.at < time);
      if (after && (!other.separatedBy || after.at < other.separatedBy.at)) other.separatedBy = after;
      else if (!after) this.invalidateTurn(other);
      // 同一会话重新开始时舍弃没有结束记录的旧轮次，且不将它当完成处理。
      if (home === other.home && thread === other.thread && other.end === undefined) this.turns.delete(other.key);
    }
    for (const other of this.entries.values()) {
      if (!other.relay || !mayShareWallet(entry, other)) continue;
      const previous = other.closedTurn;
      const endedAt = other.relay.last?.endedAt ?? -1;
      if (previous?.readAt >= time) this.invalidateTurn(previous);
      if (baseline && baseline.since <= (previous?.unconfirmedThrough ?? endedAt)) turn.ambiguous = true;
    }
    this.turns.set(key, turn);
  }

  // 留存未能归属的状态，迟到边界也能撤回仍显示的本轮估算。
  invalidateTurn(turn) {
    turn.ambiguous = true;
    if (turn.result?.status !== 'estimated') return;
    const relay = turn.entry.relay;
    const prior = turn.result;
    turn.result = { ...prior, status: 'unknown', amount: null };
    if (relay.last === prior) {
      relay.last = turn.result;
      this.saveObservations();
      this.emit('update');
    }
    turn.ticket.onUpdate?.(turn.ticket.view());
  }

  // 以时间顺序合并日志边界。先处理整批重叠关系，再安排查询，子代理从不单独收费。
  observeTasks(starts, tasks) {
    const tickets = new Map();
    const ended = [];
    const now = this.clock();
    const boundaries = [...starts.map((task) => ({ task, start: true })), ...tasks.map((task) => ({ task, start: false }))]
      .filter(({ task }) => task.source === '主任务' && Number.isFinite(task.time) && task.time <= now)
      .sort((a, b) => a.task.time - b.task.time || Number(b.start) - Number(a.start));
    for (const { task, start } of boundaries) {
      const entry = this.entries.get(task.home);
      if (!entry?.relay) continue;
      const key = usageTurnKey(task);
      if (this.endedTurns.has(key)) continue;
      let turn = this.turns.get(key);
      if (start) {
        if (!turn) this.beginTurn(task, entry, key);
        continue;
      }
      this.endedTurns.add(key);
      if (!turn) {
        // 从未观测到开始的结束事件仍触发刷新，可能与站点上其他轮次的用量混合。
        turn = { home: task.home, entry, key, ambiguous: true };
        for (const other of this.turns.values()) {
          if (mayShareWallet(entry, other.entry) && !(other.baseline?.since > task.time)) this.invalidateTurn(other);
          if (other.entry === entry && other.thread === task.thread && other.unkeyed && other.end === undefined)
            this.turns.delete(other.key);
        }
        this.turns.set(key, turn);
      }
      turn.end = task.time;
      turn.complete = task.status === 'complete';
      if (task.time < this.observeAfter || task.time < turn.start) turn.ambiguous = true;
      // 只传本进程内的通知句柄，渲染窗口收到的仍是脱敏快照。
      turn.ticket = { view: () => this.turnView(turn), onUpdate: null };
      tickets.set(key, turn.ticket);
      ended.push(turn);
      if ((!entry.relay.last || entry.relay.last.endedAt <= task.time) && !(entry.lastPending?.end > task.time))
        entry.lastPending = turn;
    }
    for (const turn of ended) void this.settleTurn(turn);
    return tickets;
  }

  // 查询前保留真实的等待状态，配置变更后旧通知无法读到新配置。
  turnView(turn) {
    if (this.entries.get(turn.home) !== turn.entry || this.closing) return null;
    const source = this.snapshot(turn.home);
    source.relay.last = turn.result || { status: 'loading' };
    return source;
  }

  // 之前在途的轮询结束后再看查询发出时间；新查询合并并遵守最近失败的退避。
  async refreshAfter({ home, entry, end }) {
    // 更换来源、移除来源和退出都取消属于旧配置的等待。
    const available = () => this.entries.get(home) === entry && !this.closing && !entry.lifetime.signal.aborted;
    const reading = () => {
      const sample = entry.error ? null : entry.relay.sample;
      return sample && (sample.since > end || (entry.confirmedAfter >= end && sample.since >= end)) ? sample : null;
    };
    const backingOff = () => entry.error && this.clock() >= entry.attempt && this.clock() - entry.attempt < BACKOFF_MS;
    if (entry.pending) await entry.pending;
    if (!available()) return null;
    if (reading()) return reading();
    if (backingOff()) return null;
    const elapsed = this.clock() - entry.attempt;
    if (elapsed >= 0 && elapsed < TURN_REFRESH_GAP_MS)
      await delay(TURN_REFRESH_GAP_MS - elapsed, null, { signal: entry.lifetime.signal }).catch(() => {});
    if (!available()) return null;
    if (reading()) return reading();
    if (backingOff()) return null;
    // 等待节流期间可能又有一次普通轮询开始，仍需确认它实际发生在结束边界之后。
    if (entry.pending) {
      await entry.pending;
      if (!available() || backingOff()) return null;
      if (reading()) return reading();
    }
    await this.refreshOne(home, true, Math.max(end, entry.lastPending?.end ?? end));
    return available() ? reading() : null;
  }

  // 只给确有开始、成功结束且可独立归属的轮次估算；今日观测始终由普通采样更新。
  async settleTurn(turn) {
    const { home, entry, end } = turn;
    const refreshed = await this.refreshAfter(turn);
    const sample = turn.separatedBy || refreshed;
    if (this.turns.get(turn.key) === turn) this.turns.delete(turn.key);
    if (this.closing || this.entries.get(home) !== entry) return;
    const fresh = sample && sample.at >= sample.since && sample.at - end <= TURN_AFTER_MS;
    const amount = fresh && turn.complete && !turn.ambiguous ? relayTurnAmount(turn.baseline, sample) : null;
    const status = amount ? 'estimated' : fresh ? 'unknown' : 'unavailable';
    turn.result = { endedAt: end, status, amount };
    turn.readAt = sample?.at;
    // 结束时计量值未动，下一轮需要更晚的读数，避免直接继承可能滞后的结算。
    if (fresh && turn.complete && !turn.ambiguous && !amount) turn.unconfirmedThrough = sample.at;
    if (entry.lastPending === turn) entry.lastPending = null;
    if (!entry.relay.last || end >= entry.relay.last.endedAt) {
      entry.relay.last = turn.result;
      if (entry.closedTurn) entry.closedTurn.ticket.onUpdate = null;
      entry.closedTurn = turn;
      this.saveObservations();
    }
    this.emit('update');
    turn.ticket.onUpdate?.(turn.ticket.view());
  }

  // 同一来源共享在途请求，关闭或更换配置后丢弃迟到的结果。
  refreshOne(id, force = false, after) {
    const entry = this.entries.get(id);
    if (this.closing || !entry || !this.fetch) return;
    if (entry.pending) return entry.pending;
    const now = this.clock();
    const interval = entry.error ? BACKOFF_MS : REFRESH_MS;
    // 月初首次轮询立即切换账期，后续失败仍按本月的最近一次查询退避。
    if (!force && entry.attempt !== undefined && now >= entry.attempt && now - entry.attempt < interval
      && (entry.type !== 'openai' || utcUsageMonth(entry.attempt) === utcUsageMonth(now))) return;
    const { signal } = entry.lifetime;
    entry.attempt = now;
    entry.pending = (async () => {
      try {
        const { config, secret } = await this.unlocked(entry);
        if (signal.aborted) return;
        const since = this.clock();
        const reading = await readApiUsage(config, secret, { fetch: this.fetch, signal, now });
        if (this.entries.get(id) === entry && !signal.aborted) {
          entry.reading = entry.relay ? { ...reading, capturedAt: this.clock() } : reading;
          entry.error = null;
          if (entry.relay) {
            observeRelay(entry.relay, config, entry.reading, since, this.timezone);
            entry.confirmedAfter = after;
            this.saveObservations();
          }
        }
      } catch (error) {
        if (this.entries.get(id) === entry && !signal.aborted) {
          entry.error = error?.kind || 'connection';
          entry.failedAt = this.clock();
        }
      } finally {
        entry.pending = null;
        if (!this.closing && this.entries.get(id) === entry) this.emit('update');
      }
    })();
    this.emit('update');
    return entry.pending;
  }

  // 每批最多并发读取两个来源，避免同步刷新多个账号时集中撞到供应商限流。
  async refresh(ids, force = false) {
    const enabled = ids.filter((id) => this.entries.has(id));
    for (let index = 0; index < enabled.length && !this.closing; index += 2)
      await Promise.all(enabled.slice(index, index + 2).map((id) => this.refreshOne(id, force)));
  }

  // 退出前停止网络读取，并等待已经开始的配置写入完整提交。
  async stop() {
    this.closing = true;
    for (const entry of this.entries.values()) entry.lifetime.abort();
    await this.saved;
    await this.observationsSaved;
  }
}
