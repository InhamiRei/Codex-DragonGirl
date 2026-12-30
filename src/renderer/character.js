import { requestMotionFrame, cancelMotionFrame } from './motion-frame.js';
import { t, useLanguage } from '../shared/i18n.js';
import { translateDocument } from './i18n-dom.js';
import { SoundEngine } from './audio.js';
import { PressSpring } from '../shared/spring.js';
import { imagePoint, opaqueAt, roundedRectContains } from '../shared/hit-test.js';
import { waitBadgeBounds } from '../shared/wait-layout.js';
import { EyeTracker } from './eyes.js';
import { IdleActionCycle } from './idle-action-cycle.js';
import { DragonMotion } from './dragon-motion.js';
import { DragonWork } from './dragon-work.js';
import { automaticWorkAction, isWorkAction } from '../shared/work-actions.js';
import { DragonFaces } from './dragon-expressions.js';
import { FlipMotion } from '../shared/facing.js';
import { CharacterSprites } from './character-sprites.js';
import { PortraitFace } from './portrait-face.js';
import { PORTRAIT_ARTWORK } from './portrait-artwork.js';
import { REST_POSE } from './portrait-motion.js';
import { KANNA_ASSET, MARO_ASSET, characterByAsset, isCharacterMenuPoint, isDragonAsset } from '../shared/characters.js';
import { EYE_ARTWORK } from '../shared/gaze.js';
import { HAPPY_DURATION, isDragonFace } from '../shared/expression.js';
import { DRAGON_PRAYER_EYES, dragonEyeTone, dragonHairstyle, dragonOutfit } from '../shared/dragon-gear.js';
import { kannaOutfit } from '../shared/kanna-outfits.js';
import { loadDragonPortrait, tintedDragonPortrait, tintDragonEyes } from './dragon-portrait.js';
import { artStyleFor } from '../shared/art-styles.js';
import { maroOutfit } from '../shared/maro-outfits.js';
import { loadCompanionPortrait } from './companion-art.js';
import { loadMaroArt } from './maro-art.js';
import { createPrayerPortrait } from './white-blink.js';
import { packPortrait, PackMotion } from './pack-portrait.js';

// 将短过渡计入原来的祈祷时长，中间停留在定稿姿势。
const PRAYER_DURATION = 2400;
const PRAYER_ENTER = 360;
const PRAYER_EXIT = 320;
// 眼部图集两列分别是闭眼与半闭眼，两行分别适配长鬓前发与齐刘海。
const PRAYER_EYE_AREA = [319, 602, 718, 273];
const bridge = window.dragonGirl;
const stage = document.getElementById('stage');
const character = document.getElementById('character');
const waitBadge = document.getElementById('wait-badge');
const waitCount = waitBadge.querySelector('span');
let badgeRect;
let badgeOverhang;
const portraitSlot = document.getElementById('portrait-slot');
const prayerPortrait = document.getElementById('prayer-portrait');
const prayerHalf = document.getElementById('prayer-half');
const prayerHands = document.getElementById('prayer-hands');
const dragonMotion = new DragonMotion(document.getElementById('dragon-motion'), paintCharacter);
const work = new DragonWork(document.getElementById('dragon-work'), document.getElementById('dragon-typing'), paintCharacter);
let workOverride;
const faceCanvas = document.getElementById('dragon-expression');
const originalFaces = new DragonFaces(faceCanvas);
let dragonFaces = originalFaces;
const eyes = new EyeTracker(character, paintBodyPose, { onFace: paintDragonFace, onNaturalBlinkEnd: onIdleBlink });
const idleCycle = new IdleActionCycle();
const spring = new PressSpring();
const flip = new FlipMotion();
const sound = new SoundEngine();
window.__soundEngine = sound;
let layout;
let assetLoading;
// 用序号识别仍在解码的预览，后续表情或手势可以作废它。
let expressionRequest = 0;
let preparingFace = null;
let idleAction = null;
const IDLE_PAUSE_MS = 900;
let idlePauseTimer = 0;
let decodedPortrait;
let portraitArtwork;
let paintedAsset;
let paintedKey;
let mask;
let baseMask;
let menuPress = null;
let activePointer = null;
let animation = 0;
let previousTime = 0;
let pose = spring.pose();
let bodyPose = { translateX: 0, translateY: 0, angle: 0 };
let renderedPose = pose;
let lastCursor = null;
let lastInteractive = null;
let prayerReady = false;
let prayerEyes;
let prayerRow;
let activeDragonStyle;
let originalActions;
let prayerTone;
let fittedPrayer;
let prayerProgress = null;
let prayerFrame = 0;
let prayerTimer = 0;
// 每次换表情或动作帧都同步命中，切回普通图片时恢复原始透明图。
const sprites = new CharacterSprites(character, portraitSlot, (next) => {
  mask = next || baseMask;
  updateInteractive();
});
// 局部表情沿用底图的透明命中区域，同时只保留当前角色的控制器。
let portraitFace;
const packMotion = new PackMotion();

// 从原图读取一次透明度，不按白色抠图，因此白发、衣服和眼睛高光都能正常响应。
function buildAlphaMask(image) {
  // 在独立画布取样，避免读取显示画布切换其渲染路径，影响半透明描边。
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth ?? image.width;
  canvas.height = image.naturalHeight ?? image.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
  const alpha = new Uint8Array(canvas.width * canvas.height);
  for (let index = 0; index < alpha.length; index += 1) alpha[index] = rgba[index * 4 + 3];
  if (!alpha.some((value) => value > 24) || !alpha.some((value) => value === 0))
    throw new Error(t('character.image-must-contain-visible-pixels-and-a'));
  return { width: canvas.width, height: canvas.height, alpha };
}

