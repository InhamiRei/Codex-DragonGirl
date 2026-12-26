import { PluginPanels } from './plugin-panels.js';
import { dayKey, resolveTimeZone } from '../shared/time.js';
import { randomUUID } from 'node:crypto';
import { readPluginZip } from '../core/plugin-package.js';
import { compareVersions } from '../shared/releases.js';
import { PluginStore } from '../core/plugin-store.js';
import { matchesRule, quotaChanged, quotaWindows } from '../core/plugin-rules.js';
import { activeWindow, calendar, PluginClock } from '../core/plugin-clock.js';
import { isQuiet } from '../core/settings.js';
import { pluginText, pluginMessage, parameter } from '../shared/plugins.js';
import { t } from '../shared/i18n.js';
import { createOfficialHosts } from './official-hosts.js';
import { CHARACTERS } from '../shared/characters.js';
import { packOutfit } from '../shared/character-packs.js';
import { PluginUpdater } from './plugin-updater.js';
import { ART_STYLE_KEYS } from '../shared/art-styles.js';

// 对外仅使用随机资源地址。ZIP 中的文件名、账号信息和真实路径不会拼进 URL。
function media(pkg, name) {
  if (!name || !pkg.assets.includes(name)) return null;
  pkg.token ??= randomUUID();
  return (
    'dragon://app/plugin-assets/' +
    pkg.token +
    '/' +
    pkg.assets.indexOf(name) +
    '.' +
    name.split('.').pop().toLowerCase()
  );
}

// 只把已核验的图像引用替换为当前安装实例的内部地址，台词等纯文本保持原样。
function characterEntry(pkg) {
  const { id, name, character, icon } = pkg.manifest;
  const art = new Set(['idle', 'happy', 'sad', 'blink', 'pupils', 'image', 'icon', 'layer']);
  const definition = JSON.parse(JSON.stringify(character, (key, value) =>
    art.has(key) && typeof value === 'string' && pkg.assets.includes(value)
      ? media(pkg, value).slice('dragon://app/'.length) : value));
  return { ...definition, ...pkg.size, id, name: pluginText(name), pack: true,
    image: definition.portrait.idle, avatar: media(pkg, icon).slice('dragon://app/'.length) };
}

// 全局管理器由应用生命周期持有，关闭管理窗口不影响定时提醒。
export class PluginManager {
  // 窗口服务仅通过宿主回调访问，规则本身不能取得窗口或 IPC 对象。
  constructor(host, bundled, channel) {
    this.host = host;
    this.store = channel?.store ?? new PluginStore(host.monitor.directory, bundled, channel);
    this.panels = new PluginPanels(this);
    this.hosts = new Map();
    this.clock = new PluginClock(
      () => this.store.items.values(),
      () => host.monitor.settings,
      (item, rule) => this.trigger(item, rule),
      () => this.refresh()
    );
    this.pending = new Map();
    this.quotas = new Map();
    this.characters = channel ? [CHARACTERS[0]] : CHARACTERS;
    this.updater = channel ? new PluginUpdater(this) : null;
  }

  // 初次加载失败也不阻塞原有统计和桌宠功能。
  async start() {
    try {
      await this.store.run(async () => {
        await this.store.load();
        this.hosts = await createOfficialHosts(this.store, this.host.monitor.directory);
        this.syncCharacters();
        this.syncHosts();
        await this.panels.sweep('restore');
      });
      if (this.stopping) return;
      this.ready = true;
      await this.updater?.initialize();
      this.clock.schedule();
      this.refresh();
    } catch (error) {
      this.store.warnings.push(error.message);
    }
  }

