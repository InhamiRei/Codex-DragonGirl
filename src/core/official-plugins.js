import { MATCH3_ID } from '../shared/plugins.js';
import { publicFiles, privateFiles } from '../../plugins/match3/shared/resources.js';

// 官方来源只由本应用注册，禁止通过导入的清单指定可执行入口或读取路径。
export const WATER_ID = 'official.water';
export const OFFICIAL_PLUGINS = Object.freeze({ [WATER_ID]: 'water', [MATCH3_ID]: 'match3' });
export const officialResources = new Set(publicFiles);
export const officialFiles = [...officialResources, ...privateFiles];
