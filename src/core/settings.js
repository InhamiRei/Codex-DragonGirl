import { BASIC_DEFAULTS, STATUS_DEFAULTS, IDLE_FREQUENCIES, DEFAULT_IDLE_BLINKS } from '../shared/status-expressions.js';
import { normalizeLocale } from './locales.js';
import { actionSettings } from '../shared/work-actions.js';
import { femmePreferences, isFemme } from '../shared/femme-actions.js';
import { RESUME_DEFAULTS, normalizeResume } from '../shared/auto-resume.js';
import { normalizeTimeZone, resolveTimeZone, SYSTEM_TIMEZONE } from '../shared/time.js';
import { DEFAULT_BUBBLE_TEMPLATE, SYSTEM_LOCALE } from '../shared/i18n.js';
import { DEFAULT_EVENT_SOUNDS, eventAudioId } from '../shared/audio-library.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import { characterById } from '../shared/characters.js';
import { isPackId, normalizePackGear } from '../shared/character-packs.js';
import { DEFAULT_DRAGON_EYE_COLOR, dragonCosplay, dragonHairstyle, dragonOutfit, parseDragonEyeColor } from '../shared/dragon-gear.js';
import { kannaOutfit } from '../shared/kanna-outfits.js';
import { ART_STYLE_KEYS, normalizeArtStyle } from '../shared/art-styles.js';
import { maroOutfit } from '../shared/maro-outfits.js';
import { desktopCapabilities } from './platform.js';
import { DEFAULT_DASHBOARD_THEME, normalizeDashboardTheme } from '../shared/dashboard-theme.js';

// 旧预设迁移为相近的自选色，让现有偏好在精简选项后仍可恢复。
const LEGACY_DRAGON_EYE_COLORS = new Map([
  ['blue', '#739db9'],
  ['green', '#73b29c'],
  ['amber', '#bd9868'],
  ['rose', '#ba7b9e'],
]);

export const SOUND_EVENTS = ['press', 'release', 'complete', 'error', 'question', 'approval', 'quota'];
export const DEFAULT_SETTINGS = Object.freeze({
  version: 1,
  locale: SYSTEM_LOCALE,
  dashboardTheme: DEFAULT_DASHBOARD_THEME,
  mode: 'follow',
  snowEnabled: true,
  snowSpeed: 'normal',
  snowStyle: 'dots',
  selectedHome: '',
  multiplePets: false,
  refreshSeconds: 45,
  scanSeconds: 15,
  taskCheckSeconds: 2,
  ...RESUME_DEFAULTS,
  subagentNotifications: false,
  soundEnabled: true,
  // 等待提醒默认只显示信封，两类声音各自选择开启。
  questionSound: false,
  approvalSound: false,
  volume: 0.35,
  eventVolumes: {
    press: 1,
    release: 1,
    complete: 0.8,
    error: 0.6,
    question: 0.7,
    approval: 0.7,
    quota: 0.65,
  },
  eventSounds: { ...DEFAULT_EVENT_SOUNDS },
  notifications: true,
  lowQuota: 20,
  tokenBudget: 0,
  costBudget: 0,
  quietStart: '',
  quietEnd: '',
  bubbleScale: 'auto',
  bubbleSeconds: 10,
  pinnedBubble: false,
  showProFiveHourQuota: false,
  showComposerUsage: false,
  bubbleTemplate: DEFAULT_BUBBLE_TEMPLATE,
  flip: false,
  autoFlip: true,
  motion: true,
  dragonFrameRate: 'auto',
  eyeTracking: true,
  blinkEnabled: true,
  ...BASIC_DEFAULTS,
  ...STATUS_DEFAULTS,
  ...actionSettings(),
  statusCooldown: true,
  statusSessionPriority: false,
  expressionsEnabled: true,
  idleFaceCycle: false,
  idleFaceRandom: false,
  idleFaceBlinks: DEFAULT_IDLE_BLINKS,
  idleActionRandom: false,
  idleActionCycle: false,
  idleActionBlinks: DEFAULT_IDLE_BLINKS,
  idleOverridesStatus: false,
  statusOverridesIdle: true,
  characterAsset: '',
  characterId: 'dragon',
  kannaOutfitId: kannaOutfit().id,
  maroOutfitId: maroOutfit().id,
  dragonHairstyleId: dragonHairstyle().id,
  dragonOutfitId: dragonOutfit().id,
  dragonCosplayId: dragonCosplay().id,
  // 初次选择每个角色时都显示原版，不继承其它角色的偏好。
  ...Object.fromEntries(Object.values(ART_STYLE_KEYS).map((key) => [key, 'original'])),
  dragonEyeId: 'purple',
  dragonEyeColor: DEFAULT_DRAGON_EYE_COLOR,
  manualHomes: [],
  followOffsets: {},
  aliases: {},
  hiddenHomes: [],
  prices: {},
  currency: 'USD',
  exchangeRate: 7,
  timezone: SYSTEM_TIMEZONE,
  startupMode: 'manual',
  launchAtLogin: false,
  retentionDays: 0,
});