// 先还原角色整体姿态，再读取局部动画或原画的透明度，发梢和耳尖的点击范围跟随轮廓。
function isCharacterHit(point) {
  if (!layout || !point) return false;
  const imageLocation = imagePoint(point, layout.rect, renderedPose);
  return dragonMotion.hit(imageLocation) ?? opaqueAt(mask, imageLocation);
}

// 使用当前穿搭的透明度避让头饰。数字只在超过两位后压缩，辅助说明始终保留真实计数。
function updateWaitBadge() {
  const mail = layout?.mail;
  waitBadge.hidden = !mail?.count;
  if (waitBadge.hidden) {
    badgeRect = null;
    badgeOverhang = undefined;
    return;
  }
  const role = characterByAsset(layout.asset)?.id ?? 'custom';
  badgeRect = waitBadgeBounds(layout.rect, mail.visible, role, layout.flipped, baseMask);
  // 完成头饰避让后只回传信封伸出立绘的宽度，角色平移或开关列表时无需重复发送。
  const overhang = Math.max(0, layout.rect.x - badgeRect.x,
    badgeRect.x + badgeRect.width - layout.rect.x - layout.rect.width);
  if (overhang !== badgeOverhang) {
    badgeOverhang = overhang;
    bridge.measureWaitBadge(overhang);
  }
  waitBadge.style.left = badgeRect.x + 'px';
  waitBadge.style.top = badgeRect.y + 'px';
  waitBadge.style.width = badgeRect.width + 'px';
  waitBadge.dataset.role = role;
  waitBadge.toggleAttribute('data-wide', mail.count >= 10);
  waitCount.textContent = mail.count > 99 ? '99+' : String(mail.count);
  waitBadge.setAttribute('aria-expanded', String(mail.open));
  waitBadge.setAttribute('aria-label', t('wait.count', { count: mail.count }));
}

// 只更新命中而不重新计算视线目标，身体每帧移动不会形成鼠标追逐的反馈循环。
function updateInteractive() {
  const overBadge = badgeRect && lastCursor && roundedRectContains(lastCursor, badgeRect, 10);
  const enabled = layout?.visible !== false && (activePointer !== null || !!overBadge || isCharacterHit(lastCursor));
  if (enabled === lastInteractive) return;
  lastInteractive = enabled;
  bridge.interactive(enabled);
}

// 只有真实鼠标消息改变目标，原生输入状态仍只在命中变化时切换。
function routeCursor(point) {
  lastCursor = point;
  // 鼠标坐标先还原缩放和镜像，再交给可选的瞳孔图层。
  if (portraitArtwork?.look && layout)
    portraitArtwork.look(point && layout.appearance.settings.eyeTracking !== false
      ? imagePoint(point, layout.rect, renderedPose) : { x: 0.5, y: 0.5 });
  if (point) {
    eyes.follow(point);
    sprites.follow(point);
    portraitFace?.follow(point);
  }
  updateInteractive();
}

// 原版动作独立解码。即使切换途中原版素材才到达，也不能覆盖当前画风的双手。
async function loadOriginalActions() {
  const eyelids = new Image();
  eyelids.src = new URL('../../' + DRAGON_PRAYER_EYES, import.meta.url).href;
  const hands = new Image();
  hands.src = new URL('../../assets/characters/codex-dragon-girl-prayer-hands.png', import.meta.url).href;
  const decoded = await Promise.allSettled([eyelids.decode(), hands.decode(), eyes.prepareSad()]);
  const ready = decoded.every(({ status }) => status === 'fulfilled')
    && eyelids.naturalWidth === PRAYER_EYE_AREA[2] * 2 && eyelids.naturalHeight === PRAYER_EYE_AREA[3] * 2
    && hands.naturalWidth === EYE_ARTWORK.width && hands.naturalHeight === EYE_ARTWORK.height;
  if (!ready) console.warn('无法加载祈祷表情素材');
  return { eyelids, hands, ready };
}

// 只在已解码的内置龙娘可见时播放，按压、换图或关闭动态表情都会结束预览。
function canPray() {
  return prayerReady && isDragonAsset(layout?.asset) && paintedAsset === layout.asset
    && layout.visible !== false && !document.hidden && activePointer === null
    && layout.appearance?.settings?.expressionsEnabled !== false;
}

// 集中取消待机计时和过渡帧，连选时直接接上当前动作进度。
function clearPrayerTiming() {
  clearTimeout(prayerTimer);
  cancelMotionFrame(prayerFrame);
  prayerTimer = prayerFrame = 0;
}

// 清除图层和动作，恢复原画、视线和后续表情的控制权。
function stopPrayer() {
  if (prayerProgress === null) return;
  clearPrayerTiming();
  prayerProgress = null;
  fittedPrayer = undefined;
  prayerPortrait.hidden = true;
  prayerHalf.hidden = true;
  prayerHands.hidden = true;
  delete character.dataset.expression;
}