  // 插件目录变动时才重建角色列表，防止每次统计推送都重置衣柜。
  syncCharacters() {
    const packs = [...this.store.items.values()].filter(item => item.state.enabled && item.pkg.manifest.character);
    const originals = this.store.originalCharacters();
    const key = JSON.stringify([...originals.map(role => [role.id, this.store.items.get('official.' + role.id)?.state.release]),
      ...packs.map(item => [item.state.id, item.state.release, pluginText(item.pkg.manifest.name)])]);
    if (key === this.characterKey) return;
    this.characterKey = key;
    this.characters = [...originals, ...packs.map(item => characterEntry(item.pkg))];
    const win = this.host.window;
    if (win && !win.isDestroyed()) win.webContents.send('dg:plugins', { characters: this.characters });
    void this.host.updatePets?.().catch(error => console.error('刷新插件角色失败：', error.message));
  }

  // 换装命令仅接受当前角色已提供的部件和选项，不从界面读取素材地址。
  async equip({ characterId, slotId, itemId }) {
    const role = this.characters.find(item => item.pack && item.id === characterId);
    if (!role) throw Error(t('dashboard.built-in-companion-not-found'));
    return this.host.monitor.saveSettings(current => {
      const saved = current.packGear?.[role.id];
      const group = packOutfit(role, saved).slots.find(slot => slot.id === slotId);
      if (!this.characters.includes(role) || current.characterId !== role.id || current.characterAsset ||
        !group?.choices.some(item => item.id === itemId)) throw Error(t('plugins.invalid', { field: 'choice' }));
      const { selected } = packOutfit(role, { ...saved, [slotId]: itemId });
      return { ...current, packGear: { ...current.packGear, [role.id]: selected } };
    }, { refreshUsage: false });
  }

  // 提供受限的当前版本素材，卸载或更新后旧地址自然失效。
  resource(url) {
    const packages = [...this.available(), this.preview, ...Array.from(this.store.items.values(), (item) => item.pkg)];
    for (const pkg of packages) {
      if (!pkg?.token || !url.startsWith('dragon://app/plugin-assets/' + pkg.token + '/')) continue;
      const name = pkg.assets.find((file) => media(pkg, file) === url);
      if (name) return pkg.files.get(name);
    }
    return null;
  }

  // 单独发送插件变化，避免日常账本更新重新创建表单。
  refresh(openId) {
    const win = this.host.window;
    if (win && !win.isDestroyed()) {
      win.webContents.send('dg:plugins', { openId, sessions: Object.fromEntries(Array.from(this.hosts, ([id, host]) => [id, host.session])) });
    }
    for (const pet of this.pets()) pet.updateMenu();
  }

  // 只返回管理页面需要的展示信息，不发送本地路径或文件内容。
  describe(pkg, item) {
    const { manifest, official } = pkg;
    const state = item?.state;
    const next = item && Math.min(...pkg.spec.rules.map((rule) => this.clock.due.get(rule)?.at ?? Infinity));
    // 新版即使移除了记录动作，仍需保留已有历史的查看、修改和删除入口。
    const records = !!item?.records.length || [...pkg.spec.rules, ...Object.values(pkg.spec.commands ?? {})].some((r) =>
      r.actions.some((a) => a.type === 'record')
    );
    // 游戏状态由固定宿主提供，清单中的任何字段都不会生成交互入口。
    const host = official && this.hosts.get(manifest.id);
    return {
      downloadSize: this.store.channel?.entries.get(manifest.id)?.size,
      progress: this.updater?.jobs.get(manifest.id)?.progress,
      downloadError: this.updater?.errors.get(manifest.id),
      view: !!pkg.view,
      hasSave: !!state?.save,
      roleId: pkg.role?.id ?? (manifest.character ? manifest.id : undefined),
      next: Number.isFinite(next) ? next : null,
      zone: resolveTimeZone(this.host.monitor.settings.timezone),
      records,
      last: item?.records.at(-1)?.time,
      manifest,
      official,
      installed: !!item,
      retained: !item && this.store.retained.has(manifest.id),
      ...(host && host.describe(item)),
      ...this.panels.describe(item),
      icon: media(pkg, manifest.icon),
      enabled: state?.enabled,
      settings: state?.settings ?? pkg.defaults,
      sound: state?.sound,
      notify: state?.notify,
      metrics: item ? this.metrics(item) : null,
      menu: item?.state.enabled
        ? (pkg.spec.menu ?? []).map((key) => ({
            key,
            label: pluginText(pkg.spec.commands[key].label),
            actions: pkg.spec.commands[key].actions.map((a) => a.type),
          }))
        : [],
      volume: state?.volume,
      changes: state?.changes ?? [],
      hasSound: pkg.assets.some((n) => /\.(mp3|wav)$/i.test(n)),
    };
  }

