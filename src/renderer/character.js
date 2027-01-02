import { WorkTransition, LEAVE_MS, leaveWeight, propDrop } from '../shared/work-transition.js';
import { paintStatus, paintCodeRain, statusClosure, winkClosure } from './status-art.js';
import { prayerHandLayer } from './status-material.js';
import { paintSummon, summonArt, SUMMON_TOP, SUMMON_WIDTH } from './status-summon.js';
import { paintQuotaShade, SHADE_RECT } from './quota-shade.js';
import { StatusCycle, DURATIONS } from '../shared/status-cycle.js';
import { statusEnabled, shadeEnabled, quotaDarkness, masksQuotaShade, coversNaturalBlink, DEFAULT_IDLE_BLINKS } from '../shared/status-expressions.js';
import { requestMotionFrame, cancelMotionFrame } from './motion-frame.js';
import { t, useLanguage } from '../shared/i18n.js';
import { translateDocument } from './i18n-dom.js';
import { SoundEngine } from './audio.js';
import { PressSpring } from '../shared/spring.js';
import { imagePoint, opaqueAt, roundedRectContains } from '../shared/hit-test.js';
import { waitBadgeBounds } from '../shared/wait-layout.js';
import { EyeTracker } from './eyes.js';
import { DragonProps } from './dragon-props.js';
import { prepareReadingFonts } from './reading-fonts.js';
import { IdleActionCycle, IDLE_ACTIONS, acceptsFace, statusFade } from './idle-action-cycle.js';
import { DragonMotion } from './dragon-motion.js';
import { DragonFaces } from './dragon-expressions.js';
import { FlipMotion } from '../shared/facing.js';
import { CharacterSprites } from './character-sprites.js';
import { PortraitFace } from './portrait-face.js';
import { PORTRAIT_ARTWORK } from './portrait-artwork.js';
import { KANNA_ASSET, MARO_ASSET, characterByAsset, isCharacterMenuPoint, isDragonAsset } from '../shared/characters.js';
import { EYE_ARTWORK } from '../shared/gaze.js';
import { BONK_HIT, HAPPY_DURATION, isDragonFace } from '../shared/expression.js';
import { isWorkAction } from '../shared/work-actions.js';
import { workTilt } from './dragon-work.js';
import { DRAGON_PRAYER_EYES, dragonHairstyle, dragonLook } from '../shared/dragon-gear.js';
import { kannaOutfit } from '../shared/kanna-outfits.js';
import { loadDragonPortrait, tintedDragonPortrait, tintDragonEyes } from './dragon-portrait.js';
import { artStyleFor } from '../shared/art-styles.js';
import { maroOutfit } from '../shared/maro-outfits.js';
import { loadCompanionPortrait } from './companion-art.js';
import { loadMaroArt } from './maro-art.js';
import { createPrayerPortrait } from './white-blink.js';
import { packPortrait, PackMotion } from './pack-portrait.js';
import { activeActions, FEMME, isFemme } from '../shared/femme-actions.js';
import { FemmeStage } from './femme/stage.js';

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
const faceCanvas = document.getElementById('dragon-expression');
const originalFaces = new DragonFaces(faceCanvas);
let dragonFaces = originalFaces;
const eyes = new EyeTracker(character, paintBodyPose, { onFace: paintDragonFace, onNaturalBlinkEnd: onIdleBlink });
const faceCycle = new IdleActionCycle();
const idleCycle = new IdleActionCycle(IDLE_ACTIONS);
const props = new DragonProps(character);
let propTimer, propRequest = 0, pendingProp = false;
const spring = new PressSpring();
const flip = new FlipMotion();
const sound = new SoundEngine();
window.__soundEngine = sound;
let layout;
let assetLoading;
// 用序号识别仍在解码的预览，后续表情或手势可以作废它。
let expressionRequest = 0;
let preparingFace = null;
let idleFace = null;
const IDLE_PAUSE_MS = 900;
const IDLE_GRACE_MS = 500;
let idlePauseTimer = 0;
let idleDue = 0;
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
let cyclingPrayer = false;
let releasingPrayer = false;
let prayerFrame = 0;
let prayerTimer = 0;
// 每次换表情或动作帧都同步命中，切回普通图片时恢复原始透明图。
const sprites = new CharacterSprites(character, portraitSlot, (next) => {
  mask = next || baseMask;
  updateInteractive();
});
// 局部表情沿用底图的透明命中区域，同时只保留当前角色的控制器。
let portraitFace;
const packMotion = new PackMotion(paintCharacter);

// 从原图读取一次透明度，不按白色抠图，因此白发、衣服和眼睛高光都能正常响应。
function buildAlphaMask(image, keepPortrait = false) {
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
  // 康娜原画与衣服复用同一条原生尺寸的 Canvas 绘制路径，避免不同 PNG 被各自降采样。
  return { width: canvas.width, height: canvas.height, alpha, portrait: keepPortrait ? canvas : null };
}

