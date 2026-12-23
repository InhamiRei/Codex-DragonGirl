import { parentPort } from 'node:worker_threads';
import path from 'node:path';
import { ConversationUsage, findConversationLog, readDesktopThread } from '../core/composer-usage.js';

const POLL_MS = 500;
const READ_GRACE_MS = 2500;
const MAX_READERS = 3;
const readers = new Map();
let target = null, thread = null, running = false, controller = null;
let lastMessage = '', searchAfter = 0, routeFailureSince = null, usageFailureSince = null;

// 仅当当前对话或数值改变才向主线程传递输出，旧会话的数值不会进入新窗口。
function publish(usage) {
  if (!target) return;
  const message = { generation: target.generation, thread, usage };
  const key = JSON.stringify(message);
  if (key === lastMessage) return;
  lastMessage = key;
  parentPort.postMessage(message);
}

// 回收不再使用的会话账本，切回最近几个对话时仍可沿用已经解析的完整行。
function remember(key, reader) {
  readers.delete(key);
  readers.set(key, reader);
  if (readers.size > MAX_READERS) {
    const oldest = readers.keys().next().value;
    readers.get(oldest).close();
    readers.delete(oldest);
  }
}

// 当前会话清晰时短暂的读盘异常不会撤掉最后一次有效统计，持续失败才清空。
function unavailableUsage() {
  usageFailureSince ??= Date.now();
  if (Date.now() - usageFailureSince >= READ_GRACE_MS) publish(null);
}

// 增量读取选定的唯一会话；切换路由时外层心跳可以立即取消本次长日志读取。
async function refresh(selected, selectedThread, signal) {
  const key = `${selected.home}\0${selectedThread}`;
  let reader = readers.get(key);
  try {
    if (Date.now() < searchAfter) return;
    if (!reader) {
      const file = await findConversationLog(selected.home, selectedThread, signal);
      signal.throwIfAborted();
      if (!file) { unavailableUsage(); searchAfter = Date.now() + 1000; return; }
      reader = new ConversationUsage(selected.home, selectedThread, file);
    }
    remember(key, reader);
    const result = await reader.refresh(signal);
    if (!signal.aborted && target === selected && thread === selectedThread) {
      if (result) { usageFailureSince = null; searchAfter = 0; publish(result); }
      else {
        readers.delete(key); reader.close();
        unavailableUsage(); searchAfter = Date.now() + 1000;
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      // 文件移动或不可恢复的错误重新定位；短暂的系统 I/O 失败继续复用事务一致的增量索引。
      const transient = ['EAGAIN', 'EBUSY', 'EINTR', 'EIO', 'EACCES', 'EPERM', 'EMFILE', 'ENFILE', 'ERR_STREAM_PREMATURE_CLOSE'].includes(error?.code);
      if (reader && !transient) { readers.delete(key); reader.close(); }
      if (target === selected && thread === selectedThread) { unavailableUsage(); searchAfter = Date.now() + 1000; }
    }
  }
}

// 路由比历史扫描优先，先清空旧对话，再等待新对话日志索引的结果。
function poll() {
  if (!target) return;
  let selectedThread = readDesktopThread(target.home);
  if (selectedThread === undefined) {
    routeFailureSince ??= Date.now();
    if (Date.now() - routeFailureSince < READ_GRACE_MS) return;
    selectedThread = null;
  } else routeFailureSince = null;
  if (selectedThread !== thread) {
    controller?.abort();
    thread = selectedThread;
    searchAfter = 0; usageFailureSince = null;
    publish(null);
  }
  if (usageFailureSince !== null) unavailableUsage();
  if (!thread || running) return;
  running = true;
  controller = new AbortController();
  const selected = target;
  const signal = controller.signal;
  void refresh(selected, thread, signal).finally(() => { running = false; controller = null; });
}

// 宿主切换由主进程分配世代号，即使两个实例同时工作也只更新当前宿主。
parentPort.on('message', message => {
  controller?.abort();
  target = message.home && path.isAbsolute(message.home) ? message : null;
  thread = null;
  lastMessage = '';
  searchAfter = 0; routeFailureSince = usageFailureSince = null;
  if (target) { publish(null); poll(); }
});

setInterval(poll, POLL_MS);