// 带独立眼睑的画风先合成立绘，再按屏幕实际像素缩小。合掌停留时只更新手部与光效。
function paintPrayer(progress) {
  prayerProgress = progress;
  const closed = progress >= 0.42;
  // 光随抬手出现，放手时一起淡出，合掌期间由样式驱动光束。
  character.style.setProperty('--prayer-energy-opacity', String(progress));
  if (portraitArtwork?.whiteBlink) {
    const closure = Math.min(1, progress / .42);
    const width = Math.max(1, Math.round(layout.rect.width * window.devicePixelRatio));
    const height = Math.max(1, Math.round(layout.rect.height * window.devicePixelRatio));
    if (closure > 0) {
      if (fittedPrayer?.image !== portraitArtwork || prayerPortrait.width !== width || prayerPortrait.height !== height) {
        prayerPortrait.width = width;
        prayerPortrait.height = height;
        prayerPortrait.dataset.composite = '';
        fittedPrayer = { image: portraitArtwork, paint: createPrayerPortrait(portraitArtwork, prayerPortrait, EYE_ARTWORK.eyes) };
        prayerRow = undefined;
      }
      if (closure !== fittedPrayer.fraction) fittedPrayer.paint(closure);
      fittedPrayer.fraction = closure;
    }
    prayerHalf.hidden = true;
    prayerPortrait.hidden = closure === 0;
  } else {
    prayerHalf.toggleAttribute('hidden', progress < 0.12 || closed);
    prayerPortrait.toggleAttribute('hidden', !closed);
  }
  const lift = Math.max(0, (progress - 0.12) / 0.88);
  prayerHands.style.setProperty('--prayer-hands-offset', `${19 * (1 - lift)}%`);
}

// 只在抬手和放手时请求动画帧，合掌停留期间只保留一次计时。
function transitionPrayer(target) {
  clearPrayerTiming();
  const from = prayerProgress;
  const started = performance.now();
  const duration = (target === 1 ? PRAYER_ENTER : PRAYER_EXIT) * Math.abs(target - from);
  // 按经过时间插值，途中关闭动画反馈时直接落到目标姿势。
  function step(time) {
    if (!canPray()) {
      stopPrayer();
      configureEyes();
      return;
    }
    const animated = layout.appearance?.settings?.motion !== false;
    const amount = animated && duration > 0 ? Math.max(0, (time - started) / duration) : 1;
    if (amount < 1) {
      const eased = amount * amount * (3 - 2 * amount);
      paintPrayer(from + (target - from) * eased);
      prayerFrame = requestMotionFrame(step);
    } else if (target === 1) {
      paintPrayer(1);
      prayerFrame = 0;
      // 表情预览按原时长结束；祈祷式编程由气泡打完或收起时解除合掌。
      if (!layout.praying) {
        const hold = animated ? PRAYER_DURATION - PRAYER_ENTER - PRAYER_EXIT : PRAYER_DURATION;
        prayerTimer = setTimeout(() => transitionPrayer(0), hold);
      }
    } else {
      stopPrayer();
      configureEyes();
    }
  }
  step(started);
}

// 接管祈祷眼区，连续触发时从当前姿势进入，结束后恢复自然眨眼。
function showPrayer() {
  if (!canPray()) return;
  if (prayerProgress === null) {
    // 合掌时冻结待机局部动作，由独立的手部和眼睑接管。
    prayerProgress = 0;
    stopWork();
    dragonMotion.reset();
    eyes.reset();
    prayerHands.hidden = false;
    character.dataset.expression = 'prayer';
  }
  transitionPrayer(1);
}

// 预览和庆祝只临时接管手势，结束时读取最新任务，不恢复已经过期的阶段。
function workAction() {
  return workOverride?.name ?? automaticWorkAction(layout);
}

function clearWorkOverride() {
  clearTimeout(workOverride?.timer);
  workOverride = undefined;
}

function stopWork() {
  clearWorkOverride();
  delete character.dataset.workAction;
  work.reset();
}

function syncWork() {
  if (!canPreviewDragonFace() || layout.appearance?.settings?.motion === false
    || prayerProgress !== null || dragonFaces.name === 'omurice' && !dragonFaces.canvas.hidden) {
    stopWork();
    return;
  }
  if (workOverride?.source === 'task' && (automaticWorkAction(layout) || layout.appearance.settings.typingEnabled === false)) {
    clearWorkOverride();
    if (eyes.expressionName === 'happy') {
      eyes.cancelExpression();
      eyes.paint();
    }
  }
  const action = workAction();
  if (!action) delete character.dataset.workAction;
  else if (character.dataset.workAction !== action) character.dataset.workAction = action;
  work.setAction(action, layout, decodedPortrait);
}

// 拖动、祈祷和换图时收起局部动作，呼吸与发梢由动画反馈开关控制。
function configureDragonMotion(nativeResolution = !dragonFaces.canvas.hidden) {
  const dragging = activePointer !== null && stage.dataset.gesture === 'dragging';
  const blocked = paintedAsset !== layout.asset || prayerProgress !== null || dragging;
  dragonMotion.configure(portraitArtwork, layout, blocked, activePointer !== null, nativeResolution);
}

// 眼神和收耳在同一帧合成，结束或切换表情时交回待机姿态。
function paintDragonFace(name, amount, elapsed, frame) {
  if (!name || amount <= 0) {
    if (dragonFaces.canvas.hidden) return;
    dragonMotion.setHeartTuck(0);
    dragonFaces.reset();
    syncWork();
    configureDragonMotion();
    return;
  }
  if (dragonFaces.canvas.hidden) {
    if (name === 'omurice') stopWork();
    configureDragonMotion(true);
  }
  dragonMotion.setHeartTuck(frame.tuck ?? 0);
  dragonFaces.paint(portraitArtwork, dragonMotion, name, amount, elapsed, layout.rect);
}