// 先还原角色整体姿态，再读取局部动画或原画的透明度，发梢和耳尖的点击范围跟随轮廓。
function isCharacterHit(point) {
  if (!layout || !point) return false;
  const imageLocation = imagePoint(point, layout.rect, renderedPose);
  return femmeStage.hit(imageLocation) ?? dragonMotion.hit(imageLocation) ?? opaqueAt(mask, imageLocation);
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

// 状态层不参与透明命中测试。静止时只等下一次状态更新、额度到期或瞌睡定时。
const codeRain = document.createElement('canvas');
codeRain.id = 'code-rain';
codeRain.hidden = true;
codeRain.setAttribute('aria-hidden','true');
character.prepend(codeRain);
const statusCanvas = document.createElement('canvas');
statusCanvas.id = 'status-art';
statusCanvas.hidden = true;
statusCanvas.setAttribute('aria-hidden', 'true');
character.append(statusCanvas);
const helpers = document.createElement('canvas');
helpers.id = 'summon-art';
helpers.hidden = true;
helpers.setAttribute('aria-hidden','true');
character.append(helpers);
const helpersBack = helpers.cloneNode();
helpersBack.id = 'summon-back';
character.prepend(helpersBack);
let summonRequest;
const workTransition = new WorkTransition();

// 召唤和上下文压缩使用同一段屏幕留白，靠近上沿时法阵随可用空间下移。
function magicRoom() {
  return Math.max(0, Math.min(SUMMON_TOP, 1000 * (layout.headroom ?? layout.rect.y) / layout.rect.width));
}

// 分身独立于原画命中区。异步加载只更新当前请求，换画风或中止后丢弃旧结果。
function drawSummon(pose,now,width,still,strength,exitProgress) {
  const style = portraitArtwork.dataset.artStyle || 'original';
  if (summonRequest?.style !== style || summonRequest.start !== pose.start) {
    const request = summonRequest = { style, start:pose.start };
    summonArt(style).then(art=>{
      if (summonRequest !== request) return;
      request.art = art;
      // 静态模式没有下一帧，图集就绪时仅重绘仍在展示的这一轮。
      if (layout.appearance.settings.motion === false) syncStatus();
    }).catch(()=>console.warn('召唤分身素材暂不可用'));
  }
  // 素材未就绪时不分配大画布。静态分身只在可用空间或画幅改变时重画。
  if (!summonRequest.art) {
    helpers.hidden = helpersBack.hidden = true;
    character.removeAttribute('data-summoning');
    return;
  }
  const room = magicRoom();
  const key = still ? [width, room, layout.rect.width, strength].join(':') : null;
  if (key && summonRequest.staticFrame === key) return;
  summonRequest.staticFrame = key;
  const height = Math.ceil(width*.72);
  const span = Math.ceil(width*SUMMON_WIDTH/1000);
  for (const canvas of [helpers,helpersBack]) {
    if (canvas.width!==span || canvas.height!==height) {
      canvas.width=span;
      canvas.height=height;
    }
    canvas.style.top = -room*layout.rect.width/1000+'px';
    canvas.hidden = false;
  }
  character.toggleAttribute('data-summoning', true);
  paintSummon(helpers,summonRequest.art,now-pose.start,{
    back:helpersBack,width:layout.rect.width,room,still,strength,exitProgress,
  });
}

// 召唤结束或隐藏角色时释放前后两层像素缓冲和未完成的请求引用。
function hideSummon() {
  releaseLayer(helpers);
  releaseLayer(helpersBack);
  character.removeAttribute('data-summoning');
  summonRequest = null;
}
let statusCycle, statusTimer, lastStaticFrame, statusBusy = false;
let transientWork = null, gestureTilt = 0;

// 手势、视线和鼠标命中跟随同一个姿态。动作退场时及时清除倾角与视线偏置。
function updateWorkPose(current, now, still) {
  const name = isWorkAction(current?.name) ? current.name : '';
  if (name !== (character.dataset.workAction || '')) {
    if (name) character.dataset.workAction = name;
    else delete character.dataset.workAction;
    if (lastCursor) eyes.follow(lastCursor);
  }
  const next = workTilt(current, now, still);
  if (gestureTilt !== next) {
    gestureTilt = next;
    paintCharacter();
  }
}
let paintedStatus, actionExit;
let skillFontsRequested = false;

// 黑眼圈独立于动作时间轴，深浅只跟额度变化。位置跟随眼睑开合，缩放翻转交给父节点。
const shade = document.createElement('canvas');
shade.id = 'quota-shade';
shade.setAttribute('aria-hidden', 'true');
shade.hidden = true;
// 用立绘的相对坐标定位，缩放、转身与视线都不会改变裁剪框。
shade.style.left = SHADE_RECT.x / EYE_ARTWORK.width * 100 + '%';
shade.style.top = SHADE_RECT.y / EYE_ARTWORK.height * 100 + '%';
shade.style.width = SHADE_RECT.width / EYE_ARTWORK.width * 100 + '%';
shade.style.height = SHADE_RECT.height / EYE_ARTWORK.height * 100 + '%';
character.append(shade);
const femmeStage = new FemmeStage(character, eyes, dragonMotion, shade, updateInteractive);
let femme = false;
let shadeExpiry, shadeRelease, lastShade;

// 结束或禁用后归还像素缓冲区，避免每个附属角色常驻上次播放的大画布。
function releaseLayer(canvas) {
  if (!canvas.hidden) canvas.hidden = true;
  if (canvas.width || canvas.height) canvas.width = canvas.height = 0;
}

// 只保留可见的阴影轮廓，额度恢复时等淡出结束再回收。
function releaseShade() {
  clearTimeout(shadeRelease);
  shadeRelease = null;
  lastShade = undefined;
  releaseLayer(shade);
}

// 视线刷新和状态画布的帧率不同，阴影始终使用最近一次实际画出的眼睑进度。
let statusClosed = 0, statusWink = 0;
// 只在达到所选眨眼次数、待机即将接管时淡出。额度深浅独立，只同步眼睑的位置。
function idleCanOverride() {
  return layout.appearance.settings.idleOverridesStatus && !statusCycle?.protectsFeedback;
}
// 只有即将让位给待机动作时才降低状态层的不透明度。
function statusStrength() {
  return idlePauseTimer && pendingProp && idleCanOverride()
    ? statusFade(idleDue - performance.now()) : 1;
}

// 用实际眼睛的位移和闭合度更新阴影，符号眼出现时立即遮住。
function followEyelids() {
  if (shade.hidden) return;
  const masked = masksQuotaShade(eyes.expressionName)
    || statusCycle?.stoppedAt != null || masksQuotaShade(statusCycle?.pose?.name);
  shade.toggleAttribute('data-masked', masked);
  if (masked || shade.style.opacity === '0') return;
  const shapes = portraitArtwork?.whiteBlinkShape;
  const style = portraitArtwork?.dataset.artStyle || 'original';
  const prayer = prayerProgress == null ? 0 : shapes ? Math.min(1, prayerProgress / .42)
    : prayerProgress >= .42 ? 1 : prayerProgress >= .12 ? .5 : 0;
  const wink = statusWink;
  const closure = props.closure || statusClosed || Math.max(prayer,eyes.blink);
  const sad = eyes.expressionName === 'sad' ? eyes.expression.amount : 0;
  const slowClosure = props.closure > 0 || statusClosed > 0 || (prayer > 0 && prayer >= eyes.blink);
  const gaze = eyes.dragonFace || prayerProgress != null || statusClosed ? 0 : 1-closure;
  const dx = eyes.current.x * EYE_ARTWORK.travel.x * gaze;
  const dy = eyes.current.y * EYE_ARTWORK.travel.y * gaze;
  if (lastShade && lastShade.style === style && lastShade.shapes === shapes && lastShade.closure === closure && lastShade.sad === sad
    && lastShade.dx === dx && lastShade.dy === dy && lastShade.slowClosure === slowClosure && lastShade.wink === wink) return;
  lastShade = { style, shapes, closure, sad, dx, dy, slowClosure, wink };
  paintQuotaShade(shade, shapes, lastShade);
}

// 只在周额度有效期内显示阴影，到期后无需等待新的账户快照。
function syncShade() {
  clearTimeout(shadeExpiry);
  const settings = layout?.appearance?.settings;
  const quota = layout?.statusActivity?.quota;
  const now = Date.now();
  if (!shadeEnabled(settings) || !isDragonAsset(layout?.asset) || !layout.visible || document.hidden) {
    releaseShade();
    shade.style.opacity = '0';
    return;
  }
  const amount = quotaDarkness(quota, now);
  shade.style.opacity = String(amount);
  if (!amount) {
    if (!shade.hidden && !shadeRelease) shadeRelease = setTimeout(releaseShade, 450);
    return;
  }
  clearTimeout(shadeRelease);
  shadeRelease = null;
  if (shade.hidden) {
    shade.width = SHADE_RECT.width;
    shade.height = SHADE_RECT.height;
    shade.hidden = false;
  }
  followEyelids();
  if (quota.expires) shadeExpiry = setTimeout(syncShade, Math.min(2147483647, quota.expires - now));
}

// 停止工作反馈，自动待机时保留负荷计时，隐藏时释放前景资源。
function stopStatus(automatic = false, keepTask = false) {
  clearTimeout(statusTimer);
  transientWork = null;
  updateWorkPose(null);
  actionExit = paintedStatus = null;
  workTransition.reset();
  character.removeAttribute('data-compacting');
  hideSummon();
  releaseLayer(codeRain);
  releaseLayer(statusCanvas);
  lastStaticFrame = null;
  statusBusy = false;
  statusClosed = statusWink = 0;
  eyes.setBlinkBlocked(props.name === 'sleep' || props.impact || !!props.closure);
  const activity = layout?.statusActivity, now = Date.now();
  // 装扮交接只清空旧画布，保留仍在执行的同一轮任务和已消费的事件编号。
  const frame = keepTask ? null : statusCycle?.interrupt(now,activity?.tool,automatic,layout?.appearance?.settings,activity?.level);
  // 待机期间由新快照或动作结束唤醒，只有汗珠需要单独定时。
  statusCanvas.hidden = frame?.sweat == null;
  if (!statusCanvas.hidden) drawStatusFrame(frame,now,1);
  if (automatic && statusCycle) {
    const delay = statusCanvas.hidden ? statusCycle.nextSweatAt(layout.appearance.settings) - now : 33;
    if (Number.isFinite(delay)) statusTimer = setTimeout(syncStatus,Math.max(1,delay));
  }
  followEyelids();
}

// 道具和合掌各自驱动退场帧，结束后再用最新快照接手，无需另设轮询。
function withdrawAction() {
  if (props.name) props.leavingAt ??= performance.now();
  if (prayerProgress !== null && !releasingPrayer) {
    releasingPrayer = true;
    transitionPrayer(0,LEAVE_MS);
  }
  // 普通工具只接管道具自带的眼神，保留用户手动叠加的表情。
  if (actionExit || props.impact || eyes.expressionName === 'omurice') eyes.releaseExpression(performance.now());
}

// 手动换动作、任务快照和结果通知共用一次退场，只保留最后的接手请求。
function beginActionExit(next) {
  const now = performance.now();
  actionExit ??= { start:now };
  if (next) {
    actionExit.next = next;
    ++expressionRequest;
    ++propRequest;
    clearTimeout(idlePauseTimer);
    idlePauseTimer = 0;
    pendingProp = false;
    idleFace = null;
    withdrawAction();
  }
}

// 沿用最后一帧的透明度、眼睑和下落位置，避免在换工具或半闭眼时突然闪回完整姿势。
function advanceActionExit() {
  const elapsed = performance.now() - actionExit.start;
  const weight = leaveWeight(elapsed);
  if (weight > 0 && layout.appearance.settings.motion !== false) {
    if (paintedStatus) {
      const { frame, now, strength, exitProgress, closed, wink } = paintedStatus;
      statusClosed = closed * weight;
      statusWink = wink * weight;
      followEyelids();
      drawStatusFrame(frame,now,strength*weight,1-(1-exitProgress)*weight,weight);
    }
    const remaining = LEAVE_MS - elapsed;
    statusTimer = setTimeout(syncStatus,paintedStatus ? Math.min(33,remaining) : remaining);
    return true;
  }
  const { next } = actionExit;
  actionExit = paintedStatus = null;
  workTransition.reset();
  if (!next) return false;
  next();
  return true;
}

// 根据匿名任务快照更新状态层，避免抢占手动表情和拖动。
function syncStatus() {
  clearTimeout(statusTimer);
  const now = Date.now(), settings = layout?.appearance?.settings;
  const active = layout?.statusActivity;
  if (femme) {
    if (layout.visible === false || document.hidden || settings.expressionsEnabled === false) {
      femmeStage.reset();
      statusCycle?.interrupt(now, active?.tool);
      if (!active?.turns) statusCycle = null;
      return;
    }
    // 立绘尚未提交时不把专属动作画在原版龙娘上，也不提前消耗正在到来的工具。
    if (portraitArtwork?.dataset.outfit !== FEMME || paintedAsset !== layout.asset) return;
    if (statusCycle && !active?.turns && femmeStage.model?.statusActivity?.turns) statusCycle = null;
    statusCycle ??= new StatusCycle(now);
    femmeStage.sync(layout, portraitArtwork, statusCycle);
    return;
  }
  if (assetLoading && portraitArtwork?.dataset.outfit === FEMME) return;
  // 单独显示信封、手动动作和庆祝不依赖常驻任务快照。新任务和待办优先于庆祝。
  const waiting = !!layout?.mail?.count;
  const superseded = transientWork?.automatic && (waiting || active?.turns?.length ||
    !settings?.statusSuccess || settings.actionSuccess === 'success');
  // 只收回本次庆祝附带的星光，否则残留的开心表情会吞掉下一轮开工或刚到的待办。
  if (superseded && eyes.expressionName === 'happy') {
    eyes.cancelExpression();
    eyes.paint();
  }
  // 已失效的庆祝不得参与下一轮的淡出，否则新的开工姿势会被上次手势挡住。
  if (transientWork && (now >= transientWork.end || superseded)) {
    transientWork = null;
    workTransition.reset();
  }
  const data = active?.turns ? active : (transientWork || (waiting && settings?.actionWaiting === 'waiting'))
    ? { turns: [], level: 0 } : null;
  // 先完成主任务结尾的交接。信封和新任务可以立即替换上一轮的临时手势。
  const turn = paintedStatus?.frame.pose?.turn;
  if (!actionExit && turn != null && data && settings?.motion !== false && !waiting && !transientWork
      && !data.turns.some(t => t.id === turn)) beginActionExit();
  if (actionExit) {
    if (!canPreviewDragonFace()) actionExit = null;
    else if (advanceActionExit()) return;
  }
  // 采集线程重建后编号重新从头分配。只有额度的快照不属于上一轮动作序列。
  if (!data || layout.appearance.pack || (!transientWork && !statusEnabled(settings)) || !isDragonAsset(layout.asset)) {
    stopStatus();
    statusCycle = null;
    return;
  }
  statusCycle ??= new StatusCycle(now);
  // 隐藏时消耗本次状态但不重置事件编号，避免恢复时回放过期道具。
  if (layout.visible === false || document.hidden) {
    stopStatus();
    return;
  }
  const feedback = transientWork || (waiting && settings.actionWaiting === 'waiting')
    || statusCycle.hasNewFeedback(now, data, settings, waiting);
  if (releasingPrayer || props.leavingAt != null) return;
  const automatic = cyclingPrayer || !!props.name && !props.manual;
  // 只在待机占位或即将播放时检查冲突。任务反馈优先，普通工具遵守打断设置。
  if ((automatic || idlePauseTimer && pendingProp) && (feedback
    || statusCycle.canInterruptIdle(now,data,settings))) {
    if (automatic) {
      withdrawAction();
      return;
    }
    // 停顿和首次解码期间只撤销道具，保留同轮表情。
    pendingProp = false;
    idleCycle.resetInterval();
  }
  if (!canPreviewDragonFace() || (assetLoading && !assetLoading.styleChange) || prayerProgress !== null ||
      props.name || dragonMotion.pokeStarted !== null) {
    stopStatus(automatic);
    if (!props.name && prayerProgress === null) statusTimer = setTimeout(syncStatus,250);
    return;
  }
  const idlePending = !!idlePauseTimer && pendingProp && settings.idleActionCycle;
  // 用户的手动预览和本轮庆祝占用同一个前景层，防止叠加两双手。
  const eyesBusy = !!idlePauseTimer || !!preparingFace || eyes.expressionStarted !== null;
  const target = transientWork ? { pose: transientWork }
    : statusCycle.tick(now, data, settings, waiting, idlePending, eyesBusy);
  const still = settings.motion === false;
  // 召唤已有完整的退场动画。到时直接交给下一姿势，避免额外保留两块透明画布。
  const previous = workTransition.visible;
  if ((previous?.name === 'summon' && now >= previous.start + DURATIONS.summon) ||
      (previous?.name === 'waiting' && !waiting) || target.pose?.name === 'waiting' && previous?.name !== 'waiting')
    workTransition.reset();
  const transition = workTransition.frame(target.pose,now,still);
  const frame = {...target,pose:transition.pose};
  // 闭眼和符号眼独占眼区。睁眼状态允许表情自然播完，任务的时间轴继续前进。
  if (idleFace && !acceptsFace(idleFace,frame.pose,null)) stopIdleFace();
  if (coversNaturalBlink(frame.pose) && eyes.expressionStarted !== null) {
    eyes.cancelExpression();
    eyes.paint();
  }
  if (frame.pose?.name === 'skill' && !skillFontsRequested) {
    skillFontsRequested = true;
    void prepareReadingFonts().then(() => {
      if (statusCycle?.pose?.name === 'skill' && layout.appearance.settings.motion === false) syncStatus();
    });
  }
  const idleWeight = statusStrength();
  const weight = idleWeight * transition.weight;
  // 待机接管与工具切换可能重叠，从当前进度继续，不让道具或提示先弹回原位。
  const exitProgress = 1 - idleWeight * (1-transition.exitProgress);
  const foreground = frame.pose?.name === 'summon' ? null : frame.pose;
  updateWorkPose(foreground, now, still);
  eyes.setBlinkBlocked(coversNaturalBlink(foreground));
  statusClosed = statusClosure(foreground,now,still)*weight;
  statusWink = winkClosure(frame.pose,now,still)*weight;
  followEyelids();
  // 汗珠需要重绘，但不占用动作位置。单独出汗时仍可端起盘子、读书或合掌。
  statusBusy = !!frame.pose;
  // 停顿期间出现工作动作时只取消道具，不丢弃同一轮表情。
  if (statusBusy && idlePauseTimer && pendingProp && !idleCanOverride()) {
    pendingProp = false;
    idleCycle.resetInterval();
  }
  statusCanvas.hidden = !statusBusy && frame.sweat == null;
  drawStatusFrame(frame,now,weight,exitProgress);
  const delay = frame.sweat != null || (statusBusy && !still) ? 33
    : idlePending ? 250 : statusCycle.nextDelay(now,data,settings,frame.pose,eyesBusy);
  if (Number.isFinite(delay)) statusTimer = setTimeout(syncStatus, delay);
}

// 仅为当前可见图层分配有限大小的画布。退场从最近一次真实绘制的姿势继续。
function drawStatusFrame(frame,now,weight,exitProgress=0,release) {
  if (release == null) paintedStatus = statusCanvas.hidden ? null
    : { frame, now, strength:weight, exitProgress, closed:statusClosed, wink:statusWink };
  const still = layout.appearance.settings.motion === false;
  const summoning = frame.pose?.name === 'summon';
  const foreground = summoning ? null : frame.pose;
  // 木板铜夹会经过下眼睑。跟随实际显示的道具切层，退场时也不让阴影染到前景。
  const compacting = foreground?.name === 'compact';
  character.toggleAttribute('data-compacting',compacting && !still);
  statusCanvas.toggleAttribute('data-expanded',compacting);
  statusCanvas.toggleAttribute('data-file-prop', ['read','write','paint','compact'].includes(foreground?.name));
  codeRain.hidden = foreground?.name !== 'command';
  if (!summoning && summonRequest) hideSummon();
  if (codeRain.hidden) releaseLayer(codeRain);
  if (statusCanvas.hidden) {
    releaseLayer(statusCanvas);
    lastStaticFrame = null;
    return;
  }
  const width = statusWidth();
  const height = Math.min(EYE_ARTWORK.height, Math.ceil(layout.rect.height * Math.max(2, devicePixelRatio)));
  if (summoning) drawSummon(frame.pose, now, width, still, weight, exitProgress);
  if (still && frame.sweat != null) frame.sweatIntensity = statusCycle.sweatPeak;
  const key = still ? [frame.pose?.name, frame.pose?.closed, frame.sweat != null, frame.sweatIntensity,
    portraitArtwork, flip.value < 0, width, height, weight, magicRoom()] : null;
  if (key && lastStaticFrame && key.every((value, index) => value === lastStaticFrame[index])) return;
  lastStaticFrame = key;
  if (!statusCanvas.hidden) {
    const overlayWidth = compacting ? Math.round(width*SUMMON_WIDTH/1000) : width;
    const overlayHeight = compacting ? Math.round(width*(889+SUMMON_TOP)/1000) : height;
    if (statusCanvas.width !== overlayWidth || statusCanvas.height !== overlayHeight) {
      statusCanvas.width = overlayWidth;
      statusCanvas.height = overlayHeight;
    }
    if (!codeRain.hidden) {
      if (codeRain.width !== width || codeRain.height !== height) {
        codeRain.width = width;
        codeRain.height = height;
      }
      paintCodeRain(codeRain,foreground,now,{portrait:portraitArtwork,still,strength:weight});
    }
    paintStatus(statusCanvas, summoning ? {...frame, pose:foreground} : frame, now, {
      portrait: portraitArtwork, closed: portraitArtwork?.whiteBlink || prayerPortrait, hands: prayerHands.firstElementChild,
      clean: portraitArtwork?.whiteBlinkClean, eyeAtlas: dragonFaces.atlas,
      flipped: flip.value < 0, still, poseStrength:weight, strength:release, drop:propDrop(weight), exitProgress,
      width:layout.rect.width,
      shade:compacting && statusClosed && !shade.hidden && !shade.hasAttribute('data-masked') ? shade : null,
      compactRoom:compacting ? magicRoom() : undefined,
    });
  }
}

// 每个逻辑像素至少保留两份采样。高分屏按实际物理尺寸绘制，最多使用立绘原生分辨率。
function statusWidth() {
  return Math.min(EYE_ARTWORK.width, Math.ceil(layout.rect.width * Math.max(2, devicePixelRatio)));
}

// 只有真实鼠标消息改变目标，原生输入状态仍只在命中变化时切换。
function routeCursor(point) {
  lastCursor = point;
  packMotion.follow(point);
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
  return !femme && prayerReady && isDragonAsset(layout?.asset) && paintedAsset === layout.asset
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
  cyclingPrayer = false;
  releasingPrayer = false;
  prayerProgress = null;
  followEyelids();
  fittedPrayer = undefined;
  prayerPortrait.hidden = true;
  prayerHalf.hidden = true;
  prayerHands.hidden = true;
  prayerHands.style.opacity = '';
  delete character.dataset.expression;
}

// 带独立眼睑的画风先合成立绘，再按屏幕实际像素缩小。合掌停留时只更新手部与光效。
function paintPrayer(progress) {
  prayerProgress = progress;
  followEyelids();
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
  prayerHands.style.opacity = releasingPrayer ? String(lift) : '';
}

// 只在抬手和放手时请求动画帧，合掌停留期间只保留一次计时。
function transitionPrayer(target, exitDuration = PRAYER_EXIT) {
  clearPrayerTiming();
  if (target === 1) releasingPrayer = false;
  const from = prayerProgress;
  const started = performance.now();
  const duration = (target === 1 ? PRAYER_ENTER : exitDuration) * Math.abs(target - from);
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
      syncStatus();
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
    dragonMotion.reset();
    eyes.reset();
    prayerHands.hidden = false;
    character.dataset.expression = 'prayer';
  }
  transitionPrayer(1);
}