// 限定数值范围，拒绝 NaN 与无界频率进入后台调度。
function number(value, fallback, low, high) {
  return Number.isFinite(value) ? Math.max(low, Math.min(high, value)) : fallback;
}
// 仅保留纯文本字典，防止导入配置污染原型或向渲染层带入凭据。
function dictionary(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}
// 规范化用户偏好；导入不执行路径、脚本、网络请求或任意命令。
export function normalizeSettings(value = {}, { nativeDesktop = true, startupSupported = true } = {}) {
  const d = structuredClone(DEFAULT_SETTINGS),
    v = dictionary(value);
  for (const key of [
    'multiplePets',
    'snowEnabled',
    'soundEnabled',
    'questionSound',
    'approvalSound',
    'notifications',
    'subagentNotifications',
    'pinnedBubble',
    'showProFiveHourQuota',
    'showComposerUsage',
    'flip',
    'autoFlip',
    'motion',
    'eyeTracking',
    'blinkEnabled',
    ...Object.keys(BASIC_DEFAULTS),
    ...Object.keys(STATUS_DEFAULTS),
    'statusCooldown', 'statusSessionPriority',
    'expressionsEnabled',
    'idleFaceCycle', 'idleFaceRandom', 'idleActionRandom',
    'idleActionCycle',
    'idleOverridesStatus',
    'launchAtLogin',
  ])
    if (typeof v[key] === 'boolean') d[key] = v[key];
  d.locale = normalizeLocale(v.locale);
  Object.assign(d, normalizeResume(v));
  Object.assign(d, actionSettings(v));
  // 旧版只用一个开关决定双向优先级。升级时继承原行为，保存后两项可独立调整。
  d.statusOverridesIdle = typeof v.statusOverridesIdle === 'boolean' ? v.statusOverridesIdle : !d.idleOverridesStatus;
  // 兼容下拉框的字符串值。无效值和已取消的频率沿用原版三次眨眼。
  if (IDLE_FREQUENCIES.some(n => v.idleActionBlinks === n || v.idleActionBlinks === String(n)))
    d.idleActionBlinks = Number(v.idleActionBlinks);
  // 原单循环包含表情和动作。只有没有新字段的旧配置才继承原开关与频率。
  if (!Object.hasOwn(v,'idleFaceCycle')) {
    d.idleFaceCycle = d.idleActionCycle;
    d.idleFaceBlinks = d.idleActionBlinks;
  }
  if (IDLE_FREQUENCIES.some(n => v.idleFaceBlinks === n || v.idleFaceBlinks === String(n)))
    d.idleFaceBlinks = Number(v.idleFaceBlinks);
  d.dashboardTheme = normalizeDashboardTheme(v.dashboardTheme);
  // 旧版登录自启只迁移到原来的行为，不替用户开启新的 Codex 联动。
  d.startupMode = ['manual', 'login', 'codex'].includes(v.startupMode)
    ? v.startupMode : v.launchAtLogin === true ? 'login' : 'manual';
  d.launchAtLogin = d.startupMode === 'login';
  for (const [key, low, high] of [
    ['refreshSeconds', 30, 3600],
    ['scanSeconds', 5, 300],
    ['taskCheckSeconds', 2, 60],
    ['volume', 0, 1],
    ['lowQuota', 0, 100],
    ['bubbleSeconds', 1, 120],
    ['tokenBudget', 0, 1e15],
    ['costBudget', 0, 1e8],
    ['exchangeRate', 0.001, 10000],
    ['retentionDays', 0, 3650],
  ])
    d[key] = number(v[key], d[key], low, high);
  if (['desktop', 'follow'].includes(v.mode)) d.mode = v.mode;
  // 表单选项传入字符串，保存的固定倍率统一用数值。旧设置和未知档位继续跟随角色。
  const bubbleScale = typeof v.bubbleScale === 'string' ? Number(v.bubbleScale) : v.bubbleScale;
  if ([1, 1.25, 1.5].includes(bubbleScale)) d.bubbleScale = bubbleScale;
  if (['auto', 'native', 'eco'].includes(v.dragonFrameRate)) d.dragonFrameRate = v.dragonFrameRate;
  // 新速度设置优先；旧版的小雪和大雪分别迁移到慢速和快速。
  if (['slow', 'normal', 'fast'].includes(v.snowSpeed)) d.snowSpeed = v.snowSpeed;
  else if (v.snowSpeed === undefined) {
    if (v.snowSize === 'small') d.snowSpeed = 'slow';
    if (v.snowSize === 'large') d.snowSpeed = 'fast';
  }
  if (['dots', 'crystals'].includes(v.snowStyle)) d.snowStyle = v.snowStyle;
  if (['USD', 'CNY'].includes(v.currency)) d.currency = v.currency;
  for (const key of ['selectedHome', 'characterAsset', 'bubbleTemplate'])
    if (typeof v[key] === 'string') d[key] = v[key].slice(0, 2000);
  // 仅迁移旧版默认文案，不覆盖用户自行编辑的气泡内容。
  if (
    [
      '{name} · {plan}\n{quota}\n今日 {tokens} tokens · {status}',
      '{实例} · {套餐}\n{额度}\n今日 {今日用量} 词元 · {任务状态}',
      '{实例} · {套餐}\n{额度}\n今日 {今日用量} Tokens · {任务状态}',
      '{套餐}\n{额度}\n今日 {今日用量} Tokens · {任务状态}',
    ].includes(d.bubbleTemplate)
  )
    d.bubbleTemplate = DEFAULT_SETTINGS.bubbleTemplate;
  for (const key of ['quietStart', 'quietEnd'])
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(v[key])) d[key] = v[key];
  // 旧版已经保存的固定时区保持不变，新用户默认跟随系统。
  d.timezone = normalizeTimeZone(v.timezone);
  d.manualHomes = [
    ...new Set(
      (Array.isArray(v.manualHomes) ? v.manualHomes : []).filter(
        (x) => typeof x === 'string' && path.isAbsolute(x),
      ),
    ),
  ];
  if (d.characterAsset && !/^[a-f0-9]{32}\.(png|webp)$/.test(d.characterAsset)) d.characterAsset = '';
  // 保留待加载的角色编号，真正使用时只从已验证的安装列表中解析。
  d.characterId = isPackId(v.characterId) ? v.characterId : characterById(v.characterId).id;
  const gear = normalizePackGear(v.packGear);
  if (Object.keys(gear).length) d.packGear = gear;
  // 缺少康娜服饰的旧偏好自动使用原版，导入值只接受内置款式编号。
  d.kannaOutfitId = kannaOutfit(v.kannaOutfitId).id;
  // 保留旧配置中对应的麻吕重绘款，缺少款式或编号失效时使用原版服饰。
  d.maroOutfitId = maroOutfit(v.maroOutfitId).id;
  // 两个部件独立校验，旧版用户保留已选发型并穿原版白衣。
  d.dragonHairstyleId = dragonHairstyle(v.dragonHairstyleId).id;
  d.dragonOutfitId = dragonOutfit(v.dragonOutfitId).id;
  d.dragonCosplayId = dragonCosplay(v.dragonCosplayId).id;
  // 已穿套装的旧版用户在此完成迁移。脱下后仍保留独立偏好，首次穿衣前不提前固定默认值。
  if (isFemme(d) || Object.keys(dictionary(v.femmeActions)).length)
    d.femmeActions = femmePreferences(d, dictionary(v.femmeActions));
  for (const key of Object.values(ART_STYLE_KEYS)) d[key] = normalizeArtStyle(v[key]);
  const legacyEyeColor = LEGACY_DRAGON_EYE_COLORS.get(v.dragonEyeId);
  const eyeColor = legacyEyeColor ?? parseDragonEyeColor(v.dragonEyeColor);
  d.dragonEyeColor = eyeColor ?? DEFAULT_DRAGON_EYE_COLOR;
  d.dragonEyeId = eyeColor && (legacyEyeColor || v.dragonEyeId === 'custom') ? 'custom' : 'purple';
  d.followOffsets = Object.fromEntries(
    Object.entries(dictionary(v.followOffsets))
      .filter(([k, o]) => path.isAbsolute(k) && o && Number.isFinite(o.x) && Number.isFinite(o.y))
      .map(([k, o]) => [k, { x: number(o.x, 1, 0, 1), y: number(o.y, 1, 0, 1) }]),
  );
  d.hiddenHomes = (Array.isArray(v.hiddenHomes) ? v.hiddenHomes : []).filter(
    (x) => typeof x === 'string',
  );
  d.aliases = Object.fromEntries(
    Object.entries(dictionary(v.aliases))
      .filter(([k, val]) => path.isAbsolute(k) && typeof val === 'string')
      .map(([k, val]) => [k, val.slice(0, 60)]),
  );
  for (const key of SOUND_EVENTS) {
    d.eventVolumes[key] = number(v.eventVolumes?.[key], d.eventVolumes[key], 0, 1);
    d.eventSounds[key] = eventAudioId(key, v);
  }
  // 升级旧默认音色时采用原声的成对等音量设置，保留用户其他音量偏好。
  if (
    ['crystal', 'soft', 'arcade'].includes(v.soundTheme) &&
    !v.eventSounds?.press &&
    !v.eventSounds?.release &&
    v.eventVolumes?.press === 0.65 &&
    v.eventVolumes?.release === 0.5
  ) {
    d.eventVolumes.press = 1;
    d.eventVolumes.release = 1;
  }

  d.prices = Object.fromEntries(
    Object.entries(dictionary(v.prices))
      .filter(
        ([k, p]) =>
          k.length < 120 &&
          p &&
          ['input', 'cached', 'output'].every((x) => Number.isFinite(p[x]) && p[x] >= 0) &&
          // 生效日期必须可解析，损坏导入不能使整个账本汇总异常或误用历史价格。
          (!p.effective || (typeof p.effective === 'string' && Number.isFinite(Date.parse(p.effective)))),
      )
      .map(([k, p]) => [
        k,
        {
          input: p.input,
          cached: p.cached,
          output: p.output,
          cacheWrite: number(p.cacheWrite, p.input, 0, 1e6),
          fast: number(p.fast, 1, 0, 100),
          flex: number(p.flex, 1, 0, 100),
          source: '用户设置',
          effective: p.effective || '',
        },
      ]),
  );
  // 窗口跟随和自动启动独立裁剪，Linux 导入旧设置时仍可保留已选启动方式。
  if (!nativeDesktop) Object.assign(d, { mode: 'desktop', multiplePets: false, showComposerUsage: false });
  if (!startupSupported) Object.assign(d, { startupMode: 'manual', launchAtLogin: false });
  return d;
}
// 免打扰支持跨午夜，边界采用左闭右开区间。
export function isQuiet(settings, now = new Date()) {
  if (!settings.quietStart || !settings.quietEnd) return false;
  const hhmm = new Intl.DateTimeFormat('en-GB', {
    timeZone: resolveTimeZone(settings.timezone),
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(now);
  return settings.quietStart < settings.quietEnd
    ? hhmm >= settings.quietStart && hhmm < settings.quietEnd
    : hhmm >= settings.quietStart || hhmm < settings.quietEnd;
}
// 设置采用原子替换和串行写入，异常旧文件保留备份。
export class SettingsStore {
  // 初始化设置路径与串行保存队列。
  constructor(directory, capabilities = desktopCapabilities()) {
    this.file = path.join(directory, 'settings.json');
    this.capabilities = capabilities;
    this.value = normalizeSettings(undefined, capabilities);
    this.queue = Promise.resolve();
  }
  // 初次读取不修改原配置。
  async load() {
    try {
      this.value = normalizeSettings(JSON.parse(await fs.readFile(this.file, 'utf8')), this.capabilities);
    } catch (e) {
      if (e.code !== 'ENOENT')
        await fs.copyFile(this.file, this.file + '.recovered-' + Date.now()).catch(() => {});
    }
    return this.value;
  }
  // 普通设置提前复制，局部更新则在队列中读取最新值，防止拖动与表单保存互相覆盖。
  save(value) {
    const snapshot = typeof value === 'function' ? null : normalizeSettings(value, this.capabilities);
    const operation = this.queue
      .catch(() => {})
      .then(async () => {
        const next = typeof value === 'function'
          ? normalizeSettings(value(structuredClone(this.value)), this.capabilities) : snapshot;
        // 从用户首次保存开启时开始计时，编辑高级选项不会清除已经在等待的任务。
        if (next.autoResumeEnabled) next.autoResumeSince = this.value.autoResumeSince || Date.now();
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await fs.writeFile(this.file + '.tmp', JSON.stringify(next, null, 2), { mode: 0o600 });
        await fs.rename(this.file + '.tmp', this.file);
        this.value = next;
        return next;
      });
    this.queue = operation;
    return operation;
  }

  // 退出必须等待窗口锚点和偏好的全部排队写入，不依赖磁盘通常足够快。
  async flush() {
    await this.queue;
  }
}
