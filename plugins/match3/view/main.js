import { match3Page } from './plugins/match3/renderer/entry.js';
import { newGame, validGame, migrateGame, playMove, restartLevel } from './plugins/match3/shared/match3.js';
import { MATCH3_AUDIO_GAINS } from './plugins/match3/shared/match3-audio.js';
import { t, useLanguage } from './src/shared/i18n.js';

const api = window.officialPlugin;
const initial = await api.load();
let game = initial.save;
let revision = 0, active = true, volume = 0;
const clips = new Set(), timers = new Set();

// 切换到遮罩、暂停或离开时同时清除延迟音效。
function stopEffects() {
  for (const timer of timers) clearTimeout(timer);
  for (const clip of clips) clip.pause();
  clips.clear();
  timers.clear();
}

// 游戏只播放自己包内的已注册音频，音量和静音跟随应用。
function playEffect(channel, cue, delay = 0) {
  if (!volume || !active || !Object.hasOwn(MATCH3_AUDIO_GAINS, cue)) return;
  const timer = setTimeout(() => {
    timers.delete(timer);
    const clip = new Audio('./plugins/match3/assets/audio/' + cue + '.wav');
    clip.volume = Math.min(1, volume * MATCH3_AUDIO_GAINS[cue]);
    clips.add(clip);
    clip.onended = () => clips.delete(clip);
    clip.play().catch(() => clips.delete(clip));
  }, Math.max(0, delay));
  timers.add(timer);
}

// 迁移只作用于宿主提供的副本，失败时保留已有存档。
function restore(value) {
  if (!value) return newGame();
  if (validGame(value)) return value;
  const converted = migrateGame(value);
  if (!converted || !validGame(converted)) throw Error('无法迁移已有棋局');
  return converted;
}

// 一次只提交一个有效棋局，磁盘确认前不会在界面提前增加分数。
async function command(action, data) {
  if (action === 'match3-boss-mode') {
    await api.preference('bossMode', data.enabled);
    initial.settings.bossMode = data.enabled;
    return { enabled: data.enabled };
  }
  if (action === 'match3-open') {
    if (!revision) {
      game = restore(game);
      await api.save(game);
      revision = 1;
    }
    return { game, revision, bossMode: initial.settings.bossMode };
  }
  if (!revision || data.revision !== revision) return { game, revision, refreshed: true, rounds: [] };
  const result = action === 'match3-restart' ? { game: restartLevel(game) } : playMove(game, data.first, data.second);
  if (!result) return { game, revision, rounds: [] };
  await api.save(result.game);
  game = result.game;
  return { ...result, revision: ++revision };
}

// 独立页面没有账户或管理页接口，语言资源来自已签名的插件本身。
const locale = initial.locale;
const catalog = await fetch('./locales/' + locale + '.json').then(response => response.json());
useLanguage({ locale, catalog });
document.documentElement.lang = locale;
match3Page.mount();
for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
for (const el of document.querySelectorAll('[data-i18n-aria-label]')) el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
match3Page.display(true);
const view = match3Page.create(command, { stopEffects, playEffect });
match3Page.back().onclick = () => api.close();

// 主程序隐藏窗口时暂停播放，恢复时从同一局继续。
function update(options) {
  document.documentElement.dataset.theme = options.dark ? 'dark' : 'light';
  volume = options.volume;
  active = options.visible;
  if (!active || !volume) stopEffects();
  view.setSession(active ? 'current' : null);
}
api.onState(update);
await view.artReady;
game = restore(game);
if (initial.probe) await api.save(game);
else update(initial);
await api.ready();
