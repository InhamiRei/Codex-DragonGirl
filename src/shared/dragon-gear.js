import { localizedFields } from './i18n.js';
import { artStyleFor, artStyleSlot } from './art-styles.js';
export const DEFAULT_DRAGON_EYE_COLOR = '#a78ade';
const DRAGON_GEAR_DIR = 'assets/characters/dragon-gear/';
const COSPLAY_DIR = DRAGON_GEAR_DIR + 'cosplay/';
const OUTFIT_DIR = DRAGON_GEAR_DIR + 'outfits/';
const EYE_ICON = DRAGON_GEAR_DIR + 'eye-purple.webp';
const DRAGON_PORTRAIT = 'assets/characters/codex-dragon-girl';
export const DRAGON_FOREGROUND = DRAGON_PORTRAIT + '-foreground.png';
export const DRAGON_PRAYER_EYES = DRAGON_PORTRAIT + '-prayer-eyes.webp';
// 齐刘海的短鬓在这一行以下露出不同的衣料，其余部位各款发型共用。
export const DRAGON_OUTFIT_HEM_Y = 920;
// 替换白结和流苏时，耳侧底图保留所选发型原本的耳朵和后发。
export const DRAGON_TEMPLE_RECT = Object.freeze([1008, 459, 225, 491]);
// 包头帽收起双角和呆毛，绵羊帽和鱼头套只收起中央呆毛。
export const DRAGON_CROWN_MASK = OUTFIT_DIR + 'crown-cut.webp';
export const DRAGON_CROWN_HEIGHT = 520;
export const DRAGON_COWLICK_RECT = Object.freeze([569, 0, 321, 235]);
// 合身的外衣从肩膀透出当前后发，使用与长短鬓发对应的干净肩颈底图。
export const DRAGON_BODICE_RECT = Object.freeze([380, 965, 602, 217]);

// 散发使用已验收的原生合成图，避免不同渲染后端缩放后发时改变固定部件像素。
export const DRAGON_HAIRSTYLES = Object.freeze([
  { id: 'loose', name: 'dragon-gear.loose-hair', image: DRAGON_PORTRAIT + '.png', artwork: DRAGON_PORTRAIT + '-loose.png', layered: false },
  { id: 'ponytail', name: 'dragon-gear.ponytail', mirrorRear: true },
  { id: 'twin-tails', name: 'dragon-gear.twin-tails' },
  { id: 'side-braid', name: 'dragon-gear.side-braid' },
  { id: 'double-buns', name: 'dragon-gear.double-buns' },
  { id: 'straight-bangs', name: 'dragon-gear.straight-bangs', layered: false, shortForelock: true },
].map(({
  id, name, image = DRAGON_PORTRAIT + '-' + id + '.png', artwork = image,
  layered = true, mirrorRear = false, shortForelock = false,
}) => Object.freeze(localizedFields({
  id,
  name,
  icon: DRAGON_GEAR_DIR + 'hair-' + id + '.webp',
  image,
  artwork,
  layered,
  mirrorRear,
  shortForelock,
  temple: OUTFIT_DIR + 'temple-' + (layered ? 'shared' : id) + '.webp',
  bodice: OUTFIT_DIR + 'bodice-' + (layered ? 'shared' : id) + '.webp',
}, 'name'))));

// 每套衣帽使用原画坐标的透明图层，保留所选发型和瞳色。
const seasonalOutfits = [
  { id: 'pumpkin-witch', name: 'dragon-gear.little-pumpkin-witch', replacesHairpin: true },
  { id: 'crimson-count', name: 'dragon-gear.crimson-moon-count', replacesHairpin: true },
  { id: 'mint-ghost', name: 'dragon-gear.little-mint-ghost' },
  { id: 'pine-plaid', name: 'dragon-gear.pine-green-plaid', replacesHairpin: true, replacesBodice: true, hat: 'closed-cap' },
  { id: 'midnight-duffle', name: 'dragon-gear.midnight-duffle', replacesHairpin: true, replacesBodice: true, hat: 'closed-cap' },
  { id: 'gingerbread-baker', name: 'dragon-gear.gingerbread-bakery', replacesHairpin: true, replacesBodice: true },
  { id: 'milk-lamb', name: 'dragon-gear.creamy-lamb', replacesHairpin: true, replacesBodice: true, hat: 'sheep-hat' },
  { id: 'berry-lamb', name: 'dragon-gear.red-jacket-lamb', replacesHairpin: true, replacesBodice: true, hat: 'sheep-hat' },
  { id: 'plump-fish', name: 'dragon-gear.plump-fish', replacesHairpin: true, replacesBodice: true, hat: 'fish-hood' },
].map((outfit) => ({
  ...outfit,
  icon: DRAGON_GEAR_DIR + 'clothes-' + outfit.id + '.webp',
  overlay: OUTFIT_DIR + outfit.id + '.webp',
  shortHem: OUTFIT_DIR + outfit.id + '-short.webp',
}));
export const DRAGON_OUTFITS = Object.freeze([
  { id: 'white', name: 'dragon-gear.gpt-white-outfit', icon: DRAGON_GEAR_DIR + 'clothes.webp' },
  ...seasonalOutfits,
].map((outfit) => Object.freeze(localizedFields(outfit, 'name'))));

