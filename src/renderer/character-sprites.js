import { MARO_ASSET, MARO_FRAME_SIZE, MARO_HAIR_ASSETS, HAIR_FRAMES, HAIR_DURATION,
  HAIR_FRAME_TIMES, hairFrameAt, hairNodAt } from '../shared/characters.js';
import { spritePalette, spriteColorLookup, applySpritePalette, spriteLandmarks,
  spriteRegistration, registeredSpriteRow } from '../shared/sprite-calibration.js';
import { MARO_OUTFIT_OFFSETS, maroGroomingPose, maroOutfit } from '../shared/maro-outfits.js';
import { createMaroEyes } from './maro-eyes.js';
import { loadMaroOutfitLayer, paintMaroOutfitLayer } from './maro-outfit.js';
import { paintMaroFace, paintMaroPose } from './maro-art.js';

const ROOT = 'dragon://app/assets/characters/maro/';
const SIZE = MARO_FRAME_SIZE;
const FULL_FRAME = [0, 0, SIZE, SIZE];
const STILL_POSES = { idle: 'idle', happy: 'success', sad: 'failure' };

// 麻吕使用独立原画与透明逐帧动画，绝不复用龙娘专用的眼睛贴片。
export class CharacterSprites {
  // 画布随角色共同缩放、翻转；每次切帧同时更新透明命中图。
  constructor(character, portrait, onMask) {
    this.character = character;
    this.portrait = portrait;
    this.onMask = onMask;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'character-sprites';
    this.canvas.width = this.canvas.height = SIZE;
    this.canvas.hidden = true;
    this.canvas.setAttribute('aria-hidden', 'true');
    character.append(this.canvas);
    this.context = this.canvas.getContext('2d');
    this.state = 'idle';
    this.frame = 0;
    this.idleTimer = 0;
    this.expressionTimer = 0;
    this.firstIdle = true;
    this.hairSource = 'idle';
    this.pendingExpression = null;
    this.eyes = createMaroEyes(character);
    this.outfit = maroOutfit();
    this.artImage = null;
  }

  // 原版使用逐帧素材，其他材质使用服饰图集。换装不重启正在播放的表情。
  setArtImage(image) {
    if (this.artImage === image) return;
    const switchRenderer = Boolean(this.artImage) !== Boolean(image);
    this.eyes.reset();
    if (switchRenderer) {
      this.cancel();
      this.releaseHair();
      this.state = 'idle';
      this.pendingExpression = null;
      for (const patch of this.eyes.patches) patch.canvas.remove();
      this.eyes = createMaroEyes(this.character, image ? amount => this.paintBlink(amount) : undefined);
      this.canvas.hidden = true;
      this.portrait.style.visibility = '';
    }
    this.artImage = image;
    this.lastPaint = null;
    this.blinkPose = null;
    this.outfitRequest = this.outfitLayers = null;
    this.outfit = maroOutfit();
  }

  // 新画风的闭眼帧自带材质，眼皮覆盖瞳孔时暂停额外的视线图层。
  paintBlink(amount) {
    if (!this.artImage || this.state !== 'idle') return true;
    const name = amount >= .82 ? 'closed' : amount >= .15 ? 'half' : null;
    if (name !== this.blinkPose) {
      paintMaroFace(this.context, this.artImage, name);
      this.blinkPose = name;
    }
    return Boolean(name);
  }

