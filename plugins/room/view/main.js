import { newLots } from './city/places.js';
import { presentation } from './presentation.js';
import { createScene } from './scene.js';
import { STORE_VERSION } from './layout.js';
import { travelUI } from './travel.js';
import { labels } from './labels.js';
import { reducedMotion } from './motion.js';
import { panels, readClock } from './life/panels.js';
import { residents } from './life/residents.js';
import { closeModels } from './life/models.js';
import { cameraInput } from './life/camera-input.js';
import { followMenu } from './life/follow-menu.js';
import { hero } from './life/roster.js';
import { actorGestures, dragThreshold, wheelGestures, wheelPixels } from './interaction/input.js';
import { closeupCamera } from './interaction/closeup.js';
import { bindPrefs, readPrefs } from './interaction/settings.js';
import { createController } from './interaction/controller.js';
import { createEmotionState } from './interaction/emotion-state.js';
import { createInteractionSound } from './interaction/sound.js';
import { homeStore } from './decoration/storage.js';
import { decorationSession } from './decoration/session.js';
import { decorationPanel } from './decoration/panel.js';
import { mountWorld, mountById } from './decoration/mounts.js';
import { floorOf } from './decoration/placement.js';

// 隔离视图只读取属于本插件的存档和显示状态。
const api = window.officialPlugin;
// 问答文字和群号可以复制；角色名、地图与游戏控件不响应选词手势。
document.addEventListener('selectstart', (event) => {
  if (!document.getElementById('qa-page').contains(event.target)) event.preventDefault();
});
const initial = await api.load();
const copy = labels(initial.locale);
const clock = readClock(initial.save?.clock);
// 仅按固定编号查找页面元素，文案和提示一律作为纯文本写入。
const $ = (id) => document.getElementById(id);
const canvas = $('apartment');
document.documentElement.lang = initial.locale;
document.documentElement.dataset.dark = initial.dark;
for (const el of document.querySelectorAll('[data-text]')) el.textContent = copy[el.dataset.text];
// 图标用无障碍名称说明用途，不向浏览器注册悬停气泡。
for (const el of document.querySelectorAll('[data-label]'))
  el.setAttribute('aria-label', copy[el.dataset.label]);
const travel = travelUI($, copy);
let scene, curtain, ui, store, life, drag, noticeTimer;
let place = 'home',
  origin = 'home',
  level = 1,
  lastFloor = 1,
  trip = null;
let initializing = true,
  mounted = false,
  disposed = false,
  unavailable = false,
  following = false,
  visible = initial.visible !== false,
  volume = initial.volume ?? 0;
// 环境动画的会话偏好和角色生活相互独立，关掉水波、灯光及街景动画不会禁止出行。
let ambience = !reducedMotion();
let tappedDoor = false,
  firstDoorTap = false,
  pendingCommand = 0;
