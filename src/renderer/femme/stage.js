import { FEMME_DANCES, FEMME_FACES, FEMME_IDLE, FEMME_MANUAL } from '../../shared/femme-actions.js';
import { DEFAULT_IDLE_BLINKS, statusKey } from '../../shared/status-expressions.js';
import { EYE_ARTWORK } from '../../shared/gaze.js';
import { IdleActionCycle } from '../idle-action-cycle.js';
import { requestMotionFrame, cancelMotionFrame, dragonFrameDue } from '../motion-frame.js';
import { TIMING } from './pose.js';
import { paintFemme } from './paint.js';
import { FemmeTimeline } from './timeline.js';

// 既有插件的表情请求只转换到有相应神态的专属动作，绝不加载日常的星光和白发道具。
const EQUIVALENTS = {
  celebrate: 'success', happy: 'flushed', sad: 'failure', heart: 'flushed', 'white-eyes': 'dazed',
  'spiral-eyes': 'drowsy', omurice: 'flushed', bonk: 'dazed', sleep: 'nap', typing: 'computer', thinking: 'think',
};
const EYES_BUSY = new Set(['wink', 'success', 'prayer', 'flushed', 'nap', 'drowsy', 'dazed', ...FEMME_DANCES]);
const RESULTS = new Set(['success', 'failure', 'stopped']);
const EMPTY = { turns: [], level: 0 };

// 每个挂件各拥有一个控制器，渲染画布与设置预览共用画笔，但不共享状态或事件编号。
export class FemmeStage {
  // 不挂新的全局输入监听。通过原有眼神、透明命中和主进程事件驱动。
  constructor(character, eyes, motion, shade, onPaint) {
    this.character = character;
    this.eyes = eyes;
    this.motion = motion;
    this.shade = shade;
    this.onPaint = onPaint;
    this.timeline = new FemmeTimeline();
    this.face = new IdleActionCycle(FEMME_FACES);
    this.action = new IdleActionCycle(FEMME_IDLE);
    const canvas = this.canvas = document.createElement('canvas');
    canvas.id = 'femme-action';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.hidden = true;
    character.append(canvas);
  }

  // 换装、关闭动作、隐藏和退出都撤销旧请求和异步帧，不能在随后穿回时补播。
  reset() {
    this.unschedule();
    this.cancelIdle();
    this.face.restart();
    this.action.restart();
    this.timeline.reset();
    this.portrait = this.cycle = this.model = this.special = this.snapshot = null;
    this.hide();
  }

  // 完全静止后归还图层和眼神控制权，不在后台空转。
  hide() {
    if (this.canvas.hidden) return;
    this.canvas.hidden = true;
    this.canvas.width = this.canvas.height = 0;
    delete this.character.dataset.femmeAction;
    delete this.character.dataset.femmeTap;
    this.eyes.setBlinkBlocked(false);
    this.onPaint();
  }

  // 使用实际旋转后的透明度。耳尖、左耳的缺口和两边新露出的区域都可独立命中。
  hit({ x, y }) {
    const c = this.canvas;
    if (c.hidden) return undefined;
    if (!(x >= 0 && x < 1 && y >= 0 && y < 1)) return false;
    return c.getContext('2d').getImageData(Math.floor(x*c.width), Math.floor(y*c.height), 1, 1).data[3] > 24;
  }

  // 取消已有的帧与唤醒定时器，再以最新快照排下一帧。
  unschedule() {
    clearTimeout(this.timer);
    cancelMotionFrame(this.frame);
    this.frame = this.timer = 0;
  }

  // 入口只接收已经生效的专属设置。刷新用量、尺寸或气泡时保持手势相位。
  sync(model, portrait, cycle) {
    this.model = model;
    this.portrait = portrait;
    this.cycle = cycle;
    const s = this.settings = model.appearance.settings;
    const face = s.idleFaceBlinks ?? DEFAULT_IDLE_BLINKS;
    const action = s.idleActionBlinks ?? DEFAULT_IDLE_BLINKS;
    if (face !== this.face.interval || action !== this.action.interval) {
      this.cancelIdle();
      this.face.setFrequency(face);
      this.action.setFrequency(action);
    }
    if (!s.idleFaceCycle) this.face.restart();
    if (!s.idleActionCycle) this.action.restart();
    if (!this.permitsIdle(this.idleKind)) this.cancelIdle();
    if (s.statusTap === false && !this.timeline.tap?.manual) this.timeline.tap = null;
    this.update();
  }

