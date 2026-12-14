import { EYE_ARTWORK } from '../shared/gaze.js';
import { DRAGON_CROWN_HEIGHT, DRAGON_HAIRSTYLES } from '../shared/dragon-gear.js';
import { dragonArtFile, whiteEyelidBase } from '../shared/art-styles.js';
import { loadWhiteEyeShape } from './white-blink.js';

// 换衣连续复用同一发型，额外只保留最近一次发型和画风的解码任务。
const root = new URL('../../assets/characters/white-art/', import.meta.url);
let lastHair;
let lastActions;
let irisMasks;
let preparingMask;

// 检查解码尺寸，避免图层与标定坐标错位。
export async function loadLayer(url, width = EYE_ARTWORK.width, height = EYE_ARTWORK.height) {
  const image = new Image();
  image.src = url;
  await image.decode();
  if (image.naturalWidth !== width || image.naturalHeight !== height)
    throw new Error('龙娘画稿与动作坐标不符：' + url);
  return image;
}

// 平滑处理虹膜蒙版边缘，避免留下色环。
function smooth(value) {
  const t = Math.max(0, Math.min(1, value));
  return t * t * (3 - 2 * t);
}

// 彩铅与羊毛的眼部可接近灰色。用原画定位虹膜，仅改变画稿相同位置的色相。
export function prepareIrisMask() {
  preparingMask ??= (async () => {
    const { width, height, eyes } = EYE_ARTWORK;
    const native = await loadLayer(new URL('../codex-dragon-girl-loose.png', root), width, height);
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(native, 0, 0);
    irisMasks = eyes.map(({ iris }) => {
      const rx = iris.rx + 23, ry = iris.ry + 22;
      const x = iris.cx - rx, y = iris.cy - ry, w = rx * 2, h = ry * 2;
      const rgba = ctx.getImageData(x, y, w, h).data, weights = new Float32Array(w * h);
      for (let p = 0; p < weights.length; p++) {
        const i = 4 * p, r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
        if (b <= 55 || !rgba[i + 3]) continue;
        const edge = Math.hypot((x + p % w - iris.cx) / (iris.rx + 16),
          (y + Math.floor(p / w) - iris.cy) / (iris.ry + 15));
        weights[p] = smooth((1.12 - edge) / .19) * smooth((b - r - 8) / 16) * smooth((r - g - 2) / 9);
      }
      return { x, y, w, h, weights };
    });
  })().catch(error => { preparingMask = undefined; throw error; });
  return preparingMask;
}

// 按原有明暗改变虹膜颜色，保留材质纹理和高光。
export function tintWhiteArtEyes(ctx, tone) {
  if (tone === null || !irisMasks) return;
  const target = [1, 3, 5].map(offset => Number.parseInt(tone.slice(offset, offset + 2), 16));
  for (const { x, y, w, h, weights } of irisMasks) {
    const region = ctx.getImageData(x, y, w, h), rgba = region.data;
    for (let p = 0; p < weights.length; p++) {
      if (!weights[p]) continue;
      const i = p * 4, l = .21 * rgba[i] + .72 * rgba[i + 1] + .07 * rgba[i + 2];
      const mix = weights[p] * smooth((l - 30) / 35) * smooth((246 - l) / 27);
      for (let c = 0; c < 3; c++) {
        const shade = l < 145 ? target[c] * l / 145 : target[c] + (255 - target[c]) * (l - 145) / 110;
        rgba[i + c] += (shade - rgba[i + c]) * mix;
      }
    }
    ctx.putImageData(region, x, y);
  }
}

// 修复齐刘海在动作图层上露出的发丝。
function correctForelock(image, correction) {
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth ?? image.width;
  canvas.height = image.naturalHeight ?? image.height;
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  // 仅覆盖已有像素，保留透明轮廓。
  context.globalCompositeOperation = 'source-atop';
  context.drawImage(correction, 0, 0);
  return canvas;
}

// 只有字节完全相同的闭眼图与底图共用文件，轮廓坐标仍按实际发型读取。
export async function loadWhiteEyelids(style, hair) {
  const { width, height } = EYE_ARTWORK;
  const base = whiteEyelidBase(style, hair);
  // 同一发型的闭眼图与底图始终成对加载。
  const url = suffix => new URL(`${style}/${base}-${suffix}.webp`, root);
  const [whiteBlink, whiteBlinkClean, whiteBlinkShape] = await Promise.all([
    loadLayer(url('blink'), width, height), loadLayer(url('clean'), width, height), loadWhiteEyeShape(style, hair),
  ]);
  return { whiteBlink, whiteBlinkClean, whiteBlinkShape };
}

// 画风衣帽按原生坐标存放。图集末尾是齐刘海的完整衣领，耳侧底图按发型横向排列。
const TEMPLE = { x: 982, y: 432, width: 262, height: 543 };
// 伯爵的高翻领延伸至耳朵下方，鬓发要从这里开始挡住衣料。
const HEM_TOP = 860;
const hemHeight = EYE_ARTWORK.height - HEM_TOP;
const BACK_ROWS = ['ponytail', 'twin-tails', 'double-buns'];

