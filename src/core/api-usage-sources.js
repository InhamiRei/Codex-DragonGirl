import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { apiUsageCredentialScope, apiUsageSecret, isApiUsageType, normalizeApiUsage, readApiUsage, utcUsageMonth } from './api-usage.js';
import { t } from '../shared/i18n.js';

const REFRESH_MS = 180000;
const BACKOFF_MS = 300000;
const INSTANCE_ID = /^[a-f0-9]{20}$/;

// 每个 Codex 目录独立配置外部用量，账本、普通配置导出和账户快照不保存凭据。
export class ApiUsageSources extends EventEmitter {
  // 加解密和 HTTP 由主进程注入，隔离测试不读取系统钥匙串或真实账户。
  constructor(directory, { seal, unseal, fetch, clock = Date.now }) {
    super();
    this.file = path.join(directory, 'api-usage-sources.json');
    this.seal = seal;
    this.unseal = unseal;
    this.fetch = fetch;
    this.clock = clock;
    this.entries = new Map();
    this.saved = Promise.resolve();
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
        entries.set(id, { type: record.type, sealed: record.sealed });
      }
      this.entries = entries;
    } catch (error) {
      // 保留无法读取的原文件，后续保存不能用空记录覆盖它。
      if (error.code !== 'ENOENT') this.loadFailure = true;
    }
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
      const { id, next } = await operation();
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
      this.entries.get(id)?.controller?.abort();
      this.entries = entries;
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
      if (!candidate && config.auth !== 'none' && previous?.type === config.type) {
        const old = await this.unlocked(previous);
        if (apiUsageCredentialScope(old.config) === apiUsageCredentialScope(config)) candidate = old.secret;
      }
      const secret = apiUsageSecret(config, candidate);
      let sealed;
      try { sealed = await this.seal(JSON.stringify({ config, secret })); }
      catch { throw new Error(t('api-usage.error-storage')); }
      return { id, next: { type: config.type, sealed, decoded: { config, secret } } };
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
    };
  }

  // 同一来源共享在途请求，关闭或更换配置后丢弃迟到的结果。
  refreshOne(id, force = false) {
    const entry = this.entries.get(id);
    if (this.closing || !entry || !this.fetch) return;
    if (entry.pending) return entry.pending;
    const now = this.clock();
    const interval = entry.error ? BACKOFF_MS : REFRESH_MS;
    // 月初首次轮询立即切换账期，后续失败仍按本月的最近一次查询退避。
    if (!force && entry.attempt !== undefined && now >= entry.attempt && now - entry.attempt < interval
      && (entry.type !== 'openai' || utcUsageMonth(entry.attempt) === utcUsageMonth(now))) return;
    const controller = new AbortController();
    entry.controller = controller;
    entry.attempt = now;
    entry.pending = (async () => {
      try {
        const { config, secret } = await this.unlocked(entry);
        if (controller.signal.aborted) return;
        const reading = await readApiUsage(config, secret, { fetch: this.fetch, signal: controller.signal, now });
        if (this.entries.get(id) === entry && !controller.signal.aborted) {
          entry.reading = reading;
          entry.error = null;
        }
      } catch (error) {
        if (this.entries.get(id) === entry && !controller.signal.aborted) entry.error = error?.kind || 'connection';
      } finally {
        entry.pending = null;
        entry.controller = null;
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
    for (const entry of this.entries.values()) entry.controller?.abort();
    await this.saved;
  }
}
