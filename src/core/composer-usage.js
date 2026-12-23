import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Ledger } from './ledger.js';

const THREAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const OWNER_KEY = 'electron-renderer-content-owner';
const ROUTE_KEY = 'desktop-last-route-v1';

// Codex 的 SQLite 设置保存 JSON 字符串或对象，新旧客户端使用同一条路由键。
function settingValue(value) {
  if (value == null) return null;
  try { return JSON.parse(typeof value === 'string' ? value : Buffer.from(value).toString('utf8')); }
  catch { return null; }
}

// 只接受明确的本机对话路由，新建页、远程会话和其他页面都不沿用旧对话。
export function threadFromDesktopRoute(value) {
  const route = typeof value === 'string' ? value : value?.route;
  const id = typeof route === 'string' && /^\/local\/([^/?#]+)(?:[/?#]|$)/.exec(route)?.[1];
  return id && THREAD_ID.test(id) ? id.toLowerCase() : null;
}

// 从当前渲染账户读取路由。undefined 代表暂时无法读取，null 代表已确认没有本地对话。
export function readDesktopThread(home) {
  const file = path.join(home, '.codex-global-state.sqlite');
  if (fs.existsSync(file)) {
    let db;
    try {
      db = new DatabaseSync(file, { readOnly: true });
      const read = db.prepare('SELECT value FROM settings WHERE scope=? AND key=?');
      const owner = settingValue(read.get('global', OWNER_KEY)?.value);
      if (typeof owner === 'string' && owner) {
        return threadFromDesktopRoute(settingValue(read.get(`electron-owner-atoms:${owner}`, ROUTE_KEY)?.value));
      }
      // 未引入账户隔离的旧版使用公共 atom 范围，不能任取其他账户的记录。
      return threadFromDesktopRoute(settingValue(read.get('atom', ROUTE_KEY)?.value));
    } catch { return undefined; }
    finally { db?.close(); }
  }
  // 旧版尚未迁移到 SQLite 时，同样按当前渲染账户读取 JSON 状态。
  try {
    const state = JSON.parse(fs.readFileSync(path.join(home, '.codex-global-state.json'), 'utf8'));
    const owner = state[OWNER_KEY];
    const atoms = typeof owner === 'string' && owner
      ? state[`electron-owner-atoms:${owner}`] : state['electron-persisted-atom-state'];
    return threadFromDesktopRoute(atoms?.[ROUTE_KEY]);
  } catch { return undefined; }
}

// 验证数据库给出的日志确实位于该实例的会话目录，并符合目标线程的文件名。
async function verifiedLog(home, thread, candidate) {
  if (typeof candidate !== 'string' || !path.isAbsolute(candidate)) return null;
  try {
    const file = await fsp.realpath(candidate);
    const relative = path.relative(home, file);
    const parts = relative.split(path.sep);
    const name = parts.at(-1)?.toLowerCase() || '';
    if (!['sessions', 'archived_sessions'].includes(parts[0])
      || (!name.endsWith(`${thread}.jsonl`) && !name.endsWith(`${thread}.jsonl.zst`))) return null;
    return (await fsp.stat(file)).isFile() ? file : null;
  } catch { return null; }
}

// 新版状态库直接记录 rollout 路径，只读查询；不依赖全量扫描或会话标题。
async function indexedLog(home, thread) {
  const names = (await fsp.readdir(home).catch(() => []))
    .filter(name => /^state_\d+\.sqlite$/.test(name))
    .sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]));
  for (const name of names) {
    let db;
    try {
      db = new DatabaseSync(path.join(home, name), { readOnly: true });
      const row = db.prepare('SELECT rollout_path FROM threads WHERE id=?').get(thread);
      if (row?.rollout_path) {
        const file = await verifiedLog(home, thread, row.rollout_path);
        if (file) return file;
        const compressed = await verifiedLog(home, thread, row.rollout_path + '.zst');
        if (compressed) return compressed;
      }
    } catch {} finally { db?.close(); }
  }
  return null;
}

// 日志已存在而旧状态库缺失时按文件身份查找，目录符号链接不递归。
async function searchLog(folder, thread, signal) {
  signal?.throwIfAborted();
  const entries = await fsp.readdir(folder, { withFileTypes: true }).catch(() => []);
  const suffix = `${thread}.jsonl`;
  const match = entries.find(entry => entry.isFile() && entry.name.toLowerCase().endsWith(suffix))
    || entries.find(entry => entry.isFile() && entry.name.toLowerCase().endsWith(suffix + '.zst'));
  if (match) return path.join(folder, match.name);
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const file = await searchLog(path.join(folder, entry.name), thread, signal);
    if (file) return file;
  }
  return null;
}

// 仅在当前对话变化或文件迁移时定位日志，UUIDv7 日期可优先缩小旧版查询范围。
export async function findConversationLog(directory, thread, signal) {
  if (!THREAD_ID.test(thread)) return null;
  thread = thread.toLowerCase();
  const home = await fsp.realpath(directory).catch(() => null);
  if (!home) return null;
  signal?.throwIfAborted();
  const indexed = await indexedLog(home, thread);
  signal?.throwIfAborted();
  if (indexed) return indexed;
  const date = new Date(Number.parseInt(thread.replaceAll('-', '').slice(0, 12), 16));
  const now = Date.now();
  if (date.getTime() > 1577836800000 && date.getTime() < now + 86400000) {
    for (const offset of [0, -1, 1]) {
      const day = new Date(date.getTime() + offset * 86400000);
      const folder = path.join(home, 'sessions', String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
      const file = await searchLog(folder, thread, signal);
      if (file) return verifiedLog(home, thread, file);
    }
  }
  for (const folder of ['sessions', 'archived_sessions']) {
    const file = await searchLog(path.join(home, folder), thread, signal);
    if (file) return verifiedLog(home, thread, file);
  }
  return null;
}

// 单对话独立内存账本沿用现有日志去重和继承边界，累计不受账本日期及保留期限影响。
export class ConversationUsage {
  // 每个读取器只绑定一份已核验的会话日志，不与全局账本共用文件或写入队列。
  constructor(home, thread, file) {
    this.home = home;
    this.thread = thread;
    this.file = file;
    this.ledger = new Ledger(':memory:');
  }

  // 新轮即使尚未产生用量也显示零；缓存命中率始终使用对话所有输入作为分母。
  async refresh(signal) {
    const state = await this.ledger.scanFile(this.file, this.home, signal);
    if (state.thread?.toLowerCase() !== this.thread) return null;
    // 日志没有新增明细且仍是同一轮时直接复用汇总，长对话空闲轮询不反复遍历全部记录。
    const revision = this.ledger.usageChanges;
    if (this.result && this.revision === revision && this.latestTurn === state.latestTurn) return this.result;
    const rows = this.ledger.rows({ thread: state.thread, home: this.home });
    let total = 0, input = 0, cached = 0, latest = 0;
    for (const row of rows) {
      total += row.total_tokens;
      input += row.input_tokens;
      cached += row.cached_input_tokens;
      if (state.latestTurn && row.turn === state.latestTurn) latest += row.total_tokens;
    }
    if (![total, input, cached, latest].every(Number.isSafeInteger)) return null;
    this.revision = revision;
    this.latestTurn = state.latestTurn;
    this.result = { total, latest: state.latestTurn ? latest : null, cacheHit: input > 0 && cached <= input ? cached / input : null };
    return this.result;
  }

  // 对话不再保留时释放增量索引，不留下数据库或日志副本。
  close() { this.ledger.close(); }
}
