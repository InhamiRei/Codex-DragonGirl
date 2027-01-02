import { activityMode, basicExpressionEnabled, enabledToolActions, statusEnabled } from '../shared/status-expressions.js';
import { defaultText, t } from '../shared/i18n.js';
import { EventEmitter } from 'node:events';
import { Worker } from 'node:worker_threads';
import { spawn } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SettingsStore, isQuiet } from '../core/settings.js';
import { WAIT_MAX_AGE } from '../core/desktop-waits.js';
import { discoverHomes, publicInstance } from '../core/instances.js';
import { readRecentQuota } from '../core/log-snapshot.js';
import { instanceLabel } from '../shared/presentation.js';
import { CLI_UNAVAILABLE, CLI_UNAVAILABLE_MESSAGE, GENERIC_RPC_ERROR, readAccount, readAccountActivity, rpcError } from '../core/rpc.js';
import { AccountSessions } from '../core/quota-session.js';
import { AutoResume } from '../core/auto-resume.js';
import { chooseAction } from '../shared/work-actions.js';
import { activeActions } from '../shared/femme-actions.js';
import { withResumeClient } from '../core/resume-rpc.js';
import { normalizeDailyActivity } from '../core/account-activity.js';
import { normalizeQuota, AlertTracker } from '../core/quota.js';
import { dayKey, midnight, nextDay, resolveTimeZone, systemTimeZone } from '../shared/time.js';
import { digest } from '../core/usage-parser.js';
import { usageTurnKey } from '../core/api-usage-sources.js';
import { desktopCapabilities, nativeBridgePath } from '../core/platform.js';
import { followProcess } from '../shared/follow-window.js';
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const QUOTA_FRESH_MS = 120000;
// 缺少本地程序时只重查安装状态，避免套用远端请求的分钟级退避。
const CLI_RETRY_MS = 5000;
// 现有原声最长约 1.66 秒，队列留出完整播放和阅读气泡的时间。
const TASK_NOTICE_GAP_MS = 1750;

// 回复只撤销对应卡片。明确结束的轮次、后续新轮次也能清除已失效的等待提醒。
function waitEnded(wait, boundary) {
  if (wait.home !== boundary.home || wait.thread !== boundary.thread) return false;
  if (boundary.request) return wait.event === boundary.event && wait.request === boundary.request &&
    (!boundary.turn || !wait.turn || boundary.turn === wait.turn) &&
    (wait.event === 'question' || boundary.time >= wait.time);
  if (boundary.start) return boundary.turn !== wait.turn && boundary.time > wait.time;
  return wait.turn && boundary.turn ? wait.turn === boundary.turn : boundary.time >= wait.time;
}

// 只有会影响目录发现结果的字段需要重新查找实例。
function instanceSettingsChanged(previous, saved) {
  return ['manualHomes', 'hiddenHomes', 'aliases'].some(key => !isDeepStrictEqual(previous[key], saved[key]));
}

// 逐个比较真实路径，路径中的分隔字符不能影响目录集合的判断。
function homesChanged(previous, next) {
  return previous.length !== next.length || previous.some((item, index) => item.home !== next[index].home);
}

// 日志中的套餐额度只补充仍可能使用同一订阅的实例，不能覆盖 API、网关或已过期的登录状态。
function canUseQuotaLog(reading) {
  return !reading?.quotaUnavailable && reading?.account?.type !== 'apiKey' && !reading?.quota?.gatewayUsage
    && reading?.error !== defaultText('diagnostic.login');
}