// 康娜用等效的中心升降响应点头和按压，原画比例与笔宽固定。镜像仍共用原来的翻转进度。
function gesturePose(swayScale = 1) {
  const scaleY = pose.scaleY * swayScale;
  if (portraitFace?.artwork.preserveScale) {
    return { ...pose, scaleX: flip.value, scaleY: 1, translateY: layout.rect.height * (1 - scaleY) / 2 };
  }
  return { ...pose, scaleX: pose.scaleX * flip.value, scaleY, translateY: 0 };
}

// 目标依据固定锚点和按压姿态计算，身体跟随的微小位移不反过来改变目标方向。
function configureEyes() {
  if (!layout || !decodedPortrait) return;
  // 先清理旧角色的图层和计时器，正在解码的旧表情也不能接管新的立绘。
  const changingCharacter = paintedAsset !== layout.asset;
  packMotion.configure(changingCharacter ? null : portraitArtwork, changingCharacter ? {} : layout, activePointer !== null);
  const artwork = changingCharacter ? undefined : PORTRAIT_ARTWORK.get(layout.asset);
  // 切换材质时一起换掉眼睑和表情缓存，迟到的旧贴图不能覆盖新脸。
  const material = decodedPortrait.dataset.artStyle || 'original';
  if (portraitFace?.artwork !== artwork || (artwork && portraitFace?.material !== material)) {
    portraitFace?.destroy();
    portraitFace = artwork ? new PortraitFace(character, paintCharacter, artwork, material) : null;
    if (lastCursor) portraitFace?.follow(lastCursor);
  }
  if (prayerProgress !== null) {
    if (canPray()) return;
    stopPrayer();
  }
  // 换回龙娘原画或重新允许动态表情时，仍在打字才补上合掌姿势。
  if (layout.praying && canPray()) {
    showPrayer();
    return;
  }
  syncWork();
  configureDragonMotion();
  const pressed = activePointer !== null;
  const gazePose = gesturePose();
  // 解码完成以前保留上一张立绘，等新画面提交后再让眼区动作接管。
  if (paintedAsset === layout.asset) eyes.configure(portraitArtwork, layout, gazePose, pressed);
  else eyes.reset();
  // 等同一画风的麻吕待机和动作素材一起就绪，再开启计时器和透明命中检测。
  sprites.configure(changingCharacter ? null : layout, pressed, gazePose);
  portraitFace?.configure(decodedPortrait, layout, gazePose, pressed);
}

// 原画地址决定发型，服饰决定轮廓，瞳色决定虹膜。启动和热切换使用同一个绘制标识。
function portraitRequest(model) {
  const pack = model.appearance?.pack;
  if (pack) return { pack, key: JSON.stringify([model.asset, pack.layers, pack.portrait]), tone: null };
  const settings = model.appearance?.settings;
  const outfit = isDragonAsset(model.asset) ? dragonOutfit(settings?.dragonOutfitId) : null;
  const kanna = model.asset === KANNA_ASSET ? kannaOutfit(settings?.kannaOutfitId) : null;
  const tone = outfit ? dragonEyeTone(settings) : null;
  const material = artStyleFor(settings, characterByAsset(model.asset)?.id);
  // 原版麻吕沿用逐帧衣服，新增画风把穿搭纳入异步解码的请求标识。
  const maro = model.asset === MARO_ASSET && material !== 'original' ? maroOutfit(settings?.maroOutfitId) : null;
  const garment = (outfit ?? kanna ?? maro)?.id ?? '';
  return { outfit, kanna, maro, tone, material, key: `${model.asset}|${garment}|${tone ?? ''}|${material}|${model.appearance?.revision ?? ''}` };
}

// 龙娘按发型合成衣帽，其他角色按各自的画风和服饰读取立绘。
async function preparePortrait(asset, { outfit, kanna, maro, material, tone, pack }) {
  if (pack) return { raw: await packPortrait(pack) };
  if (outfit) {
    // 只有选择原版或画风加载失败时才需要原版动作。
    if (material === 'original') originalActions ??= loadOriginalActions();
    const raw = await loadDragonPortrait(asset, outfit, material, { tone });
    return { raw, actions: raw.actions ?? await (originalActions ??= loadOriginalActions()) };
  }
  // 新画风已包含匹配的服装，眼部跟随和表情从同一张图采样。
  if (material !== 'original') {
    try {
      const [raw, motion] = await Promise.all([
        loadCompanionPortrait(characterByAsset(asset).id, material, kanna ?? maro),
        maro ? loadMaroArt(material, maro, decodedPortrait) : null,
      ]);
      if (motion) raw.maroArt = motion;
      return { raw };
    } catch (error) {
      // 本地画风文件损坏时仍能显示角色并切回原版，不改写保存的偏好。
      console.warn('角色画风素材暂不可用，本次显示原画：', error.message);
    }
  }
  const original = (decodedPortrait?.dataset.artStyle ?? 'original') === 'original';
  const cachedRaw = kanna && paintedAsset === asset && original ? decodedPortrait : null;
  const raw = cachedRaw ?? new Image();
  if (!cachedRaw) raw.src = asset;
  // 康娜服饰图与她的原版立绘尺寸一致，可以继续使用原图的表情坐标。
  const garment = kanna?.image ? new Image() : null;
  if (garment) garment.src = new URL('../../' + kanna.image, import.meta.url).href;
  const clothes = garment?.decode().then(() => garment);
  const [, dressed] = await Promise.all([cachedRaw ? null : raw.decode(), clothes?.catch((error) => {
    console.warn('角色服饰暂不可用：', error.message);
    return null;
  })]);
  const aligned = dressed && (dressed.naturalWidth ?? dressed.width) === raw.naturalWidth
    && (dressed.naturalHeight ?? dressed.height) === raw.naturalHeight;
  return { raw, dressed: aligned ? dressed : null };
}