// 整套造型独立于日常部件。退出后直接使用之前的发型、衣服、画风及瞳色。
export const DRAGON_COSPLAYS = Object.freeze([
  { id: 'off', name: 'dragon-gear.restore', icon: COSPLAY_DIR + 'restore.webp' },
  {
    id: 'femme-soule', name: 'dragon-gear.femme-soule', icon: COSPLAY_DIR + 'femme-soule-icon.webp',
    artwork: COSPLAY_DIR + 'femme-soule.webp',
    parts: Object.freeze({
      horns: COSPLAY_DIR + 'horns.webp', eyes: COSPLAY_DIR + 'eyes.webp',
      hair: COSPLAY_DIR + 'hair.webp', clothes: COSPLAY_DIR + 'clothes.webp',
    }),
  },
].map((choice) => Object.freeze(localizedFields(choice, 'name'))));

// 只允许选择内置套装，旧设置或未知编号一律沿用普通穿搭。
export function dragonCosplay(id) {
  return DRAGON_COSPLAYS.find((look) => look.id === id) ?? DRAGON_COSPLAYS[0];
}

// 全套原画覆盖显示层，不把套装编号写进发型、服饰或画风，也不切换角色资源地址。
export function dragonLook(settings = {}) {
  // 插件角色尚未就绪时界面也会借用龙娘的底图。只在用户实际选中内置龙娘时显示整套装扮。
  const selected = settings.characterId === 'dragon' && !settings.characterAsset;
  const cosplay = dragonCosplay(selected ? settings.dragonCosplayId : 'off');
  const hairstyle = dragonHairstyle(settings.dragonHairstyleId);
  if (cosplay.artwork) return { hairstyle, outfit: cosplay, tone: null, artStyle: 'original' };
  return { hairstyle, outfit: dragonOutfit(settings.dragonOutfitId),
    tone: dragonEyeTone(settings), artStyle: artStyleFor(settings, 'dragon') };
}

// 按左列到右列的顺序列出装备，画风入口固定用调色盘，选项用同一发型展示不同画风。
export const DRAGON_GEAR = Object.freeze([
  { id: 'horns', label: 'companion-config.horns', choices: [
    { id: 'show', name: 'dragon-gear.gpt-dragon-horns', icon: DRAGON_GEAR_DIR + 'horns.webp' },
  ] },
  artStyleSlot('dragon'),
  { id: 'eyes', label: 'companion-config.eyes', setting: 'dragonEyeId', choices: [
    { id: 'purple', name: 'dragon-gear.gpt-purple-eyes', icon: EYE_ICON },
    { id: 'custom', name: 'dragon-gear.custom-eye-color', icon: EYE_ICON },
  ] },
  { id: 'hair', label: 'companion-config.hairstyle', setting: 'dragonHairstyleId', choices: DRAGON_HAIRSTYLES },
  { id: 'cosplay', label: 'companion-config.cosplay', setting: 'dragonCosplayId',
    icon: COSPLAY_DIR + 'mask.webp', choices: DRAGON_COSPLAYS },
  { id: 'clothes', label: 'companion-config.outfit', setting: 'dragonOutfitId', choices: DRAGON_OUTFITS },
].map((slot) => Object.isFrozen(slot) ? slot : Object.freeze(localizedFields({
  ...slot,
  choices: Object.freeze(slot.choices.map((choice) => Object.isFrozen(choice)
    ? choice : Object.freeze(localizedFields(choice, 'name')))),
}, 'label'))));

// 缺少设置或导入无效编号时使用原版散发。
export function dragonHairstyle(id) {
  return DRAGON_HAIRSTYLES.find((style) => style.id === id) ?? DRAGON_HAIRSTYLES[0];
}

// 旧设置或无法识别的服饰编号回退到原画白衣。
export function dragonOutfit(id) {
  return DRAGON_OUTFITS.find((outfit) => outfit.id === id) ?? DRAGON_OUTFITS[0];
}

// 调色板只接受六位十六进制 RGB，保存与导入使用相同规则。
export function parseDragonEyeColor(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

// 自选色以实际 RGB 为基准，GPT紫瞳直接使用原画。
export function dragonEyeTone(settings = {}) {
  return settings.dragonEyeId === 'custom' ? parseDragonEyeColor(settings.dragonEyeColor) : null;
}