  // 目录与安装实例只暴露其中一份，列表和素材查找共用同一范围。
  available() {
    return [...this.store.official.values()].filter((pkg) => !this.store.items.has(pkg.manifest.id));
  }

  // 保持官方目录顺序，已安装项目带上用户状态。
  list() {
    const items = [
      ...this.available().map((pkg) => this.describe(pkg)),
      ...Array.from(this.store.items.values(), (item) => this.describe(item.pkg, item)),
    ];
    return { items, warnings: this.store.warnings, online: !!this.updater, checking: !!this.updater?.checking,
      offline: !!this.updater?.directoryError };
  }

  // 每项统计只汇总自己的单位，容量变更不回写旧记录。
  metrics(item, now = Date.now()) {
    const unit = item.pkg.manifest.unit ?? '',
      zone = this.host.monitor.settings.timezone;
    const day = dayKey(now, zone);
    let count = 0,
      total = 0;
    for (let i = item.records.length - 1; i >= 0; i--) {
      const row = item.records[i];
      if (dayKey(row.time, zone) !== day) break;
      if (row.unit === unit) {
        count++;
        total += row.amount;
      }
    }
    return { day, unit, count, total, amount: item.records.at(-1)?.amount ?? 0 };
  }

  // 为管理页提供按发生时间排列的独立记录。
  history(item) {
    const zone = resolveTimeZone(this.host.monitor.settings.timezone);
    return {
      zone,
      item: this.describe(item.pkg, item),
      metrics: this.metrics(item),
      rows: item.records.map((r) => ({ ...r, day: dayKey(r.time, zone) })),
    };
  }

  // 预览只保留内存中的已核验副本。安装直接使用这一份，避免文件被替换。
  async previewZip(file) {
    const pkg = await readPluginZip(file);
    await this.host.validatePlugin?.(pkg);
    const item = this.store.items.get(pkg.manifest.id);
    const saved = item ? undefined : this.store.retained.get(pkg.manifest.id);
    const { rules, commands = {}, menu = [] } = pkg.spec;
    const actions = [...rules, ...Object.values(commands)].flatMap((entry) => entry.actions);
    const assets = Object.fromEntries(pkg.assets.map((name) => [name, media(pkg, name)]));
    pkg.token ??= randomUUID();
    this.preview = pkg;
    return {
      ...this.describe(pkg),
      warnings: pkg.warnings,
      token: pkg.token,
      assets,
      spec: pkg.spec,
      previous: item?.pkg.manifest.version,
      previousAuthor: item?.pkg.manifest.author,
      retainedVersion: saved?.pkg.manifest.version,
      retainedAuthor: saved?.pkg.manifest.author,
      newer: item ? compareVersions(pkg.manifest.version, item.pkg.manifest.version) > 0 :
        !saved || compareVersions(pkg.manifest.version, saved.pkg.manifest.version) >= 0,
      events: [...new Set(rules.map((r) => r.on))],
      actions: [...new Set(actions.map((a) => a.type))],
      menus: menu.map((key) => pluginText(commands[key].label)),
    };
  }

  // 离开预览后旧确认请求失效。
  discard(token) {
    if (!token || token === this.preview?.token) this.preview = null;
  }