// 新衣的透明轮廓用于鼠标命中，视线与表情继续从对应角色的原画取样。
function displayPortrait({ raw, dressed, actions }, model, { key, outfit, kanna, maro, tone }) {
  const { asset } = model;
  // 康娜原版换装会复用未着装底图，不能从上次显示时附加的属性推断本次服装。
  const styled = raw.dataset.artStyle && raw.dataset.artStyle !== 'original';
  const outfitId = kanna && !dressed && !styled ? 'original' : (outfit ?? maro ?? kanna)?.id;
  const geometryChanged = !baseMask || raw !== decodedPortrait
    || (kanna && outfitId !== portraitArtwork?.dataset.outfit);
  const nextMask = geometryChanged ? buildAlphaMask(dressed ?? raw) : baseMask;
  const image = dressed ?? tintedDragonPortrait(raw, tone);
  image.id = 'portrait';
  image.dataset.asset = asset;
  image.dataset.artStyle = raw.dataset.artStyle || 'original';
  if (outfitId) image.dataset.outfit = outfitId;
  if (outfit) {
    const material = image.dataset.artStyle;
    // 画风乱序解码时，动作素材与最终立绘同时替换。
    if (material !== activeDragonStyle) selectDragonActions(actions, material);
    image.dataset.tone = tone ?? 'original';
    image.setAttribute('aria-hidden', 'true');
  } else {
    const definition = characterByAsset(asset);
    image.alt = definition ? t('character.desktop-companion', { 0: definition.name }) : t('character.custom-desktop-companion');
    image.draggable = false;
  }
  portraitSlot.replaceChildren(image);
  // 仅在这一版立绘实际提交后更换麻吕的动作图集，丢弃的异步请求不会改变动画。
  sprites.setArtImage(raw.maroArt ? raw : null);
  decodedPortrait = raw;
  portraitArtwork = image;
  paintedAsset = asset;
  if (outfit && prayerReady && !image.whiteBlink) {
    fittedPrayer = undefined;
    const style = dragonHairstyle(model.appearance?.settings?.dragonHairstyleId);
    preparePrayerFrames(Number(Boolean(style.shortForelock)), tone);
  }
  paintedKey = key;
  if (geometryChanged) mask = baseMask = nextMask;
  if (prayerProgress !== null) paintPrayer(prayerProgress);
}

// 切换画风时同步替换眼睛、双手和蛋包饭素材，并重置画布。
function selectDragonActions(assets, material) {
  expressionRequest++;
  stopPrayer();
  eyes.reset();
  dragonFaces.reset();
  dragonFaces = material === 'original' ? originalFaces : new DragonFaces(faceCanvas, assets);
  prayerEyes = assets.eyelids;
  const { hands } = assets;
  hands.alt = '';
  hands.draggable = false;
  prayerHands.replaceChildren(hands);
  prayerReady = assets.ready;
  prayerRow = prayerTone = undefined;
  activeDragonStyle = material;
}

// 仅复制两只眼睛附近的不透明像素，让当前刘海、帽饰、领口自然露出。
function paintPrayerEyes(canvas, column, row, tone) {
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const [, , width, height] = PRAYER_EYE_AREA;
  context.clearRect(...PRAYER_EYE_AREA);
  context.drawImage(prayerEyes, column * width, row * height, width, height, ...PRAYER_EYE_AREA);
  tintDragonEyes(context, tone);
}

// 换前发时同时换两帧，只调瞳色时重画仍露出虹膜的半闭帧。
function preparePrayerFrames(row, tone) {
  if (prayerPortrait.hasAttribute('data-composite') || prayerPortrait.width !== EYE_ARTWORK.width) {
    delete prayerPortrait.dataset.composite;
    for (const canvas of [prayerPortrait, prayerHalf]) {
      canvas.width = EYE_ARTWORK.width;
      canvas.height = EYE_ARTWORK.height;
    }
    prayerRow = undefined;
  }
  if (prayerRow !== row) paintPrayerEyes(prayerPortrait, 0, row, null);
  if (prayerRow !== row || prayerTone !== tone) paintPrayerEyes(prayerHalf, 1, row, tone);
  prayerRow = row;
  prayerTone = tone;
}

// 只提交最后一次解码请求，在调色和读取命中图以前丢弃过期结果。
async function loadPortrait(model, request) {
  assetLoading = request;
  try {
    const picture = await preparePortrait(model.asset, request);
    if (assetLoading !== request) return;
    // 角色刚切换时，手动预览可能先于动作素材到达。只接续本次请求里最后一次有效预览。
    const pending = request.expression;
    const resume = pending && pending.sequence === expressionRequest;
    displayPortrait(picture, model, request);
    updateWaitBadge();
    configureEyes();
    paintCharacter();
    routeCursor(lastCursor);
    if (resume) void showExpression(pending.message);
  } catch {
    if (assetLoading === request) bridge.assetError();
  } finally {
    if (assetLoading === request) assetLoading = null;
  }
}

