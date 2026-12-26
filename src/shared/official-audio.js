// 独立插件在自己的隔离窗口播放音效，只有原版源码页面使用旧通道。
export const effectBanks = new Map();
if (typeof window === 'undefined' || window.dragonGirl?.bundledPlugins) {
  const { MATCH3_AUDIO_FILES, MATCH3_AUDIO_GAINS } = await import('../../plugins/match3/shared/match3-audio.js');
  effectBanks.set('match3', { files: MATCH3_AUDIO_FILES, gains: MATCH3_AUDIO_GAINS });
}
export const effectFiles = Object.freeze(Object.assign({}, ...Array.from(effectBanks.values(), bank => bank.files)));