  // 菜单可能在渲染器完成订阅之前打开窗口，等待管理页握手再投递入口。
  async openPage(id) {
    this.openRequest = id;
    await this.host.open();
    if (this.openRequest === id) this.refresh(id);
  }

  // 只同步随应用注册的交互模块，社区包不能注册命令处理器。
  syncHosts() {
    for (const host of this.hosts.values()) host.sync();
  }

  // 所有写操作都在队列中按最新状态执行。
  command(action, value = {}) {
    if (this.stopping) throw Error(t('dashboard.the-app-is-closing'));
    if (action === 'open-request') {
      const request = this.openRequest;
      this.openRequest = null;
      return request;
    }
    if (action === 'list') return this.list();
    // 外部操作不能传下载地址或运行入口，只能按已签名目录里的编号查找。
    if (this.updater && action === 'check') return this.updater.check();
    if (this.updater && (action === 'install' || action === 'retry')) return this.updater.obtain(value.id);
    if (this.updater && action === 'open-view') return this.host.moduleHost.open(value.id, value.bounds);
    if (this.updater && action === 'close-view') return this.host.moduleHost.close();
    if (action === 'remove' || action === 'toggle') this.updater?.cancel(value.id);
    if (action === 'discard') return this.discard(value.token);
    if (action === 'command') return this.invoke(this.store.items.get(value.id), value.key, this.target({}));
    return this.store.run(async () => {
      const id = value?.id;
      const item = this.store.items.get(id);
      // 先按内置命令表分发，宿主再核验目标和会话，不能由 ZIP 指定处理器。
      for (const host of this.hosts.values()) {
        if (host.commands.includes(action)) return host.command(item, action, value);
      }
      if (action === 'panel') return this.panels.act(item, value);
      if (item && action === 'history') return this.history(item);
      if (item && ['edit', 'backfill', 'undo', 'delete'].includes(action)) {
        await this.store.record(item, {
          operation: action,
          id: value.recordId,
          amount: value.amount,
          time: value.time,
        });
        this.refresh();
        return this.history(item);
      }
      if (action === 'accept') {
        const pkg = this.preview;
        if (
          !pkg ||
          pkg.token !== value.token ||
          pkg.manifest.id !== value.id ||
          value.previous !== item?.pkg.manifest.version
        )
          throw Error(t('plugins.importError'));
        await this.store.install(pkg, value.enabled === true);
        if (item) this.cancel(item);
        this.discard(value.token);
      } else if (action === 'install' && !item && this.store.official.has(id)) {
        await this.store.install(this.store.official.get(id), true);
      } else if (item && ['toggle', 'settings', 'remove'].includes(action)) {
        if (this.host.moduleHost?.active?.id === id) this.host.moduleHost.close();
        if (action === 'remove') {
          if (value.keepData !== undefined && typeof value.keepData !== 'boolean')
            throw Error(t('plugins.invalid', { field: 'keepData' }));
          if (value.keepData) await this.panels.settle(item, Date.now(), 'disable');
          await this.store.remove(item, value.keepData === true);
          // 永久删除才清理对应角色的装备记录，保留数据重装时仍能恢复原穿搭。
          if (!value.keepData && (item.pkg.role || item.pkg.manifest.character)) {
            await this.host.monitor.saveSettings?.(current => {
              const settings = { ...current, packGear: { ...current.packGear } };
              delete settings.packGear[id];
              const role = item.pkg.role?.id;
              if (role) {
                delete settings[ART_STYLE_KEYS[role]];
                if (role === 'kanna' || role === 'maro') delete settings[role + 'OutfitId'];
              }
              return settings;
            }, { refreshUsage: false });
          }
        }
        else {
          if (action === 'toggle' && value.enabled !== true) await this.panels.settle(item, Date.now(), 'disable');
          await this.store.save(
            item,
            action === 'toggle'
              ? { enabled: value.enabled }
              : { settings: value.settings, notify: value.notify, sound: value.sound, volume: value.volume }
          );
        }
        this.cancel(item);
      } else throw Error(t('plugins.invalid', { field: action }));
      this.syncHosts();
      this.syncCharacters();
      // 手动停用或卸载正在显示的角色后改用龙娘；后台下载无权抢回选择。
      const roleId = item?.pkg.role?.id ?? (item?.pkg.manifest.character ? id : null);
      if (roleId && !this.characters.some(character => character.id === roleId) &&
          this.host.monitor.settings.characterId === roleId && !this.host.monitor.settings.characterAsset)
        await this.host.selectCharacter('dragon');
      this.panels.schedule();
      this.clock.schedule();
      this.refresh();
      return this.list();
    });
  }