let recovery = null;
const contacts = new Map();
const prefs = readPrefs(initial.settings), gestures = actorGestures(), wheels = wheelGestures();
let controller, closeup, unbindPrefs, selector;
let panel, editor, beforeEdit;
let lostTarget = false;
let actorClick = false, firstActorClick = false, blurred = !document.hasFocus();
let hoverFrame = 0, hoverX, hoverY;
// 键盘与拖动共用当前场景相机。切换、返回与点击家具不改变生活进度。
const input = cameraInput({
  // 首次按下接管位置，包括尚未完成的跟随缓动。
  manual() {
    follow(false);
    scene.interrupt();
  },
  // 在当前镜头所在的地面上按真实经过时间移动。
  move: (x, z, t) => scene.active.lens.move(x, z, t),
  // Q/E 与鼠标水平环绕共用灵敏度，保留当前俯仰、焦点和缩放。
  orbit: (dx) => scene.orbit(dx, 0),
  locate,
});
// 只计算前台可观察时间。按住指针、弹窗和加载中都不进入闲置跟随。
function cameraStep(now, dt) {
  if (selector.open) selector.update();
  const blocked = !!trip || !!recovery || ui.open || selector.open || unavailable ||
    !mounted || blurred || !visible || document.hidden;
  // 离场后先释放旧目标。等手势结束、视图回到前台再定位，不让旧快照抢回镜头。
  if (lostTarget && !blocked && !drag && !input.active) return locate();
  if (!blocked && drag) respond(gestures.hold(performance.now(), actorAt));
  input.frame(now, !!drag || blocked, following && life.followTarget === hero);
  if (lostTarget) return;
  // 按住和抚摸都重置闲置计时，只有真正接管镜头时才暂停追踪。
  if (!blocked && closeup.id && !closeup.track(life.context(closeup.id), dt, drag?.owner ?? gestures.mode))
    leaveCloseup('invalid');
}
// 交互只读最近一帧真实出现的人。关闭后不增加任何场景射线查询。
function actorAt(x, y) {
  return prefs.interactionEnabled && life ? life.actorAt(x, y, closeup.id) : null;
}
// 仅在允许互动且取景成功后记录当前近景目标。
function enterCloseup(ctx) {
  if (!prefs.interactionEnabled || !prefs.interactionCloseup || !closeup.enter(ctx, following)) return false;
  canvas.dataset.closeup = ctx.id;
  return true;
}
// 复核当前角色后派发有效手势并请求重绘。
function respond(intent) {
  if (!intent || !prefs.interactionEnabled) return;
  const ctx = life.context(intent.id);
  if (!ctx) return;
  if (intent.kind === 'hold') enterCloseup(ctx);
  // 居民已在逐帧更新。表情、动作和气泡只改变动态层，镜头移动由镜头自己请求背景重绘。
  controller.accept(intent, ctx);
}
// 退出近景时清空手势，重新开始计算闲置时间。
function leaveCloseup(reason) {
  if (!closeup?.exit(lostTarget ? 'locate' : reason)) return false;
  delete canvas.dataset.closeup;
  cancel();
  activity();
  return true;
}
// 切换楼层或场景前清理近景和旧的拾取目标。
function changeView(keepIdle = false) {
  panel?.offerTrial(null);
  if (!leaveCloseup('switch')) cancel(keepIdle);
  life?.invalidate();
}
// 视图失焦、隐藏或进入面板时关闭互动音效。
function interactionVolume() {
  const active = visible && !document.hidden && !blurred && !ui?.open && !trip && !unavailable && !editor;
  controller?.setVolume(active ? volume : 0);
}
// 普通点击或按键也重新计算闲置时间，界面自身的状态刷新不参与。
function activity() {
  input.touch(performance.now());
}
// 提示和玩家指令互不阻塞，切换时清除旧消息。
function status(code = '', error = false) {
  clearTimeout(noticeTimer);
  const el = $('status');
  el.textContent = copy[code] ?? code;
  el.hidden = !code;
  el.dataset.error = error;
  if (code)
    noticeTimer = setTimeout(
      () => {
        el.hidden = true;
      },
      error ? 2400 : 1650,
    );
}
// 时钟、生活、隔墙和装修统一提交，地图和其他场所同样保留住宅草稿。
function save() {
  if (initial.probe || !store || disposed) return;
  return store.save();
}
// 来访和用户发出的行走指令不依赖镜头，手动观察也不取消它们。
function follow(value) {
  if (!value) activity();
  if (!value && !following) return;
  following = value;
  showFollow();
  life?.following(value);
}
// 让定位按钮和跟随菜单始终使用同一目标与跟随状态。
function showFollow() {
  const id = life?.followTarget ?? hero;
  $('locate').setAttribute('aria-pressed', String(following && id === hero));
  $('follow').dataset.target = id;
  $('follow').dataset.tracking = String(following);
}
// 先释放失效的跟随目标，待相机可操作时再交还龙娘。
function onFollowLost() {
  lostTarget = true;
  following = false;
  showFollow();
}
// 隐藏或遮挡时停下绘制，恢复时同尺寸也需重绘。
function playback() {
  const on = visible && !document.hidden && !ui?.open && !unavailable;
  // 只有真实隐藏或最小化才暂停页面自身的提示动效，前台角色预览仍可以正常播放。
  document.body.toggleAttribute('data-suspended', !visible || document.hidden);
  if (!on) cancel();
  interactionVolume();
  curtain.visible(on);
  if (!on && !trip && !ui?.open && !initial.probe && !unavailable) travel.loading(place);
  scene.setVisible(on);
  scene.playback(on && !trip && ambience, on && !trip && !ambience);
  life?.visible(on, volume);
}
// 加载成功后才撤下不透明遮罩。任何先前请求都不能揭掉当前页面。
function complete(request) {
  if (request !== trip) return;
  trip = null;
  travel.loading();
  playback();
  canvas.focus({ preventScroll: true });
}
// 取消挂载和场景切换。只回滚观察位置，不回滚角色生活。
function cancelTrip() {
  const current = trip;
  if (!current) return;
  scene.abandon(current.target);
  curtain.cancel();
  if (current.from !== place) {
    place = current.from;
    origin = current.origin;
    travel.display(place, origin);
    scene.visit(place);
    travel.villa(scene.villaLevel());
  }
  complete(current);
}
// 视图切换单独记录入口。目标和当前视角可以不同，避免擅自把队伍送回起点。
async function go(next, automatic = false, leave = false) {
  if (
    editor ||
    unavailable ||
    disposed ||
    (!['home', 'map', 'market', 'ramen'].includes(next) && !Object.hasOwn(newLots, next))
  )
    return;
  if (trip) {
    if (trip.target === next) return;
    if (!automatic) return;
    cancelTrip();
  }
  if (place === next) return;
  changeView();
  status();
  recovery = null;
  $('trip-error').hidden = true;
  const request = { from: place, origin, target: next };
  trip = request;
  interactionVolume();
  travel.loading(next);
  scene.playback(false);
  try {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (trip !== request) return;
    await scene.prepare(next);
    if (trip !== request) return;
    if (next === 'map') {
      origin = place;
      if (leave && life.place === place) life.openMap();
    }
    // 进入店内前准备当班邻居，沿用地图和住宅的模型缓存与取消检查。
    await life.prepare();
    if (trip !== request) return;
    place = next;
    travel.display(next, origin);
    // 初次展开看大厦街区，沿原路返回地图时保留所在街区和缩放。
    scene.visit(next);
    if (following) revealVilla();
    travel.villa(scene.villaLevel());
    if (await curtain.painted()) complete(request);
  } catch (error) {
    if (trip !== request) return;
    cancelTrip();
    follow(false);
    recovery = { next, leave };
    $('trip-error').hidden = false;
    console.warn('小屋场景加载失败', next, error);
  }
}
// 等待期间返回取消本次切换，地图返回上一处，店内返回地图。
function back() {
  if (editor) return editor.leave();
  if (unavailable || !mounted) return api.close();
  follow(false);
  life?.dismissDestination();
  if (trip) return cancelTrip();
  if (recovery) {
    dismissTripError();
    return;
  }
  if (place === 'home') return api.close();
  void go(place === 'map' ? origin : 'map');
}
$('back').onclick = back;
// 失败时保留可用的上个场景，允许继续浏览，也允许重新加载已签名的本地文件。
function dismissTripError() {
  recovery = null;
  $('trip-error').hidden = true;
}
$('close-trip-error').onclick = dismissTripError;
// 浏览器会在本次文档中记住失败的模块。先确认宿主收好了当前行程，再只重载插件文档一次。
$('retry-trip').onclick = async () => {
  const task = recovery;
  if (!task || trip || disposed) return;
  $('retry-trip').disabled = true;
  try {
    if (!(await save()) || task !== recovery || disposed) return;
    if (task.next === 'map') history.replaceState({ openMap: true, leave: task.leave }, '');
    location.reload();
  } finally {
    $('retry-trip').disabled = false;
  }
};
// 图形异常保留存档和返回键。其他工具根据当前场景自行决定是否可用。
function warning(key) {
  unavailable = !!key;
  $('warning').hidden = !key;
  $('warning').querySelector('span').textContent = copy[key] ?? '';
  $('retry').hidden = key === 'invalid';
  for (const b of document.querySelectorAll('header button:not(#back),#tools button,#pins button'))
    b.disabled = !!key;
  if (key) travel.loading();
}
function canEdit() {
  return place === 'home' && scene.current === 'home' && !trip && !recovery && !unavailable &&
    !disposed && mounted && !initial.probe && !ui.open && !selector?.open && !!life && !store.busy;
}
// 进入时只把上次确认的家具与所在层交给编辑器，人物、时钟仍用当前进度。
function enterEdit() {
  if (editor || !canEdit()) return;
  leaveCloseup('invalid');
  changeView();
  beforeEdit = { level, lastFloor, following, view: scene.active.lens.snapshot() };
  follow(false);
  const target = store.current.draft?.level ?? (level || lastFloor);
  if (target !== level) switchLevel(target, false);
  status();
  document.body.dataset.editing = 'true';
  editor = decorationSession({
    scene, canvas, store, level, panel, available: canEdit, initialPlan: life.homePlan,
    prepare: (plan) => life.prepareHome(plan),
    notice: (key) => status(key, !!key),
    close: exitEdit,
  });
  $('back').setAttribute('aria-label', copy.editExit);
  interactionVolume();
  scene.setEditing(true);
  canvas.focus({ preventScroll: true });
}
// 结束时先撤下预览和独立的可动件，再恢复进场前的楼层、构图与跟随对象。
function exitEdit(mode, trial) {
  if (!editor) return;
  editor.dispose();
  editor = null;
  panel.render(null);
  panel.resume(!!store.current.draft);
  delete document.body.dataset.editing;
  $('back').setAttribute('aria-label', copy.back);
  scene.setEditing(false);
  switchLevel(beforeEdit.level, false);
  lastFloor = beforeEdit.lastFloor;
  scene.active.lens.restore(beforeEdit.view);
  follow(beforeEdit.following);
  beforeEdit = null;
  interactionVolume();
  canvas.focus({ preventScroll: true });
  if (mode === 'applied') {
    status('editApplied');
    panel.offerTrial(trial);
  } else if (mode === 'discard') status('draftDiscarded');
  else if (mode === 'keep' && store.current.draft) status('draftSaved');
}
// 整栋剖面只供浏览。试摆时点顶部其他楼层直接搬运，落位前保留原楼层和位置。
function switchLevel(next, manual = true, preserve = false) {
  if (unavailable || editor?.busy || ![0, 1, 2, 3].includes(next) || (editor && (!next || next === level))) return;
  if (editor) stopWheel();
  else changeView(!manual && preserve);
  if (manual) follow(false);
  status();
  level = next;
  if (next) lastFloor = next;
  scene.floor(level, preserve);
  if (editor) {
    editor.floor(next, manual);
    if (!mountById.has(editor.state().selected)) scene.active.lens.top();
  }
  document.body.dataset.floor = String(next);
  for (const b of $('floors').children) b.setAttribute('aria-pressed', String(+b.dataset.level === next));
}
// 别墅的参观角度独立于当前住宅和生活层，不允许把虚拟二层当成主屋二楼。
function visitFloor(view) {
  if (trip || unavailable || !scene.villaLevel()) return;
  changeView();
  follow(false);
  scene.villaDisplay(view);
  travel.villa(scene.villaLevel());
}
// 经过点击阈值后才移动镜头，避免指挥角色时发生轻微抖动。
function stopWheel() {
  wheels.cancel();
  scene.active.lens.cancelWheel();
}
// 撤销当前手势，自动换层时可以保留闲置起点。
function cancel(keepIdle = false) {
  editor?.blur();
  cancelHover();
  stopWheel();
  selector?.close();
  input.reset(keepIdle);
  gestures.cancel();
  controller?.cancel();
  drag = null;
  clearTimeout(pendingCommand);
  for (const id of contacts.keys()) {
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  contacts.clear();
  tappedDoor = firstDoorTap = actorClick = firstActorClick = false;
  delete canvas.dataset.action;
  delete canvas.dataset.stair;
}
// 以两个接触点间的距离计算缩放。
function span() {
  const [a, b] = contacts.values();
  return Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
}
// 门、楼梯和地标优先于普通场景的互动点。
function target(x, y) {
  return scene.destination(x, y) ?? life?.hit(place, level, x, y) ?? null;
}
// 悬停只改变可点击指针和地图地标的显示优先级，不生成家具、门和楼梯的浮动文字。
function hover(via) {
  if (place === 'map') travel.highlight(via);
  const stair = typeof via === 'number' || (typeof via === 'string' && via.startsWith('villa-'));
  const key = stair ? 'stair' : 'action', other = stair ? 'action' : 'stair';
  if (canvas.dataset[other] !== undefined) delete canvas.dataset[other];
  if (!via) {
    if (canvas.dataset[key] !== undefined) delete canvas.dataset[key];
  } else if (canvas.dataset[key] !== String(via)) canvas.dataset[key] = via;
}
// 触控板或高回报率鼠标一帧内可能送来多次移动。悬停只用最后一点，正式按下仍立即精测。
function cancelHover() {
  editor?.leaveCanvas();
  if (hoverFrame) cancelAnimationFrame(hoverFrame);
  hoverFrame = 0;
}
// 只处理当前可见场景最近一次的悬停位置。
function showHover() {
  hoverFrame = 0;
  if (!disposed && mounted && !drag && !trip && !unavailable && visible && !document.hidden && !ui.open)
    hover(target(hoverX, hoverY));
}
// 将点选地标交给行走系统，与点击实体建筑使用同一条路径。
function direct(via, x, y) {
  if (place === 'map') {
    life?.travel(via, x, y);
  } else if (via) {
    // 给别层的家具下指令时仍可留在原地看着龙娘走来。
    life?.interact(via);
  }
}
// 按下时只记录手势，松开后才区分右键取消与拖动镜头。
function down(e) {
  if (editor) return editor.down(e);
  cancelHover();
  tappedDoor = false;
  actorClick = false;
  clearTimeout(pendingCommand);
  if (trip || unavailable || !mounted) return;
  if (!closeup.id) scene.interrupt();
  e.preventDefault();
  canvas.focus({ preventScroll: true });
  canvas.setPointerCapture(e.pointerId);
  const x = e.clientX,
    y = e.clientY,
    pan = e.button !== 0 || e.shiftKey;
  contacts.set(e.pointerId, { x, y });
  if (contacts.size > 1) {
    gestures.cancel();
    controller?.cancel();
    drag = { owner: 'pinch', span: span() };
    return;
  }
  // 只有地图小牌能指定地点。画布的同名属性记录角色当前使用的家具，不能覆盖这次射线拾取。
  const pin = place === 'map' && e.currentTarget !== canvas ? e.currentTarget.dataset.destination : null;
  const pressedAt = performance.now();
  const actor = !pan && !pin ? actorAt(x, y) : null;
  if (actor) {
    hover(null);
    actorClick = true;
  }
  const canHold = e.pointerType === 'touch' && actor && prefs.interactionCloseup &&
    !closeup.id && life.context(actor.id)?.closeup;
  gestures.begin(actor, x, y, pressedAt, canHold);
  drag = {
    x,
    y,
    id: e.pointerId,
    pan,
    pin,
    right: e.button === 2,
    via: pan || actor ? null : (pin ?? target(x, y)),
    travel: 0,
  };
  // 按下可能早于这一帧的悬停回调，双击门和楼梯必须读到按下位置的状态。
  if (!pan && !actor && !pin && e.pointerType === 'mouse') hover(drag.via);
}
// 拖动后退出自动跟随。普通地图拖动平移，室内拖动环绕。
function slide(e) {
  if (editor) return editor.move(e);
  const x = e.clientX,
    y = e.clientY;
  if (!drag) {
    if (!unavailable && !trip && mounted && e.pointerType === 'mouse') {
      hoverX = x;
      hoverY = y;
      if (!hoverFrame) hoverFrame = requestAnimationFrame(showHover);
    }
    return;
  }
  if (!contacts.has(e.pointerId)) return;
  contacts.set(e.pointerId, { x, y });
  if (contacts.size > 1) {
    follow(false);
    const next = span();
    scene.magnify(next / drag.span);
    drag.span = next;
    return;
  }
  if (drag.id !== e.pointerId) return;
  drag.travel += Math.hypot(x - drag.x, y - drag.y);
  const motion = gestures.move(x, y, drag.travel, performance.now());
  if (motion?.owner === 'actor') {
    if (motion.intent) respond(motion.intent);
    else if (motion.dx != null) controller.stroke(motion.dx, motion.dy, performance.now());
  } else if (drag.travel >= dragThreshold) {
    drag.owner = 'camera';
    follow(false);
    // 右键拖动在住宅、地图和店内都平移，地图上的 Shift + 左键依旧可以环绕。
    if (drag.right || (place === 'map' ? !drag.pan : drag.pan)) scene.pan(x - drag.x, y - drag.y);
    else scene.orbit(x - drag.x, y - drag.y);
  }
  drag.x = x;
  drag.y = y;
}
// 松手仍命中同一个物件才发出动作。重复点击的第二下留给镜头。
function up(e) {
  if (editor) return editor.up(e);
  if (!contacts.delete(e.pointerId)) return;
  const gesture = drag;
  if (gesture?.id !== e.pointerId || e.type !== 'pointerup') {
    cancel();
    return;
  }
  drag = null;
  const x = e.clientX, y = e.clientY;
  const result = gestures.release(x, y, performance.now(), actorAt);
  if (result) {
    respond(result.intent);
    if (result.stroke) controller.endStroke(performance.now());
    return;
  }
  scene.request();
  // 只有完整的右键单击能取消。拖动、双指操作、失焦与丢失捕获仍只控制镜头。
  if (gesture.travel >= dragThreshold) return;
  if (gesture.right) {
    if (leaveCloseup('manual')) return;
    if (!trip && !ui.open) life?.cancelActivity();
    return;
  }
  if (gesture.pan) return;
  if (!gesture.pin && actorAt(x, y)) {
    actorClick = true;
    return;
  }
  const via = gesture.pin ?? target(x, y);
  if (via !== gesture.via) return;
  if (typeof via === 'string' && via.startsWith('villa-')) visitFloor(via.slice(6));
  else if (via === 'door') tappedDoor = true;
  else if (typeof via === 'number') switchLevel(via);
  else if (place === 'map') direct(via, x, y);
  else if (via) {
    // 留出双击聚焦的识别时间，双击与拖动都不能额外指挥人物。
    pendingCommand = setTimeout(() => {
      if (!trip && !disposed && !drag && !ui.open) direct(via, x, y);
    }, 223);
  }
}
// 返回缓存的别墅也可能仍在看二层或外观，定位首层人物时一起收回剖面。
function revealVilla() {
  if (life?.place === place && ['2', 'outside'].includes(scene.villaLevel())) {
    scene.villaDisplay('1');
    travel.villa(scene.villaLevel());
  }
}
// 再次确认所选人物仍在场，再退出近景并定位。
function selectFollow(id, normal = true) {
  if (editor || !life || trip || unavailable || !mounted) return false;
  const changed = life.followTarget !== id || lostTarget;
  if (!life.selectFollow(id)) return false;
  const wasClose = leaveCloseup('locate');
  lostTarget = false;
  input.reset();
  revealVilla();
  follow(true);
  life.locate(normal || changed || wasClose);
  return true;
}
// 原定位键、失去目标和前台闲置均回龙娘。
function locate() {
  selectFollow(hero, false);
}
// 按钮和快捷键共用同一个房门动作。自动迎客期间不反向关门。
function door() {
  if (!life?.doorBusy()) scene.toggleDoor();
}
// 子页面优先返回，避免同一次 Esc 继续触发离店、离开地图或关闭插件。
function keyboard(e) {
  if (selector?.open || e.isComposing || e.defaultPrevented || (e.repeat && e.key === 'Escape')) return;
  if (ui?.open) {
    if (e.key === 'Escape') ui.closePage();
    return;
  }
  if (editor) {
    if (editor.busy) return;
    if (panel.keyboard(e)) return;
    if (e.target.closest?.('select,input,textarea,[contenteditable=true]')) return;
    editor.keyboard(e);
    if (!editor || editor.dragging || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Home') {
      scene.home();
      refreshWallHint();
    }
    if (e.key === '+' || e.key === '-') scene.zoomBy(e.key === '+' ? 1.18 : 0.85);
    return;
  }
  if (e.key === 'Escape') {
    if (leaveCloseup('manual')) {
      e.preventDefault();
      return;
    }
    if (drag || contacts.size) {
      e.preventDefault();
      cancel();
    } else back();
    return;
  }
  if (!mounted || unavailable || trip || contacts.size || e.ctrlKey || e.altKey || e.metaKey) return;
  if (!visible || document.hidden || disposed) return;
  if (input.press(e, performance.now())) return;
  if (place === 'home' && level === 1 && e.code === 'KeyF' && !e.repeat) return door();
  if (e.key === 'Home') {
    follow(false);
    scene.home();
    return;
  }
  if (e.key === '+' || e.key === '-') {
    follow(false);
    scene.zoomBy(e.key === '+' ? 1.18 : 0.85);
    return;
  }
  const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (delta) {
    e.preventDefault();
    follow(false);
    scene.orbit(delta[0] * 9, delta[1] * 9);
  }
}
// 断开旧帧后，重新按当前视口尺寸准备可见画面。
async function refresh() {
  if (!scene || disposed || unavailable || ui?.open) return;
  playback();
  if (initializing || trip || !visible || document.hidden) return;
  if (!mounted) travel.loading(place);
  const success = await curtain.painted();
  if (!success || disposed || trip) return;
  mounted = true;
  document.body.dataset.painted = 'true';
  travel.loading();
  if (editor) $('back').setAttribute('aria-label', copy.editExit);
  life?.start();
}
// 镜头动画结束时刷新一次俯视引导。静止时不轮询，也不改变挂件位置。
function refreshWallHint() {
  if (!editor || !mountById.has(editor.state().selected)) return;
  if (scene.active.lens.moving) requestAnimationFrame(refreshWallHint);
  else editor.refreshWallHint();
}
// 隔离插件内的交互与宿主事件绑定。
function bind() {
  // 按存档初始化隔墙选项，保存期间避免重复提交或被旧回执覆盖。
  const walls = $('wall-mode').children;
  function renderWalls() {
    scene.walls(store.wallMode);
    for (const button of walls) {
      button.disabled = false;
      button.setAttribute('aria-pressed', String(button.dataset.walls === store.wallMode));
    }
  }
  renderWalls();
  // 等待宿主保存完成再切换画面，失败时保持原选项。
  for (const button of walls) button.onclick = async () => {
    if (button.disabled || button.dataset.walls === store.wallMode) return;
    for (const item of walls) item.disabled = true;
    await store.setWallMode(button.dataset.walls);
    if (!disposed) renderWalls();
  };
  travel.display('home', origin);
  travel.loading('home');
  panel = decorationPanel({
    $, copy, canvas,
    enter: enterEdit,
    exit: (mode) => editor?.leave(mode),
    trial: (id) => {
      if (editor || !canEdit() || !floorOf(store.current, id)) return;
      locate();
      life.interact(id);
    },
    // 选中已摆出的实例只移动视角。收纳中的实例由编辑会话在落位时更新归属。
    locate: (id) => {
      const target = editor && floorOf(editor.state(), id);
      if (!target) return;
      editor.cancel();
      if (target !== level) switchLevel(target, false);
      editor.command('select', id);
      const mount = mountWorld(editor.state().mounts[id]);
      scene.active.lens.reveal(mount ?? scene.groups.get(id).position, mount?.yaw);
      if (mount) refreshWallHint();
      canvas.focus({ preventScroll: true });
    },
    transfer: (id, e) => {
      if (!editor || floorOf(editor.state(), id) !== 0) return;
      editor.command('take', id);
      editor.down(e);
    },
    run: (action, id) => editor?.command(action, id),
  });
  panel.resume(!!store.current.draft);
  ui = panels($, copy, initial.locale, clock, {
    // 设置与顶栏共用场景灯光。
    light: (mode) => scene.light(mode),
    save,
    // 进入子页面就停绘，返回时按最新尺寸和光照恢复同一个场景。
    pageChanged: () => {
      cancel();
      if (ui.open) playback();
      else void refresh();
    },
  });
  // 主动打开地图时保留来源，稍后可单独返回观察。
  $('map').onclick = () => {
    follow(false);
    void go('map', false, true);
  };
  // 首帧的按钮样式和无障碍状态取自同一份自由视角状态，重入时也不会误报跟随。
  showFollow();
  $('locate').onclick = locate;
  // 键盘浏览地点时暂时解除跟随，避免两种视角争夺镜头。
  travel.bindFocus((id) => {
    follow(false);
    scene.reveal(id);
  });
  // 地名牌与画布同样识别拖动、多指以及键盘激活。仅点击时真正更改行程。
  for (const b of travel.buttons) {
    b.onpointerdown = down;
    // 指针点击已经由拖动手势处理，键盘确认只补发一次。
    b.onclick = (e) => {
      if (e.detail === 0 && !trip && place === 'map') direct(b.dataset.destination);
    };
    // 地名牌上的右键沿用地图的取消和平移手势，不唤出浏览器菜单。
    b.oncontextmenu = (e) => e.preventDefault();
    b.addEventListener('wheel', wheel, { passive: false });
  }
  // 别墅的按钮只改变参观角度，不影响住宅层级。
  for (const b of $('villa-floors').children) b.onclick = () => visitFloor(b.dataset.villa);
  // 楼层按钮只切换观察对象。
  for (const b of $('floors').children) b.onclick = () => switchLevel(+b.dataset.level);
  // 回正后保持自由观察，闲置满三十秒后再跟随。
  $('home').onclick = () => {
    if (editor?.dragging || editor?.busy) return;
    follow(false);
    scene.home();
    refreshWallHint();
  };
  // 叠层状态先进入上次的单层，再切到俯视。
  $('top').onclick = () => {
    if (editor?.dragging || editor?.busy) return;
    follow(false);
    if (place === 'home' && !level) switchLevel(lastFloor);
    scene.top();
    refreshWallHint();
  };
  // 放大按钮采用以画面中心为准的缓动。
  $('plus').onclick = () => {
    if (editor?.dragging || editor?.busy) return;
    follow(false);
    scene.zoomBy(1.24);
  };
  // 缩小同样只改变相机，不移动角色。
  $('minus').onclick = () => {
    if (editor?.dragging || editor?.busy) return;
    follow(false);
    scene.zoomBy(0.85);
  };
  canvas.onpointerdown = down;
  canvas.onpointermove = slide;
  // 触屏抬手也会触发 pointerleave，保留刚刚点开的墙面。
  canvas.onpointerleave = (e) => { if (!editor || e.pointerType !== 'touch') cancelHover(); };
  canvas.onpointerup = canvas.onpointercancel = canvas.onlostpointercapture = up;
  // 右键拖动由相机处理，不弹出浏览器菜单。
  canvas.oncontextmenu = (e) => e.preventDefault();
  // 双击门扇时仅第一次点击改变开合。
  canvas.onclick = (e) => {
    if (editor) return;
    if (e.detail <= 1) firstActorClick = actorClick;
    if (actorClick) {
      firstDoorTap = tappedDoor = false;
      return;
    }
    if (e.detail <= 1) {
      firstDoorTap = tappedDoor;
      if (tappedDoor && !trip && !unavailable) {
        door();
        hover('door');
      }
    }
    tappedDoor = false;
  };
  // 双击优先聚焦，取消第一次点击暂存的家具指令。
  canvas.ondblclick = (e) => {
    if (editor) return;
    clearTimeout(pendingCommand);
    if (actorClick || firstActorClick) return;
    if (
      (!level && place === 'home') ||
      drag ||
      trip ||
      unavailable ||
      canvas.dataset.stair ||
      place === 'map'
    )
      return;
    const atDoor = place === 'home' && level === 1 && (firstDoorTap || canvas.dataset.action === 'door');
    follow(false);
    // 楼号和电梯门高于地板，优先用实体命中结果，避免射线延长后越过楼板。
    const lift = place === 'home' && level === 1 && target(e.clientX, e.clientY) === 'lift';
    scene.focus(e.clientX, e.clientY, lift ? 'lift' : atDoor);
  };
  // 只在滚动起点精测一次。累积期间如原人物或场景失效，退回普通缩放。
  function wheelTarget(x, y) {
    if (editor || closeup.id || !prefs.interactionCloseup || place === 'map') return null;
    const hit = actorAt(x, y);
    const ctx = hit && life.context(hit.id);
    return ctx?.closeup ? { id: ctx.id, p: ctx.p, generation: ctx.generation } : null;
  }
  // 滚动达到阈值后再次核对目标身份与场景。
  function wheelEnter(target) {
    const ctx = life.context(target.id);
    return !!ctx && ctx.p === target.p && ctx.generation === target.generation && enterCloseup(ctx);
  }
  // 滚轮只交给镜头，不生成点击、情绪、音效或暂停令牌。地图小牌沿用场景缩放。
  function wheel(e) {
    const pixels = wheelPixels(e, canvas.clientHeight);
    if (!pixels) return;
    e.preventDefault();
    if (editor?.dragging || editor?.busy) return;
    if (!closeup || drag || trip || recovery || unavailable || !mounted || ui.open || selector?.open ||
        !visible || document.hidden)
      return;
    // 嵌入视图挂载时可能还没取得焦点。首次有效输入也能恢复，滚轮不唤醒音频设备。
    resumeFocus();
    if (blurred) return;
    const now = performance.now();
    input.touch(now);
    const step = wheels.scroll(pixels, e.clientX, e.clientY, now, wheelTarget, wheelEnter);
    if (!step) return;
    follow(false);
    if (!scene.active.lens.wheelBy(step.pixels, step.x, step.y, now)) leaveCloseup('manual');
  }
  canvas.addEventListener('wheel', wheel, { passive: false });
  // 视图重新获得焦点后恢复输入和互动音量。
  function resumeFocus() {
    if (blurred && document.hasFocus()) {
      blurred = false;
      input.reset();
      interactionVolume();
    }
  }
  // 只响应小屋自身的手势，不注册任何全局键盘或桌面监听。
  function primeBell() {
    if (visible && !document.hidden && !disposed && !unavailable) {
      resumeFocus();
      if (editor) return;
      life?.prime();
      if (!ui.open && !trip) controller?.prime();
    }
  }
  document.addEventListener('pointerdown', primeBell, { capture: true, passive: true });
  document.addEventListener('keydown', primeBell, true);
  document.addEventListener('pointerdown', stopWheel, true);
  document.addEventListener('keydown', stopWheel, true);
  document.addEventListener('keydown', keyboard);
  document.addEventListener('keydown', activity, true);
  document.addEventListener('pointerdown', activity, true);
  document.addEventListener('pointermove', activity, { passive: true });
  // 抬键与失焦始终生效，即使此时弹出了设置。
  document.addEventListener('keyup', (e) => input.release(e, performance.now()), true);
  window.addEventListener('blur', () => {
    blurred = true;
    cancel();
    interactionVolume();
  });
  window.addEventListener('focus', () => {
    blurred = false;
    input.reset();
    interactionVolume();
  });
  // 在系统降低动态效果时暂停城市装饰，行走指令仍能执行。
  // 设置开关不占据地图视野，下一次会话重新尊重系统偏好。
  function toggleBackground(value) {
    ambience = value;
    $('ambient').setAttribute('aria-checked', String(value));
    playback();
  }
  $('ambient').setAttribute('aria-checked', String(ambience));
  // 单独暂停环境特效，不停止居民的生活时钟。
  $('ambient').onclick = () => toggleBackground(!ambience);
  // 系统动态效果偏好有变化时同步当前页面。
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () =>
    toggleBackground(!reducedMotion()),
  );
  let interruptedSave = null;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    interruptedSave ??= store.publishing;
    exitEdit();
    changeView();
    trip = null;
    curtain.cancel();
    warning('graphics');
    playback();
  });
  canvas.addEventListener('webglcontextrestored', async () => {
    // 丢失上下文可能发生在宿主写入中途。等应用或放弃有了结果，再交还画面和生活时钟。
    if (interruptedSave) {
      await interruptedSave;
      if (disposed || canvas.getContext('webgl2').isContextLost()) return;
      interruptedSave = null;
      const { layout, floors, mounts, draft } = store.current;
      scene.place(layout, floors, mounts);
      panel.resume(!!draft);
    }
    warning(null);
    scene.recover();
    mounted = false;
    void refresh();
  });
  window.addEventListener(
    'pagehide',
    () => {
      // 已隐藏的视图不会再触发一次可见性切换，离开前补记冻结后的时间戳。
      if (editor && (!visible || document.hidden)) void save();
      exitEdit();
      changeView();
      unbindPrefs?.();
      controller?.close();
      life?.visible(false, 0);
      disposed = true;
      trip = null;
      clearTimeout(noticeTimer);
      curtain.cancel();
      ui.dispose();
      life?.dispose();
      closeModels();
      scene.dispose();
    },
    { once: true },
  );
  document.addEventListener('visibilitychange', () => {
    ui.visible(visible && !document.hidden);
    if (document.hidden) playback();
    else void refresh();
  });
  api.onState((state) => {
    if (disposed) return;
    document.documentElement.dataset.dark = state.dark;
    visible = state.visible !== false;
    volume = state.volume ?? volume;
    if (!visible) cancel();
    ui.visible(visible && !document.hidden);
    if (visible && !ui.open) void refresh();
    else playback();
  });
}
// 只有正式页面需要等待首帧。安装试运行只迁移布局副本，不创建访客或推进存档。
async function start() {
  // 重试重新创建图形上下文，保留最后一次成功存档。
  $('retry').onclick = () => location.reload();
  try {
    store = homeStore(initial.save, {
      clock, write: (value) => api.save(value), life: () => life?.snapshot(),
      failed: () => { if (!disposed) status('failed', true); },
    });
  } catch (error) {
    if (initial.probe) throw error;
    warning('invalid');
    await api.ready();
    return;
  }
  if (!canvas.getContext('webgl2', { antialias: true, powerPreference: 'low-power' })) {
    warning('graphics');
    await api.ready();
    return;
  }
  const { layout, floors, mounts } = store.current;
  scene = createScene(canvas, layout, travel.project, $('room-edit-panel'));
  scene.place(layout, floors, mounts);
  curtain = presentation(
    canvas,
    () => scene.present(),
    () => {
      warning('graphics');
      playback();
    },
  );
  bind();
  switchLevel(1, false);
  scene.draw();
  scene.setVisible(visible && !document.hidden);
  curtain.visible(visible && !document.hidden);
  // 安装试运行写入完整的新版住宅副本，同时原样保留旧档的时钟和角色进度。
  if (initial.probe && initial.save && initial.save.version !== STORE_VERSION)
    await api.save({ ...initial.save, version: STORE_VERSION, layout, floors, mounts });
  await api.ready();
  if (initial.probe) {
    initializing = false;
    mounted = true;
    travel.loading();
    return;
  }
  // 宿主已收到页面回执。真实角色、离线进度和目标场景仍在加载层后准备，避免窗口尚未挂载时等待帧。
  try {
    controller = createController({ emotion: createEmotionState(), sound: createInteractionSound() });
    closeup = closeupCamera(scene, follow);
    controller.configure(prefs);
    unbindPrefs = bindPrefs($, api, prefs, () => {
      stopWheel();
      if (!prefs.interactionEnabled || !prefs.interactionCloseup) leaveCloseup('invalid');
      if (!prefs.interactionEnabled) cancel();
      controller.configure(prefs);
      interactionVolume();
    }, () => status('interactionFailed', true));
    life = residents(scene, layout, initial, {
      floors,
      mounts,
      controller,
      $,
      canvas,
      save,
      go,
      onFollowLost,
      camera: cameraStep,
      journey: travel.journey,
      // 模型请求可能早于镜头到店。取消切换后，已过期的请求不再挂载。
      viewing: () => trip?.target ?? scene.current,
      farewell: copy.farewell,
      labelSpace: travel.labelSpace,
      show: switchLevel,
      status,
      // 指针按住时暂停镜头跟随，生活时钟仍会走。
      dragging: () => !!drag || lostTarget || !!selector?.open,
      // 未准备好的画面不接收生活事件。
      busy: () => !!trip || initializing || disposed || unavailable || !mounted,
    });
    selector = followMenu($, initial.locale, life, selectFollow, () => input.reset());
    scene.connect(life);
    if (life.place !== 'home') {
      origin = life.origin;
      place = life.place;
      travel.loading(place);
      await scene.prepare(place);
      travel.display(place, origin);
      scene.visit(place);
      travel.villa(scene.villaLevel());
    } else if (life.level !== level) switchLevel(life.level, false);
    scene.toggleDoor(life.door);
    await life.prepare();
    initializing = false;
    await refresh();
    // 重试地图只恢复地图入口，不接收存储里的任意导航地址。
    if (history.state?.openMap === true) {
      const leave = history.state.leave === true;
      history.replaceState(null, '');
      if (place !== 'map') {
        follow(false);
        await go('map', false, leave);
      }
    }
  } catch (error) {
    initializing = false;
    const invalid = error.message === '小屋生活存档不完整';
    warning(invalid ? 'invalid' : 'previewWait');
    playback();
    if (!invalid) console.error(error);
  }
}
await start();