// 一套画风只读取当前服装实际用到的配件，避免解码其它服装与画风。
async function loadStyledOutfit(style, outfit) {
  if (!outfit?.overlay) return null;
  const { width, height } = EYE_ARTWORK;
  // 服饰名称来自装备清单，画风编号由立绘入口校验。
  const file = part => new URL('../../' + dragonArtFile(style, part), import.meta.url);
  const [clothing, temples, crown, lining] = await Promise.all([
    loadLayer(file(outfit.id), width, height + hemHeight),
    outfit.replacesHairpin ? loadLayer(file('temples'), TEMPLE.width * DRAGON_HAIRSTYLES.length, TEMPLE.height) : null,
    outfit.hat === 'closed-cap' ? loadLayer(file('crown'), width, DRAGON_CROWN_HEIGHT * (1 + BACK_ROWS.length)) : null,
    outfit.id === 'mint-ghost' ? loadLayer(file('lining'), width, 360) : null,
  ]);
  return { clothing, temples, crown, lining, hat: outfit.hat };
}

// 先移除白衣发结、流苏及被帽子收起的部分，再盖上新衣帽，保留前发对肩膀的遮挡。
function dressDragon(ctx, hair, layers) {
  if (!layers) return;
  const { clothing, temples, crown, lining, hat } = layers;
  const { width, height } = EYE_ARTWORK;
  const index = DRAGON_HAIRSTYLES.findIndex(item => item.id === hair);
  if (temples) {
    const { x, y, width: w, height: h } = TEMPLE;
    ctx.clearRect(x, y, w, h);
    ctx.drawImage(temples, index * w, 0, w, h, x, y, w, h);
  }
  if (hat || lining) {
    ctx.save();
    if (crown) {
      // 包头帽先收起双角，再将马尾或发髻放回帽后，避免角根和碎发残留。
      const h = DRAGON_CROWN_HEIGHT;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.drawImage(crown, 0, 0, width, h, 0, 0, width, h);
      const row = BACK_ROWS.indexOf(hair) + 1;
      ctx.globalCompositeOperation = 'destination-over';
      if (row) ctx.drawImage(crown, 0, row * h, width, h, 0, 0, width, h);
    } else if (hat) {
      // 绵羊帽和鱼头套仅盖住呆毛。
      ctx.clearRect(550, 0, 354, 214);
    } else {
      // 幽灵帽的下缘从耳后延伸到肩膀，内衬始终位于原有发束之后。
      ctx.globalCompositeOperation = 'destination-over';
      ctx.drawImage(lining, 0, 640);
    }
    ctx.restore();
  }
  const split = DRAGON_HAIRSTYLES[index].shortForelock ? HEM_TOP : height;
  ctx.drawImage(clothing, 0, 0, width, split, 0, 0, width, split);
  if (split < height) ctx.drawImage(clothing, 0, height, width, hemHeight, 0, split, width, hemHeight);
}

// 只缓存一个发型。换衣时底图和眼睑完全相同，齐刘海也只需校正一次。
function loadStyledHair(style, hair, preview) {
  const key = style + '/' + hair + '/' + preview;
  if (lastHair?.key === key) return lastHair.request;
  const needsForelock = hair === 'straight-bangs' && ['pencil', 'papercut', 'wool'].includes(style);
  const request = Promise.all([
    loadLayer(new URL(style + '/' + hair + '.webp', root)),
    needsForelock ? loadLayer(new URL(style + '/' + hair + '-forelock.webp', root)) : null,
    preview ? null : loadWhiteEyelids(style, hair),
  ]).then(([image, forelock, eyelids]) => {
    if (forelock && eyelids) {
      eyelids.whiteBlink = correctForelock(eyelids.whiteBlink, forelock);
      eyelids.whiteBlinkClean = correctForelock(eyelids.whiteBlinkClean, forelock);
    }
    return { image, forelock, eyelids };
  }).catch(error => {
    if (lastHair?.request === request) lastHair = null;
    throw error;
  });
  lastHair = { key, request };
  return request;
}

// 静态预览和桌宠共用原画分辨率及图层顺序，只有桌宠需要眼睑、双手和蛋包饭道具。
export async function loadWhitePlate(style, hair, outfit, preview) {
  const [{ image, forelock, eyelids }, layers, actions] = await Promise.all([
    loadStyledHair(style, hair, preview), loadStyledOutfit(style, outfit), preview ? null : loadWhiteActions(style),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = EYE_ARTWORK.width;
  canvas.height = EYE_ARTWORK.height;
  const base = canvas.getContext('2d');
  base.drawImage(image, 0, 0);
  dressDragon(base, hair, layers);
  if (forelock) base.drawImage(forelock, 0, 0);
  canvas.dataset.artStyle = style;
  if (eyelids) Object.assign(canvas, eyelids, { actions });
  return canvas;
}

// 祈祷、含泪和其他眼神直接取样当前立绘及眼睑，不再加载旧的全幅眼神图集。
function loadWhiteActions(style) {
  if (lastActions?.style === style) return lastActions.request;
  const request = Promise.all([
    loadLayer(new URL(style + '/prayer-hands.webp', root)),
    loadLayer(new URL(style + '/plate.webp', root), 636, 298),
    loadLayer(new URL(style + '/bottle.webp', root), 168, 318),
  ]).then(([hands, plate, bottle]) => ({ hands, plate, bottle, ready: true })).catch(error => {
    if (lastActions?.request === request) lastActions = null;
    throw error;
  });
  lastActions = { style, request };
  return request;
}
