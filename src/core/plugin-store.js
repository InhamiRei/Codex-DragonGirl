import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readPluginFolder, WATER_ID } from './plugin-package.js';
import { compareVersions } from '../shared/releases.js';
import { pluginSettings } from '../shared/plugins.js';
import { t } from '../shared/i18n.js';

const UUID = /^[a-f0-9-]{36}$/;

// 将完整文件写入同目录的临时副本，只有落盘后才替换旧状态。
async function commit(file, data) {
  const pending = file + '.tmp';
  await fs.writeFile(pending, JSON.stringify(data), { mode: 0o600, flush: true });
  await fs.rename(pending, file);
}

// 安装实例使用随机编号，作者标识只用于查找，不参与磁盘寻址。
export class PluginStore {
  // 插件包、偏好和统计与账号及通用设置彼此独立。
  constructor(directory, bundled) {
    this.root = path.join(directory, 'plugins');
    this.bundled = bundled;
    this.items = new Map();
    this.queue = Promise.resolve();
    this.warnings = [];
  }

  // 窗口、菜单和计时器共用一个写入序列，单个失败不阻塞后续操作。
  run(operation) {
    const pending = this.queue.then(operation);
    this.queue = pending.catch(() => {});
    return pending;
  }

  // 启动只加载已提交的版本。单个插件不可用时仍然正常打开龙娘。
  async load() {
    this.official = await readPluginFolder(this.bundled, true);
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    for (const dir of await fs.readdir(this.root, { withFileTypes: true })) {
      // 退出中断的卸载按已确认的删除意图续做。
      if (dir.isDirectory() && dir.name.endsWith('.deleting') && UUID.test(dir.name.slice(0, -9))) {
        await fs
          .rm(path.join(this.root, dir.name), { recursive: true, force: true })
          .catch(() => this.warnings.push(t('plugins.loadError')));
        continue;
      }
      if (!dir.isDirectory() || !UUID.test(dir.name)) continue;
      const folder = path.join(this.root, dir.name);
      try {
        const state = JSON.parse(await fs.readFile(path.join(folder, 'state.json'), 'utf8'));
        if (!UUID.test(state.release)) throw Error('release');
        const pkg = await readPluginFolder(path.join(folder, state.release), state.id === WATER_ID, true);
        if (pkg.manifest.id !== state.id || this.items.has(state.id)) throw Error('id');
        const config = this.config(pkg, state);
        const records = [];
        const recordMonths = new Map();
        for (const file of await fs.readdir(folder)) {
          if (/^\d{4}-\d\d\.json$/.test(file)) {
            const rows = JSON.parse(await fs.readFile(path.join(folder, file), 'utf8'));
            for (const row of rows) {
              if (Number.isSafeInteger(row.time) && Number.isFinite(row.amount) && UUID.test(row.id)) {
                records.push(row);
                recordMonths.set(row.id, file.slice(0, -5));
              }
            }
          }
          // 进程在更新切换前后中断时，回收没有被正式状态引用的包副本。
          if (UUID.test(file) && file !== state.release)
            await fs.rm(path.join(folder, file), { recursive: true, force: true }).catch(() => {});
        }
        this.items.set(state.id, {
          folder,
          pkg,
          records: records.sort((a, b) => a.time - b.time),
          recordMonths,
          state: { ...state, ...config },
        });
      } catch (error) {
        this.warnings.push(t('plugins.loadError') + ' ' + dir.name.slice(0, 8) + ' · ' + error.message);
      }
    }
    const installed = this.items.get(WATER_ID);
    if (installed && compareVersions(this.official.manifest.version, installed.pkg.manifest.version) > 0) {
      try {
        await this.install(this.official, false);
      } catch (error) {
        this.warnings.push(error.message);
      }
    }
  }

  // 全局限制由宿主检查，包的默认值不能擅自打开声音或系统通知。
  config(pkg, options) {
    return {
      enabled: options.enabled === true,
      sound: options.sound === true,
      notify: options.notify === true,
      volume: Number.isFinite(options.volume) ? Math.max(0, Math.min(100, options.volume)) : 60,
      settings: pluginSettings(pkg.manifest, options.settings || {}),
    };
  }

