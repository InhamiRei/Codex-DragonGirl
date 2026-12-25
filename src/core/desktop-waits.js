import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readLogLines } from './log-lines.js';

// 最长检查间隔为一分钟，留出少量调度余量。只限制新通知的接收，不限制待办的保留时间。
export const WAIT_MAX_AGE = 65_000;
const MAX_READ = 512 * 1024;
const THREAD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const REQUEST_ID = /^[a-z0-9_.:-]{1,180}$/i;

// 只读桌面客户端的日志，命令行的工具调用无法区分人工审批和自动放行。
export function desktopLogRoots(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'win32') return env.LOCALAPPDATA ? [path.join(env.LOCALAPPDATA, 'Codex', 'Logs')] : [];
  if (platform === 'darwin') return [path.join(home, 'Library', 'Logs', 'com.openai.codex')];
  const config = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return ['Codex', 'ChatGPT', 'com.openai.codex'].map(name => path.join(config, name, 'logs'));
}

// 多题卡的最后一项是题号。只有调用编号参与卡片去重，后续卡片仍能各提醒一次。
function questionId(encoded) {
  const parts = JSON.parse(encoded);
  if (Array.isArray(parts) && parts[0] === 'request_user_input_async' &&
      typeof parts[1] === 'string' && REQUEST_ID.test(parts[1])) return parts[1];
}

// 只接受客户端实际派发的两类通知，过滤重复阶段、被抑制的请求和正文里引用的日志片段。
export function desktopWait(line) {
  const match = /^(\S+) (?:\w+ )?(?:\[[\w.-]+\] )?\[desktop-notifications\] (show notification|forward show) (.+)$/.exec(line);
  if (!match) return;
  const time = Date.parse(match[1]);
  if (!Number.isFinite(time)) return;
  const [, , stage, fields] = match;
  const kind = /(?:^| )kind=(question|permission)(?: |$)/.exec(fields)?.[1];
  if (stage === 'show notification') {
    const thread = /(?:^| )conversationId=(\S+)/.exec(fields)?.[1];
    const id = /(?:^| )requestId=(\S+)/.exec(fields)?.[1];
    if (!kind || !thread || !THREAD_ID.test(thread) || !id || !REQUEST_ID.test(id) ||
        ['null', 'undefined', 'none'].includes(id)) return;
    return { time, thread, request: id, event: kind === 'permission' ? 'approval' : 'question' };
  }
  // 异步提问在第一阶段没有 requestId。转发记录中包含本机、对话、轮次及嵌套的卡片编号。
  const encoded = /(?:^| )notificationId=async-question-(\[.*\])(?: |$)/.exec(fields)?.[1];
  if (!encoded || kind !== 'question') return;
  try {
    const parts = JSON.parse(encoded);
    if (!Array.isArray(parts) || parts.at(-4) !== 'local') return;
    const [thread, turn, item] = parts.slice(-3);
    const request = questionId(item);
    if (!THREAD_ID.test(thread) || !THREAD_ID.test(turn) || !request) return;
    return { time, thread, turn, request, event: 'question' };
  } catch { return; }
}

// 点开通知与提问工具的 accepted 都不代表已处理。只取明确答复或已结束操作的标识，不传出内容。
export function waitResolutions(line, thread, approvals) {
  if (!line || (!line.includes('<send_user_message_question_reply>') &&
      !(approvals?.size && line.includes('"item_completed"') && (line.includes('"CommandExecution"') || line.includes('"FileChange"'))))) return [];
  try {
    const { type, payload, timestamp, ordinal } = JSON.parse(line.toString('utf8'));
    const time = Date.parse(timestamp);
    if (!Number.isFinite(time)) return [];
    // 只有请求与操作编号完全一致时才解除，不能用其它命令的完成推断审批结果。
    if (type === 'event_msg' && payload?.type === 'item_completed' && payload.thread_id === thread) {
      const item = payload.item;
      if (!['CommandExecution', 'FileChange'].includes(item?.type) ||
          !['completed', 'failed', 'declined', 'cancelled'].includes(item.status) ||
          !approvals?.has(item.id)) return [];
      return [{ time, ordinal, request: item.id, event: 'approval' }];
    }
    if (type !== 'response_item' || payload?.type !== 'message' || payload.role !== 'user') return [];
    const result = [];
    for (const part of payload.content) {
      const match = part.type === 'input_text' &&
        /^\s*<send_user_message_question_reply>([\s\S]*?)<\/send_user_message_question_reply>\s*$/.exec(part.text);
      if (!match) continue;
      for (const answer of JSON.parse(match[1])) {
        const request = questionId(answer.questionItemId);
        if (request) result.push({ time, ordinal, request, event: 'question' });
      }
    }
    return result;
  } catch { return []; }
}

