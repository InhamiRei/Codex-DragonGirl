import { portraitSpin } from '../shared/companion-gear.js';

// 表情文件只含原生脸部像素，头饰和衣领始终由待机立绘绘制。
const FILES = { half: 'blink-half.png', closed: 'blink-closed.png', happy: 'success.png', sad: 'failure.png' };

export function signatureFrameFile(artwork, name, gear) {
  const file = gear?.signature?.frames[name] ?? artwork.signature?.frames[name] ?? portraitSpin(artwork, gear)?.frames[name];
  return file ? (gear?.frames ?? '') + file : undefined;
}

export function portraitSignature(artwork, gear, name) {
  return name ? [artwork.signature, gear?.signature, portraitSpin(artwork, gear)]
    .find((signature) => signature?.id === name) : undefined;
}

// 羽化只发生在远离眼白、眼线和嘴角的边缘，表情区整块采用同一张画。
function faceMask({ x, y, width, height, path }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.translate(-x, -y);
  ctx.filter = 'blur(11px)';
  ctx.fill(new Path2D(path));
  return canvas;
}

// 脸区大小的贴图直接解码。同画布的贴图按原画坐标裁出同一个脸区。
export async function loadPortraitFrames(artwork, names = Object.keys(FILES), gear) {
  const { asset, face } = artwork;
  const mask = face.path ? faceMask(face) : null;
  const { width, height } = face;
  const layers = await Promise.all(names.map(async (name) => {
    const image = new Image();
    const signatureFile = signatureFrameFile(artwork, name, gear);
    const equippedScan = name === 'scan' && gear?.scan;
    const file = equippedScan || (signatureFile ?? artwork[name] ?? FILES[name]);
    image.src = new URL(file, asset).href;
    await image.decode();
    const faceSized = image.naturalWidth === width && image.naturalHeight === height;
    const canvasSized = image.naturalWidth === artwork.width && image.naturalHeight === artwork.height;
    if (name === 'spin' && signatureFile) {
      const { columns, views } = artwork.spin;
      const side = image.naturalWidth / columns;
      if (!Number.isInteger(side) || image.naturalHeight !== side * views / columns)
        throw new Error('转身素材尺寸不正确：' + image.src);
      return [name, image];
    }
    if (signatureFile || equippedScan || name === 'scanBase') {
      if (!canvasSized) throw new Error('动作帧尺寸与待机立绘不一致：' + image.src);
      return [name, image];
    }
    if (!faceSized && !canvasSized)
      throw new Error('表情帧尺寸与脸部区域不一致：' + image.src);
    // 已分离的五官直接使用文件的透明度，避免重复描画底图的头发和脸线。
    if (faceSized && !mask) return [name, image];
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: Boolean(mask) });
    if (faceSized) ctx.drawImage(image, 0, 0);
    else ctx.drawImage(image, face.x, face.y, width, height, 0, 0, width, height);
    if (!mask) return [name, canvas];
    // 原画脸内接近不透明的像素完全采用表情帧，避免睁眼原图从闭眼帧下透出来。
    const pixels = ctx.getImageData(0, 0, width, height);
    for (let offset = 3; offset < pixels.data.length; offset += 4)
      if (pixels.data[offset] >= 245) pixels.data[offset] = 255;
    ctx.putImageData(pixels, 0, 0);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(mask, 0, 0);
    return [name, canvas];
  }));
  return new Map(layers);
}