  // 解码前验证每张图的原生尺寸，高清源图和显示画布都保持 1254 像素。
  async loadImage(url) {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth !== SIZE || image.naturalHeight !== SIZE)
      throw new Error('麻吕素材必须是独立的 1254×1254 原图：' + url);
    return image;
  }

  // 先准备待机和表情，捋发帧在实际需要时再解码。
  prepare() {
    if (this.loading) return this.loading;
    this.loading = (async () => {
      const poses = Object.entries(STILL_POSES);
      const images = await Promise.all(poses.map(([, pose]) => this.loadImage(ROOT + pose + '.png')));
      if (this.destroyed) return;
      this.idleImage = images[0];
      const idle = this.rawFrame(images[0]);
      const referencePalette = spritePalette(idle.rgba.data);
      this.stills = Object.fromEntries(poses.map(([name, pose], index) => {
        const raw = index === 0 ? idle : this.rawFrame(images[index]);
        // 点击完成和失败表情也使用待机色板，不能只校准捋发动画。
        if (index > 0) {
          applySpritePalette(raw.rgba.data, spriteColorLookup(spritePalette(raw.rgba.data), referencePalette, referencePalette));
          raw.context.putImageData(raw.rgba, 0, 0);
        }
        const frame = this.makeFrame(raw.canvas, null, pose);
        raw.canvas.width = raw.canvas.height = 1;
        return [name, frame];
      }));
      this.loaded = true;
    })().catch((error) => {
      this.loading = null;
      this.preparing = false;
      this.pendingExpression = null;
      throw error;
    });
    return this.loading;
  }

  // 在原生分辨率清除透明区极低透明度的彩色杂点，真实线稿和半透明发丝保持不变。
  rawFrame(image) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.drawImage(image, 0, 0);
    const rgba = context.getImageData(0, 0, SIZE, SIZE);
    for (let offset = 0; offset < rgba.data.length; offset += 4) {
      if (rgba.data[offset + 3] > 24) continue;
      rgba.data[offset] = rgba.data[offset + 1] = rgba.data[offset + 2] = rgba.data[offset + 3] = 0;
    }
    context.putImageData(rgba, 0, 0);
    return { canvas, context, rgba };
  }

  // 原画按高清尺寸缓存；命中图独立缩小以节省内存，不会降低显示图像的分辨率。
  makeFrame(image, placement, pose) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    if (placement) {
      // 逐行取样共用连续坐标，保留原生细节，避免多块贴图之间出现缝隙和叠影。
      for (let y = 0; y < SIZE; y += 1) {
        const row = registeredSpriteRow(placement, (y + 0.5) / SIZE);
        context.drawImage(image, 0, row.sourceY * SIZE - row.sourceHeight / 2,
          SIZE, row.sourceHeight, row.x * SIZE, y, row.scale * SIZE, 1);
      }
    }
    else context.drawImage(image, 0, 0);
    return { canvas, pose, pixels: pose === 'idle' ? context.getImageData(0, 0, SIZE, SIZE).data : null,
      mask: this.frameMask(canvas) };
  }

  // 所有画风共用小尺寸透明度命中图，复用临时画布避免动作中逐帧分配。
  frameMask(canvas) {
    const maskCanvas = this.maskCanvas ??= document.createElement('canvas');
    if (maskCanvas.width !== 256) maskCanvas.width = maskCanvas.height = 256;
    const maskContext = maskCanvas.getContext('2d', { willReadFrequently: true });
    maskContext.clearRect(0, 0, 256, 256);
    maskContext.drawImage(canvas, 0, 0, 256, 256);
    const rgba = maskContext.getImageData(0, 0, 256, 256).data;
    const alpha = new Uint8Array(256 * 256);
    for (let index = 0; index < alpha.length; index += 1) alpha[index] = rgba[index * 4 + 3];
    if (!alpha.some((value) => value > 24) || !alpha.some((value) => value === 0))
      throw new Error('麻吕素材缺少真实透明区域');
    return { width: 256, height: 256, alpha };
  }

  // 原图共用配色和头部尺寸，轻微低头沿统一轨迹播放；分批解码避免展开三十份原始像素。
  async prepareHair() {
    const idle = this.stills.idle;
    const referencePalette = spritePalette(idle.pixels);
    const reference = spriteLandmarks(idle.pixels, SIZE, SIZE);
    const frames = this.hair = new Array(HAIR_FRAMES);
    this.calibration = new Array(HAIR_FRAMES);
    // 首尾本来就是待机原图，直接复用其校准数据，省去两次整图解码和配色处理。
    for (const index of [0, HAIR_FRAMES - 1]) {
      frames[index] = idle;
      this.calibration[index] = { index, sourceWidth: SIZE, sourceHeight: SIZE, headOffsetY: 0,
        placement: spriteRegistration(reference, reference, { headOffsetY: 0 }), landmarks: reference };
    }
    let next = 1;
    // 每个解码任务完成后让出事件循环，加载过程中菜单仍能记录用户的预览请求。
    const worker = async () => {
      while (next < HAIR_FRAMES - 1 && frames === this.hair) {
        const index = next++;
        const image = await this.loadImage(MARO_HAIR_ASSETS[index]);
        if (frames !== this.hair) return;
        const { canvas, context, rgba } = this.rawFrame(image);
        const lookup = spriteColorLookup(spritePalette(rgba.data), referencePalette, referencePalette);
        applySpritePalette(rgba.data, lookup);
        context.putImageData(rgba, 0, 0);
        const landmarks = spriteLandmarks(rgba.data, SIZE, SIZE);
        const headOffsetY = hairNodAt(HAIR_FRAME_TIMES[index]);
        const placement = spriteRegistration(reference, landmarks, { headOffsetY });
        this.calibration[index] = { index, sourceWidth: image.naturalWidth, sourceHeight: image.naturalHeight,
          headOffsetY, placement, landmarks };
        frames[index] = this.makeFrame(canvas, placement, maroGroomingPose(index));
        canvas.width = canvas.height = 1;
        image.src = '';
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    };
    // 失败时等已派发的解码结束，再释放缓存并允许后续重试。
    const results = await Promise.allSettled([worker(), worker(), worker()]);
    const failure = results.find((result) => result.status === 'rejected');
    if (failure) throw failure.reason;
  }

  // 离开原版麻吕时释放 28 张全幅捋发画布，正在解码的旧帧也会按引用失效。
  releaseHair() {
    if (!this.hair) return;
    for (const frame of this.hair.slice(1, -1)) {
      if (frame) frame.canvas.width = frame.canvas.height = 1;
    }
    this.hair = this.hairLoading = this.calibration = null;
  }

  // 隐藏、切换角色、按压或关闭动画时及时取消任务；过期解码结果不会重新唤醒旧角色。
  configure(model, reducedMotion, pressed, pose = { scaleX: 1, scaleY: 1, angle: 0 }) {
    if (this.destroyed || (!this.enabled && model?.asset !== MARO_ASSET)) return;
    this.model = model;
    this.reducedMotion = reducedMotion;
    this.pressed = pressed;
    this.pose = pose;
    this.enabled = model?.asset === MARO_ASSET;
    this.visible = this.enabled && model.visible !== false && !document.hidden && !pressed;
    if (!this.visible) this.pendingExpression = null;
    if (!this.enabled) {
      this.eyes.reset();
      this.cancel();
      this.releaseHair();
      this.state = 'idle';
      this.canvas.hidden = true;
      this.portrait.style.visibility = '';
      this.lastPaint = null;
      this.outfitRequest = this.outfitLayers = null;
      this.outfit = maroOutfit();
      delete this.character.dataset.spriteState;
      delete this.character.dataset.spriteFrame;
      delete this.character.dataset.outfit;
      this.onMask(null);
      return;
    }
    if (!this.artImage) {
      this.configureOutfit();
      // 在等待衣料时换回原版或已缓存的衣服，不会再有异步回调唤醒预览。
      if (this.loaded) this.resumeHair();
    }
    if (!this.loaded && !this.artImage) {
      if (!this.preparing) {
        this.preparing = true;
        void this.prepare().then(() => {
          if (this.destroyed) return;
          this.configure(this.model, this.reducedMotion, this.pressed, this.pose);
          const pending = this.pendingExpression;
          this.pendingExpression = null;
          if (pending) this.showExpression(pending.name, { source: pending.source });
        })
          .catch((error) => console.warn('麻吕动画素材暂不可用：', error.message));
      }
      return;
    }
    if (!this.visible || (this.state === 'hair' && !this.canGroom(this.hairSource))
      || (this.state !== 'idle' && model.appearance?.settings?.expressionsEnabled === false)) {
      this.cancel();
      this.state = 'idle';
    }
    this.paintCurrent();
    if (!this.canGroom()) {
      clearTimeout(this.idleTimer);
      this.idleTimer = 0;
    }
    this.scheduleIdle();
  }

  // 待机只加载三张常用衣料。首次捋发与原画并行补齐中间帧，换装期间继续显示上一套。
  configureOutfit() {
    const outfit = maroOutfit(this.model.appearance?.settings?.maroOutfitId);
    const full = Boolean(this.hair);
    if (this.outfitRequest?.outfit === outfit && this.outfitRequest.full === full) return;
    const request = { outfit, full };
    this.outfitRequest = request;
    if (!outfit.layerDirectory) {
      this.outfit = outfit;
      this.outfitLayers = null;
      return;
    }
    const poses = full ? Object.keys(MARO_OUTFIT_OFFSETS) : Object.values(STILL_POSES);
    const cached = this.outfit === outfit ? this.outfitLayers : null;
    if (cached?.size === poses.length) return;
    request.loading = true;
    void Promise.all(poses.map(async pose => [pose, cached?.get(pose) ?? await loadMaroOutfitLayer(outfit, pose)]))
      .then((layers) => {
        if (this.destroyed || this.outfitRequest !== request) return;
        this.outfit = outfit;
        this.outfitLayers = new Map(layers);
        if (this.loaded) this.paintCurrent();
      })
      .catch((error) => {
        if (this.outfitRequest !== request) return;
        console.warn('麻吕服装素材暂不可用：', error.message);
        // 不能在捋发中途露出另一套衣服。下次交互再试，原有待机和任务表情仍可用。
        this.outfitRequest = null;
        this.pendingExpression = null;
        this.scheduleIdle();
      }).finally(() => {
        request.loading = false;
        if (this.outfitRequest === request) this.resumeHair();
      });
  }

  // 原画与衣料都到齐后才响应最后一次捋发请求，迟到的加载不能覆盖更新的任务表情。
  resumeHair() {
    if (this.hairLoading || this.outfitRequest?.loading || this.pendingExpression?.name !== 'hair') return;
    const { source } = this.pendingExpression;
    this.pendingExpression = null;
    this.showExpression('hair', { source });
  }

  // 应用服饰和普通布局更新都使用同一幅当前帧，完成与失败的停留时间沿用原计时器。
  paintCurrent() {
    if (this.artImage) {
      this.paintArt();
      return;
    }
    this.paint(this.state === 'hair' ? this.hair[this.hairIndex] : this.stills[this.state]);
  }

  // 画风立绘在同一画布绘制，只有捋发改变外轮廓时重新采样命中范围。
  paintArt() {
    const hair = this.state === 'hair';
    const key = hair ? this.hairIndex : this.state;
    if (key !== this.lastPaint) {
      const wasHair = typeof this.lastPaint === 'number';
      this.canvas.hidden = false;
      this.portrait.style.visibility = 'hidden';
      this.character.dataset.spriteState = this.state;
      this.character.dataset.outfit = this.artImage.maroArt.outfit.id;
      if (hair) this.character.dataset.spriteFrame = String(this.hairIndex);
      else delete this.character.dataset.spriteFrame;
      this.lastPaint = key;
      this.blinkPose = null;
      paintMaroPose(this.context, this.artImage, this.state, this.hairIndex);
      if (hair) this.onMask(this.frameMask(this.canvas));
      else if (wasHair) this.onMask(null);
    }
    this.syncEyes();
  }

  // 主进程发送的全屏鼠标坐标同样传给麻吕，包含窗口外和副屏负坐标。
  follow(point) {
    this.point = point;
    this.eyes.follow(point);
  }

  // 只有睁眼待机使用眼区动画，捋发、完成和失败期间由原画控制表情。
  syncEyes() {
    if ((!this.loaded && !this.artImage) || !this.enabled || !this.visible || this.state !== 'idle' || this.destroyed) {
      this.eyes.reset();
      return;
    }
    this.eyes.configure(this.artImage ?? this.idleImage, this.model, this.pose, this.reducedMotion, this.pressed);
    this.eyes.follow(this.point);
  }

  // 工作中只禁止自动动作，手动预览仍响应；隐藏、拖动和减少动态效果继续统一约束。
  canGroom(source = 'idle') {
    return this.visible && !this.destroyed && !this.reducedMotion
      && this.model?.appearance?.settings?.motion !== false
      && this.model?.appearance?.settings?.expressionsEnabled !== false
      && (source === 'preview' || this.model?.appearance?.status !== 'working');
  }

  // 首次出现稍早展示一次，之后采用较长随机间隔；空闲时不维持动画帧循环。
  scheduleIdle() {
    if ((!this.loaded && !this.artImage) || this.state !== 'idle' || !this.canGroom() || this.idleTimer
      || this.hairLoading || this.pendingExpression) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = 0;
      this.firstIdle = false;
      this.showExpression('hair', { source: 'idle' });
    }, this.firstIdle ? 8000 : 35000 + Math.random() * 30000);
  }

  // 主任务完成和失败复用正式表情事件，手动预览也走同一路径并自动返回睁眼待机。
  showExpression(name, { source = 'idle' } = {}) {
    if (!this.enabled) return false;
    if (!this.visible || this.model?.appearance?.settings?.expressionsEnabled === false) return true;
    if (name === 'hair' && !this.canGroom(source)) return true;
    if (!['happy', 'sad', 'hair'].includes(name)) return true;
    if (!this.loaded && !this.artImage) {
      this.pendingExpression = { name, source };
      return true;
    }
    // 自动触发和连续预览共享一次帧准备，期间仍能正常显示待机与其他表情。
    if (!this.artImage && name === 'hair') {
      if (!this.hair) {
        const loading = this.hairLoading = this.prepareHair();
        // 按本轮任务校验，旧解码完成时不能夺走新画风的预览。
        void loading.then(() => {
          if (this.hairLoading !== loading) return;
          this.hairLoading = null;
          this.resumeHair();
          this.scheduleIdle();
        }).catch(error => {
          if (this.hairLoading !== loading) return;
          this.releaseHair();
          this.pendingExpression = null;
          this.scheduleIdle();
          console.warn('麻吕捋发素材暂不可用：', error.message);
        });
      }
      this.configureOutfit();
    }
    if (name === 'hair' && (this.hairLoading || this.outfitRequest?.loading)) {
      clearTimeout(this.idleTimer);
      this.idleTimer = 0;
      this.pendingExpression = { name, source };
      return true;
    }
    this.pendingExpression = null;
    this.cancel();
    this.state = name;
    if (name === 'hair') {
      this.hairSource = source === 'preview' ? 'preview' : 'idle';
      this.started = performance.now();
      this.hairIndex = 0;
      this.paintCurrent();
      this.frame = requestAnimationFrame((time) => this.animate(time));
    } else {
      this.paintCurrent();
      this.expressionTimer = setTimeout(() => this.restore(), name === 'sad' ? 6000 : 2400);
    }
    return true;
  }

  // 各种画风都按真实时间播放三十帧，一次动作结束即停止请求动画帧。
  animate(time) {
    this.frame = 0;
    const elapsed = time - this.started;
    if (!this.canGroom(this.hairSource) || elapsed >= HAIR_DURATION) {
      this.restore();
      return;
    }
    // 显示器刷新快于原画切帧时，保留当前帧，不重复写入状态和重置眼区。
    const index = hairFrameAt(elapsed);
    if (index !== this.hairIndex) {
      this.hairIndex = index;
      this.paintCurrent();
    }
    this.frame = requestAnimationFrame((next) => this.animate(next));
  }

  // 素材与透明命中图在同一次绘制中切换，抬起的手臂能点击，留下的空白可以穿透。
  paint(frame) {
    if (!frame || this.destroyed) return;
    this.canvas.hidden = false;
    this.portrait.style.visibility = 'hidden';
    this.character.dataset.spriteState = this.state;
    this.character.dataset.outfit = this.outfit.id;
    if (this.state === 'hair') this.character.dataset.spriteFrame = String(this.hairIndex);
    else delete this.character.dataset.spriteFrame;
    this.syncEyes();
    const frameChanged = this.lastPaint !== frame;
    if (!frameChanged && this.lastPaintOutfit === this.outfit) return;
    this.lastPaint = frame;
    this.lastPaintOutfit = this.outfit;
    // 同一姿势中换衣只重绘衣料矩形，头部画布与命中蒙版沿用当前帧。
    const [x, y, width, height] = frameChanged ? FULL_FRAME : MARO_OUTFIT_OFFSETS[frame.pose];
    this.context.clearRect(x, y, width, height);
    this.context.imageSmoothingQuality = 'high';
    this.context.drawImage(frame.canvas, x, y, width, height, x, y, width, height);
    paintMaroOutfitLayer(this.context, this.outfitLayers?.get(frame.pose));
    if (frameChanged) this.onMask(frame.mask);
  }

  // 完成或中断后恢复同一张待机原画，不将最后一张动作帧误留在桌面。
  restore() {
    this.cancel();
    this.state = 'idle';
    if (this.enabled && (this.loaded || this.artImage) && !this.destroyed) this.paintCurrent();
    this.scheduleIdle();
  }

  // 集中清理定时器，切换图片或隐藏时不会延迟出现旧角色的手臂。
  cancel() {
    clearTimeout(this.idleTimer);
    clearTimeout(this.expressionTimer);
    cancelAnimationFrame(this.frame);
    this.idleTimer = this.expressionTimer = this.frame = 0;
  }

  // 页面退出后取消所有工作，异步资源返回也不再访问已销毁的窗口。
  destroy() {
    this.destroyed = true;
    this.eyes.reset();
    for (const patch of this.eyes.patches) patch.canvas.remove();
    this.pendingExpression = null;
    this.outfitRequest = this.outfitLayers = null;
    this.cancel();
    this.artImage = null;
    this.releaseHair();
    for (const frame of Object.values(this.stills || {})) {
      if (frame) frame.canvas.width = frame.canvas.height = 1;
    }
    this.stills = null;
  }
}
