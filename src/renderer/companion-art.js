import { characterById, MARO_FRAME_SIZE } from '../shared/characters.js';
import { companionArtFile } from '../shared/art-styles.js';
import { PORTRAIT_ARTWORK } from './portrait-artwork.js';

const maroSize = { width: MARO_FRAME_SIZE, height: MARO_FRAME_SIZE };

// 预览画布和表情取样都以同一份角色标定为准，防止错误尺寸的图层盖住眼睛。
export function companionSize(character) {
  return character.id === 'maro' ? maroSize : PORTRAIT_ARTWORK.get('dragon://app/' + character.image);
}

// 配置页和桌宠共用同一张立绘，原版麻吕的服装仍由逐帧图层绘制。
export async function loadCompanionPortrait(characterId, style, outfit) {
  const character = characterById(characterId);
  const original = character.image;
  const file = style === 'original' ? outfit?.image ?? original
    : companionArtFile(characterId, style, outfit?.id ?? 'original');
  const image = new Image();
  image.src = 'dragon://app/' + file;
  await image.decode();
  const { width, height } = companionSize(character);
  if (image.naturalWidth !== width || image.naturalHeight !== height)
    throw new Error('角色立绘与表情坐标不符：' + file);
  image.dataset.artStyle = style;
  return image;
}