  // 主进程在松手确认轻戳后才调用。已有工作姿势不被标记为播完，不占用手动预览通道。
  poke(manual = false) {
    if (!this.model || this.model.praying || this.special?.source === 'task'
      || (!manual && this.settings.statusTap === false)) return;
    const fromIdle = this.special?.source === 'idle';
    this.cancelIdle();
    this.timeline.poke(Date.now(),fromIdle);
    this.timeline.tap.manual = manual;
    this.update();
  }

  // 结果优先于手动动作。菜单可单独试演关闭的分项，但不能启用被关闭的总开关。
  play(message) {
    if (!this.model || this.model.praying) return;
    const raw = typeof message === 'string' ? message : message?.name;
    const source = message?.source ?? (['happy','celebrate','sad','stopped'].includes(raw) ? 'task' : 'dialogue');
    const name = raw === 'happy' && source === 'task' ? 'success' : EQUIVALENTS[raw] ?? raw;
    if (!FEMME_MANUAL.includes(name)) return;
    if (name === 'tap') return this.poke(true);
    if (source === 'task' && (!RESULTS.has(name) || this.settings[statusKey(name)] === false
      || this.model.mail?.count || this.model.statusActivity?.turns?.length)) return;
    if (source === 'dialogue' && this.special?.source === 'task') return;
    if (source === 'task' && this.special?.source === source && this.special.name === name) return;
    this.cancelIdle();
    const start = Date.now();
    this.special = { name, start, source, end: start + TIMING[name],
      awaitingDance: source === 'preview' && FEMME_DANCES.includes(name) };
    this.update();
  }

  // 两种待机计数互不影响。关闭自然眨眼或动态效果会立刻撤销本轮待机。
  permitsIdle(kind) {
    const s = this.settings;
    return !!this.model && s.blinkEnabled !== false && s.motion !== false && !this.model.praying
      && !(this.model.mail?.count && s.statusWaiting) && (!kind || (kind === 'face' ? s.idleFaceCycle : s.idleActionCycle));
  }