// 布局变化不重建元素或手势监听，拖动中的指针捕获不会因此失效。
function applyLayout(model) {
  const wasPraying = !!layout?.praying;
  // 桌宠按应用内的各项开关播放动作，系统的减少动态效果偏好只影响界面过渡。
  const motion = model.appearance?.settings?.motion !== false;
  const immediate = !layout || model.visible === false || document.hidden || model.asset !== layout.asset || !motion;
  // 隐藏、换角色和祈祷都会作废还在解码的预览，恢复后不重播旧请求。
  if (model.asset !== layout?.asset || model.visible === false || document.hidden || model.praying
    || model.appearance?.settings?.expressionsEnabled === false) expressionRequest += 1;
  layout = model;
  if (model.visible === false || document.hidden) finishPointer(null, true);
  const request = portraitRequest(model);
  if (!idleCycleEnabled() || paintedKey !== request.key) {
    // 祈祷式编程可直接接过待机合掌，避免先放手再抬手。
    if (model.praying && idleAction === 'prayer' && paintedKey === request.key) idleAction = null;
    interruptIdleAction();
    if (model.appearance?.settings?.idleActionCycle !== true || request.outfit?.id !== 'white') idleCycle.restart();
  }
  // 同步控制合掌光束和任务完成时的光晕动画。
  character.toggleAttribute('data-motion', motion);
  // 正在预览时开启祷文会延长停留，打完则从当前动作进度放下双手。
  if (prayerProgress !== null && wasPraying !== !!model.praying && canPray())
    transitionPrayer(model.praying ? 1 : 0);
  flip.setFlipped(model.flipped ?? !!model.appearance?.settings?.flip, immediate);
  if (model.appearance?.settings) sound.configure(model.appearance.settings);
  stage.dataset.status = model.appearance?.status || 'idle';
  const definition = characterByAsset(model.asset);
  stage.setAttribute('aria-label', t('character.drag-to-move-click-to-talk-or', { 0: definition?.name || t('character.desktop-companion-2') }));
  if (paintedKey === request.key) assetLoading = null;
  else if (assetLoading?.key !== request.key) void loadPortrait(model, request);
  paintPose(pose);
  character.style.left = `${model.rect.x}px`;
  character.style.top = `${model.rect.y}px`;
  character.style.width = `${model.rect.width}px`;
  character.style.height = `${model.rect.height}px`;
  updateWaitBadge();
  if (prayerProgress !== null && portraitArtwork?.whiteBlink) paintPrayer(prayerProgress);
  routeCursor(lastCursor);
  if (!flip.settled || (animation && immediate)) wakeSpring();
}

// 呼吸让整张原画轻轻起伏，头脸和脖子的比例保持不变；命中与绘制共用这个姿态。
function paintCharacter() {
  if (!layout) return;
  dragonFaces.updateMotion(portraitArtwork, dragonMotion, layout.rect);
  // 身体轻摆、脸部图层与透明点击区域共用同一变换。
  const sway = portraitFace?.pose ?? REST_POSE;
  renderedPose = gesturePose(sway.scaleY);
  renderedPose.translateX = bodyPose.translateX + sway.translateX;
  renderedPose.translateY = renderedPose.translateY + bodyPose.translateY + sway.translateY - layout.rect.height * dragonMotion.breath;
  renderedPose.angle = pose.angle + bodyPose.angle + sway.angle + work.tilt * flip.value;
  const flipping = String(!flip.settled);
  if (character.dataset.flipping !== flipping) character.dataset.flipping = flipping;
  character.style.transform = `translate(${renderedPose.translateX}px, ${renderedPose.translateY}px) rotate(${renderedPose.angle}deg) scale(${renderedPose.scaleX}, ${renderedPose.scaleY})`;
  updateInteractive();
}

// 把身体方向传给耳朵和头发作延迟跟随，镜像只改变头发的原画方向。
function paintBodyPose(next, direction = 0, held = false) {
  dragonMotion.setBreathPaused(held);
  dragonMotion.follow(direction, flip.value < 0);
  // 表情暂停身体且姿态未变时，不重复写入变换或检查鼠标命中。
  if (next.translateX === bodyPose.translateX && next.translateY === bodyPose.translateY && next.angle === bodyPose.angle) return;
  bodyPose = next;
  paintCharacter();
}

// 按压弹簧更新后重新校准视线，但身体动画自身不触发这一步。
function paintPose(next) {
  pose = next;
  configureEyes();
  paintCharacter();
}

// 动画静止后停止 requestAnimationFrame，桌宠闲置时不维持空转的动画循环。
function animate(time) {
  const seconds = Math.max(0, (time - previousTime) / 1000);
  flip.step(seconds);
  const next = spring.step(seconds);
  previousTime = time;
  paintPose(next);
  animation = next.settled && flip.settled ? 0 : requestMotionFrame(animate);
}

// 连点沿用弹簧当前速度，隐藏或关闭动画反馈时清除按压和回弹。
function wakeSpring() {
  if (layout?.visible === false || document.hidden || layout?.appearance?.settings?.motion === false) {
    cancelMotionFrame(animation);
    animation = 0;
    flip.finish();
    spring.reset();
    paintPose(spring.pose());
    return;
  }
  if (animation) return;
  previousTime = performance.now();
  animation = requestMotionFrame(animate);
}

// 使用屏幕坐标发送位移，原生窗口移动不会改变手势的起点。
function screenPoint(event) {
  return { x: event.screenX, y: event.screenY };
}

// 仅左键按到实际可见像素才开始手势，透明处的点击留给底下的应用。
function beginPointer(event) {
  if (
    event.button !== 0 ||
    activePointer !== null ||
    !isCharacterHit({ x: event.clientX, y: event.clientY })
  )
    return;
  event.preventDefault();
  expressionRequest += 1;
  activePointer = event.pointerId;
  interruptIdleAction();
  menuPress = isCharacterMenuPoint(layout.asset,
    imagePoint({ x: event.clientX, y: event.clientY }, layout.rect, renderedPose))
    ? screenPoint(event) : null;
  stage.setPointerCapture(event.pointerId);
  stage.dataset.gesture = 'pressed';
  spring.press(((event.clientX - layout.rect.x) / layout.rect.width) * 2 - 1);
  wakeSpring();
  void sound.play('press');
  bridge.beginGesture(screenPoint(event));
  routeCursor({ x: event.clientX, y: event.clientY });
}