  // 只遍历本程序管理的角色。
  pets() {
    return [this.host.primary, ...this.host.pets.values()];
  }

  // 选择当前可见桌宠，避免一次定时触发在多个实例重复出现。
  target(context) {
    const pets = this.pets();
    if (context.pet) return context.pet;
    if (context.home) return pets.find((p) => p.instanceId === context.home) ?? this.host.primary;
    const visible = pets.filter((p) => p.visible && !p.suppressedByFollow && !p.stopping);
    const active = this.host.latest?.instances.find((i) => i.frontmost)?.id;
    return visible.find((p) => p.instanceId === active) ?? visible[0] ?? this.host.primary;
  }

  // 仅从监控器拿已去重的主任务结果，插件数据不接触会话正文。
  task(notice) {
    if (!['complete', 'error'].includes(notice.dialogueKind)) return;
    const type = notice.dialogueKind === 'complete' ? 'task.complete' : 'task.error';
    for (const item of this.store.items.values()) {
      for (const rule of item.pkg.spec.rules) if (rule.on === type) this.trigger(item, rule, { home: notice.home });
    }
  }

  // 使用实际额度快照触发规则，预算与重置卡提醒不作为额度变化。
  quota(home, quota) {
    if (!this.ready || this.stopping || !this.store.items.size) return;
    const windows = quotaWindows(quota);
    for (const item of this.store.items.values()) {
      if (!item.state.enabled) continue;
      for (const rule of item.pkg.spec.rules) {
        if (rule.on !== 'quota') continue;
        let changed;
        for (const w of windows) {
          const key = JSON.stringify([item.state.id, rule.id, home, w.window]);
          const prior = this.quotas.get(key) ?? {};
          if (quotaChanged(rule, item.state.settings, prior, w.value)) changed ??= w.value;
          prior.value = w.value;
          this.quotas.set(key, prior);
        }
        if (changed !== undefined) this.trigger(item, rule, { home, quota: changed });
      }
    }
    while (this.quotas.size > 4096) this.quotas.delete(this.quotas.keys().next().value);
  }

  // 日常互动可触发插件语录，有提醒等待操作时保留当前插件气泡。
  speak(pet) {
    if (!pet.state.speechEnabled || pet.pluginBubbleVisible || this.stopping || isQuiet(this.host.monitor.settings)) return false;
    for (const item of this.store.items.values()) {
      if (!item.state.enabled) continue;
      for (const rule of item.pkg.spec.rules) {
        if (rule.on !== 'speak' || !this.matches(item, rule, { pet })) continue;
        const replaces = rule.actions.some((a) => a.type === 'bubble');
        this.mark(item, rule);
        if (replaces && pet.bubbleVisible) pet.hideBubble();
        this.performRule(item, rule, pet);
        return replaces;
      }
    }
    return false;
  }

