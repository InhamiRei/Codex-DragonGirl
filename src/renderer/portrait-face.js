import { createPortraitEyes } from './portrait-eyes.js';
import { loadPortraitFrames, portraitSignature } from './portrait-frames.js';
import { PortraitMotion, REST_POSE } from './portrait-motion.js';
import { paintSignaturePose } from './portrait-signature.js';

// 表情定格与身体节奏各自计时，动作结束后恢复视线和眨眼。
const ACTIONS = { happy: 2200, sad: 3200 };
const SCAN_LOWER = 260;
const SCAN_RAISE = 2150;
const SCAN_END = 2600;

export class PortraitFace {
  // 每次选中角色才使用它的脸部标定，画布和表情都延迟到需要时加载。
  constructor(character, onPose, artwork, { onAction, gear, portrait } = {}) {
    this.character = character;
    this.artwork = artwork;
    this.onPose = onPose;
    this.onAction = onAction;
    this.gear = gear;
    this.portrait = portrait;
    this.frameKey = artwork.id + 'Frame';
    this.expressionKey = artwork.id + 'Expression';
    this.motion = new PortraitMotion(onPose, artwork);
    // 同一张表记录已请求的帧，解码中为 null，就绪后替换为实际图层。
    this.frames = new Map();
    this.timer = 0;
    this.paintTimed = this.paintTimed.bind(this);
    this.visor = artwork.visor?.variants?.[gear?.id] ?? artwork.visor;
    if (this.visor) this.visorPath = new Path2D(this.visor.clip);
  }

  // 原画、眼部和命中图一起使用这个姿态。
  get pose() {
    return this.timedPose ?? this.motion.pose;
  }

  // 换角色、隐藏、拖动和关闭动态表情时取消动作和排队中的请求。
  configure(image, model, pose, reducedMotion, pressed) {
    const settings = model.appearance?.settings || {};
    const wasPressed = this.view?.pressed;
    this.view = { image, model, pose, reducedMotion, pressed };
    const visible = model.visible !== false && !document.hidden;
    const expressions = settings.expressionsEnabled !== false;
    const pet = Boolean(this.artwork.pet) && expressions;
    this.allowed = visible && !pressed && expressions;
    this.ready = visible && (!pressed || pet) && image.src === this.artwork.asset
      && image.naturalWidth === this.artwork.width && image.naturalHeight === this.artwork.height;
    if (!this.allowed) {
      this.pending = null;
      this.stop();
    }
    this.configureMotion();
    if ((!this.ready || !pet) && this.currentFrame === 'pet') this.showFrame(null);
    if (!this.ready) {
      if (this.eyes?.enabled) this.eyes.reset();
      return;
    }
    // 眨眼、任务和抚摸按当前角色与偏好预热。
    this.prepareFrames(!reducedMotion && settings.blinkEnabled !== false, this.allowed, pet);
    if (pet && pressed !== wasPressed) this.setPet(pressed);
    this.updateLoopingSignature();
    if (!this.action) this.syncEyes();
  }

  configureMotion() {
    const { model, pose, pressed, reducedMotion } = this.view;
    this.motion.configure(model, pose, this.ready && !pressed && !reducedMotion && !model.preview
      && !this.duration && model.appearance?.settings?.motion !== false);
  }

  // 只加载已开启且尚未请求的贴图，同一批共用一次脸部遮罩。
  prepareFrames(blink, actions, pet) {
    const names = [];
    const scan = actions && this.artwork.scan;
    if ((blink || scan) && !this.frames.has('half')) names.push('half', 'closed');
    if (actions && !this.frames.has('happy')) names.push('happy', 'sad');
    if (scan && !this.frames.has('scan')) {
      names.push('scan');
      if (this.gear?.scan) names.push('scanBase');
    }
    if (pet && !this.frames.has('pet')) names.push('pet');
    const signatureNames = actions ? Object.keys({ ...this.artwork.signature?.frames, ...this.gear?.signature?.frames }) : [];
    for (const name of signatureNames) if (!this.frames.has(name)) names.push(name);
    this.requestFrames(names);
    const queued = actions && portraitSignature(this.artwork, this.gear, this.pending?.name);
    if (queued?.motionOnly) this.requestFrames(Object.keys(queued.frames));
  }