// 捕获期间即使鼠标移出角色，也继续发送移动直到松手或取消。
function movePointer(event) {
  if (menuPress && Math.hypot(event.screenX - menuPress.x, event.screenY - menuPress.y) > 5) menuPress = null;
  routeCursor({ x: event.clientX, y: event.clientY });
  if (activePointer === event.pointerId) bridge.moveGesture(screenPoint(event));
}

// 释放捕获前先清除活动标记，避免 lostpointercapture 把正常松手误判为取消。
function finishPointer(event, cancelled, notify = true) {
  if (activePointer === null || (event && event.pointerId !== activePointer)) return;
  const pointer = activePointer;
  const openCharacterMenu = !cancelled && menuPress && event && stage.dataset.gesture !== 'dragging'
    && Math.hypot(event.screenX - menuPress.x, event.screenY - menuPress.y) <= 5;
  menuPress = null;
  activePointer = null;
  if (stage.hasPointerCapture(pointer)) stage.releasePointerCapture(pointer);
  if (cancelled || stage.dataset.gesture === 'dragging') sound.cancelInteraction();
  else void sound.play('release');
  stage.dataset.gesture = 'idle';
  spring.release();
  wakeSpring();
  if (notify) {
    if (openCharacterMenu) {
      bridge.cancelGesture();
      bridge.characterMenu(screenPoint(event));
    } else if (cancelled) bridge.cancelGesture();
    else bridge.endGesture(screenPoint(event));
  }
  routeCursor(lastCursor);
}

// 局部表情只对可见的内置龙娘开放，解码前后都检查当前角色和手势。
function canPreviewDragonFace() {
  return isDragonAsset(layout?.asset) && paintedAsset === layout.asset
    && layout.visible !== false && !document.hidden && !layout.praying && activePointer === null
    && layout.appearance?.settings?.expressionsEnabled !== false;
}

// 仅在白衣可见、动画开启且没有用户操作时启用循环。
function idleCycleEnabled() {
  const settings = layout?.appearance?.settings;
  return !workAction() && canPreviewDragonFace() && settings?.idleActionCycle === true
    && settings.motion !== false && settings.blinkEnabled !== false
    && stage.dataset.gesture !== 'dragging' && portraitArtwork?.dataset.outfit === 'white'
    && dragonOutfit(settings.dragonOutfitId).id === 'white';
}

// 取消待机等待或动作，保留下一项的序号。
function interruptIdleAction() {
  clearTimeout(idlePauseTimer);
  idlePauseTimer = 0;
  idleCycle.resetInterval();
  if (!idleAction) return;
  const action = idleAction;
  idleAction = null;
  expressionRequest += 1;
  if (action === 'prayer') stopPrayer();
  else if (eyes.expressionName === action) {
    eyes.cancelExpression();
    eyes.paint();
    eyes.paintBody();
  }
}

// 等换装和主动动作都结束后，待机循环才可接手。
function canStartIdleAction() {
  return idleCycleEnabled() && !assetLoading && preparingFace === null && prayerProgress === null
    && eyes.blinkStarted === null && eyes.expressionStarted === null && dragonMotion.pokeStarted === null;
}

// 自然眨眼完成后计数，等待期间有交互则放弃本轮。
function onIdleBlink() {
  if (!canStartIdleAction()) {
    interruptIdleAction();
    return;
  }
  if (idlePauseTimer) return;
  idleAction = null;
  if (!idleCycle.dueOnNextBlink) {
    idleCycle.afterBlink();
    return;
  }
  // 第三次完全睁眼后留一拍。真正开始时才推进次序，被点击或切走不会跳过动作。
  const due = performance.now() + IDLE_PAUSE_MS;
  idlePauseTimer = setTimeout(() => {
    idlePauseTimer = 0;
    if (!canStartIdleAction() || performance.now() > due + 500) {
      idleCycle.resetInterval();
      return;
    }
    idleAction = idleCycle.afterBlink();
    if (idleAction) void showExpression({ name: idleAction, source: 'idle' }, true);
  }, IDLE_PAUSE_MS);
}

// 短表情可互相接替；读祷文时保留合掌，后台任务不能打断。
async function showExpression(message, fromIdleCycle = false) {
  if (!fromIdleCycle) interruptIdleAction();
  const request = ++expressionRequest;
  if (layout.praying) return;
  // 换画风、角色或服装期间不在旧立绘上播放新动作。后续换装会自然丢弃过期请求。
  if (assetLoading && assetLoading.key !== paintedKey) {
    assetLoading.expression = { message, sequence: request };
    return;
  }
  const name = typeof message === 'string' ? message : message?.name;
  if (layout.appearance?.pack) return packMotion.play(name);
  if (isWorkAction(name)) {
    if (!canPreviewDragonFace() || layout.appearance?.settings?.motion === false) return;
    const celebration = name === 'celebrate';
    if (message.source !== 'preview' && !(celebration && message.source === 'task'
      && !automaticWorkAction(layout) && layout.appearance.settings.typingEnabled !== false && prayerProgress === null)) return;
    stopPrayer();
    eyes.cancelExpression();
    clearWorkOverride();
    workOverride = { name, source: message.source, timer: setTimeout(() => {
      workOverride = undefined;
      syncWork();
    }, celebration ? HAPPY_DURATION : 5000) };
    configureEyes();
    eyes.paint();
    if (celebration) eyes.showExpression('happy');
    return;
  }
  if (workOverride) clearWorkOverride();
  // 半身立绘由同一个控制器播放和排队，表情素材取自当前角色。
  if (portraitFace) {
    portraitFace.play(name);
    return;
  }
  if (name === 'prayer') {
    showPrayer();
    return;
  }
  if (isDragonFace(name)) {
    if (!canPreviewDragonFace()) return;
    if (!dragonFaces.canPlay(name)) {
      preparingFace = request;
      try {
        if (!(await dragonFaces.prepare(name)) || request !== expressionRequest || !canPreviewDragonFace()) return;
      } finally {
        if (preparingFace === request) preparingFace = null;
      }
    }
  } else if (name !== 'happy' && name !== 'sad' && name !== 'hair') return;
  stopPrayer();
  configureEyes();
  // 两套角色渲染都接收来源，手动切换只播放局部表情。
  const options = { source: message?.source };
  if (!sprites.showExpression(name, options)) eyes.showExpression(name, options);
}

