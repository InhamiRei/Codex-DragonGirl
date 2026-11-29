// 2026-11-18 核对的官方价目表，USD / 百万 token；旧日期缺少历史价时保持未定价。
// 来源：https://developers.openai.com/api/docs/pricing 与各模型官方卡片。
export const PRICE_DATE = '2026-11-18';
export const PRICE_SOURCE = 'https://developers.openai.com/api/docs/pricing';

// 两个 6.2 型号共用长上下文门槛和速度倍率；极速优惠按太平洋时间到期。
const GPT_62_TERMS = {
  fast: 2,
  flex: 0.5,
  ultrafast: 6,
  ultrafastPromotion: { multiplier: 3, endsAt: Date.parse('2027-03-01T00:00:00-08:00') },
  longThreshold: 272000,
  effective: '2026-11-17T00:00:00-08:00',
};

// 内置标准价含 30 分钟缓存写入，历史型号各自保留原生效日期。
export const BUILTIN_PRICES = Object.freeze({
  'gpt-6.2-astra': {
    ...GPT_62_TERMS,
    input: 8,
    cached: 0.4,
    cacheWrite: 10,
    output: 40,
  },
  'gpt-6.2-sol': {
    ...GPT_62_TERMS,
    input: 2,
    cached: 0.1,
    cacheWrite: 2.5,
    output: 10,
  },
  'gpt-6.1-sol': {
    input: 2,
    cached: 0.1,
    cacheWrite: 2.5,
    output: 10,
    fast: 2,
    flex: 0.5,
    ultrafast: 6,
    longThreshold: 272000,
    effective: '2026-10-28T00:00:00+08:00',
  },
  'gpt-6.1-terra': {
    input: 1,
    cached: 0.05,
    cacheWrite: 1.25,
    output: 5,
    fast: 2,
    flex: 0.5,
    longThreshold: 272000,
    effective: '2026-10-28T00:00:00+08:00',
  },
  'gpt-6-astra': {
    input: 10,
    cached: 1,
    cacheWrite: 12.5,
    output: 50,
    fast: 2,
    flex: 0.5,
    ultrafast: 6,
    longThreshold: 272000,
    effective: '2026-10-28T00:00:00+08:00',
  },
  'gpt-6-luna': {
    input: 0.1,
    cached: 0.01,
    cacheWrite: 0.125,
    output: 0.5,
    fast: 2,
    flex: 0.5,
    longThreshold: 272000,
    effective: '2026-10-28T00:00:00+08:00',
  },
});

// Google Cloud 全球标准价（USD / 百万 Tokens），2026-11-29 核对。
// https://cloud.google.com/model-garden/pricing
// https://cloud.google.com/model-garden/partner-models/pricing
const GEMINI_4_INTRO = {
  input: 2, cached: 0.10, output: 10,
  next: { on: '2026-12-01', input: 4, cached: 0.20, output: 20 },
};
const GEMINI_3_FLASH_INTRO = {
  input: 0.75, cached: 0.075, output: 3.75,
  next: { on: '2027-01-01', input: 1.50, cached: 0.15, output: 7.50 },
};
const ANTIGRAVITY_PRICES = new Map(Object.entries({
  'gemini-4-neon': { input: 3, cached: 0.15, output: 15, from: '2026-11-18' },
  'gemini-4-carbon': { ...GEMINI_4_INTRO, from: '2026-11-10' },
  'gemini-4-argon': { ...GEMINI_4_INTRO, from: '2026-10-13' },
  'gemini-4-hydrogen': { input: 1.50, cached: 0.075, output: 7.50, from: '2026-11-12' },
  'gemini-3.8-flash': { ...GEMINI_3_FLASH_INTRO, from: '2026-09-02' },
  'gemini-3.7-flash': { ...GEMINI_3_FLASH_INTRO, from: '2026-08-13' },
  'gemini-3.6-flash': { ...GEMINI_3_FLASH_INTRO, from: '2026-07-21' },
  // 按日汇总无法区分单个长上下文请求，使用标准档费率。
  'gemini-3.1-pro-preview': { input: 2, cached: 0.20, output: 12 },
  'claude-opus-5-5': { input: 4, cached: 0.20, output: 20, from: '2026-10-08' },
  'claude-sonnet-5-5': { input: 2, cached: 0.10, output: 10, from: '2026-10-08' },
  'claude-opus-4-6': { input: 5, cached: 0.50, output: 25 },
  'claude-sonnet-4-6': { input: 3, cached: 0.30, output: 15 },
  'gpt-oss-120b': { input: 0.09, cached: 0.09, output: 0.36 },
}));
const ANTIGRAVITY_MODEL_ALIASES = new Map([
  // https://github.com/router-for-me/CLIProxyAPI/issues/7652
  ['placeholder-m530', 'gemini-4-hydrogen'],
  ['placeholder-m531', 'gemini-4-hydrogen'],
  ['gemini-3.1-pro', 'gemini-3.1-pro-preview'],
  ['gpt-oss-120b-maas', 'gpt-oss-120b'],
]);

export function antigravityPrice(model, day) {
  const id = model.toLowerCase()
    .replace(/\s*\(([^()]*)\)$/, '-$1')
    .replace(/[\s_]+/g, '-')
    .replace(/^model-/, '')
    .replace(/-(?:tiered-)?(?:low|medium|high|xhigh|max|extra(?:-high)?|thinking)$/, '')
    .replace(/^(claude-(?:opus|sonnet)-\d+)\.(\d+)$/, '$1-$2');
  const price = ANTIGRAVITY_PRICES.get(ANTIGRAVITY_MODEL_ALIASES.get(id) ?? id);
  if (!price || (price.from && day < price.from)) return null;
  return price.next && day >= price.next.on ? price.next : price;
}
