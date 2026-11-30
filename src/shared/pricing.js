// 官方 API 单价以美元 / 百万 Tokens 表示。价格核对日期与各费率的生效日期分别维护。
export const PRICE_DATE = '2026-11-30';
export const PRICE_SOURCE = 'https://developers.openai.com/api/docs/pricing';

// 6.2 两个型号共用长上下文门槛和速度倍率，极速优惠按太平洋时间到期。
const GPT_62_TERMS = {
  fast: 2,
  flex: 0.5,
  ultrafast: 6,
  ultrafastPromotion: { multiplier: 3, endsAt: Date.parse('2027-03-01T00:00:00-08:00') },
  longThreshold: 272000,
  effective: '2026-11-17T00:00:00-08:00',
};

// 5.6 的 Fast 短、长上下文分批上线。更早的档位价格缺少依据时保留空缺。
const GPT_56_TERMS = {
  fast: 2,
  flex: 0.5,
  longThreshold: 272000,
  fastFrom: Date.parse('2026-07-30T00:00:00-07:00'),
  fastLongFrom: Date.parse('2026-08-05T00:00:00-07:00'),
};
const GPT_56_RELEASE = '2026-07-09T00:00:00-07:00';
const GPT_56_PRICE_CUT = '2026-07-30T00:00:00-07:00';
const GPT_56_SOL_PROMOTION = '2026-08-21T00:00:00-07:00';
const GPT_6_SOL_LUNA_RELEASE = '2026-09-22T00:00:00-07:00';

// 每个费率适用于左闭右开的时间区间。官方只发布日期时，按太平洋时间的日界估算。
// 历史变更见 https://developers.openai.com/api/docs/changelog 与 https://openai.com/index/gpt-5-6/ 。
// 缓存写入采用 30 分钟标准费率。5.6 Sol 优惠结束后的费率待官方确认。
export const BUILTIN_PRICES = Object.freeze({
  'gpt-6.2-astra': [{
    ...GPT_62_TERMS,
    input: 8,
    cached: 0.4,
    cacheWrite: 10,
    output: 40,
  }],
  'gpt-6.2-sol': [{
    ...GPT_62_TERMS,
    input: 2,
    cached: 0.1,
    cacheWrite: 2.5,
    output: 10,
  }],
  'gpt-6.1-sol': [{
    input: 2,
    cached: 0.1,
    cacheWrite: 2.5,
    output: 10,
    fast: 2,
    flex: 0.5,
    ultrafast: 6,
    ultrafastFrom: Date.parse('2026-10-08T00:00:00-07:00'),
    longThreshold: 272000,
    effective: '2026-09-29T00:00:00-07:00',
  }],
  'gpt-6.1-terra': [{
    input: 1,
    cached: 0.05,
    cacheWrite: 1.25,
    output: 5,
    fast: 2,
    flex: 0.5,
    longThreshold: 272000,
    effective: '2026-10-26T00:00:00-07:00',
  }],
  'gpt-6-astra': [{
    input: 10,
    cached: 1,
    cacheWrite: 12.5,
    output: 50,
    fast: 2,
    flex: 0.5,
    ultrafast: 6,
    ultrafastFrom: Date.parse('2026-09-29T00:00:00-07:00'),
    longThreshold: 272000,
    effective: '2026-09-03T00:00:00-07:00',
  }],
  'gpt-6-sol': [{
    input: 2,
    cached: 0.2,
    cacheWrite: 2.5,
    output: 10,
    fast: 2,
    flex: 0.5,
    longThreshold: 272000,
    effective: GPT_6_SOL_LUNA_RELEASE,
  }],
  'gpt-6-luna': [{
    input: 0.1,
    cached: 0.01,
    cacheWrite: 0.125,
    output: 0.5,
    fast: 2,
    flex: 0.5,
    longThreshold: 272000,
    effective: GPT_6_SOL_LUNA_RELEASE,
  }],
  'gpt-5.6-sol': [
    {
      ...GPT_56_TERMS,
      input: 5,
      cached: 0.5,
      cacheWrite: 6.25,
      output: 30,
      effective: GPT_56_RELEASE,
      until: GPT_56_SOL_PROMOTION,
    },
    {
      ...GPT_56_TERMS,
      input: 4,
      cached: 0.4,
      cacheWrite: 5,
      output: 20,
      effective: GPT_56_SOL_PROMOTION,
      until: '2026-12-01T00:00:00-08:00',
    },
  ],
  'gpt-5.6-terra': [
    {
      ...GPT_56_TERMS,
      input: 2.5,
      cached: 0.25,
      cacheWrite: 3.125,
      output: 15,
      effective: GPT_56_RELEASE,
      until: GPT_56_PRICE_CUT,
    },
    {
      ...GPT_56_TERMS,
      input: 2,
      cached: 0.2,
      cacheWrite: 2.5,
      output: 12,
      effective: GPT_56_PRICE_CUT,
    },
  ],
  'gpt-5.6-luna': [
    {
      ...GPT_56_TERMS,
      input: 1,
      cached: 0.1,
      cacheWrite: 1.25,
      output: 6,
      effective: GPT_56_RELEASE,
      until: GPT_56_PRICE_CUT,
    },
    {
      ...GPT_56_TERMS,
      input: 0.2,
      cached: 0.02,
      cacheWrite: 0.25,
      output: 1.2,
      effective: GPT_56_PRICE_CUT,
    },
  ],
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

// 省略日期时查模型的登记费率，用于区分缺少费率和日期未覆盖。
export function antigravityPrice(model, day) {
  if (typeof model !== 'string') return null;
  const id = model.toLowerCase()
    .replace(/\s*\(([^()]*)\)$/, '-$1')
    .replace(/[\s_]+/g, '-')
    .replace(/^model-/, '')
    .replace(/-(?:tiered-)?(?:low|medium|high|xhigh|max|extra(?:-high)?|thinking)$/, '')
    .replace(/^(claude-(?:opus|sonnet)-\d+)\.(\d+)$/, '$1-$2');
  const price = ANTIGRAVITY_PRICES.get(ANTIGRAVITY_MODEL_ALIASES.get(id) ?? id);
  if (!price || (day !== undefined && price.from && day < price.from)) return null;
  return price.next && day >= price.next.on ? price.next : price;
}