// 命中图先于窗口 ready 信号建立，启动时也不会短暂拦截透明区域。
async function start() {
  const model = await bridge.bootstrap();
  useLanguage(model.language);
  translateDocument();
  // 语言变化只刷新无障碍文字，保留当前立绘和手势状态。
  bridge.onLocale((language) => {
    useLanguage(language);
    translateDocument();
    updateWaitBadge();
    const definition = characterByAsset(layout?.asset);
    stage.setAttribute('aria-label', t('character.drag-to-move-click-to-talk-or', { 0: definition?.name || t('character.desktop-companion-2') }));
    if (portraitArtwork && portraitArtwork.getAttribute('aria-hidden') !== 'true')
      portraitArtwork.alt = definition ? t('character.desktop-companion', { 0: definition.name }) : t('character.custom-desktop-companion');
  });
  const request = portraitRequest(model);
  const picture = await preparePortrait(model.asset, request);
  displayPortrait(picture, model, request);
  applyLayout(model);
  stage.dataset.gesture = 'idle';
  // 插件使用独立的资源校验，保留任务提示的优先级。
  bridge.onPluginAudio(data=>void sound.playPlugin(data));
  bridge.onSound((event) => {
    stage.dataset.cue = event;
    setTimeout(() => delete stage.dataset.cue, 900);
    void sound.play(event);
  });
  bridge.onExpression(showExpression);
  // 手动修复后立即重新读取原声，不依赖其他布局或设置变化才能恢复播放。
  bridge.onAudioReady(() => {
    void sound.recheckLibrary();
  });
  bridge.onLayout(applyLayout);
  bridge.onCursor(routeCursor);
  // 主进程确认是轻戳后才让耳尖和发梢回弹，拖拽不会误触。
  bridge.onPoke(() => {
    interruptIdleAction();
    configureDragonMotion();
    dragonMotion.poke();
  });
  bridge.onInputState((enabled) => {
    lastInteractive = enabled;
  });
  bridge.onDragging((dragging) => {
    // 快速松手或切换宿主后，主进程发来的拖动通知可能晚于本地的释放。
    if (activePointer === null) {
      stage.dataset.gesture = 'idle';
      return;
    }
    if (dragging) {
      interruptIdleAction();
      sound.cancelInteraction();
      stage.dataset.gesture = 'dragging';
      spring.release();
      wakeSpring();
    }
  });
  bridge.onCancelled(() => finishPointer(null, true, false));
  // 点击信封不进入角色手势，不弹气泡、不播放按压声，也不会触发发饰菜单。
  waitBadge.addEventListener('pointerdown', event => event.stopPropagation());
  waitBadge.addEventListener('contextmenu', event => { event.preventDefault(); event.stopPropagation(); });
  waitBadge.addEventListener('click', () => bridge.toggleWaits());
  stage.addEventListener('pointerdown', beginPointer);
  stage.addEventListener('pointermove', movePointer);
  stage.addEventListener('pointerup', (event) => finishPointer(event, false));
  stage.addEventListener('pointercancel', (event) => finishPointer(event, true));
  stage.addEventListener('lostpointercapture', (event) => finishPointer(event, true));
  stage.addEventListener('pointerleave', () => {
    // 离开只释放点击命中，视线继续等待全局鼠标坐标，不误看向窗口左上角。
    if (activePointer === null) routeCursor(null);
  });
  stage.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    // 右键菜单使用本次事件的屏幕坐标，不依赖透明窗口缓存的旧鼠标位置。
    if (isCharacterHit({ x: event.clientX, y: event.clientY })) {
      interruptIdleAction();
      configureEyes();
      bridge.menu(screenPoint(event));
    }
  });
  window.addEventListener('blur', () => finishPointer(null, true));
  // 窗口隐藏时同步结束翻转，重新显示不从一半继续播放。
  document.addEventListener('visibilitychange', () => applyLayout(layout));
  window.addEventListener('pagehide', () => {
    interruptIdleAction();
    expressionRequest += 1;
    cancelMotionFrame(animation);
    animation = 0;
    flip.finish();
    stopPrayer();
    stopWork();
    dragonFaces.reset();
    dragonMotion.reset();
    eyes.reset();
    sprites.destroy();
    portraitFace?.destroy();
  });
  bridge.ready();
}

// 命中图失败时隐藏挂件并报告错误，禁止退化成一块吞掉鼠标的白色矩形。
start().catch((error) => {
  console.error('龙娘素材初始化失败：', error);
  bridge.assetError();
});