  // 条件只使用本插件统计与当前事件的真实数值。
  matches(item, rule, context) {
    const pet = this.target(context);
    const prefs = this.host.monitor.settings;
    const instance = this.host.latest?.instances.find((i) => i.id === (context.home ?? pet.instanceId));
    const remaining = !instance?.stale && !instance?.quotaUnavailable ? quotaWindows(instance?.quota) : [];
    const quota = context.quota ?? (remaining.length ? Math.min(...remaining.map((w) => w.value)) : undefined);
    return matchesRule(
      rule,
      item.state.settings,
      { now: Date.now(), zone: prefs.timezone, metrics: this.metrics(item), quota, character: pet.dialogueCharacterId },
      item.state.frequency?.[rule.id]
    );
  }

  // 提醒频率与主动打卡分别计算，队列重试不增加次数。
  mark(item, rule) {
    const day = dayKey(Date.now(), this.host.monitor.settings.timezone);
    const prior = item.state.frequency?.[rule.id];
    item.state.frequency ??= {};
    item.state.frequency[rule.id] = { day, last: Date.now(), hits: prior?.day === day ? prior.hits + 1 : 1 };
    if (rule.conditions?.some((c) => ['daily', 'cooldown'].includes(c.type)))
      this.store.run(() => this.store.persist(item)).catch((error) => console.warn(error.message));
  }

  // 有持久化副作用的规则串行执行，普通气泡同步显示以免被同一批提醒覆盖。
  performRule(item, rule, pet) {
    const run = () =>
      this.store.items.get(item.state.id) === item && item.state.enabled && !this.stopping
        ? this.execute(item, rule.actions, pet)
        : undefined;
    const result = rule.actions.some((a) => a.type === 'record') ? this.store.run(run) : run();
    result?.catch((error) => console.warn(error.message));
  }

  // 插件提醒独立显示，多个插件同时到期仍按队列等待交互窗口。
  trigger(item, rule, context = {}) {
    // 账号相关事件只在同一来源内合并，多开时不能把 B 的提醒吞进 A 的队列。
    const key = JSON.stringify([item.state.id, rule.id, context.home ?? null]);
    if (
      !item.state.enabled ||
      this.pending.has(key) ||
      this.stopping ||
      this.clock.suspended ||
      isQuiet(this.host.monitor.settings)
    )
      return;
    if (!this.matches(item, rule, context)) return;
    const job = { item, rule, context, key, expires: Date.now() + 60000 };
    this.pending.set(key, job);
    this.deliver(job);
  }

  // 排队只等待展示机会，禁止重开隐藏桌宠或重复发送系统通知。
  deliver(job) {
    const { item, rule, context } = job;
    const pet = this.target(context),
      prefs = this.host.monitor.settings;
    const now = Date.now();
    if (now >= job.expires || this.stopping || !item.state.enabled || isQuiet(prefs, new Date(now)) ||
      !activeWindow(rule, item.state.settings, calendar(now, prefs.timezone))) {
      this.pending.delete(job.key);
      return;
    }
    const available = pet.visible && !pet.suppressedByFollow && pet.state.speechEnabled && !pet.stopping;
    if (available && (pet.pluginBubbleVisible || pet.gesture.active || pet.contextMenu || pet.dragging)) {
      job.timer = setTimeout(() => this.deliver(job), 500);
      return;
    }
    this.pending.delete(job.key);
    const bubble = rule.actions.find((a) => a.type === 'bubble');
    if (!available) {
      if (bubble && item.state.notify && prefs.notifications) {
        this.mark(item, rule);
        this.host.notifyPlugin(
          pluginText(item.pkg.manifest.name),
          pluginMessage(bubble.text, this.metrics(item), Math.random, item.state.settings) ||
            pluginText(item.pkg.manifest.description)
        );
      }
      return;
    }
    this.mark(item, rule);
    this.performRule(item, rule, pet);
  }

  // 面板到期时沿用桌宠和系统的免打扰偏好，不覆盖正在交互的提醒。
  timerFinished(item, control) {
    const prefs = this.host.monitor.settings;
    if (isQuiet(prefs)) return;
    const pet = this.target({});
    const text = t('panel.finished', { label: pluginText(control.label) });
    if (pet.visible && !pet.suppressedByFollow && pet.state.speechEnabled && !pet.pluginBubbleVisible && !pet.stopping) {
      this.show(item, pet, { text }, this.metrics(item));
    } else if (item.state.notify && prefs.notifications) this.host.notifyPlugin(pluginText(item.pkg.manifest.name), text);
  }

