import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { migrateGame, newGame, playMove, restartLevel, validGame } from '../shared/match3.js';

// 每个安装实例拥有一局，棋盘和分数只由主进程计算并保存。
export class Match3Store {
  // 卡片只检查是否有存档，实际读写延迟到进入游戏。
  constructor(directory, legacyDirectory) {
    this.file = path.join(directory, 'match3.json');
    this.legacyFile = legacyDirectory && path.join(legacyDirectory, 'match3.json');
    this.hasSave = existsSync(this.file);
    this.pending = Promise.resolve();
  }

  // 窗口重开、交换和重置按接收顺序执行，写入失败后仍可重试。
  command(action, move) {
    const result = this.pending.then(() => this.apply(action, move));
    this.pending = result.catch(() => {});
    return result;
  }

  // 无效的棋局保留原件；权限和磁盘错误交给页面提示，不能当成首次游玩。
  async read() {
    let saved;
    try {
      saved = JSON.parse(await fs.readFile(this.file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return this.legacyFile ? this.importLegacy() : null;
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (validGame(saved)) return { version: saved.version, score: saved.score, level: saved.level, points: saved.points, board: saved.board };
    const migrated = migrateGame(saved);
    if (migrated) {
      await this.save(migrated);
      return migrated;
    }
    await fs.rename(this.file, this.file + '.recovered-' + Date.now());
    this.hasSave = false;
    return null;
  }

  // 仅在实例存档缺失时验证旧档。一次原子移动同时接管原件并消耗旧入口，卸载后不会重复导入。
  async importLegacy() {
    let saved;
    try {
      if (!(await fs.lstat(this.legacyFile)).isFile()) return null;
      saved = JSON.parse(await fs.readFile(this.legacyFile, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
    const current = validGame(saved);
    const game = current ? saved : migrateGame(saved);
    if (!game) return null;
    await fs.rename(this.legacyFile, this.file);
    if (!current) {
      try {
        await this.save(game);
      } catch (error) {
        // 格式升级失败时尝试还原原路径，若回移也失败，完整原件仍留在实例目录供重试。
        await fs.rename(this.file, this.legacyFile).catch(() => {});
        throw error;
      }
    }
    return { version: game.version, score: game.score, level: game.level, points: game.points, board: game.board };
  }

  // 存档升级与普通交换共用同一原子替换路径，失败时原件不受影响。
  async save(game) {
    const temporary = this.file + '.tmp';
    await fs.writeFile(temporary, JSON.stringify(game), { mode: 0o600, flush: true });
    await fs.rename(temporary, this.file);
    this.hasSave = true;
  }

  // 一步连锁只落盘一次，替换成功后才发布新状态，界面拿到结果时已可安全退出。
  async apply(action, move) {
    this.game ??= await this.read();
    if (this.game) this.hasSave = true;
    if (action === 'match3-open' && this.game) return { game: this.game };
    let result;
    if (action === 'match3-move') {
      if (!this.game) throw new Error('Game not loaded');
      result = playMove(this.game, move?.first, move?.second);
      if (!result) return { game: this.game, rounds: [] };
    } else if (action === 'match3-restart' && this.game) {
      result = { game: restartLevel(this.game) };
    } else {
      result = { game: newGame() };
    }
    await this.save(result.game);
    this.game = result.game;
    return result;
  }
}
