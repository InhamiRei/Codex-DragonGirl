import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { OFFICIAL_PLUGINS, readPluginFolder } from './plugin-package.js';
import { compareVersions } from '../shared/releases.js';
import { pluginSettings } from '../shared/plugins.js';
import { t } from '../shared/i18n.js';
import { listing, portraitOwner } from './official-channel.js';
import { CHARACTERS } from '../shared/characters.js';

const UUID = /^[a-f0-9-]{36}$/;
const RETAINED_SUFFIX = '.retained';

// 将完整文件写入同目录的临时副本，只有落盘后才替换旧状态。
async function commit(file, data) {
  const pending = file + '.tmp';
  await fs.writeFile(pending, JSON.stringify(data), { mode: 0o600, flush: true });
  await fs.rename(pending, file);
}

// 已卸载的插件只保留预览和重装所需的索引，释放图标、音频、规则及打卡明细。
function retainedEntry({ folder, pkg }) {
  const { id, author, version } = pkg.manifest;
  return { folder, pkg: { official: pkg.official, manifest: { id, author, version } } };
}

// 安装实例使用随机编号，作者标识只用于查找，不参与磁盘寻址。
export class PluginStore {
  // 插件包、偏好和统计与账号及通用设置彼此独立。
  constructor(directory, bundled, channel) {
    this.channel = channel;
    this.root = path.join(directory, 'plugins');
    this.bundled = bundled;
    this.official = new Map();
    this.items = new Map();
    this.retained = new Map();
    this.queue = Promise.resolve();
    this.warnings = [];
  }

  // 窗口、菜单和计时器共用一个写入序列，单个失败不阻塞后续操作。
  run(operation) {
    const pending = this.queue.then(operation);
    this.queue = pending.catch(() => {});
    return pending;
  }