  // 给每条提醒分配独立的操作编号，布局重测不改变编号。
  show(item, pet, action, metrics, recordId) {
    const buttons = (action.buttons ?? []).map((key) => ({
      key,
      label: pluginText(item.pkg.spec.commands[key].label),
    }));
    const plugin = { id: item.state.id, token: randomUUID(), buttons, recordId };
    pet.showPluginBubble({ text: pluginMessage(action.text, metrics, Math.random, item.state.settings), plugin });
  }

  // 从按钮、设置页和原生菜单进入同一个动作执行器。提交记录比显示反馈优先。
  async execute(item, actions, pet, source = null) {
    const prefs = this.host.monitor.settings;
    const { settings } = item.state;
    const write = actions.find((a) => a.type === 'record' || a.type === 'undo');
    let record;
    if (write) {
      record = await this.store.record(
        item,
        write.type === 'record'
          ? { operation: 'add', amount: parameter(write.amount ?? 1, settings), token: source?.token }
          : { operation: 'undo', id: source?.recordId }
      );
    }
    if (this.stopping || !item.state.enabled) return;
    const timer = actions.find((a) => a.type === 'timer');
    if (timer) {
      const rule = item.pkg.spec.rules.find((r) => r.id === timer.rule);
      for (const [key, job] of this.pending)
        if (job.rule === rule) {
          clearTimeout(job.timer);
          this.pending.delete(key);
        }
      // 撤销可能删除很早的记录，重新计时应从当前操作时刻开始。
      this.clock.reset(item, rule, parameter(timer.minutes, settings), write?.type === 'record' ? record?.time : undefined);
      this.refresh();
    }
    if (write && !timer) this.refresh();
    if (actions.some((a) => a.type === 'history')) {
      await this.openPage(item.state.id);
    }
    // 系统气泡不占用插件窗口；磁盘写入期间若插件轮次改变，不再操作旧轮次。
    if (source && (pet.pluginBubbleModel.plugin !== source || !pet.pluginBubbleVisible)) return;
    const own = pet.pluginBubbleModel.plugin?.id === item.state.id;
    const busy = pet.pluginBubbleVisible && !own;
    const bubble = actions.find((a) => a.type === 'bubble');
    const dismiss = actions.some((a) => a.type === 'dismiss');
    const closing = source || (own && (dismiss || (!bubble && (timer || write))));
    if (isQuiet(prefs) || busy || !pet.visible || pet.suppressedByFollow || !pet.state.speechEnabled) {
      // 免打扰禁止新提醒，用户仍可以收起已经出现的本插件气泡。
      if (closing && !busy) pet.hidePluginBubble();
      return;
    }
    if (bubble) this.show(item, pet, bubble, this.metrics(item), record?.id);
    else if (closing) pet.hidePluginBubble();
    for (const action of actions) {
      if (action.type === 'expression' && !pet.prayerWave && !(pet.bubbleVisible && pet.bubbleKind === 'prayer')) pet.showExpression(action.name);
      if (action.type === 'sound' && prefs.soundEnabled && item.state.sound && item.state.volume)
        pet.windows
          .get('character')
          ?.webContents.send('dg:plugin-audio', { url: media(item.pkg, action.file), volume: item.state.volume / 100 });
    }
  }

