import { PIECES } from './match3.js';
import { MATCH3_AUDIO_FILES, MATCH3_AUDIO_SOURCES } from './match3-audio.js';

// 由随应用审核的模块声明资源。渲染进程只能读取逐项列出的文件。
const base = 'plugins/match3/';
const pieces = [...PIECES, 'dragon-dash', 'dragon-dash-vertical', 'dragon-girl', 'sun-seal', 'dragon-dance', 'dragon-dance-still'];
export const publicFiles = [
  'shared/match3.js', 'shared/match3-audio.js', 'renderer/match3.js', 'renderer/match3-effects.js',
  'renderer/match3-power-fx.js', 'renderer/match3.css', 'renderer/entry.js',
  ...pieces.map(name => 'assets/images/' + name + '.webp'),
].map(file => base + file).concat(Object.values(MATCH3_AUDIO_FILES));

// 存档和命令处理程序仅由主进程加载，音效来源随包存档。
export const privateFiles = ['main/match3-store.js', 'main/entry.js', 'shared/resources.js']
  .map(file => base + file).concat(MATCH3_AUDIO_SOURCES);