// 多实例采集调度器：原生窗口、官方额度、历史索引彼此独立，任一路失败不阻塞其他数据。
export class Monitor extends EventEmitter {
  // 初始化独立数据仓库、请求队列和通知状态。
  constructor(directory, { testMode = false, accountReader = readAccount, activityReader = readAccountActivity, apiUsage = null } = {}) {
    super();
    this.directory = directory;
    this.testMode = testMode;
    this.capabilities = desktopCapabilities();
    this.nativeDesktop = this.capabilities.nativeDesktop;
    this.accountReader = accountReader;
    this.accountSessions = new AccountSessions();
    // 只有主任务上报限额中断后才查询原对话。实验队列与常规只读额度连接分开握手。
    this.resumeSessions = new AccountSessions();
    this.autoResume = new AutoResume(directory, (homeId, work) => this.resumeClient(homeId, work), () => this.publish());
    // 官方日用量按需读取，独立于后台额度轮询和落盘的账户快照。
    this.activityReader = activityReader;
    this.activityRequests = new Map();
    this.apiUsage = apiUsage;
    apiUsage?.on('update', () => this.publish());
    this.settingsStore = new SettingsStore(directory, this.capabilities);
    this.systemZone = systemTimeZone();
    this.instances = [];
    this.processes = [];
    this.readings = new Map();
    this.logs = new Map();
    this.pending = new Map();
    // 同一路径移除再加入时编号不变，按实例撤销旧请求才能识别迟到的回复。
    this.controllers = new Map();
    this.requestId = 0;
    this.nativeSequence = 0;
    this.appliedNativeSequence = 0;
    this.nativeHomeLookups = new Map();
    this.progress = { done: 0, total: 0 };
    this.alerts = new AlertTracker();
    this.activeTasks = new Map();
    this.seenTaskTurns = new Set();
    // 提问和审批按卡片单独去重，不占用本轮完成通知的标记。
    this.seenWaits = new Map();
    this.waitBoundaries = [];
    this.pendingWaits = new Map();
    this.nextWaitId = 0;
    this.mainTaskNotices = [];
    this.subagentTaskNotices = [];
    this.taskNoticeAvailableAt = 0;
    this.indexedAt = null;
    this.stopped = false;
  }
  // 加载本应用缓存后立即发现实例，历史索引在 Worker 中执行。
  async start() {
    this.taskStartedAt = Date.now();
    this.settings = await this.settingsStore.load();
    this.apiUsage?.setTimezone(this.timezone);
    await this.apiUsage?.load();
    if (this.stopped) return;
    // 以采集器实际读入的设置同步启动语言。
    this.emit('locale', this.settings.locale);
    let waitingResumes;
    try {
      const data = await fs.readFile(path.join(this.directory, 'snapshots.json'), 'utf8');
      const saved = JSON.parse(data);
      // 缓存仅恢复仍在使用的账户字段，旧版废弃统计不会继续发布或保存。
      for (const [id, value] of Object.entries(saved.readings || {})) {
        const reading = {
          ...Object.fromEntries(
            ['quota', 'quotaUnavailable', 'identity', 'account', 'error', 'attemptedAt', 'failures', 'retryMs']
              .filter((key) => value?.[key] !== undefined)
              .map((key) => [key, value[key]]),
          ),
          loading: false,
        };
        // 旧缓存无法区分站点自行认证和真正未登录。启动就重查，避免旧版退避延迟数分钟。
        const loginWarning = reading.error === defaultText('diagnostic.login');
        const recheckProvider = loginWarning && (!reading.account || reading.account.type === 'apiKey');
        if (recheckProvider) {
          reading.quota = null;
          reading.identity = null;
          if (reading.quotaUnavailable === undefined && reading.account?.type === 'apiKey') {
            reading.error = null;
            reading.quotaUnavailable = true;
          }
        }
        if (reading.error === CLI_UNAVAILABLE_MESSAGE
          || recheckProvider
          || (process.platform === 'win32' && reading.error === GENERIC_RPC_ERROR && !reading.quota)) {
          reading.attemptedAt = 0;
          reading.failures = 0;
        }
        this.readings.set(id, reading);
      }
      this.alerts = new AlertTracker(saved.alerts || []);
      waitingResumes = saved.waitingResumes;
      this.savedCacheData = data;
    } catch {}
    if (this.stopped) return;
    this.worker = new Worker(new URL('../workers/usage-worker.js', import.meta.url), {
      workerData: { file: path.join(this.directory, 'usage.sqlite') },
    });
    this.worker.on('message', (message) => this.workerMessage(message));
    this.worker.on('error', () => this.workerFailed());
    this.worker.on('exit', () => { if (!this.stopped) this.workerFailed(); });
    if (!this.testMode) this.startNative();
    await this.discover();
    if (this.stopped) return;
    this.autoResume.restore(waitingResumes);
    this.discoveryTimer = setInterval(() => this.discover().catch(() => {}), 5000);
    this.scanTimer = setInterval(() => {
      if (!this.scanning) this.worker.postMessage({ type: 'scan' });
    }, this.settings.scanSeconds * 1000);
    if (!this.testMode) {
      void this.refreshLogs();
      this.logTimer = setInterval(() => this.refreshLogs(), 15000);
      void this.refresh();
      this.refreshTimer = setInterval(() => this.refresh(), 1000);
      if (this.apiUsage) {
        void this.refreshApiUsage();
        this.apiUsageTimer = setInterval(() => this.refreshApiUsage(), 60000);
      }
    }
  }
  // Native 桥只发送几何与必要连接信息，stderr 不保存潜在进程环境。
  startNative() {
    if (this.stopped || this.native || !this.nativeDesktop) return;
    clearTimeout(this.nativeRetry);
    this.native = spawn(nativeBridgePath(ROOT), process.platform === 'win32' ? ['--owner', String(process.pid)] : [], {
      windowsHide: true,
      stdio: [process.platform === 'win32' ? 'pipe' : 'ignore', 'pipe', 'ignore'],
    });
    const bridge = this.native;
    // 管道随桥重启而重建；旧管道关闭时不能让主进程因为 EPIPE 退出。
    bridge.stdin?.on('error', () => {});
    let buffer = '';
    // 中文目录和代理值可能跨管道数据块，使用流式 UTF-8 解码。
    this.native.stdout.setEncoding('utf8');
    this.native.stdout.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > 2e6) {
        buffer = '';
        return;
      }
      let n;
      while ((n = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, n);
        buffer = buffer.slice(n + 1);
        try {
          const state = JSON.parse(line);
          void this.receiveNative(state, bridge).catch(() => {});
        } catch {}
      }
    });
    // 启动失败可能只发 error 和 close，已经运行的桥则会退出；对同一条连接只收起和重连一次。
    const disconnected = () => {
      if (this.stopped || this.native !== bridge) return;
      this.native = null;
      this.nativeError = t('monitor.window-bridge-unavailable-reconnecting');
      this.processes = this.processes.map(row => ({ ...row, windows: [], frontmost: false }));
      this.windowOrder = [];
      this.normalWindows = [];
      this.emit('windows', { processes: this.processes, windowOrder: [], topmostWindows: [], normalWindows: [] });
      this.publish();
      this.nativeRetry = setTimeout(() => this.startNative(), 5000);
    };
    bridge.once('error', disconnected);
    bridge.once('close', disconnected);
  }
  // 层级请求复用原生桥管道，编号由原生端再次核对所属进程；断线或背压时等下一份心跳重试。
  stackWindows(host, overlays, owned) {
    const input = this.native?.stdin;
    const ids = [...overlays, ...owned].map(Number);
    if (this.stopped || !input?.writable || input.destroyed || input.writableLength > 16384
      || !Number.isSafeInteger(Number(host)) || Number(host) < 0 || !overlays.length
      || overlays.length > 256 || owned.length > 256
      || !ids.every((id) => Number.isSafeInteger(id) && id > 0)) return false;
    input.write(JSON.stringify({ host: Number(host), overlays: overlays.map(Number), owned: owned.map(Number) }) + '\n', () => {});
    return true;
  }
  // 窗口心跳共用正在进行的目录查询；查询结束后仍允许识别链接变化或目录恢复。
  resolveNativeHome(home) {
    let lookup = this.nativeHomeLookups.get(home);
    if (!lookup) {
      lookup = fs.realpath(home).catch(() => home).finally(() => this.nativeHomeLookups.delete(home));
      this.nativeHomeLookups.set(home, lookup);
    }
    return lookup;
  }
  // 统一符号链接、盘符与目录大小写，迟到的桥接结果不能覆盖更新的窗口状态。
  async receiveNative(state, bridge) {
    if (this.stopped || bridge !== this.native) return;
    const sequence = ++this.nativeSequence;
    const processes = await Promise.all((state.processes || []).map(async (process) => ({
      ...process, home: await this.resolveNativeHome(process.home),
    })));
    // 已完成的快照不等待后续目录查询；仅丢弃会覆盖更新位置的旧结果。
    if (this.stopped || bridge !== this.native || sequence <= this.appliedNativeSequence) return;
    this.appliedNativeSequence = sequence;
    // 几何与层级直接同步给桌宠，账户状态按实例和运行时路径变化更新。
    const changed = this.nativeError || this.screenPermission !== state.screenPermission
      || this.processes.length !== processes.length || processes.some(({ pid, home, frontmost, appPath }, index) => {
        const previous = this.processes[index];
        return pid !== previous.pid || home !== previous.home || frontmost !== previous.frontmost || appPath !== previous.appPath;
      });
    // 宿主重新可用时跳过下一次 CLI 等待，服务端限流和其他账户错误仍按原计划重试。
    if (changed) for (const { home, appPath } of processes) {
      if (!appPath || this.processes.some((previous) => previous.home === home && previous.appPath === appPath)) continue;
      const instance = this.instances.find((candidate) => candidate.home === home);
      const reading = this.readings.get(instance?.id);
      if (reading?.error === CLI_UNAVAILABLE_MESSAGE) this.readings.set(instance.id, { ...reading, attemptedAt: 0 });
    }
    this.processes = processes;
    this.windowOrder = state.windowOrder;
    this.normalWindows = state.normalWindows;
    this.nativeError = null;
    this.screenPermission = state.screenPermission;
    this.emit('windows', { ...state, processes });
    if (changed) this.publish();
  }
  // 时区偏好留在设置里，实际时区由主进程统一提供给所有显示和统计端。
  get timezone() {
    return resolveTimeZone(this.settings.timezone, this.systemZone);
  }

  // 只传账本需要的设置。切换统计口径直接重算汇总，不必遍历历史日志。
  configureLedger(rescan) {
    if (this.stopped || this.workerUnavailable) return;
    const { prices, retentionDays } = this.settings;
    this.summaryRevision = null;
    this.worker.postMessage({
      type: rescan ? 'configure' : 'preferences',
      ...(rescan ? { instances: this.instances.map(({ id, home }) => ({ id, home })) } : {}),
      settings: { prices, retentionDays, timezone: this.timezone },
    });
  }

  // 目录映射变化才重新配置索引，稳定时无需重扫历史。
  discover() {
    if (this.discoveryPromise) return this.discoveryPromise;
    if (this.stopped) return Promise.resolve();
    this.discoveryPromise = this.discoverInstances().finally(() => {
      this.discoveryPromise = null;
    });
    return this.discoveryPromise;
  }
  // 手动刷新和定时发现共用一次目录读取，完成前不使用半更新的实例集合。
  async discoverInstances() {
    // 成品桌面测试可以保留后台刷新路径，同时显式隔离真实用户目录。
    const fixtureHome = (this.testMode || process.env.DRAGONGIRL_TEST === '1') && process.env.DRAGONGIRL_FIXTURE_HOME;
    const userHome = fixtureHome || (this.testMode ? path.join(this.directory, 'empty-home') : undefined);
    const settings = this.settings;
    const next = await discoverHomes(
      settings,
      this.processes,
      userHome,
      !userHome && process.platform === 'linux' ? process.env.CODEX_HOME : undefined,
    );
    // 保存目录时会再发起一次发现，不发布慢查询返回的旧别名和已隐藏实例。
    if (this.stopped || (settings !== this.settings && instanceSettingsChanged(settings, this.settings))) return;
    const changed = homesChanged(this.instances, next);
    const previousZone = this.timezone;
    this.systemZone = systemTimeZone();
    this.apiUsage?.setTimezone(this.timezone);
    // 隐藏或移除实例后立即停止对应的只读查询进程。
    if (changed) {
      const homes = new Set(next.map(item => item.home));
      for (const { id, home } of this.instances) {
        if (homes.has(home)) continue;
        for (const [controller, owner] of this.controllers) if (owner === id) controller.abort();
        this.accountSessions.remove(home);
        this.resumeSessions.remove(home);
        // 只清理当前读数和刷新标记，保留历史账本。再次发现时必须重新核对账号。
        this.readings.delete(id);
        this.logs.delete(id);
        this.activeAccountBatch?.results.delete(id);
      }
    }
    this.instances = next;
    if (changed || !this.configured) {
      this.autoResume.configure(this.settings, next);
      // 被隐藏或移除的实例不再向其它桌宠展示旧对话名。
      this.receiveWaitEvents([], [], new Set(next.map(instance => instance.id)));
      this.configured = true;
      if (this.taskWorker) this.configureTaskWorker();
      else if (!this.taskWorkerRetry) this.startTaskWorker();
      this.configureLedger(true);
    } else if (previousZone !== this.timezone) this.configureLedger(false);
    // 扫描周期最长可达五分钟。复用目录心跳识别跨日，令气泡和总览及时切换今日用量。
    else if (this.summaryDay && this.summaryRevision != null) this.scheduleSummary(this.dataRevision);
    this.publish();
  }
  // 独立的只读 Worker 与所有实例共用，崩溃重启仍沿用本次应用启动时间和主进程去重记录。
  startTaskWorker() {
    if (this.stopped || !this.instances.length) return;
    let worker;
    try {
      worker = new Worker(new URL('../workers/task-worker.js', import.meta.url), {
        workerData: { startedAt: this.taskStartedAt, waitRoots: this.testMode || process.env.DRAGONGIRL_TEST === '1'
          ? [path.join(this.directory, 'test-desktop-logs')] : undefined },
      });
    } catch {
      this.retryTaskWorker();
      return;
    }
    this.taskWorker = worker;
    worker.on('message', (message) => {
      if (this.taskWorker !== worker) return;
      if (message.type === 'status-activity') this.emit('status-activity', message.snapshot);
      else if (message.type === 'tasks') this.receiveTaskEvents(message.tasks, message.starts, message.waits);
      else if (message.type === 'task-starts') this.receiveTaskEvents([], message.starts);
    });
    // 错误随后会触发退出，由退出处理统一恢复，避免重复启动。
    worker.on('error', () => {});
    worker.on('exit', () => {
      if (this.taskWorker !== worker || this.stopped) return;
      this.taskWorker = null;
      this.emit('status-activity', null);
      this.retryTaskWorker();
    });
    this.configureTaskWorker();
  }
  // 创建失败或意外退出都只恢复提醒，不中断实例发现和用量索引。
  retryTaskWorker() {
    this.taskWorkerRetry = setTimeout(() => {
      this.taskWorkerRetry = null;
      this.startTaskWorker();
    }, 5000);
  }
  // 只把目录、间隔和所需的采集范围交给任务线程，子代理提醒仍在派送端过滤。
  configureTaskWorker() {
    const settings = activeActions(this.settings);
    this.taskWorker?.postMessage({ type: 'configure', status: activityMode(settings), interval: settings.taskCheckSeconds * 1000,
      toolActions: enabledToolActions(settings),
      instances: this.instances.map(({ id, home }) => ({ id, home })) });
    this.syncTaskWaits();
  }
  // 系统恢复后核对遗漏的目录变化，随后沿用各会话的读取位置。
  reconcileTaskLogs() {
    if (!this.stopped) this.taskWorker?.postMessage({ type: 'reconcile' });
  }
  // 新鲜日志观察在首次长时间索引期间也独立更新。
  async refreshLogs() {
    if (this.readingLogs || this.stopped) return;
    this.readingLogs = true;
    try {
      for (const i of this.instances) {
        if (this.stopped) return;
        // 遍历期间可能已隐藏后面的目录，不能再为旧列表启动日志读取。
        if (!this.instances.some(instance => instance.id === i.id)) continue;
        // 有新鲜账户读数或接口明确未开放时，额度显示无需另外遍历会话目录。
        const reading = this.readings.get(i.id);
        if (!canUseQuotaLog(reading)
          || (reading?.quota && Date.now() - reading.quota.capturedAt <= QUOTA_FRESH_MS)) continue;
        // 读取日志期间移除的实例不能把旧额度带回刚添加的同名目录。
        const controller = new AbortController();
        this.controllers.set(controller, i.id);
        const recent = await readRecentQuota(i.home).catch(() => null);
        this.controllers.delete(controller);
        if (recent && !controller.signal.aborted) {
          this.logs.set(i.id, recent);
          this.publish();
        }
      }
    } finally {
      this.readingLogs = false;
    }
  }
  // 每个目录单独排队与退避，记录当前批次结果供手动刷新复用。
  refresh(force = false, details = true, reused = null) {
    if (!force && this.manualRefresh) return this.manualRefresh;
    if (this.activeAccountBatch) return this.activeAccountBatch.promise;
    if (this.stopped) return Promise.reject(new Error(t('dashboard.the-app-is-closing')));
    const batch = this.activeAccountBatch = { details, results: new Map() };
    batch.promise = this.refreshBatch(force, details, batch.results, reused).finally(() => {
      this.activeAccountBatch = null;
    });
    return batch.promise;
  }
  // 批次返回真实成功、失败和退避数量，界面可以区分无变化与未刷新。
  async refreshBatch(force, details, results, reused) {
    const targets = [];
    const result = { total: this.instances.length, success: 0, failed: 0, skipped: 0 };
    const now = Date.now();
    for (const instance of this.instances) {
      const reading = this.readings.get(instance.id);
      // 如果刚恢复宿主，前一轮的 CLI 定位失败不能覆盖立即重试的标记。
      if (reused?.has(instance.id) && !(reading?.error === CLI_UNAVAILABLE_MESSAGE && !reading.attemptedAt)) {
        result[reused.get(instance.id) ? 'success' : 'failed']++;
      } else if ((force && !reading?.error?.includes('限流'))
        || now - (reading?.attemptedAt || 0) > (reading?.retryMs || this.settings.refreshSeconds * 1000)) {
        targets.push(instance);
      } else {
        result.skipped++;
      }
    }
    if (this.refreshState?.running) this.refreshState = { ...this.refreshState, ...result };
    try {
      let cursor = 0;
      // 两个消费者共享游标，每个目录只在当前批次读取一次。
      const consume = async () => {
        while (cursor < targets.length && !this.stopped) {
          const instance = targets[cursor++];
          // 排队期间可能已隐藏该目录，不能重新打开刚刚释放的会话。
          if (!this.instances.some(item => item.id === instance.id)) {
            result.skipped++;
            continue;
          }
          const success = await this.refreshOne(instance, details);
          // 主动移除的目录未完成本轮刷新，不能把旧结果留给手动刷新复用。
          if (success == null) result.skipped++;
          else {
            results.set(instance.id, success);
            result[success ? 'success' : 'failed']++;
          }
          if (this.refreshState?.running) {
            this.refreshState = { ...this.refreshState, ...result };
            this.publish();
          }
        }
      };
      await Promise.all([consume(), consume()]);
      await this.saveCache().catch(() => {});
    } finally {
      // 退避期间没有账户更新，额度过期状态由现有目录和索引心跳发布。
      if (targets.length) this.publish();
    }
    return result;
  }
  // 允许跨过下一次正常刷新，保留一分钟调度余量，短周期至少保留两分钟。
  accountOptions(runtime, signal) {
    return {
      appPath: runtime?.appPath, networkEnv: runtime?.networkEnv || {}, signal,
      sessions: this.accountSessions, idleMs: Math.max(120000, ((this.settings?.refreshSeconds ?? 0) + 60) * 1000),
    };
  }
  // 只接受已发现目录的标识，沿用该实例的真实进程环境。测试桌面不访问用户会话。
  async resumeClient(homeId, work) {
    const instance = this.instances.find(i => i.id === homeId);
    if (!instance || this.stopped || this.testMode || process.env.DRAGONGIRL_TEST === '1')
      throw Error('无法读取续接对话');
    const runtime = this.processes.find(p => p.home === instance.home) || instance.processes[0];
    return withResumeClient(instance, { ...this.accountOptions(runtime), sessions: this.resumeSessions }, work);
  }

  // 同一官方账户只发起一轮按日查询；只允许使用已经发现的目录，结果不写入账户缓存。
  async readDailyActivity({ id, identity } = {}) {
    const instance = this.instances.find(item => item.id === id);
    const reading = this.readings.get(id);
    // 登录信息尚未读完时两边身份可能同时为空，不能把两个空值当成同一账户。
    if (!instance || this.stopped || !identity || reading?.identity !== identity)
      return { error: 'activity.changed' };
    if (reading.quotaUnavailable || reading.account?.type === 'apiKey' || reading.quota?.gatewayUsage)
      return { error: 'activity.unavailable' };
    const pending = this.activityRequests.get(identity);
    if (pending && !pending.signal.aborted) return pending.request;
    const controller = new AbortController();
    this.controllers.set(controller, id);
    const request = this.fetchDailyActivity(instance, identity, controller.signal);
    this.activityRequests.set(identity, { request, signal: controller.signal });
    try {
      return await request;
    } finally {
      this.controllers.delete(controller);
      // 旧请求结束时，新目录可能已用同一账号重新查询。
      if (this.activityRequests.get(identity)?.request === request) this.activityRequests.delete(identity);
    }
  }
  // 调用完成时同时核对实时登录、发起查询时的账户和最新快照，迟到数据不能跨账户展示。
  async fetchDailyActivity(instance, identity, signal) {
    const runtime = this.processes.find(p => p.home === instance.home) || instance.processes[0];
    try {
      const { accountId, buckets } = await this.activityReader(instance.home, this.accountOptions(runtime, signal));
      const current = this.readings.get(instance.id);
      const actual = typeof accountId === 'string' && accountId ? digest(accountId) : null;
      if (signal.aborted || this.stopped || !this.instances.some(item => item.id === instance.id) ||
          current?.identity !== identity || identity !== actual || current?.quotaUnavailable ||
          current?.account?.type === 'apiKey' || current?.quota?.gatewayUsage ||
          current?.error === defaultText('diagnostic.login'))
        return { error: 'activity.changed' };
      return { daily: normalizeDailyActivity(buckets), fetchedAt: Date.now() };
    } catch (error) {
      if (signal.aborted) return { error: 'activity.changed' };
      const diagnostic = rpcError(error);
      return { error: diagnostic === defaultText('diagnostic.rate-limit') ? 'activity.rate-limit' : diagnostic };
    }
  }
  // 外部 API 只查询当前发现且启用了来源的目录，独立于本机 CLI 验证。
  refreshApiUsage(force = false) {
    return this.apiUsage?.refresh(this.instances.map(({ id }) => id), force);
  }
  // 手动刷新等待账户和增量索引实际完成，重复点击或菜单操作共享同一次结果。
  refreshAll() {
    if (this.manualRefresh) return this.manualRefresh;
    this.manualRefresh = this.refreshAllData().finally(() => { this.manualRefresh = null; });
    return this.manualRefresh;
  }
  // 账户和账本独立推进，复用进行中的详细查询，只补读本轮未覆盖的账户。
  async refreshAllData() {
    if (this.stopped) throw new Error(t('dashboard.the-app-is-closing'));
    const pendingBatch = this.activeAccountBatch;
    this.refreshState = { running: true, accountsPending: true, indexPending: true, startedAt: Date.now(), success: 0, failed: 0, total: this.instances.length };
    this.publish();
    try {
      await this.discover();
      const accountRead = Promise.resolve(pendingBatch?.promise).catch(() => {}).then(() =>
        this.refresh(true, true, pendingBatch?.details ? pendingBatch.results : null));
      // 外部报表和 Codex 账户同时查询，刷新按钮等待两路都给出结果。
      const accountsTask = Promise.allSettled([accountRead, this.refreshApiUsage(true)]).then(([accounts, api]) => {
        if (accounts.status === 'rejected') throw accounts.reason;
        // 账号信息能刷新并不保证供应商返回了用量，单独报告失败或不完整的来源数。
        const apiIssues = this.instances.filter(({ id }) => {
          const source = this.apiUsage?.snapshot(id);
          return source?.error || source?.reading?.partial;
        }).length;
        return { ...accounts.value, apiIssues: api.status === 'rejected' ? Math.max(1, apiIssues) : apiIssues };
      }).finally(() => {
        this.refreshState = { ...this.refreshState, accountsPending: false };
        this.publish();
      });
      // indexed 消息早于 scan 响应；进度等待同一轮汇总，避免已完成却仍显示旧数字。
      const scanTask = this.request('scan').then(async (output) => {
        await this.summaryPromise;
        return output;
      }).finally(() => {
        this.refreshState = { ...this.refreshState, indexPending: false };
        this.publish();
      });
      const [accounts, scan] = await Promise.allSettled([accountsTask, scanTask]);
      const result = {
        ...this.refreshState,
        ...(accounts.status === 'fulfilled' ? accounts.value : { failed: this.instances.length }),
        running: false,
        finishedAt: Date.now(),
        indexedAt: this.indexedAt,
        indexError: scan.status === 'rejected' ? t('monitor.couldn-t-refresh-the-local-ledger') : this.indexError || null,
        scanErrors: scan.status === 'fulfilled' ? scan.value.errors : 0,
      };
      this.refreshState = result;
      return result;
    } finally {
      this.refreshState = { ...this.refreshState, running: false, accountsPending: false, indexPending: false };
      this.publish();
    }
  }
  // 返回数据始终绑定发起请求的 home，迟到结果不能写入已移除实例。
  async refreshOne(instance, details) {
    const prior = this.readings.get(instance.id) || {},
      controller = new AbortController();
    this.controllers.set(controller, instance.id);
    const runtime = this.processes.find((p) => p.home === instance.home) || instance.processes[0];
    this.readings.set(instance.id, { ...prior, loading: true, attemptedAt: Date.now() });
    this.publish();
    try {
      const response = await this.accountReader(instance.home, {
        ...this.accountOptions(runtime, controller.signal), details,
      });
      if (controller.signal.aborted || !this.instances.some((i) => i.id === instance.id) || this.stopped) return;
      const quota = normalizeQuota(response.quota);
      // 必须使用刚收到的原始授权，不能从历史缓存或会话额度推断可用性。
      if (this.settings.autoResumeEnabled) void this.autoResume.observe(instance, response);
      const quotaUnavailable = response.quotaUnavailable === true;
      if (quota?.accountId) quota.accountId = digest(quota.accountId);
      // 切换到 Key 或网关时即使接口报错，也不能把上一个订阅账户的额度和标识沿用下来。
      const changedAuth = prior.account?.type !== response.account?.type;
      const newProvider = (quota?.gatewayUsage || response.account?.type === 'apiKey') && !prior.quota?.gatewayUsage;
      const discardPrior = quotaUnavailable || changedAuth || newProvider || response.errors.quota === defaultText('diagnostic.login');
      const identity = quota?.accountId || (!discardPrior && prior.identity) || null;
      const switched = discardPrior || (prior.identity && identity !== prior.identity);
      if (switched) this.logs.delete(instance.id);
      const error = response.errors.quota || (!quota && !quotaUnavailable ? t('monitor.the-service-did-not-return-a-valid') : null);
      const failed = !!error;
      const value = {
        quota: quota || (!switched ? prior.quota : null),
        quotaUnavailable,
        identity,
        account: response.account
          ? { type: response.account.type, planType: response.account.planType }
          : null,
        error,
        loading: false,
        attemptedAt: Date.now(),
        failures: failed ? (prior.failures || 0) + 1 : 0,
        retryMs: failed
          ? Math.min(300000, 30000 * 2 ** Math.min(prior.failures || 0, 3))
          : this.settings.refreshSeconds * 1000,
      };
      this.readings.set(instance.id, value);
      for (const alert of this.alerts.evaluate(identity || instance.id, quota, this.settings.lowQuota))
        this.notify(instance, { event: 'quota', text: alert.text });
      // 只在读取真实额度之后发出本地事件，过期快照不作为新值。
      if (quota && !failed) this.emit('plugin-quota',instance.id,quota);
      // 重置卡到期提示以每日为粒度去重，不兑换卡券。
      for (const card of quota?.resetCredits?.details || []) {
        if (card.expiresAt && card.expiresAt > Date.now() && card.expiresAt - Date.now() < 86400000) {
          const key = `credit:${identity}:${card.expiresAt}`;
          if (!this.alerts.seen.has(key)) {
            this.alerts.seen.add(key);
            this.notify(instance, { event: 'quota', text: t('monitor.a-reset-credit-expires-within-24-hours') });
          }
        }
      }
      return !failed;
    } catch (error) {
      if (controller.signal.aborted) return;
      if (!this.stopped && this.instances.some((candidate) => candidate.id === instance.id)) {
        const cliUnavailable = error?.code === CLI_UNAVAILABLE;
        if (this.settings.autoResumeEnabled) void this.autoResume.observe(instance, null);
        const diagnostic = rpcError(error);
        // 登录校验失败后无法确认归属，禁止保留旧套餐或重新从会话中补回读数。
        const lostLogin = diagnostic === defaultText('diagnostic.login');
        if (lostLogin) this.logs.delete(instance.id);
        const currentAppPath = cliUnavailable && this.processes.find((process) => process.home === instance.home)?.appPath;
        const hostRecovered = currentAppPath && currentAppPath !== runtime?.appPath;
        this.readings.set(instance.id, {
          ...prior,
          ...(lostLogin ? { quota: null, identity: null, quotaUnavailable: false } : {}),
          loading: false,
          error: diagnostic,
          attemptedAt: hostRecovered ? 0 : Date.now(),
          failures: cliUnavailable ? 0 : (prior.failures || 0) + 1,
          retryMs: cliUnavailable ? CLI_RETRY_MS : Math.min(300000, 30000 * 2 ** Math.min(prior.failures || 0, 3)),
        });
      }
      return false;
    } finally {
      this.controllers.delete(controller);
      this.publish();
    }
  }
  // 去重标记与最近读数原子保存，只包含统计字段。
  async saveCache() {
    const file = path.join(this.directory, 'snapshots.json'),
      data = JSON.stringify({
        readings: Object.fromEntries(this.readings),
        waitingResumes: this.autoResume.pending(),
        alerts: [...this.alerts.seen].slice(-3000),
      });
    this.cacheQueue = (this.cacheQueue || Promise.resolve())
      .catch(() => {})
      .then(async () => {
        // 在串行队列内对比最后一次成功写入，空闲检查和相同缓存的退出保存不触盘。
        if (data === this.savedCacheData) return;
        await fs.writeFile(file + '.tmp', data, { mode: 0o600 });
        await fs.rename(file + '.tmp', file);
        this.savedCacheData = data;
      });
    await this.cacheQueue;
  }

  // 账本 Worker 更新进度、额度和状态，由独立的任务 Worker 派送提醒。
  workerMessage(m) {
    if (this.stopped) return;
    // 手动扫描和自动扫描失败都应解除忙碌状态，下次成功后重新发布汇总。
    if (m.type === 'index-error' && (!m.id || m.operation === 'scan' || m.operation === 'rebuild')) {
      this.scanning = false;
      this.summaryRevision = null;
      this.indexError = t('monitor.couldn-t-scan-the-local-ledger-refresh');
      this.publish();
    }
    if (m.id) {
      const promise = this.pending.get(m.id);
      if (promise) {
        this.pending.delete(m.id);
        m.error ? promise.reject(new Error(m.error)) : promise.resolve(m.result);
      }
      return;
    }
    if (m.type === 'progress') {
      this.progress = m;
      this.scanning = !m.complete;
    }
    if (m.type === 'log-quota') this.logs.set(m.home, { quota: m.quota, account: m.account });
    if (m.type === 'thread-state') this.activeTasks.set(`${m.home}:${m.thread}`, m);
    if (m.type === 'thread-states')
      this.activeTasks = new Map(m.states.map((state) => [`${state.home}:${state.thread}`, state]));
    if (m.type === 'indexed') {
      this.indexedAt = m.at;
      this.dataRevision = m.revision;
      this.scheduleSummary(m.revision);
    }
    this.publish();
  }
  // 空闲扫描不重复汇总全部历史，跨日和统计口径变化则顺序重算。
  scheduleSummary(revision) {
    const today = dayKey(Date.now(), this.timezone);
    if (revision !== undefined && revision === this.summaryRevision && today === this.summaryDay) return;
    this.summaryRevision = revision;
    this.summaryDay = today;
    this.summaryPromise = (this.summaryPromise || Promise.resolve()).then(() => this.updateSummary());
  }
  // 汇总按应用设定的时区取本地今天，预算提醒与页面一致。
  async updateSummary() {
    try {
      const timezone = this.timezone;
      const today = dayKey(Date.now(), timezone);
      const summary = await this.request('report', {});
      const daily = await this.request('report', {
        filter: {
          from: midnight(today, timezone),
          to: midnight(nextDay(today), timezone),
        },
      });
      // 放弃中途切换时区的结果，避免发送上一时区的预算提醒。
      if (timezone !== this.timezone || today !== dayKey(Date.now(), timezone)) return;
      this.summary = summary;
      this.today = daily;
      this.indexError = null;
      for (const instance of this.instances) {
        const usage = this.today.threads.filter((t) => t.home === instance.id),
          count = usage.reduce((a, b) => a + b.tokens, 0),
          cost = usage.reduce((a, b) => a + b.cost, 0);
        for (const [name, reached] of [
          ['token', this.settings.tokenBudget && count >= this.settings.tokenBudget],
          ['cost', this.settings.costBudget && cost >= this.settings.costBudget],
        ]) {
          const key = `budget:${name}:${instance.id}:${today}`;
          if (reached && !this.alerts.seen.has(key)) {
            this.alerts.seen.add(key);
            this.notify(instance, {
              event: 'quota',
              text: name === 'token' ? t('monitor.today-s-token-budget-has-been-reached') : t('monitor.today-s-estimated-cost-budget-has-been'),
            });
          }
        }
      }
      this.publish();
    } catch {
      this.summaryRevision = null;
      this.indexError = t('monitor.couldn-t-summarize-the-local-ledger-refresh');
      this.publish();
    }
  }

  // 重新开启状态采集时同步已有提问和审批的标识，不下发标题、问题或回答。
  syncTaskWaits() {
    const tracking = activityMode(activeActions(this.settings));
    const waits = [...this.pendingWaits.values()].filter(wait => tracking || wait.event === 'approval')
      .map(({ home, thread, turn, request, event, time }) => ({ home, thread, turn, request, event, time }));
    this.taskWorker?.postMessage({ type: 'task-waits', waits });
  }

  // 列表使用进程内递增编号，旧按钮不会误删新请求。手动移除不会向 Codex 提交任何决定。
  dismissWait(id) {
    if (!this.pendingWaits.delete(id)) return;
    this.mainTaskNotices = this.mainTaskNotices.filter(task => task.waitId !== id);
    this.syncTaskWaits();
    this.emit('waits-changed');
  }

  // 静音的等待不占用任务完成的展示队列，已入队的声音在实际播放前再次检查开关。
  waitSoundEnabled(event) {
    return this.settings.soundEnabled && (event === 'question' ? this.settings.questionSound : this.settings.approvalSound);
  }

  // 有效期只用于去重和过滤旧日志。已显示的信封始终保留到对应请求解除。
  receiveWaitEvents(waits, boundaries, known) {
    const oldest = Date.now() - WAIT_MAX_AGE;
    for (const [key, time] of this.seenWaits) if (time < oldest) this.seenWaits.delete(key);
    this.waitBoundaries = this.waitBoundaries.filter(event => event.time >= oldest);
    const closed = [...boundaries, ...waits.filter(event => event.resolved)];
    let changed = false;
    for (const event of closed) if (event.time >= oldest) this.waitBoundaries.push(event);
    for (const [id, wait] of this.pendingWaits) {
      if (known.has(wait.home) && !closed.some(event => waitEnded(wait, event))) continue;
      this.pendingWaits.delete(id);
      changed = true;
    }
    this.mainTaskNotices = this.mainTaskNotices.filter(task => !task.waitId ||
      (task.time >= oldest && this.pendingWaits.has(task.waitId)));
    const pending = new Set([...this.pendingWaits.values()].map(wait => wait.key));
    for (const wait of waits) {
      if (wait.resolved || !known.has(wait.home) || wait.time < oldest || !['question', 'approval'].includes(wait.event)) continue;
      const key = JSON.stringify([wait.home, wait.thread, wait.turn, wait.event, wait.request]);
      if (pending.has(key) || this.seenWaits.has(key)) continue;
      this.seenWaits.set(key, wait.time);
      if (isQuiet(this.settings) || this.waitBoundaries.some(event => waitEnded(wait, event))) continue;
      const id = ++this.nextWaitId;
      this.pendingWaits.set(id, { ...wait, key, id });
      changed = true;
      if (this.waitSoundEnabled(wait.event))
        this.mainTaskNotices.push({ home: wait.home, event: wait.event, time: wait.time, waitId: id });
    }
    if (changed || waits.some(wait => wait.event === 'approval')) this.syncTaskWaits();
    if (changed) this.emit('waits-changed');
  }

  // 计费观测先于免打扰和提醒去重；同一批的子代理通知排在主任务之后。
  receiveTaskEvents(tasks, starts = [], waits = []) {
    if (this.stopped) return;
    // 实际限额事件自带目标，免打扰与通知去重不影响续接。用户新输入立即撤销旧任务的等待。
    if (this.settings.autoResumeEnabled) this.autoResume.track(tasks, starts);
    // 提醒排队时可能已开始下一轮，此时不补播上一组的庆祝。
    if (starts.length) {
      const homes = new Set(starts.filter(task => task.source === '主任务').map(task => task.home));
      for (const pending of this.mainTaskNotices) if (homes.has(pending.home)) pending.workComplete = false;
    }
    const known = new Set(this.instances.map(({ id }) => id));
    const terminals = new Map();
    for (const task of tasks) {
      if (!known.has(task.home) || task.source !== '主任务' || !task.terminal) continue;
      const key = usageTurnKey(task);
      if (!terminals.has(key) || task.status === 'complete') terminals.set(key, task);
    }
    const relay = this.apiUsage?.observeTasks(starts.filter((task) => known.has(task.home)), [...terminals.values()]);
    this.receiveWaitEvents(waits, [...starts, ...terminals.values()].filter(task => task.source === '主任务'), known);
    const results = new Map();
    for (const task of tasks) {
      if (!known.has(task.home)) continue;
      if (task.source !== '主任务' && task.source !== '子代理') continue;
      if (task.source === '子代理' && task.status !== 'complete') continue;
      const key = usageTurnKey(task);
      if (this.seenTaskTurns.has(key)) continue;
      const prior = results.get(key);
      // 同批日志优先使用最终成功结果，重复的成功记录优先取有本轮用量的版本。
      if (!prior || (task.status === 'complete' && (prior.status === 'error'
        || (prior.status === 'complete' && task.turnUsage && !prior.turnUsage))))
        results.set(key, task);
    }
    if (!results.size && !waits.length) return;
    const quiet = isQuiet(this.settings);
    for (const [key, task] of results) {
      // 免打扰或关闭子代理时同样消费事件，之后开启时不补播。
      this.seenTaskTurns.add(key);
      if (quiet) continue;
      if (task.source === '主任务') this.mainTaskNotices.push({ ...task, relay: relay?.get(key) });
      else if (this.settings.subagentNotifications) this.subagentTaskNotices.push(task);
    }
    this.flushTaskNotices();
  }
  // 经典星光仍逐次反馈。举手庆祝只播放在已观测到的最后一次成功，不改变通知与气泡。
  successExpression(task) {
    const settings = activeActions(this.settings);
    if (!basicExpressionEnabled(settings, 'success')) return null;
    if (settings.characterId !== 'dragon' || settings.characterAsset) return 'happy';
    if (chooseAction('success', settings) !== 'celebrate') return 'happy';
    return task.workComplete ? 'celebrate' : null;
  }

  // 每次显示一条并留出声音间隔，主任务到达时可以抢在子代理之前显示。
  flushTaskNotices() {
    clearTimeout(this.taskNoticeTimer);
    this.taskNoticeTimer = null;
    if (this.stopped) return;
    while (this.mainTaskNotices.length || this.subagentTaskNotices.length) {
      if (isQuiet(this.settings)) {
        this.mainTaskNotices.length = 0;
        this.subagentTaskNotices.length = 0;
        return;
      }
      const main = this.mainTaskNotices.length > 0;
      const wait = this.taskNoticeAvailableAt - Date.now();
      if (wait > 0 && !(main && this.lastTaskNoticeWasSubagent)) {
        this.taskNoticeTimer = setTimeout(() => this.flushTaskNotices(), wait);
        return;
      }
      const task = (main ? this.mainTaskNotices : this.subagentTaskNotices).shift();
      const instance = this.instances.find(({ id }) => id === task.home);
      if (!instance || (!main && !this.settings.subagentNotifications)) continue;
      if (task.waitId && (!this.pendingWaits.has(task.waitId) || !this.waitSoundEnabled(task.event)
        || Date.now() - task.time > WAIT_MAX_AGE)) continue;
      this.lastTaskNoticeWasSubagent = !main;
      this.taskNoticeAvailableAt = Date.now() + TASK_NOTICE_GAP_MS;
      if (task.waitId) {
        // 不走任务通知，以免打断用量气泡、抢焦点或触发插件。
        this.emit('wait-sound', task.home, task.event);
        continue;
      }
      // 以派送时穿着的装扮为准，不能读取另一套的失败与中止开关。
      const actions = activeActions(this.settings);
      this.notify(instance, main ? {
        dialogueKind: task.status === 'complete' ? 'complete' : task.status === 'cancelled' ? 'cancelled' : 'error',
        event: task.status === 'error' ? 'error' : 'complete',
        expression: task.status === 'complete' ? this.successExpression(task)
          : task.status === 'error' ? (basicExpressionEnabled(actions, 'failure') ? 'sad' : null)
          : task.interrupted && statusEnabled(actions) && actions.statusStopped ? 'stopped' : null,
        turnUsage: task.status === 'complete' ? task.turnUsage : null,
        ...(task.status === 'complete' && task.relay ? { relay: task.relay } : {}),
      } : { event: 'complete', text: t('monitor.subagent-completed') });
    }
  }
  // 静音时仍更新数据；额度、预算和子代理提醒保留原文，主任务传结果和表情。
  notify(instance, notice) {
    if (!isQuiet(this.settings))
      this.emit('notice', {
        ...notice,
        home: instance.id,
        name: instanceLabel(instance, this.settings),
        system: this.settings.notifications,
      });
  }
  // 统一查询请求 ID，关闭和错误时拒绝待处理承诺。
  request(type, params = {}) {
    if (this.stopped) return Promise.reject(new Error(t('dashboard.the-app-is-closing')));
    if (this.workerUnavailable) return Promise.reject(new Error(t('monitor.usage-tracking-stopped-reopen-the-app-to')));
    const id = ++this.requestId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ id, type, ...params }); }
      catch (error) { this.pending.delete(id); reject(error); }
    });
  }
  // 统计进程意外退出后同时结束当前和后续请求，避免刷新按钮永久等待。
  workerFailed() {
    this.workerUnavailable = true;
    this.scanning = false;
    this.indexError = t('monitor.usage-tracking-stopped-reopen-the-app-to');
    for (const pending of this.pending.values()) pending.reject(new Error(this.indexError));
    this.pending.clear();
    this.publish();
  }
  // 按实际新鲜度选择数据，不将几小时前的日志当作实时额度。
  snapshot() {
    const now = Date.now();
    return {
      settings: this.settings,
      resumeStatus: this.autoResume.snapshot(),
      systemZone: this.systemZone,
      ...this.capabilities,
      instances: this.instances.map((i) => {
        const r = this.readings.get(i.id) || {},
          log = this.logs.get(i.id);
        let quota = r.quota;
        if (
          canUseQuotaLog(r) &&
          (!quota || now - quota.capturedAt > QUOTA_FRESH_MS) &&
          log?.quota &&
          now - log.quota.capturedAt <= QUOTA_FRESH_MS &&
          (!r.identity || r.identity === log.account)
        )
          // 保留界面中的带说明快照。独立标记账号核对状态，不让桌宠靠翻译文案猜测来源。
          quota = { ...log.quota, accountVerified: Boolean(r.identity),
            source: r.identity ? log.quota.source : t('monitor.session-snapshot-account-unverified') };
        const stale = !quota || now - quota.capturedAt > QUOTA_FRESH_MS;
        const tasks = [...this.activeTasks.values()].filter((t) => t.home === i.id);
        return {
          ...publicInstance({ ...i, processes: this.processes.filter((p) => p.home === i.home) }),
          ...r,
          quota,
          apiUsage: this.apiUsage?.snapshot(i.id) || null,
          stale,
          taskState: tasks.some((t) => t.status === 'working' && now - (t.lastAt || 0) < 600000)
            ? 'working'
            : tasks.some((t) => t.status === 'error' && now - (t.lastAt || 0) < 600000)
              ? 'error'
              : tasks.some((t) => t.status === 'complete' && now - (t.lastAt || 0) < 600000)
                ? 'complete'
                : 'unknown',
        };
      }),
      progress: this.progress,
      indexedAt: this.indexedAt,
      dataRevision: this.dataRevision,
      refreshState: this.refreshState,
      indexError: this.indexError,
      nativeError: this.nativeError,
      screenPermission: this.screenPermission,
      projects: this.summary?.projects || [],
      summary: this.summary
        ? Object.fromEntries(
            Object.entries(this.summary).filter(([k]) => !['threads', 'projects'].includes(k)),
          )
        : null,
      today: this.today
        ? Object.fromEntries(
            Object.entries(this.today).filter(([k]) => !['threads', 'projects'].includes(k)),
          )
        : null,
    };
  }
  // 高频几何变化不高频重绘设置页面，采集状态最多每秒发布四次。
  publish() {
    if (this.stopped || this.publishTimer) return;
    this.publishTimer = setTimeout(() => {
      this.publishTimer = null;
      this.emit('update', this.snapshot());
    }, 250);
  }
  // 采集设置变化后重新配置索引；独立保存瞳色时沿用当前采集状态。
  async saveSettings(value, { refreshUsage = true } = {}) {
    const saved = await this.settingsStore.save(value);
    const previous = this.settings || {};
    this.settings = saved;
    if (this.stopped) return this.settings;
    this.autoResume.configure(saved, this.instances.filter(i => !saved.hiddenHomes.includes(i.home)));
    if (!saved.autoResumeEnabled) {
      for (const home of this.resumeSessions.entries.keys()) this.resumeSessions.remove(home);
    }
    this.apiUsage?.setTimezone(this.timezone);
    // 语言保存后立即通知界面，避免原生菜单等待限频的采集快照。
    if (saved.locale !== previous.locale) this.emit('locale', saved.locale);
    // 单独开关某个工具时，采集模式可能不变，但预判和补播必须使用新选择。
    const before = activeActions(previous), after = activeActions(saved);
    if (saved.taskCheckSeconds !== previous.taskCheckSeconds || activityMode(after) !== activityMode(before)
      || !isDeepStrictEqual(enabledToolActions(after), enabledToolActions(before))) this.configureTaskWorker();
    if (!saved.subagentNotifications) this.subagentTaskNotices.length = 0;
    // 只有扫描周期变动时才重置计时器，换装和调整显示偏好都不打断扫描。
    if (refreshUsage && saved.scanSeconds !== previous.scanSeconds) {
      clearInterval(this.scanTimer);
      this.scanTimer = setInterval(() => {
        if (!this.scanning) this.worker.postMessage({ type: 'scan' });
      }, this.settings.scanSeconds * 1000);
    }
    // 已在读取的目录使用旧设置，不能让它代替本次保存后的发现。
    const previousInstances = this.instances;
    if (refreshUsage && instanceSettingsChanged(previous, saved)) {
      if (this.discoveryPromise) await this.discoveryPromise;
      await this.discover();
    }
    // 新目录的 configure 消息已带最新偏好，避免再按旧目录安排一次扫描。
    const remapped = homesChanged(previousInstances, this.instances);
    if (refreshUsage && !remapped && ['timezone', 'prices', 'tokenBudget', 'costBudget', 'retentionDays'].some(
      key => !isDeepStrictEqual(previous[key], saved[key]),
    )) this.configureLedger(previous.retentionDays !== saved.retentionDays);
    this.publish();
    return this.settings;
  }
  // 聚焦通过 PID 进行，不依据易变化的窗口标题。
  focus(id, previousPid) {
    if (!this.nativeDesktop) return;
    const instance = this.instances.find((i) => i.id === id);
    const proc = instance && followProcess(this.processes, instance.home, previousPid);
    if (proc)
      spawn(nativeBridgePath(ROOT), ['--focus', String(proc.pid)], {
        windowsHide: true,
        stdio: 'ignore',
      }).on('error', () => {});
  }
  // 用刚获焦的气泡启动短命令，请求聚焦准确窗口句柄并限制等待时间。
  focusCompletedHost(pid, host, bubble) {
    if (!this.nativeDesktop) return Promise.resolve(false);
    return new Promise((resolve) => {
      const bridge = spawn(nativeBridgePath(ROOT), ['--focus-from-bubble', String(pid), String(host), String(process.pid), bubble], {
        windowsHide: true, stdio: 'ignore', timeout: 1500,
      });
      bridge.once('error', () => resolve(false));
      bridge.once('exit', (code) => resolve(code === 0));
    });
  }
  // 权限只在用户点击入口时请求，后台统计无需此权限。
  requestPermission() {
    if (!this.nativeDesktop) return Promise.resolve();
    return new Promise(resolve => {
      const bridge = spawn(nativeBridgePath(ROOT), ['--permission'], { stdio: 'ignore', windowsHide: true });
      bridge.once('error', () => resolve());
      bridge.once('exit', () => resolve());
    });
  }
  // 退出停止调度、结束自身查询和原生桥，并刷新数据库检查点。
  async stop() {
    this.stopped = true;
    this.autoResume.stop();
    this.resumeSessions.stop();
    for (const timer of [
      this.discoveryTimer,
      this.scanTimer,
      this.refreshTimer,
      this.apiUsageTimer,
      this.publishTimer,
      this.nativeRetry,
      this.logTimer,
      this.taskWorkerRetry,
      this.taskNoticeTimer,
    ])
      clearTimeout(timer);
    for (const c of this.controllers.keys()) c.abort();
    this.accountSessions.stop();
    const apiStop = this.apiUsage?.stop();
    this.native?.kill();
    const taskStop = this.taskWorker?.terminate().catch(() => {});
    this.taskWorker = null;
    await this.settingsStore.flush().catch((error) => console.error('退出前保存偏好失败：', error.message));
    await this.saveCache().catch(() => {});
    for (const p of this.pending.values()) p.reject(new Error(t('dashboard.the-app-is-closing')));
    this.pending.clear();
    if (this.worker) {
      let deadline;
      if (!this.workerUnavailable) {
        // 正常退出立即移除兜底计时器，不额外拖延进程结束。
        const exited = new Promise((resolve) => this.worker.once('exit', resolve));
        this.worker.postMessage({ type: 'close' });
        try {
          await Promise.race([exited, new Promise((resolve) => { deadline = setTimeout(resolve, 4000); })]);
        } finally { clearTimeout(deadline); }
      }
      await this.worker.terminate();
    }
    await taskStop;
    await apiStop;
  }
}