  // 同一个显示编号只受理一次按钮选择。旧菜单闭包不能作用于新版本。
  invoke(item, key, pet, token) {
    if (!item?.state.enabled || this.stopping) return;
    const source = token ? pet.pluginBubbleModel.plugin : null;
    if (token) {
      if (
        !source ||
        source.id !== item.state.id ||
        source.token !== token ||
        source.handled ||
        !pet.pluginBubbleVisible ||
        !source.buttons.some((b) => b.key === key)
      )
        return;
      source.handled = true;
    } else if (!item.pkg.spec.menu?.includes(key)) return;
    return this.store.run(async () => {
      if (this.store.items.get(item.state.id) !== item || !item.state.enabled || this.stopping) return;
      try {
        await this.execute(item, item.pkg.spec.commands[key].actions, pet, source);
      } catch (error) {
        if (source) source.handled = false;
        throw error;
      }
    });
  }

  // 原生交互异常只反馈给当前桌宠，不覆盖同时到达的任务。
  interact(pet, id, key, token) {
    const task = this.invoke(this.store.items.get(id), key, pet, token);
    task?.catch((error) => {
      console.warn(error.message);
      if (pet.pluginBubbleModel.plugin?.token === token && pet.pluginBubbleVisible)
        pet.showPluginBubble({ text: t('plugins.retry'), plugin: pet.pluginBubbleModel.plugin });
    });
  }

  // 菜单只暴露已启用插件声明的操作，标签不解析助记键。
  menu(pet) {
    const submenu = [];
    for (const item of this.store.items.values()) {
      const { manifest, spec } = item.pkg;
      if (!item.state.enabled || !spec.menu?.length) continue;
      submenu.push({
        label: pluginText(manifest.name).replaceAll('&', '&&'),
        submenu: spec.menu.map((key) => ({
          label: pluginText(spec.commands[key].label).replaceAll('&', '&&'),
          click: () => this.invoke(item, key, pet)?.catch((error) => console.warn(error.message)),
        })),
      });
    }
    if (submenu.length) submenu.push({ type: 'separator' });
    submenu.push({ label: t('plugins.manage'), click: () => void this.openPage('*') });
    return { label: t('plugins.title'), submenu };
  }

  // 只有插件启停或版本变化才更新托盘菜单。
  menuKey() {
    return [...this.store.items.values()]
      .filter((i) => i.state.enabled)
      .map((i) => i.state.release)
      .join();
  }

  // 修改设置或卸载后，旧提醒和旧按钮立即失效。
  cancel(item) {
    item.panelToken = null;
    this.clock.forget(item.state.id);
    for (const key of this.quotas.keys()) if (JSON.parse(key)[0] === item.state.id) this.quotas.delete(key);
    for (const [key, job] of this.pending)
      if (job.item === item) {
        clearTimeout(job.timer);
        this.pending.delete(key);
      }
    for (const pet of this.pets())
      if (pet.pluginBubbleVisible && pet.pluginBubbleModel.plugin?.id === item.state.id) pet.hidePluginBubble();
  }

  // 只有时间偏好改变时才重新安排时钟，避免监控刷新不断延后提醒。
  sync(settings) {
    this.updater?.syncChoice(settings);
    this.host.moduleHost?.sync();
    const key = JSON.stringify([settings.timezone, settings.quietStart, settings.quietEnd]);
    if (this.ready && this.timeKey !== key) {
      this.clock.schedule(true);
      this.refresh();
    }
    this.timeKey = key;
  }

  // 休眠期间不保留已到期的展示请求。
  pause() {
    this.clock.pause();
    void this.panels.pause();
    for (const job of this.pending.values()) clearTimeout(job.timer);
    this.pending.clear();
  }

  // 休眠恢复后重新计算周期。
  resume() {
    if (!this.ready || this.stopping) return;
    if (this.updater && !this.store.channel.manual) void this.updater.check();
    this.clock.suspended = false;
    void this.panels.resume();
    this.clock.schedule(true);
  }

  // 应用退出前停止调度并等待已开始的写入完成。
  async stop() {
    this.stopping = true;
    this.host.moduleHost?.close();
    await this.updater?.stop();
    this.discard();
    this.pause();
    await this.store.queue;
  }
}