  // 读取一个安装或保留实例；保留实例的发布副本只用于识别来源与恢复配置。
  async readItem(folder, retained = false) {
    const state = JSON.parse(await fs.readFile(path.join(folder, 'state.json'), 'utf8'));
    if (!UUID.test(state.release)) throw Error('release');
    const officialId = Object.hasOwn(OFFICIAL_PLUGINS, state.id) ? state.id : undefined;
    // 保留卸载仅凭元数据识别旧版本，绝不把保留的清单当作可执行插件。
    let pkg;
    if (state.removed) {
      if (!folder.endsWith(RETAINED_SUFFIX) || state.removed.id !== state.id) throw Error('removed');
      pkg = { manifest: state.removed, official: state.id.startsWith('official.'), spec: { rules: [] } };
    } else if (state.signed) {
      if (!this.channel) throw Error(t('plugins.badSignature'));
      pkg = await this.channel.installed(path.join(folder, state.release));
      // 解包后仅保留实际运行使用的字节，不在内存中再常驻整份 ZIP。
      pkg.archive = undefined;
    } else {
      pkg = await readPluginFolder(path.join(folder, state.release), officialId, true);
    }
    if (pkg.manifest.id !== state.id) throw Error('id');
    if (retained) return retainedEntry({ folder, pkg });
    const config = state.removed ? {} : this.config(pkg, state);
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
      // 回收未被正式状态引用的发布副本，保留棋局、配置和月度记录。
      if (UUID.test(file) && (state.removed || file !== state.release))
        await fs.rm(path.join(folder, file), { recursive: true, force: true }).catch(() => {});
    }
    return { folder, pkg, records: records.sort((a, b) => a.time - b.time), recordMonths, state: { ...state, ...config } };
  }

  // 启动只激活已安装的版本，已卸载但保留的数据进入独立目录索引。
  async load() {
    if (this.loaded) return;
    if (this.channel) {
      await this.channel.restore();
      this.updateListings();
    } else for (const [id, folder] of Object.entries(OFFICIAL_PLUGINS)) {
      try {
        this.official.set(id, await readPluginFolder(path.join(this.bundled, folder, 'package'), id));
      } catch (error) {
        this.warnings.push(t('plugins.loadError') + ' ' + id + ' · ' + error.message);
      }
    }
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    for (const dir of await fs.readdir(this.root, { withFileTypes: true })) {
      // 退出中断的卸载按已确认的删除意图续做。
      if (dir.isDirectory() && dir.name.endsWith('.deleting') && UUID.test(dir.name.slice(0, -9))) {
        await fs
          .rm(path.join(this.root, dir.name), { recursive: true, force: true })
          .catch(() => this.warnings.push(t('plugins.loadError')));
        continue;
      }
      const retained = dir.name.endsWith(RETAINED_SUFFIX) && UUID.test(dir.name.slice(0, -RETAINED_SUFFIX.length));
      if (!dir.isDirectory() || (!retained && !UUID.test(dir.name))) continue;
      const folder = path.join(this.root, dir.name);
      try {
        const item = await this.readItem(folder, retained);
        const id = item.pkg.manifest.id;
        const index = retained ? this.retained : this.items;
        if (index.has(id)) throw Error('id');
        index.set(id, item);
      } catch (error) {
        this.warnings.push(t('plugins.loadError') + ' ' + dir.name.slice(0, 8) + ' · ' + error.message);
      }
    }
    // 联网更新由管理器在队列外完成下载，避免占用本地操作队列。
    this.loaded = true;
    if (this.channel) return;
    // 只升级已安装的官方包，并保留安装目录和用户数据。
    for (const [id, pkg] of this.official) {
      const installed = this.items.get(id);
      if (!installed || compareVersions(pkg.manifest.version, installed.pkg.manifest.version) <= 0) continue;
      try {
        await this.install(pkg, false);
      } catch (error) {
        this.warnings.push(error.message);
      }
    }
  }

  // 目录条目只用于展示，安装前仍需下载并校验完整包。
  updateListings() {
    this.official = new Map([...this.channel.entries].map(([id, entry]) => [id, listing(entry)]));
  }

  // 旧角色沿用原图编号，只有启用且验签通过的包才能提供对应资源。
  portraitResource(file) {
    const id = portraitOwner(file);
    if (!id) return undefined;
    const item = this.items.get('official.' + id);
    return item?.state.enabled && item.pkg.role?.id === id ? item.pkg.artwork.get(file) ?? null : null;
  }

  // 启动画面、原生菜单和设置页共同读取可用角色，避免已安装用户短暂看到龙娘。
  originalCharacters() {
    if (!this.channel) return CHARACTERS;
    return CHARACTERS.flatMap(role => {
      if (role.id === 'dragon') return [role];
      const item = this.items.get('official.' + role.id);
      if (!item?.state.enabled || item.pkg.role?.id !== role.id) return [];
      const { width, height } = item.pkg.role;
      return [{ ...role, size: { width, height }, revision: item.state.release }];
    });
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

  // 更新沿用在用实例，重装可恢复已保留的数据。发布副本写完后才提交新版本指针。
  async install(pkg, enabled, migratedSave) {
    if (pkg.entry && !pkg.archive) throw Error(t('plugins.badPackage'));
    const id = pkg.manifest.id,
      old = this.items.get(id),
      entry = old ? null : this.retained.get(id),
      saved = entry ? await this.readItem(entry.folder) : null,
      previous = old ?? saved;
    // 重新读取时核对保留目录身份，避免恢复另一份插件或未经预览的新版本。
    if (saved && (saved.state.id !== id || saved.pkg.manifest.version !== entry.pkg.manifest.version ||
        saved.pkg.manifest.author !== entry.pkg.manifest.author)) throw Error(t('plugins.importError'));
    if (
      previous &&
      (previous.pkg.official !== pkg.official || compareVersions(pkg.manifest.version, previous.pkg.manifest.version) <
        (old && !(pkg.archive && !old.state.signed) ? 1 : 0))
    )
      throw Error(t('plugins.versionError'));
    const folder = previous?.folder ?? path.join(this.root, randomUUID());
    const release = randomUUID(),
      target = path.join(folder, release);
    const config = this.config(pkg, old?.state ?? { ...saved?.state, enabled });
    const changes = [];
    for (const [name, v] of Object.entries(previous?.state.settings ?? {})) {
      const next = config.settings[name];
      if (!isDeepStrictEqual(next, v)) changes.push(name + ' · ' + String(v) + ' → ' + (next ?? '–'));
    }
    // 升级时沿用仍然存在的规则频次，避免更新后重复打扰。
    const frequency = Object.fromEntries(
      pkg.spec.rules.filter((r) => previous?.state.frequency?.[r.id]).map((r) => [r.id, previous.state.frequency[r.id]])
    );
    // 控件数据与版本目录分开，重装或升级沿用原安装实例，旧包没有此字段。
    const panel = previous?.state.panel;
    const state = { id, release, ...config, changes, frequency, ...(panel && { panel }) };
    const save = migratedSave ?? previous?.state.save;
    if (save !== undefined) state.save = save;
    if (pkg.archive) state.signed = true;
    try {
      await fs.mkdir(target, { recursive: true, mode: 0o700 });
      if (pkg.archive) {
        await fs.writeFile(path.join(target, 'package.zip'), pkg.archive, { mode: 0o600, flag: 'wx' });
        await commit(path.join(target, 'signature.json'), pkg.entry.envelope);
      } else {
        await fs.mkdir(path.join(target, 'assets'), { mode: 0o700 });
        for (const [name, data] of pkg.files)
          await fs.writeFile(path.join(target, name), data, { mode: 0o600, flag: 'wx' });
      }
      await commit(path.join(folder, 'state.json'), state);
    } catch (error) {
      await fs.rm(previous ? target : folder, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    // 安装实例有自己的素材地址，目录和预览的地址不能代替它。
    const item = { folder, pkg: { ...pkg, token: undefined, archive: undefined }, state,
      records: previous?.records ?? [], recordMonths: previous?.recordMonths ?? new Map() };
    if (saved) {
      // 移回安装目录失败时恢复原版本和设置，避免一次失败的升级使原包无法重装。
      const installedFolder = folder.slice(0, -RETAINED_SUFFIX.length);
      try {
        await fs.rename(folder, installedFolder);
      } catch (error) {
        try {
          await commit(path.join(folder, 'state.json'), saved.state);
        } catch {
          // 磁盘无法写回时仍保留当前状态指向的完整包，供清理空间后重试。
          this.retained.set(id, retainedEntry(item));
          throw error;
        }
        await fs.rm(target, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
      item.folder = installedFolder;
      this.retained.delete(id);
    }
    this.items.set(id, item);
    if (previous) await fs.rm(path.join(item.folder, previous.state.release), { recursive: true, force: true }).catch(() => {});
    return item;
  }

  // 沙箱只能更新本插件的有限 JSON 存档，写盘成功才替换当前版本的数据。
  async saveView(item, save) {
    if (!item.pkg.view || this.items.get(item.state.id) !== item || !item.state.enabled)
      throw Error(t('plugins.invalid', { field: 'session' }));
    const state = { ...item.state, save };
    await commit(path.join(item.folder, 'state.json'), state);
    item.state = state;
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

  // 与配置共用原子提交和写入队列，写入失败不更新内存中的计时或清单。
  async savePanel(item, panel) {
    const state = { ...item.state, panel };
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
  async remove(item, keepData = false) {
    const id = item.state.id;
    // 同一插件已经有另一份保留实例时拒绝覆盖，避免意外删除旧记录。
    if (keepData && this.retained.has(id)) throw Error(t('plugins.retainedConflict'));
    const trash = item.folder + (keepData ? RETAINED_SUFFIX : '.deleting');
    await fs.rename(item.folder, trash);
    this.items.delete(id);
    if (keepData) {
      item.folder = trash;
      this.retained.set(id, retainedEntry(item));
      // 只留编号、配置、记录和存档。重装时重新验签或重新导入社区资源。
      if (item.pkg.entry || item.pkg.manifest.character) {
        const { version, author } = item.pkg.manifest;
        await commit(path.join(trash, 'state.json'), { ...item.state, removed: { id, version, author } });
        await fs.rm(path.join(trash, item.state.release), { recursive: true, force: true });
      }
      return;
    }
    // 移出后卸载已生效，无法立即清理的目录由下次启动继续删除。
    await fs.rm(trash, { recursive: true, force: true }).catch(() => this.warnings.push(t('plugins.loadError')));
  }
}