// 只查询显示名称和来源。title 可能包含整段首条消息，缺少 name 时不可拿它作为替代。
async function lookup(home, thread) {
  const databases = (await fs.readdir(home).catch(() => []))
    .filter(name => /^state_\d+\.sqlite$/.test(name))
    .sort((a, b) => Number(b.match(/\d+/)[0]) - Number(a.match(/\d+/)[0]));
  if (!databases.length) return;
  let db;
  try {
    db = new DatabaseSync(path.join(home, databases[0]), { readOnly: true });
    const columns = new Set(db.prepare('PRAGMA table_info(threads)').all().map(row => row.name));
    const filters = ['id=?', 'archived=0', "source IN ('vscode', 'appServer')"];
    if (columns.has('thread_source')) filters.push("thread_source='user'");
    if (columns.has('attached_thread_parent_id')) filters.push('attached_thread_parent_id IS NULL');
    if (columns.has('agent_role')) filters.push('agent_role IS NULL');
    const row = db.prepare('SELECT name FROM threads WHERE ' + filters.join(' AND ')).get(thread);
    return row?.name?.replace(/\s+/g, ' ').trim().slice(0, 80);
  } catch { return; }
  finally { db?.close(); }
}

// 跨午夜同时检查本地和 UTC 日期目录。只访问已知当天目录，不递归翻查历史。
function folders(root, now) {
  const result = new Set([root]);
  for (const time of [now, now - 86400000]) {
    const date = new Date(time);
    for (const offset of [0, date.getTimezoneOffset() * 60000]) {
      const day = new Date(time - offset).toISOString().slice(0, 10);
      result.add(path.join(root, ...day.split('-')));
    }
  }
  return result;
}

// 一个任务线程共用一份桌面日志游标。多开实例共用日志目录时，只在能唯一确定归属时派送。
export class DesktopWaitReader {
  // 测试可传入隔离目录，生产环境只使用当前系统的客户端目录。
  constructor(startedAt, roots = desktopLogRoots()) {
    this.startedAt = startedAt;
    this.roots = roots;
    this.positions = new Map();
  }

  // 限制一次读取量，轮转或截断后从新文件尾部恢复。半行保持原偏移，等待下次写完。
  async readFile(file, now, result) {
    const stat = await fs.lstat(file);
    if (!stat.isFile()) return;
    const identity = [stat.dev, stat.ino, stat.birthtimeMs].join(':');
    const prior = this.positions.get(file);
    const continuing = prior?.identity === identity && stat.size >= prior.size;
    if (continuing && stat.size === prior.size && stat.mtimeMs === prior.mtime) return;
    // Windows 写入句柄长期开着时，修改时间可能晚于文件长度更新。旧文件也要记住起点。
    if (!stat.size || (!continuing && stat.mtimeMs < Math.max(this.startedAt, now - WAIT_MAX_AGE))) {
      this.positions.set(file, { identity, offset: stat.size, size: stat.size, mtime: stat.mtimeMs });
      return;
    }
    let offset = continuing && stat.size > prior.size ? prior.offset : 0;
    const start = Math.max(offset, stat.size - MAX_READ);
    if (start >= stat.size) return;
    const stream = createReadStream(file, { start, end: stat.size - 1 });
    for await (const entry of readLogLines(stream, start)) {
      const partial = offset < start;
      offset = entry.offset;
      if (partial || !entry.line?.includes('[desktop-notifications]')) continue;
      const wait = desktopWait(entry.line.toString('utf8'));
      if (wait && wait.time > this.startedAt && wait.time >= now - WAIT_MAX_AGE && wait.time <= now + 1000) result.push(wait);
    }
    this.positions.set(file, { identity, offset, size: stat.size, mtime: stat.mtimeMs });
  }

  // 日志目录不存在、数据库忙或客户端格式不匹配时，跳过该来源，不影响完成提醒。
  async scan(sources, now = Date.now()) {
    const events = [];
    const current = new Set();
    for (const root of this.roots) for (const dir of folders(root, now)) {
      const files = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const file of files) {
        if (!file.isFile() || !/^codex-desktop-.*\.log$/i.test(file.name)) continue;
        const target = path.join(dir, file.name);
        current.add(target);
        await this.readFile(target, now, events).catch(() => {});
      }
    }
    for (const file of this.positions.keys()) if (!current.has(file)) this.positions.delete(file);
    const owners = new Map(), result = [];
    for (const event of events.sort((a, b) => a.time - b.time)) {
      if (!owners.has(event.thread)) {
        const matches = [];
        for (const { id, home } of sources.values()) {
          const name = await lookup(home, event.thread);
          if (name) matches.push({ home: id, name });
        }
        owners.set(event.thread, matches.length === 1 ? matches[0] : null);
      }
      const owner = owners.get(event.thread);
      if (owner) result.push({ ...event, ...owner });
    }
    return result;
  }
}
