import { localizedFields } from './i18n.js';

// 四名内置角色共享材质编号，龙娘沿用旧字段，升级时保留白衣上已经选好的画风。
export const ART_STYLES = Object.freeze(['original', 'pencil', 'papercut', 'wool', 'knit', 'enamel']);
export const ART_STYLE_KEYS = Object.freeze({
  dragon: 'whiteArtStyle',
  maro: 'maroArtStyle',
  kokkoro: 'kokkoroArtStyle',
  kanna: 'kannaArtStyle',
});

// 配置导入、资源解码和换装都只接受内置材质。
export function normalizeArtStyle(id) {
  return ART_STYLES.includes(id) ? id : 'original';
}

// 画风按角色记忆，换衣和换发型不影响选择，自定义图片不参与材质合成。
export function artStyleFor(settings, characterId) {
  if (settings?.characterAsset || !Object.hasOwn(ART_STYLE_KEYS, characterId)) return 'original';
  return normalizeArtStyle(settings?.[ART_STYLE_KEYS[characterId]]);
}

// 发布清单与渲染器共用路径，调用前应从对应的角色、服饰和画风清单取编号。
export function companionArtFile(characterId, style, part) {
  return 'assets/characters/' + characterId + '/art/' + style + '/' + part + '.webp';
}

// 龙娘共用已标定眼睑的发型立绘，衣帽和遮挡素材分开存放。
export function dragonArtFile(style, part) {
  return 'assets/characters/dragon-gear/styles/' + style + '/' + part + '.webp';
}

// 一套穿搭的六张缩略图按画风顺序横排，展开时只需解码一张小图。
// 默认穿搭直接复用原有的六张图标，可可萝只有原版服饰。
export function artPreviewSheet(characterId, hair, outfit) {
  if (characterId === 'dragon') {
    if (hair.id === 'loose' && outfit.id === 'white') return null;
    return 'assets/characters/dragon-gear/previews/' + hair.id + '-' + outfit.id + '.webp';
  }
  if (!outfit || outfit.id === 'original') return null;
  return 'assets/characters/' + characterId + '/gear/previews/' + outfit.id + '.webp';
}

// 画风卡使用同一调色盘，基础缩略图按角色分别提供。
export function artStyleSlot(characterId) {
  const gear = 'assets/characters/dragon-gear/';
  const prefix = characterId === 'dragon' ? gear + 'white-art-' : 'assets/characters/' + characterId + '/gear/art-';
  return Object.freeze(localizedFields({
    id: 'white-art', label: 'white-art.label', setting: ART_STYLE_KEYS[characterId], icon: gear + 'white-art.webp',
    choices: Object.freeze(ART_STYLES.map((id) => Object.freeze(localizedFields({
      id, name: 'white-art.' + id, icon: prefix + id + '.webp',
    }, 'name')))),
  }, 'label'));
}

// 原版、彩铅、卡纸和羊毛毡的五款长刘海共用同一对眼部图层，齐刘海与另外两种材质单独取图。
export function whiteEyelidBase(style, hair) {
  if (['original', 'pencil', 'papercut', 'wool'].includes(style)
    && ['ponytail', 'twin-tails', 'side-braid', 'double-buns'].includes(hair)) return 'loose';
  return hair;
}