  requestFrames(names) {
    names = names.filter((name) => !this.frames.has(name));
    if (!names.length) return;
    for (const name of names) this.frames.set(name, null);
    loadPortraitFrames(this.artwork, names, this.gear).then((frames) => {
      if (this.destroyed) return;
      for (const [name, layer] of frames) this.frames.set(name, layer);
      if (names.includes('pet') && this.view.pressed) this.setPet(true);
      if (this.hasFrame(this.pending?.name)) {
        const { name, startedAt } = this.pending;
        this.pending = null;
        this.play(name, startedAt);
      } else if (!this.action) this.syncEyes();
    }).catch((error) => {
      for (const name of names) this.frames.delete(name);
      const name = this.pending?.name;
      const signature = portraitSignature(this.artwork, this.gear, name);
      if (names.includes(name) || Object.keys(signature?.frames ?? {}).some((key) => names.includes(key))) this.pending = null;
      console.warn('角色表情素材暂不可用：', error.message);
    });
  }

  hasFrame(name) {
    if (!name) return false;
    const signature = portraitSignature(this.artwork, this.gear, name);
    return signature
      ? Object.keys(signature.frames).every((key) => this.frames.get(key))
      : Boolean(this.frames.get(name));
  }

  // 待机使用全屏光标方向，播放表情时记下最新位置供恢复后继续跟随。
  follow(point) {
    this.point = point;
    this.eyes?.follow(point);
    this.motion.follow(point);
  }

  // 眨眼和视线各用已有的偏好开关，在表情帧加载完成前先提供正常的视线。
  syncEyes() {
    if (!this.ready) return;
    if (!this.eyes) {
      this.eyes = createPortraitEyes(this.character, this.artwork, (amount) => this.paintBlink(amount));
      this.eyes.follow(this.point);
    }
    const { image, model, pose, reducedMotion, pressed } = this.view;
    const appearance = this.frames.get('closed') ? model.appearance : {
      ...model.appearance,
      settings: { ...model.appearance?.settings, blinkEnabled: false },
    };
    this.eyes.configure(image, { ...model, appearance }, pose, reducedMotion, pressed);
  }

  // 切换眼皮并告诉视线控制器是否遮住瞳孔。康娜的半闭眼仍露出当前朝向的虹膜。
  paintBlink(amount) {
    if (this.action) return true;
    if (this.currentFrame === 'pet') return true;
    const frame = amount >= 0.82 ? 'closed' : amount >= 0.15 ? 'half' : null;
    this.showFrame(frame);
    return this.artwork.blinkOverGaze ? frame === 'closed' : amount > 0;
  }