  // 写入全新的只读包副本，迁移成功后一次切换指针。旧版文件不参与新包解压。
  async install(pkg, enabled) {
    const id = pkg.manifest.id,
      old = this.items.get(id);
    if (
      old &&
      (old.pkg.official !== pkg.official || compareVersions(pkg.manifest.version, old.pkg.manifest.version) <= 0)
    )
      throw Error(t('plugins.versionError'));
    const folder = old?.folder ?? path.join(this.root, randomUUID());
    const release = randomUUID(),
      target = path.join(folder, release);
    const config = this.config(pkg, old?.state ?? { enabled });
    const changes = [];
    for (const [name, v] of Object.entries(old?.state.settings ?? {})) {
      const next = config.settings[name];
      if (!isDeepStrictEqual(next, v)) changes.push(name + ' · ' + String(v) + ' → ' + (next ?? '–'));
    }
    // 升级时沿用仍然存在的规则频次，避免更新后重复打扰。
    const frequency = Object.fromEntries(
      pkg.spec.rules.filter((r) => old?.state.frequency?.[r.id]).map((r) => [r.id, old.state.frequency[r.id]])
    );
    const state = { id, release, ...config, changes, frequency };
    try {
      await fs.mkdir(path.join(target, 'assets'), { recursive: true, mode: 0o700 });
      for (const [name, data] of pkg.files)
        await fs.writeFile(path.join(target, name), data, { mode: 0o600, flag: 'wx' });
      await commit(path.join(folder, 'state.json'), state);
    } catch (error) {
      await fs.rm(old ? target : folder, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    const item = { folder, pkg, state, records: old?.records ?? [], recordMonths: old?.recordMonths ?? new Map() };
    this.items.set(id, item);
    if (old) await fs.rm(path.join(folder, old.state.release), { recursive: true, force: true }).catch(() => {});
    return item;
  }

  // 规则频率与当前配置一同提交，不把运行数据下发给界面。
  async persist(item) {
    if (this.items.get(item.state.id) === item) await commit(path.join(item.folder, 'state.json'), item.state);
  }

  // 只保存允许修改的字段，发布版本和插件编号由主进程维护。
  async save(item, options) {
    const state = { ...item.state, ...this.config(item.pkg, { ...item.state, ...options }), changes: [] };
    await commit(path.join(item.folder, 'state.json'), state);
    item.state = state;
  }

  // 记录按首次写入的 UTC 月份存放；修改时间跨月仍只需原子替换一份文件。
  async record(item, { operation, id, amount, time, token = randomUUID() }) {
    const rows = item.records;
    const targeted = operation === 'edit' || operation === 'delete';
    let previous;
    if (operation === 'undo') previous = rows.at(-1);
    else if (targeted) previous = rows.find((r) => r.id === id);
    const removing = operation === 'undo' || operation === 'delete';
    if (operation === 'undo' && !previous) return;
    if (targeted && !previous) throw Error(t('plugins.invalid', { field: 'record' }));
    if (operation === 'undo' && id && previous.id !== id) return;
    if (!removing && (!Number.isFinite(amount) || amount < 0 || amount > 1000000))
      throw Error(t('plugins.invalid', { field: 'amount' }));
    time ??= previous?.time ?? Date.now();
    if (!Number.isSafeInteger(time) || time < 0 || time > Date.now() + 1000)
      throw Error(t('plugins.invalid', { field: 'time' }));
    if (rows.some((r) => r.id === token)) return;
    const identity = previous ?? { id: token, unit: item.pkg.manifest.unit ?? '' };
    const row = removing ? previous : { ...identity, time, amount };
    const next = rows.filter((r) => r !== previous);
    if (!removing) next.push(row);
    next.sort((a, b) => a.time - b.time);
    const month = item.recordMonths.get(row.id) ?? new Date(row.time).toISOString().slice(0, 7);
    await commit(
      path.join(item.folder, month + '.json'),
      next.filter((r) => r.id === row.id || item.recordMonths.get(r.id) === month)
    );
    if (removing) item.recordMonths.delete(row.id);
    else item.recordMonths.set(row.id, month);
    item.records = next;
    return row;
  }

  // 先移出可加载的命名空间，防止中断时重新激活部分清理的包。
  async remove(item) {
    const trash = item.folder + '.deleting';
    await fs.rename(item.folder, trash);
    this.items.delete(item.state.id);
    await fs.rm(trash, { recursive: true, force: true });
  }
}
