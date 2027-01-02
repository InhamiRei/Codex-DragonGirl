import { BASIC_DEFAULTS, STATUS_DEFAULTS, IDLE_FREQUENCIES } from './status-expressions.js';
import { actionSettings } from './work-actions.js';

// 只有内置龙娘穿着这套装扮时启用；同名立绘、角色包和其它角色不参与切换。
export const FEMME = 'femme-soule';
export function isFemme(settings) {
  return settings?.characterId === 'dragon' && !settings.characterAsset && settings.dragonCosplayId === FEMME;
}

// 普通龙娘的动作继续保存在原字段。只把分项和待机偏好分开，保留全局开关与调度策略。
export const FEMME_KEYS = Object.freeze([
  ...Object.keys(BASIC_DEFAULTS), ...Object.keys(STATUS_DEFAULTS), 'statusWaiting',
  'idleActionCycle', 'idleActionBlinks', 'idleActionRandom', 'idleFaceCycle', 'idleFaceBlinks', 'idleFaceRandom',
]);

// 首次穿上或已经穿着旧版套装升级时从普通偏好复制一次。仅允许写入已知开关和合法频率。
export function femmePreferences(base, saved) {
  const result = {};
  for (const key of FEMME_KEYS) {
    const value = saved?.[key];
    if (key.endsWith('Blinks')) {
      const n = typeof value === 'string' ? Number(value) : value;
      result[key] = IDLE_FREQUENCIES.includes(n) ? n : base[key];
    } else {
      result[key] = typeof value === 'boolean' ? value : key === 'statusWaiting' || base[key] === true;
    }
  }
  return result;
}

// 采集与播放使用场景本身作为标识，不让日常的随机、手势或自定义映射覆盖专属动作。
// 这个视图不写回用户设置；等待开关只控制举杯，待办本身一直可操作。
const scenes = actionSettings();
// 角色页可能重复应用同一份有效布局，已投影的设置不再二次转换。
export function activeActions(settings) {
  if (!isFemme(settings) || settings.actionPreset === FEMME) return settings;
  const flags = femmePreferences(settings, settings.femmeActions);
  return { ...settings, ...flags, ...scenes, actionPreset: FEMME, actionSuccess: 'celebrate',
    actionWaiting: flags.statusWaiting ? 'waiting' : 'badge' };
}

// 场景键同时供菜单、待机抽取与预览使用。结果和待办绝不进入随机待机池。
export const FEMME_FACES = ['drowsy', 'peek', 'flushed', 'dazed', 'pout'];
// 舞步属于待机动作，菜单单列，保留原本五项的顺序和用户的循环偏好。
export const FEMME_DANCES = ['bounce', 'groove', 'reel'];
export const FEMME_IDLE = ['nap', 'ear', 'bow', 'polish', 'sway', ...FEMME_DANCES];
export const FEMME_TASKS = ['wink', 'think', 'command', 'search', 'computer', 'read', 'write',
  'paint', 'compact', 'skill', 'waiting'];
export const FEMME_RESULTS = ['success', 'failure', 'stopped', 'summon', 'sweat'];
export const FEMME_MANUAL = [...FEMME_FACES, ...FEMME_IDLE, ...FEMME_TASKS, ...FEMME_RESULTS, 'tap', 'idea', 'prayer'];