  // 一次只显示一张表情帧，按同一坐标跟随角色缩放或镜像。
  showFrame(name) {
    if (this.currentFrame === name) return;
    this.petFade?.cancel();
    this.petFade = null;
    const layer = this.frames.get(name);
    const full = (name === 'scan' && Boolean(this.gear?.scan))
      || Boolean(portraitSignature(this.artwork, this.gear, name));
    if (!layer && !full) {
      if (this.canvas) this.canvas.hidden = true;
      delete this.character.dataset[this.frameKey];
      this.currentFrame = null;
      return;
    }
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.className = 'portrait-face ' + this.artwork.id + '-face';
      this.canvas.setAttribute('aria-hidden', 'true');
      this.ctx = this.canvas.getContext('2d');
      this.character.append(this.canvas);
    }
    const artwork = this.artwork;
    const { x, y, width, height } = full
      ? { x: 0, y: 0, width: artwork.width, height: artwork.height } : artwork.face;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.canvas.style.left = x / artwork.width * 100 + '%';
      this.canvas.style.top = y / artwork.height * 100 + '%';
      this.canvas.style.width = width / artwork.width * 100 + '%';
      this.canvas.style.height = height / artwork.height * 100 + '%';
    }
    this.canvas.toggleAttribute('data-full-portrait', full);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (layer && name !== 'scan') this.ctx.drawImage(layer, 0, 0);
    this.canvas.hidden = false;
    this.character.dataset[this.frameKey] = name;
    this.currentFrame = name;
  }

  // 抚摸时眯眼盖住视线层，淡出后继续跟随光标。轻戳也会完整显色。
  setPet(pressed) {
    if (!this.ready || !this.frames.get('pet')
      || this.view.model.appearance?.settings?.expressionsEnabled === false) return;
    const shown = this.currentFrame === 'pet';
    if (!pressed && !shown) return;
    const opacity = shown ? Number(getComputedStyle(this.canvas).opacity) : 0;
    if (!shown) this.showFrame('pet');
    this.eyes?.paint();
    this.petFade?.cancel();
    this.petFade = null;
    if (this.view.reducedMotion) {
      if (!pressed) this.showFrame(null);
      return;
    }
    const frames = pressed ? [{ opacity }, { opacity: 1 }]
      : [{ opacity }, { opacity: 1, offset: 0.28 }, { opacity: 0 }];
    const fade = this.petFade = this.canvas.animate(frames,
      { duration: pressed ? 105 : 280, easing: 'ease-out', fill: 'forwards' });
    if (!pressed) fade.onfinish = () => {
      if (this.petFade !== fade) return;
      this.showFrame(null);
      this.eyes?.paint();
      this.updateLoopingSignature();
    };
  }

  setPreviewLoop(name) {
    this.view.model.loopingSignature = name;
    this.updateLoopingSignature();
  }

  // 勾选状态跨越临时表情，当前动作结束后用原来的动作时钟恢复转身。
  updateLoopingSignature() {
    const spin = this.artwork.spin;
    if (!spin || !this.allowed || !this.ready) return;
    const { model, reducedMotion } = this.view;
    const animate = !reducedMotion && model.appearance?.settings?.motion !== false;
    if (animate && model.loopingSignature === spin.id) {
      if (!this.action && !this.pending && this.currentFrame !== 'pet') this.play(spin.id);
      return;
    }
    if (this.pending?.name === spin.id) this.pending = null;
    if (this.action !== spin.id) return;
    if (!animate) {
      this.stop();
    } else if (this.duration === Infinity) {
      this.timedReleaseAt = Math.max(0, performance.now() - this.timedStarted);
      this.duration = (Math.floor(this.timedReleaseAt / spin.duration) + 1) * spin.duration;
    }
  }

  // 手动预览、轻点和主任务通知共用入口，最新一次触发替换当前动作。
  play(name, startedAt) {
    const scan = name === 'scan' && Boolean(this.artwork.scan);
    const signature = portraitSignature(this.artwork, this.gear, name);
    const duration = scan ? SCAN_END : (signature?.duration ?? 0);
    if (!this.allowed || (!duration && !Object.hasOwn(ACTIONS, name))) return;
    if (signature?.motionOnly && (this.view.reducedMotion || this.view.model.appearance?.settings?.motion === false)) return;
    if (signature?.loop && this.view.model.loopingSignature !== name) return;
    if (duration && this.action === name) return;
    if (!this.ready || !this.hasFrame(name)) {
      this.pending = { name, startedAt };
      if (this.ready && signature?.motionOnly) this.requestFrames(Object.keys(signature.frames));
      return;
    }
    this.pending = null;
    this.eyes?.reset();
    clearTimeout(this.timer);
    if (this.duration) this.stop();
    this.action = name;
    this.character.dataset[this.expressionKey] = name;
    this.showFrame(name);
    if (duration) {
      this.duration = signature?.loop ? Infinity : duration;
      this.staged = Number.isFinite(startedAt);
      this.motion.setAction(null);
      this.configureMotion();
      const now = performance.now();
      this.timedStarted = Number.isFinite(startedAt) ? now + startedAt - Date.now() : now;
      this.paintTimed(now);
      return;
    }
    this.configureMotion();
    this.motion.setAction(name);
    this.onAction?.();
    this.timer = setTimeout(() => this.finishAction(), ACTIONS[name]);
  }

  // 扫描和招牌动作由同一时钟推进，结束时把姿态与视线还给待机。
  paintTimed(time) {
    const elapsed = Math.max(0, time - this.timedStarted);
    if (elapsed >= this.duration) {
      this.finishAction();
      return;
    }
    const still = this.view.reducedMotion || this.view.model.appearance?.settings?.motion === false;
    if (this.action === 'scan') this.paintScan(elapsed, still);
    else this.timedPose = paintSignaturePose(this.ctx, this.frames, this.portrait ?? this.view.image,
      portraitSignature(this.artwork, this.gear, this.action), elapsed, still, {
        staged: this.staged, end: this.duration, releaseAt: this.timedReleaseAt,
      });
    this.onPose(elapsed);
    this.timedFrame = requestAnimationFrame(this.paintTimed);
  }

  cancel(name) {
    if (this.pending?.name === name) this.pending = null;
    if (this.action === name) this.finishAction();
    else this.updateLoopingSignature();
  }

  finishAction() {
    this.stop();
    this.configureMotion();
    this.updateLoopingSignature();
    if (!this.action) this.syncEyes();
  }

  // 刘海底片、护目镜位移、镜片扫光和点头共用这一帧的进度。
  paintScan(elapsed, still) {
    const lower = Math.min(1, elapsed / SCAN_LOWER);
    const raise = Math.max(0, (elapsed - SCAN_RAISE) / (SCAN_END - SCAN_RAISE));
    const distance = still ? 1 : (1 - (1 - lower) ** 3) * (1 - raise * raise * (3 - 2 * raise));
    this.timedPose = still ? REST_POSE : {
      ...REST_POSE,
      angle: -2.7 * distance,
      scaleY: 1 - 0.022 * distance - 0.014 * Math.sin(Math.PI * lower),
    };
    const { face } = this.artwork;
    const { goggles, shiftX, shiftY } = this.visor;
    const ctx = this.ctx;
    const layer = this.frames.get('scan');
    const base = this.frames.get('scanBase');
    const originX = base ? 0 : face.x, originY = base ? 0 : face.y;
    const x = goggles.x - originX, y = goggles.y - originY;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.save();
    // 换装镜片可以伸过发际，移动时以完整刘海作底，避免额头残留镜尖。
    if (base) ctx.drawImage(base, 0, 0);
    else {
      ctx.globalAlpha = still ? 1 : Math.min(1, elapsed / 44, (SCAN_END - elapsed) / 88);
      ctx.drawImage(layer, 0, 0, face.width, y, 0, 0, face.width, y);
    }
    // 戴镜瞬间合眼，让原画的长睫毛收进镜框后方。
    const closed = this.frames.get('closed');
    if (closed && !this.gear?.transparentLens && distance > 0.65) {
      ctx.globalAlpha = Math.min(1, (distance - 0.65) / 0.35);
      ctx.drawImage(closed, face.x - originX, face.y - originY);
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(layer, x, y, goggles.width, goggles.height,
      x - shiftX * (1 - distance), y - shiftY * (1 - distance), goggles.width, goggles.height);
    if (!still && elapsed >= SCAN_LOWER && elapsed < SCAN_RAISE) {
      ctx.translate(-originX, -originY);
      this.paintVisorLight(ctx, goggles, (elapsed - SCAN_LOWER) / (SCAN_RAISE - SCAN_LOWER));
    }
    ctx.restore();
  }

  paintVisorLight(ctx, goggles, progress) {
    ctx.clip(this.visorPath);
    ctx.globalCompositeOperation = 'screen';
    const opacity = Math.min(1, progress * 15, (1 - progress) * 15);
    ctx.fillStyle = 'rgba(172, 199, 250, ' + (opacity * 0.10) + ')';
    for (let y = goggles.y + 13; y < goggles.y + goggles.height; y += 15)
      ctx.fillRect(goggles.x, y, goggles.width, 1.4);
    const band = 70;
    const slant = 0.62;
    const start = goggles.x - band;
    const travel = goggles.width + slant * goggles.height + band;
    ctx.transform(1, 0, -slant, 1, start + travel * ((progress * 2) % 1), goggles.y);
    const light = ctx.createLinearGradient(0, 0, band, 0);
    light.addColorStop(0, 'rgba(183, 160, 247, 0)');
    light.addColorStop(0.43, 'rgba(185, 179, 244, 0.22)');
    light.addColorStop(0.60, 'rgba(198, 237, 255, 0.61)');
    light.addColorStop(0.72, 'rgba(155, 220, 250, 0.22)');
    light.addColorStop(1, 'rgba(155, 220, 250, 0)');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, band, goggles.height);
  }

  // 完成、隐藏或换角色时清掉定格和动作时钟，露出原画。
  stop() {
    if (!this.action) return;
    const timed = Boolean(this.duration);
    clearTimeout(this.timer);
    this.timer = 0;
    this.action = null;
    this.motion.setAction(null);
    this.showFrame(null);
    delete this.character.dataset[this.expressionKey];
    if (timed) {
      cancelAnimationFrame(this.timedFrame);
      this.duration = 0;
      this.timedReleaseAt = null;
      this.staged = false;
      this.timedFrame = 0;
      this.timedPose = null;
      this.onPose();
    }
  }

  // 页面关闭时清理动作、眨眼、视线和缓存。
  destroy() {
    this.destroyed = true;
    this.stop();
    this.motion.reset();
    this.pending = null;
    this.eyes?.reset();
    this.showFrame(null);
    for (const patch of this.eyes?.patches || []) patch.canvas.remove();
    this.canvas?.remove();
    this.frames.clear();
  }
}
