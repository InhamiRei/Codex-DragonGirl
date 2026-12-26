import { MATCH3_ID } from '../shared/plugins.js';

// 仅旧版源码启动器和 Node 测试需要原始资源。成品不探测应用目录下的插件脚本。
const legacy = !process.versions.electron || (process.defaultApp && !process.env.DG_PLUGIN_DEV_DIRECTORY);
const { publicFiles } = legacy ? await import('../../plugins/match3/shared/resources.js') : { publicFiles: [] };

// 官方来源只由本应用注册，禁止通过导入的清单指定可执行入口或读取路径。
export const WATER_ID = 'official.water';
export const OFFICIAL_PLUGINS = Object.freeze({ [WATER_ID]: 'water', [MATCH3_ID]: 'match3' });
export const officialResources = new Set(publicFiles);
