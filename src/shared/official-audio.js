import { MATCH3_AUDIO_FILES, MATCH3_AUDIO_GAINS } from '../../plugins/match3/shared/match3-audio.js';

// 只为随包模块登记命名音效通道。社区包继续走独立的素材令牌和音量限制。
export const effectBanks = new Map([
  ['match3', { files: MATCH3_AUDIO_FILES, gains: MATCH3_AUDIO_GAINS }],
]);
export const effectFiles = Object.freeze(Object.assign({}, ...Array.from(effectBanks.values(), bank => bank.files)));
