import { randomUUID } from 'node:crypto';
import { MATCH3_ID } from '../../../src/shared/plugins.js';
import { t } from '../../../src/shared/i18n.js';
import { Match3Store } from './match3-store.js';

// 游戏的命令、会话和棋盘版本均由官方模块持有。
export class Match3Host {
  id = MATCH3_ID;
  commands = ['match3-open', 'match3-move', 'match3-restart', 'match3-boss-mode'];

  // 只注入安装仓库与旧存档目录，不依赖管理窗口。
  constructor(store, directory) {
    this.store = store;
    this.directory = directory;
  }

  // 通知插件页当前会话是否仍然有效。
  get session() {
    return this.match3?.session ?? null;
  }

  // 尚未安装时仍提供入口信息，启用后才分配会话。
  describe(item) {
    const game = this.match3?.item === item ? this.match3 : null;
    return { match3: { session: game?.session ?? null, saved: game?.store.hasSave ?? false } };
  }

  // 宿主只绑定官方消消乐的当前安装实例。重新启用会作废旧页面的会话编号。
  sync() {
    const item = this.store.items.get(MATCH3_ID);
    if (!item?.pkg.official || item.pkg.manifest.id !== MATCH3_ID) {
      this.match3 = null;
      return;
    }
    if (this.match3?.item !== item) {
      this.match3 = { item, store: new Match3Store(item.folder, this.directory) };
    }
    if (item.state.enabled) this.match3.session ??= randomUUID();
    else this.match3.session = this.match3.revision = null;
  }

  // 与启停、卸载共用写入序列。迟到或重复提交的旧棋盘版本只能重新读取棋局。
  async command(item, action, value) {
    const game = this.match3;
    if (value?.id !== MATCH3_ID || !item?.pkg.official || !item.state.enabled ||
        game?.item !== item || value.session !== game.session)
      throw Error(t('match3.unavailable'));
    // 防老板模式属于当前官方插件的用户配置，开关不修改游戏棋局或版本编号。
    if (action === 'match3-boss-mode') {
      if (typeof value.enabled !== 'boolean') throw Error(t('plugins.invalid', { field: 'bossMode' }));
      await this.store.save(item, { settings: { ...item.state.settings, bossMode: value.enabled } });
      return { enabled: item.state.settings.bossMode };
    }
    const writing = action !== 'match3-open';
    if (writing && !game.revision) throw Error(t('match3.unavailable'));
    const refreshed = writing && value.revision !== game.revision;
    const result = await game.store.command(refreshed ? 'match3-open' : action, { first: value.first, second: value.second });
    if (!game.revision || (!refreshed && (action === 'match3-restart' || result.rounds?.length))) {
      game.revision = randomUUID();
    }
    return { ...result, revision: game.revision, refreshed,
      ...(action === 'match3-open' && { bossMode: item.state.settings.bossMode !== false }) };
  }
}