// 拖动、祈祷和换图时收起局部动作，呼吸与发梢由动画反馈开关控制。
function configureDragonMotion(nativeResolution = !dragonFaces.canvas.hidden) {
  const dragging = activePointer !== null && stage.dataset.gesture === 'dragging';
  const blocked = paintedAsset !== layout.asset || prayerProgress !== null || dragging;
  dragonMotion.configure(portraitArtwork, layout, blocked, activePointer !== null, nativeResolution);
}

// 眼神和收耳在同一帧合成，结束或切换表情时交回待机姿态。
function paintDragonFace(name, amount, elapsed, frame) {
  followEyelids();
  if (femme) {
    femmeStage.refreshEyes();
    return;
  }
  if (!name || amount <= 0) {
    if (dragonFaces.canvas.hidden) return;
    dragonMotion.setHeartTuck(0);
    dragonFaces.reset();
    configureDragonMotion();
    return;
  }
  if (dragonFaces.canvas.hidden) configureDragonMotion(true);
  dragonMotion.setHeartTuck(frame.tuck ?? 0);
  dragonFaces.paint(portraitArtwork, dragonMotion, name, amount, elapsed, layout.rect);
}

// 康娜用等效的中心升降响应点头和按压，原画比例与笔宽固定。镜像仍共用原来的翻转进度。
function gesturePose(swayScale = 1) {
  // 这套动作整场只允许镜像改变总矩阵，按压和切换道具不能让胸针或肩线漂移。
  if (femme) return { scaleX: flip.value, scaleY: 1, angle: 0, translateX: 0, translateY: 0 };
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
  const changingCharacter = paintedAsset !== layout.asset ||
    Boolean(layout.appearance?.pack && assetLoading && assetLoading.key !== paintedKey);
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
  configureDragonMotion();
  const pressed = activePointer !== null;
  const gazePose = gesturePose();
  const packReady = !changingCharacter && layout.appearance?.pack;
  packMotion.configure(packReady ? portraitArtwork : null, layout, pressed, gazePose);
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
  const look = isDragonAsset(model.asset) ? dragonLook(settings) : null;
  const outfit = look?.outfit;
  const kanna = model.asset === KANNA_ASSET ? kannaOutfit(settings?.kannaOutfitId) : null;
  const tone = look?.tone ?? null;
  const material = look?.artStyle ?? artStyleFor(settings, characterByAsset(model.asset)?.id);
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
  const nextMask = geometryChanged ? buildAlphaMask(dressed ?? raw, kanna && !styled) : baseMask;
  const image = nextMask.portrait ?? dressed ?? tintedDragonPortrait(raw, tone);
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
    if (nextMask.portrait) {
      image.setAttribute('role', 'img');
      image.setAttribute('aria-label', image.alt);
    }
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
  prayerHands.replaceChildren();
  if (assets.ready) prayerHands.append(prayerHandLayer(assets.hands));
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
  request.styleChange = request.outfit && model.asset === paintedAsset
    && request.outfit.id === portraitArtwork?.dataset.outfit && request.material !== activeDragonStyle;
  assetLoading = request;
  try {
    const picture = await preparePortrait(model.asset, request);
    // 材质准备完成后同时替换本体与小龙，不让旧请求重置飞行进度。
    const art = props.name === 'bonk' ? await prepareBonk(picture.raw.dataset.artStyle) : null;
    if (assetLoading !== request) return;
    if (props.name === 'bonk') {
      if (art) props.art = art;
      else stopProp();
    }
    // 角色刚切换时，手动预览可能先于动作素材到达。只接续本次请求里最后一次有效预览。
    const pending = request.expression;
    const resume = pending && pending.sequence === expressionRequest;
    const wasFemme = portraitArtwork?.dataset.outfit === FEMME;
    displayPortrait(picture, model, request);
    updateWaitBadge();
    configureEyes();
    paintCharacter();
    routeCursor(lastCursor);
    if (femme || wasFemme) {
      // 只在最新一张立绘真正提交后接续同一任务。快速切回时不用等下一次工作快照。
      assetLoading = null;
      syncShade();
      syncStatus();
    } else if (request.styleChange) {
      if (props.name === 'omurice' && !dragonFaces.canPlay('omurice')) void dragonFaces.prepare('omurice');
      paintProp();
      syncShade();
      syncStatus();
    }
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
  const nextFemme = isDragonAsset(model.asset) && !model.appearance?.pack && isFemme(model.appearance?.settings);
  if (nextFemme !== femme) {
    // 动作与衣服同一帧换代。取消旧图层、待机和解码后的回调，不销毁输入桥或重排原生窗口。
    ++expressionRequest;
    preparingFace = null;
    femmeStage.reset();
    interruptIdleAction();
    stopProp();
    stopPrayer();
    stopStatus(false, true);
    dragonFaces.reset();
    eyes.reset();
    dragonMotion.reset();
    spring.reset();
    pose = spring.pose();
    femme = nextFemme;
    character.toggleAttribute('data-femme', femme);
  }
  if (femme) model = { ...model, appearance: { ...model.appearance, settings: activeActions(model.appearance.settings) } };
  // 桌宠按应用内的各项开关播放动作，系统的减少动态效果偏好只影响界面过渡。
  const motion = model.appearance?.settings?.motion !== false;
  const immediate = !layout || model.visible === false || document.hidden || model.asset !== layout.asset || !motion;
  // 隐藏、换角色和祈祷都会作废还在解码的预览，恢复后不重播旧请求。
  if (model.asset !== layout?.asset || model.visible === false || document.hidden || model.praying
    || model.appearance?.settings?.expressionsEnabled === false) expressionRequest += 1;
  layout = model;
  const settings = model.appearance?.settings ?? {};
  const frequency = settings.idleActionBlinks ?? DEFAULT_IDLE_BLINKS;
  const faceFrequency = settings.idleFaceBlinks ?? DEFAULT_IDLE_BLINKS;
  if (idleCycle.interval !== frequency || faceCycle.interval !== faceFrequency) {
    clearTimeout(idlePauseTimer);
    idlePauseTimer = 0;
    if (idleCycle.interval !== frequency) idleCycle.setFrequency(frequency);
    if (faceCycle.interval !== faceFrequency) faceCycle.setFrequency(faceFrequency);
  }
  if (!canPreviewDragonFace() || model.appearance?.pack || settings.characterAsset) stopProp();
  if (model.visible === false || document.hidden) finishPointer(null, true);
  const request = portraitRequest(model);
  const changingStyle = request.outfit && model.asset === paintedAsset &&
    request.outfit.id === portraitArtwork?.dataset.outfit && request.material !== activeDragonStyle;
  if (!idleCycleEnabled() || (paintedKey !== request.key && !changingStyle)) {
    // 祈祷式编程可直接接过待机合掌，避免先放手再抬手。
    if (model.praying && paintedKey === request.key) cyclingPrayer = false;
    interruptIdleAction();
  }
  if (!settings.idleActionCycle || !request.outfit) {
    idleCycle.restart();
    pendingProp=false;
    stopCyclingPrayer();
    if (props.name && !props.manual) stopProp();
  }
  if (!settings.idleFaceCycle || !request.outfit) {
    faceCycle.restart();
    stopIdleFace();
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
  // 先确定这帧的闭眼姿势，首帧黑眼圈就不必按睁眼位置多绘制一次。
  syncStatus();
  syncShade();
  if (prayerProgress !== null && portraitArtwork?.whiteBlink) paintPrayer(prayerProgress);
  routeCursor(lastCursor);
  if (!flip.settled || (animation && immediate)) wakeSpring();
}

// 呼吸让整张原画轻轻起伏，头脸和脖子的比例保持不变；命中与绘制共用这个姿态。
function paintCharacter() {
  if (!layout) return;
  dragonFaces.updateMotion(portraitArtwork, dragonMotion, layout.rect);
  // 身体轻摆、脸部图层与透明点击区域共用同一变换。
  const sway = portraitFace?.pose ?? packMotion.pose;
  renderedPose = gesturePose(sway.scaleY);
  if (!femme) {
    renderedPose.translateX = bodyPose.translateX + sway.translateX;
    renderedPose.translateY = renderedPose.translateY + bodyPose.translateY + sway.translateY - layout.rect.height * dragonMotion.breath;
    renderedPose.angle = pose.angle + bodyPose.angle + sway.angle + gestureTilt * flip.value;
  } else femmeStage.refreshEyes();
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
  if (!femme) {
    stopStatus();
    stopProp();
  }
  activePointer = event.pointerId;
  // 按下不是工作快照。保留上一帧样本，不能额外把摇壶向前推进一个不足一帧的间隔。
  if (!femme) syncStatus();
  interruptIdleAction();
  menuPress = isCharacterMenuPoint(layout.asset,
    imagePoint({ x: event.clientX, y: event.clientY }, layout.rect, renderedPose))
    ? screenPoint(event) : null;
  stage.setPointerCapture(event.pointerId);
  stage.dataset.gesture = 'pressed';
  if (!femme) {
    spring.press(((event.clientX - layout.rect.x) / layout.rect.width) * 2 - 1);
    wakeSpring();
  }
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
  const settings = layout?.appearance?.settings;
  return isDragonAsset(layout?.asset) && !layout.appearance?.pack && !settings?.characterAsset &&
    (!settings?.characterId || settings.characterId === 'dragon') && paintedAsset === layout.asset
    && layout.visible !== false && !document.hidden && !layout.praying && activePointer === null
    && layout.appearance?.settings?.expressionsEnabled !== false;
}

// 两个循环只共享自然眨眼事件。计数、顺序、开关和本轮是否让位相互独立。
function idleCycleEnabled() {
  const settings = layout?.appearance?.settings;
  return !transientWork && !(layout?.mail?.count && settings?.actionWaiting === 'waiting')
    && canPreviewDragonFace() && (settings?.idleActionCycle || settings?.idleFaceCycle) && !layout.appearance.pack
    && settings.motion !== false && settings.blinkEnabled !== false
    && stage.dataset.gesture !== 'dragging'
    && portraitArtwork?.dataset.outfit === dragonLook(settings).outfit.id;
}

// 仅清理循环表情。手动表情与手持道具另有独立的生命周期。
function stopIdleFace() {
  if (!idleFace) return;
  const action = idleFace;
  idleFace = null;
  expressionRequest++;
  if (eyes.expressionName === action) {
    eyes.cancelExpression();
    eyes.paint();
    eyes.paintBody();
    eyes.scheduleBlink();
  }
}

// 仅停止动作循环发起的合掌，不打断手动祈祷或祈祷式编程。
function stopCyclingPrayer() {
  if (!cyclingPrayer) return;
  stopPrayer();
  configureEyes();
}

// 取消待机等待或动作，保留下一项的序号。
function interruptIdleAction(preserveCount = false) {
  clearTimeout(idlePauseTimer);
  idlePauseTimer = 0;
  if (!preserveCount) {
    faceCycle.resetInterval();
    idleCycle.resetInterval();
  }
  stopIdleFace();
  stopCyclingPrayer();
  if (props.name && !props.manual) stopProp();
}

// 收起道具时同时恢复蛋包饭的眯眼或降智的白眼。
function stopProp() {
  propRequest++;
  clearTimeout(propTimer);
  if (!props.name) return;
  const stunned = props.impact && eyes.expressionName === 'white-eyes';
  props.stop();
  if (stunned || eyes.expressionName === 'omurice') {
    eyes.cancelExpression();
    eyes.paint();
    eyes.scheduleBlink();
  }
  eyes.setBlinkBlocked(coversNaturalBlink(statusCycle?.pose));
  followEyelids();
}

// 道具沿用当前立绘尺寸和服饰。手部计时不依赖任务事件，也不阻塞自然眨眼。
function paintProp() {
  clearTimeout(propTimer);
  if (!props.name) return;
  const settings = layout.appearance.settings;
  const wasHit = props.impact;
  const active = props.paint({
    rect:layout.rect, portrait:portraitArtwork, closed:portraitArtwork?.whiteBlink || prayerPortrait,
    plate:dragonFaces.omurice, flipped:flip.value<0, still:settings.motion===false,
  });
  if (!active) {
    stopProp();
    syncStatus();
    return;
  }
  // 只在撞击时接管眼区。切换画风会重建眼睛，沿原时间继续，不重新计时。
  if (props.impact && (!wasHit || eyes.expressionName !== 'white-eyes')) {
    if (!wasHit) {
      stopIdleFace();
      expressionRequest++;
      eyes.cancelExpression();
    }
    eyes.showExpression('white-eyes',{source:'preview', started:props.started+BONK_HIT});
  }
  eyes.setBlinkBlocked(props.name === 'sleep' || props.impact || !!props.closure);
  followEyelids();
  propTimer = setTimeout(paintProp,33);
}

// 借用召唤的第三张立绘和已有白眼图集。资源缺失只跳过本次动作。
async function prepareBonk(style) {
  try {
    if (!originalFaces.canPlay('white-eyes') && !await originalFaces.prepare('white-eyes')) return null;
    return await summonArt(style);
  } catch {
    console.warn('小龙素材暂不可用');
    return null;
  }
}

// 先解码再接管，换角色、点击或另选动作都会使旧请求失效。
async function startProp(name, manual, handoff) {
  if (!canPreviewDragonFace() || layout.appearance.pack) return;
  const sequence = ++propRequest;
  const art = name === 'bonk' ? await prepareBonk(portraitArtwork.dataset.artStyle) : null;
  if (name === 'bonk' && !art) return;
  if (name === 'read') await prepareReadingFonts();
  else if (name === 'omurice' && !dragonFaces.canPlay(name) && !await dragonFaces.prepare(name)) return;
  if (sequence !== propRequest || !canPreviewDragonFace() || layout.appearance.pack) return;
  if (!manual && (!pendingProp || idlePauseTimer !== handoff || performance.now() > idleDue + IDLE_GRACE_MS)) return;
  if (!manual && (!idleCycleEnabled() || !layout.appearance.settings.idleActionCycle ||
    statusCycle?.protectsFeedback || (statusBusy && !idleCanOverride()) || props.manual)) return;
  // 手动切换时先等新素材就绪。自动接管已经在眨眼停顿期间退场，不重复等待。
  if (manual && layout.appearance.settings.motion !== false &&
      (actionExit || props.name || prayerProgress !== null || statusBusy && statusCycle?.stoppedAt == null)) {
    beginActionExit(() => playProp(name,true,art));
    syncStatus();
    return;
  }
  playProp(name,manual,art);
}

// 退场后只播放已解码的动作，原角色失效或手势接管时丢弃请求。
function playProp(name,manual,art) {
  if (!canPreviewDragonFace()) return;
  stopProp();
  if (prayerProgress !== null) {
    stopPrayer();
    configureEyes();
  }
  // 等字体或分身加载时若有循环表情开始，接管动作时一并收回。
  stopIdleFace();
  // 手动点动作会恢复该动作的初始眼神。后续换表情只动脸，绝不倒回道具的时间轴。
  if (manual || name === 'sleep' || name === 'prayer' || name === 'omurice') {
    ++expressionRequest;
    if (eyes.expressionStarted !== null) {
      eyes.cancelExpression();
      eyes.paint();
      eyes.paintBody();
      eyes.scheduleBlink();
    }
  }
  stopStatus(!manual);
  if (name === 'prayer') {
    // 原版合掌拥有专用的眼睑和手部图层，不再创建第二套道具或计时器。
    showPrayer();
    cyclingPrayer = !manual && prayerProgress !== null;
    return;
  }
  props.start(name,manual,art);
  if (name === 'omurice')
    eyes.showExpression(name,{source:manual?'preview':'idle'});
  paintProp();
}

// 只有真正轮到手持动作时才允许淡出工作道具；表情计时不触发淡出。
function actionCanPlay() {
  return layout.appearance.settings.idleActionCycle && !props.name && (!statusBusy || idleCanOverride());
}

// 第一次解码盘面、字体或小龙时仍保持淡出。沿用本轮允许的延迟，超时后不再抢回画面。
async function startIdleProp(name) {
  const handoff = idlePauseTimer = setTimeout(release, Math.max(0, idleDue + IDLE_GRACE_MS - performance.now()));
  // 仅清理本轮交接超时，避免清掉后续动作的等待。
  function release() {
    if (idlePauseTimer !== handoff) return;
    clearTimeout(handoff);
    idlePauseTimer = 0;
    pendingProp = false;
  }
  try { await startProp(name, false, handoff); }
  finally { release(); }
}

// 按自然眨眼分别推进表情与道具周期，结束停顿后再次检查是否让位。
function onIdleBlink() {
  if (femme) {
    if (activePointer === null && !assetLoading) femmeStage.blink();
    return;
  }
  if (actionExit || !idleCycleEnabled() || assetLoading || preparingFace || prayerProgress !== null ||
    eyes.expressionStarted !== null || dragonMotion.pokeStarted !== null || idlePauseTimer) return;
  idleFace = null;
  const settings = layout.appearance.settings;
  if (settings.idleFaceCycle && settings.idleActionCycle && !props.name) faceCycle.staggerStart(idleCycle);
  const faceDue = settings.idleFaceCycle && faceCycle.dueOnNextBlink;
  const propDue = settings.idleActionCycle && !props.name && idleCycle.dueOnNextBlink;
  if (settings.idleFaceCycle && !faceDue) faceCycle.afterBlink();
  if (settings.idleActionCycle && !props.name && !propDue) idleCycle.afterBlink();
  pendingProp = propDue && actionCanPlay();
  if (propDue && !pendingProp) idleCycle.resetInterval();
  // 读书等动作期间仍可自然眨眼。表情到点后保留计数，不启动空的停顿计时器。
  if (!pendingProp && (!faceDue || props.name)) return;
  idleDue = performance.now() + IDLE_PAUSE_MS;
  idlePauseTimer = setTimeout(() => {
    idlePauseTimer = 0;
    if (!idleCycleEnabled() || assetLoading || performance.now() > idleDue + IDLE_GRACE_MS ||
        preparingFace || prayerProgress !== null || eyes.expressionStarted !== null || eyes.blinkStarted !== null) {
      if (faceDue) faceCycle.resetInterval();
      if (pendingProp) idleCycle.resetInterval();
      return;
    }
    const s = layout.appearance.settings;
    const action = pendingProp && idleCycle.afterBlink(!actionCanPlay(),s.idleActionRandom);
    // 两种循环偶尔仍会同轮到点。只有动作实际接管时，才把表情留给下一次可用的自然眨眼。
    const face = faceDue && !action && !props.name && faceCycle.afterBlink(!s.idleFaceCycle,s.idleFaceRandom,
      name => !props.closure && !props.impact && statusCycle?.stoppedAt == null &&
        acceptsFace(name,statusCycle?.pose,null));
    if (action) void startIdleProp(action);
    if (face) {
      idleFace = face;
      void showExpression({name:face,source:'idle'},true);
    }
  }, IDLE_PAUSE_MS);
}

// 只处理主任务的自动反馈，菜单预览、循环表情和其他角色继续沿用原逻辑。
function showExpression(message, fromIdleCycle = false) {
  if (message?.outfit === FEMME && !femme) return;
  if (femme) {
    if (layout.visible === false || document.hidden || layout.appearance.settings.expressionsEnabled === false) return;
    if (assetLoading && assetLoading.key !== paintedKey) {
      assetLoading.expression = { message, sequence: ++expressionRequest };
      return;
    }
    return femmeStage.play(message);
  }
  const celebration = message?.source === 'task' && message.name === 'celebrate';
  if (celebration && (layout?.statusActivity?.turns?.length || layout?.mail?.count)) return;
  if ((celebration || ['happy','sad','stopped'].includes(message)) && canPreviewDragonFace()
    && layout.appearance.settings.motion !== false && !assetLoading &&
    (actionExit || props.name || prayerProgress !== null || paintedStatus || eyes.expressionName && eyes.expressionName !== message)) {
    beginActionExit(() => void playExpression(message));
    syncStatus();
    return;
  }
  return playExpression(message,fromIdleCycle);
}

// 短表情可互相接替；读祷文时保留合掌，后台任务不能打断。
async function playExpression(message, fromIdleCycle = false) {
  // 单桌宠汇总多个实例时，不让其中一组结束的庆祝覆盖其他组还在执行的任务。
  if (message?.name === 'celebrate' && message.source === 'task' &&
      (layout?.statusActivity?.turns?.length || layout?.mail?.count)) return;
  const name = typeof message === 'string' ? message : message?.name;
  const manual = message?.source === 'preview';
  const tool = IDLE_ACTIONS.includes(name);
  if (tool && !layout.appearance?.pack) {
    if (manual || name === 'prayer') await startProp(name,true);
    return;
  }
  if (props.name && !manual && !fromIdleCycle) stopProp();
  if (message === 'stopped') {
    if (idleFace || idlePauseTimer || cyclingPrayer) interruptIdleAction(true);
    if (!statusCycle || !layout.appearance?.settings?.statusStopped || !canPreviewDragonFace() || assetLoading) return;
    stopPrayer();
    configureEyes();
    if (eyes.expressionStarted !== null) {
      eyes.cancelExpression();
      eyes.paint();
      eyes.paintBody();
    }
    const request = ++expressionRequest;
    if (!portraitArtwork?.whiteBlinkClean && !dragonFaces.atlas) await dragonFaces.prepare('spiral-eyes');
    if (request !== expressionRequest || !statusCycle || !canPreviewDragonFace()
      || (!portraitArtwork?.whiteBlinkClean && !dragonFaces.atlas)) return;
    stopStatus();
    statusCycle.stoppedAt = Date.now();
    syncStatus();
    return;
  }
  // 主动换表情不打断状态动作。闭眼、开工和中止的特殊眼形先播完，不排队补播。
  if (manual && !isWorkAction(name) && isDragonAsset(layout.asset) && !layout.appearance?.pack) {
    if (prayerProgress !== null || props.impact || props.name === 'sleep' || coversNaturalBlink(statusCycle?.pose) || statusCycle?.stoppedAt != null) return;
    stopIdleFace();
  } else if (!fromIdleCycle) {
    stopStatus();
    if (statusCycle) statusTimer = setTimeout(syncStatus, 250);
    interruptIdleAction();
  }
  const request = ++expressionRequest;
  if (layout.praying) return;
  // 换画风、角色或服装期间不在旧立绘上播放新动作。后续换装会自然丢弃过期请求。
  if (assetLoading && assetLoading.key !== paintedKey) {
    assetLoading.expression = { message, sequence: request };
    return;
  }
  if (layout.appearance?.pack) return packMotion.play(name);
  // 菜单手势与成功反馈复用状态画布和计时器，结束后恢复最新任务而非旧画面。
  if (isWorkAction(name)) {
    stopProp();
    const automatic = message.source === 'task';
    if (!canPreviewDragonFace() || (automatic && name !== 'celebrate')) return;
    eyes.cancelExpression();
    eyes.paint();
    const start = Date.now();
    transientWork = { name, automatic, start, end: start + (name === 'celebrate' ? HAPPY_DURATION : 5000) };
    if (name === 'celebrate') eyes.showExpression('happy', { source: message.source });
    syncStatus();
    return;
  }
  // 半身立绘由同一个控制器播放和排队，表情素材取自当前角色。
  if (portraitFace) {
    portraitFace.play(name);
    return;
  }
  if (isDragonFace(name)) {
    if (!canPreviewDragonFace()) return;
    if (!dragonFaces.canPlay(name)) {
      preparingFace = request;
      try {
        if (!(await dragonFaces.prepare(name)) || request !== expressionRequest || !canPreviewDragonFace()
          || (fromIdleCycle && !acceptsFace(name,statusCycle?.pose,props.name))) return;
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
    if (portraitArtwork?.getAttribute('role') === 'img') portraitArtwork.setAttribute('aria-label', portraitArtwork.alt);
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
  bridge.onPoke((outfit) => {
    // 桥接确认轻戳之前没有任何收手或打断。迟到的旧装扮消息直接失效。
    if (femme) {
      if (!outfit || outfit === FEMME) femmeStage.poke();
      return;
    }
    if (outfit === FEMME) return;
    stopProp();
    stopStatus();
    if (statusCycle) statusTimer = setTimeout(syncStatus, 250);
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
      // 打开菜单也可能只是为了换表情，正在播放的道具留到用户选择新动作时再切换。
      if (!props.name) interruptIdleAction();
      configureEyes();
      bridge.menu(screenPoint(event));
    }
  });
  window.addEventListener('blur', () => finishPointer(null, true));
  // 窗口隐藏时同步结束翻转，重新显示不从一半继续播放。
  document.addEventListener('visibilitychange', () => applyLayout(layout));
  window.addEventListener('pagehide', () => {
    femmeStage.reset();
    clearTimeout(shadeExpiry);
    releaseShade();
    stopProp();
    stopStatus();
    interruptIdleAction();
    expressionRequest += 1;
    cancelMotionFrame(animation);
    animation = 0;
    flip.finish();
    stopPrayer();
    dragonFaces.reset();
    dragonMotion.reset();
    eyes.reset();
    sprites.destroy();
    portraitFace?.destroy();
    packMotion.configure(null, {}, false);
  });
  bridge.ready();
}

// 命中图失败时隐藏挂件并报告错误，禁止退化成一块吞掉鼠标的白色矩形。
start().catch((error) => {
  console.error('龙娘素材初始化失败：', error);
  bridge.assetError();
});
