// 游戏使用玩家选定的原声，普通消除与连续消除共用同一音效和音量。
export const MATCH3_AUDIO_GAINS = Object.freeze({
  select: .46, swap: .48, invalid: .50, match: .95, drop: .25,
  award: .76, breath: .76, blessing: .82, flame: 1, level: .84,
});

// 协议、播放器和打包共用游戏的固定路径白名单。
const directory = 'plugins/match3/assets';
export const MATCH3_AUDIO_FILES = Object.freeze(Object.fromEntries(Object.keys(MATCH3_AUDIO_GAINS).map(cue =>
  ['match3-' + cue, directory + '/audio/' + cue + '.wav'])));
export const MATCH3_AUDIO_SOURCES = directory + '/sources.json';