  // 清掉待机停顿和本轮演出，保留下次的顺序。
  cancelIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = 0;
    this.pendingIdle = null;
    this.idleKind = null;
    if (this.special?.source === 'idle') this.special = null;
  }

  // 舞步只在没有工作或待办时自动抽取。即便允许待机覆盖普通工作动作，也不在工作中跳舞。
  canDance() {
    // 关闭所有工具反馈后不会采集详细任务，仍要检查挂件的工作状态。
    return this.model?.appearance?.status !== 'working' && !this.model?.praying
      && !this.model?.mail?.count && !this.model?.statusActivity?.turns?.length;
  }

  // 只数眼神控制器发出的自然眨眼，举拳、歪头和合掌时的闭眼不会额外加速循环。
  blink() {
    if (!this.permitsIdle() || this.special || this.timeline.tap || this.idleTimer || this.cycle.protectsFeedback) return;
    const s = this.settings;
    if (s.idleActionCycle && s.idleFaceCycle) this.face.staggerStart(this.action);
    const canAct = !this.snapshot?.pose || s.idleOverridesStatus;
    const action = s.idleActionCycle && this.action.afterBlink(!canAct, s.idleActionRandom,
      name => !FEMME_DANCES.includes(name) || this.canDance());
    const face = !action && s.idleFaceCycle && this.face.afterBlink(!canAct, s.idleFaceRandom);
    if (!action && !face) return;
    this.idleKind = action ? 'action' : 'face';
    this.pendingIdle = action || face;
    const due = Date.now() + 900;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = 0;
      if (!this.permitsIdle(this.idleKind) || this.special || this.timeline.tap || Date.now() > due + 500
        || (this.snapshot?.pose && !this.settings.idleOverridesStatus)) return this.cancelIdle();
      const start = Date.now(), name = action || face;
      this.special = { name, source:'idle', start, end:start + TIMING[name] };
      this.update();
    }, 900);
  }

  // 真实任务始终按原来的事件编号、优先级和冷却推进。歪头只停画面，不停止接收新的状态。
  update() {
    this.unschedule();
    const now = Date.now(), model = this.model, s = this.settings;
    const data = model.statusActivity?.turns ? model.statusActivity : EMPTY;
    const waiting = !!model.mail?.count && s.statusWaiting;
    const still = s.motion === false;
    if (this.special && (now >= this.special.end || this.special.source === 'task' &&
      (waiting || data.turns.length || s[statusKey(this.special.name)] === false))) {
      if (this.special.source === 'idle') this.cancelIdle();
      this.special = null;
    }
    // 不跨任务保留旧壶的冷却。换成另一轮工作时，只让当前轮次的新道具接手。
    const turn = this.cycle.pose?.turn;
    if (turn != null && !data.turns.some(t => t.id === turn)) this.cycle.ends.delete('tool');
    // 任务在等待起舞的 900 毫秒内抵达时也要收回这一拍。
    if (FEMME_DANCES.includes(this.pendingIdle) && !this.canDance()) this.cancelIdle();
    if (this.idleKind && (waiting || this.cycle.hasNewFeedback(now, data, s, waiting)
      || this.cycle.canInterruptIdle(now, data, s))) this.cancelIdle();
    const state = this.snapshot = this.cycle.tick(now, data, s, waiting);
    if (this.special?.source === 'idle' && this.cycle.protectsFeedback) this.cancelIdle();
    if (model.praying && this.special?.source !== 'prayer') {
      this.cancelIdle();
      this.special = { name: 'prayer', start: now, end: Infinity, source: 'prayer' };
    } else if (!model.praying && this.special?.source === 'prayer') this.special = null;
    const target = this.special ?? state.pose;
    const current = this.timeline.frame(now, target, still);
    // 菜单连点换舞时，从真正入场算完整时长，上一件道具退场不能吃掉最后一拍。
    if (this.special?.awaitingDance && !current.leaving && current.name === this.special.name) {
      this.special.awaitingDance = false;
      this.special.end = now + TIMING[current.name];
    }
    const sweat = current.name === 'sweat' ? current.weight
      : still && state.sweat != null ? this.cycle.sweatPeak : state.sweatIntensity || 0;
    if (!current.name && !current.tap && !sweat) this.hide();
    else this.paint({ ...current, sweat, sweatAge: still ? 1120 : state.sweat != null ? now - state.sweat : current.age });

    // 已举起的杯子只等鼠标、眨眼和下一份状态。其它动作结束后按任务阈值唤醒。
    const held = current.name === 'waiting' && current.age >= 1450 && !current.leaving;
    if (!still && (current.tap || state.sweat != null || current.name && !held)) {
      this.nextFrame();
    } else {
      const nextStatus = this.cycle.nextDelay(now, data, s, state.pose);
      const next = Math.min(nextStatus, (this.special?.end ?? Infinity) - now,
        this.timeline.tap ? this.timeline.tap.start + TIMING.tap - now : Infinity,
        state.sweat != null ? state.sweat + TIMING.sweat - now : Infinity);
      if (Number.isFinite(next)) this.timer = setTimeout(() => this.update(), Math.max(1, next));
    }
  }

  // 跟随用户已有的自动、省电或原速帧率偏好。
  nextFrame() {
    this.frame = requestMotionFrame(time => {
      this.frame = 0;
      if (dragonFrameDue(time, this.settings.dragonFrameRate)) this.update();
      else this.nextFrame();
    });
  }

  // 静态道具没有自己的帧循环，眼球跟随、额度与自然眨眼变化时再重绘。
  refreshEyes() {
    if (this.model && !this.canvas.hidden && !this.frame && !this.painting) this.paint(this.current);
  }

  // 所有动作共用精确的底图比例和翻转矩阵。尺寸只由用户的缩放偏好决定。
  paint(frame) {
    this.current = frame;
    const { canvas, eyes, shade, model } = this;
    const scale = Math.max(2, window.devicePixelRatio);
    const width = Math.min(EYE_ARTWORK.width, Math.ceil(model.rect.width * scale));
    const height = Math.min(EYE_ARTWORK.height, Math.ceil(model.rect.height * scale));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d', {willReadFrequently:true});
    }
    this.painting = true;
    eyes.setBlinkBlocked(!!frame.tap || EYES_BUSY.has(frame.name));
    paintFemme(canvas, this.portrait, frame, {
      gaze: eyes.current, blink: eyes.blink, ears: this.motion.shifts[0] * .65,
      shade, darkness: shade.hidden ? 0 : Number(shade.style.opacity),
    });
    this.painting = false;
    canvas.hidden = false;
    const action = frame.name || (frame.tap ? 'tap' : 'sweat');
    if (this.character.dataset.femmeAction !== action) this.character.dataset.femmeAction = action;
    this.character.toggleAttribute('data-femme-tap', !!frame.tap);
    this.onPaint();
  }
}
