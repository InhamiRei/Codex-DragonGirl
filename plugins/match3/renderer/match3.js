import { locale, t } from '../../../src/shared/i18n.js';
import { SIZE, PIECES, ROW, COLUMN, AREA, DRAGON, adjacent, canActivate, levelProgress } from '../shared/match3.js';
import { paintMatch3Effects } from './match3-effects.js';

const assets = '../../plugins/match3/assets/images/';
const spriteNames = [...PIECES, 'dragon-dash', 'dragon-dash-vertical', 'dragon-girl', 'sun-seal'];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const dragSlop = 4;
const swipeFraction = .32;

// 相邻棋格共用边界时，边界坐标只归入其中一格。
function inSpan(value, start, end) {
  return value >= start && value < end;
}

// 普通宝石只有四种，龙娘头像仅用作五连道具。
function pieceName(piece) {
  if (piece === DRAGON) return 'dragon-girl';
  if (piece === AREA) return 'sun-seal';
  if (piece >= ROW) return 'dragon-dash';
  return PIECES[piece];
}

// 拖动和交换动画使用同一组偏移，邻格从相反方向移动。
function swapTransform(pair, spriteIndex, fraction) {
  const direction = spriteIndex ? -fraction : fraction;
  return 'translate(' + pair.x * direction + 'px, ' + pair.y * direction + 'px)';
}

// 主动取消动画也应解除播放等待，旧会话的继续处理由调用方拦住。
function finished(animations) {
  return Promise.all(animations.map(animation => animation.finished.catch(() => {})));
}

// 管理窗口只收集操作并回放结果，主进程拥有唯一的可续玩棋局。
export class Match3View {
  // 棋格只创建一次，棋子更新时不重建按钮或打断键盘焦点。
  constructor(command, sound) {
    this.command = command;
    this.sound = sound;
    this.root = document.querySelector('#match3');
    this.board = document.querySelector('#match3-board');
    this.effects = document.querySelector('#match3-effects');
    this.status = document.querySelector('#match3-status');
    this.feedback = document.querySelector('#match3-feedback span');
    this.restart = document.querySelector('#match3-restart');
    this.score = document.querySelector('#match3-score');
    this.level = document.querySelector('#match3-level');
    this.points = document.querySelector('#match3-points');
    this.progress = document.querySelector('#match3-progress');
    this.dialog = document.querySelector('#match3-confirm');
    this.bossSwitch = document.querySelector('#match3-boss-mode');
    this.bossCover = document.querySelector('#match3-boss-cover');
    this.bossProgress = document.querySelector('#match3-boss-progress');
    this.bossPercent = document.querySelector('#match3-boss-percent');
    // Esc 在棋盘页最先处理，遮罩开启后仍可用同一快捷键恢复。
    document.addEventListener('keydown', event => this.handleBossKey(event), true);
    this.bossSwitch.onchange = () => void this.saveBossMode();
    this.bossCover.oncancel = event => {
      event.preventDefault();
      this.closeBossCover();
    };
    this.generation = 0;
    this.animations = new Set();
    this.tiles = Array.from({ length: SIZE * SIZE }, (_, index) => this.createTile(index));
    this.board.prepend(...this.tiles);

    // 连消中途可能首次出现某种道具，进入棋盘时就把八张素材解码。
    this.artwork = new Map(spriteNames.map(name => {
      const image = new Image();
      image.src = assets + name + '.webp';
      return [name, image];
    }));
    this.artReady = Promise.allSettled([...this.artwork.values()].map(image => image.decode()));

    // 动效偏好改为减少时，立刻清掉正在移动的图案和光效。
    reducedMotion.addEventListener('change', () => { if (reducedMotion.matches) this.clearMotion(); });
    // 保存错误时重试读档，正常情况下由用户确认后才重开。
    this.restart.onclick = () => {
      if (this.revision) this.dialog.showModal();
      else void this.request('match3-open');
    };
    // Escape 与取消都不可复用上次确认的返回值。
    this.dialog.onclose = () => {
      if (this.dialog.returnValue === 'restart' && this.revision) void this.request('match3-restart');
      this.dialog.returnValue = '';
    };
  }

  // 设置保存在当前插件实例中，与棋局、总分以及其他系统设置互不影响。
  async saveBossMode() {
    const session = this.session;
    const enabled = this.bossSwitch.checked;
    this.bossSwitch.disabled = true;
    try {
      const result = await this.command('match3-boss-mode', { session, enabled });
      if (this.session === session) this.bossSwitch.checked = result.enabled;
    } catch {
      if (this.session === session) {
        this.bossSwitch.checked = !enabled;
        this.notice([[t('match3.bossModeError'), 1400]]);
      }
    } finally {
      if (this.session === session) this.bossSwitch.disabled = !this.revision;
    }
  }

  // 只在实际游戏会话中响应 Esc，长按键盘不会反复切换遮罩。
  handleBossKey(event) {
    if (event.key !== 'Escape' || (!this.bossCover.open && (!this.session || !this.bossSwitch.checked))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.repeat) return;
    if (this.bossCover.open) this.closeBossCover();
    else this.openBossCover();
  }

  // 用顶层模态遮住整个管理窗口，取消尚未提交的拖动并停止游戏声音。
  openBossCover() {
    this.clearDragOffset(this.takeDrag()?.pair);
    this.cancelRecoil();
    this.sound.stopEffects('match3');
    this.bossCover.showModal();
    const started = Date.now();
    // 模拟更新每 2.5 秒前进一步，达到 99% 后停止，始终等待 Esc 恢复。
    const update = () => {
      const value = Math.min(99, Math.floor(Math.max(0, Date.now() - started) / 2500));
      this.bossProgress.value = value;
      this.bossPercent.textContent = value + '%';
      if (value === 99) clearInterval(this.bossTimer);
    };
    update();
    this.bossTimer = setInterval(update, 500);
  }

  // 只有离开棋盘才退出遮罩，最小化恢复时仍然保留防老板模式。
  leave() {
    this.closeBossCover();
  }

  // 解除遮罩时恢复原页面，离开游戏也会回收计时器，不发起任何真实软件更新。
  closeBossCover() {
    clearInterval(this.bossTimer);
    if (this.bossCover.open) this.bossCover.close();
  }

  // 已经结算的棋局可以在遮罩下面完成回放，期间不补播游戏短音。
  playSound(cue, delay) {
    if (!this.bossCover.open) void this.sound.playEffect('match3', cue, delay);
  }

  // 棋格保留原生按钮语义，移动的只有内部图案。
  createTile(index) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.tabIndex = index ? -1 : 0;
    tile.setAttribute('aria-pressed', 'false');
    tile.classList.toggle('match3-tint', (index % SIZE + Math.floor(index / SIZE)) % 2 === 1);
    const sprite = document.createElement('span');
    sprite.className = 'match3-sprite';
    const image = new Image();
    image.alt = '';
    image.draggable = false;
    sprite.append(image);
    tile.append(sprite);
    // 从鼠标切换到键盘时，整个棋盘始终只占一个 Tab 停靠点。
    tile.onfocus = () => {
      this.tiles[this.focused ?? 0].tabIndex = -1;
      this.focused = index;
      tile.tabIndex = 0;
    };
    tile.onpointerdown = event => this.beginDrag(event, index);
    tile.onpointermove = event => this.trackDrag(event);
    tile.onpointercancel = tile.onlostpointercapture = event => this.cancelDrag(event);
    tile.onpointerup = event => this.trackDrag(event, true);
    // 键盘及辅助技术产生的点击没有实体指针。
    tile.onclick = event => { if (!event.detail) this.pick(index); };
    tile.onkeydown = event => this.navigate(event, index);
    return tile;
  }

  // 指针捕获覆盖格子之间的缝隙，也能收到拖出棋盘后的取消操作。
  beginDrag(event, index) {
    if (!event.isPrimary || event.button !== 0 || !this.revision || this.busy || this.drag) return;
    this.cancelRecoil();
    this.tiles[index].setPointerCapture(event.pointerId);
    this.drag = { index, pointer: event.pointerId, left: event.clientX, top: event.clientY, fraction: 0, moved: false };
  }

  // 使用两格的真实间距，缩放窗体后也能准确对齐两个落点。
  positionPair(first, second, source = this.tiles[first].getBoundingClientRect()) {
    const target = this.tiles[second].getBoundingClientRect();
    const x = target.left - source.left;
    const y = target.top - source.top;
    return { second, target, sprites: [this.tiles[first].firstElementChild, this.tiles[second].firstElementChild], x, y };
  }

  // 原格内可以预览和改向，进入实际邻格时提交交换；松手仍支持原格内的短滑。
  trackDrag(event, released = false) {
    const drag = this.drag;
    if (!drag || drag.pointer !== event.pointerId) return;
    const { clientX: x, clientY: y } = event;
    const dx = x - drag.left;
    const dy = y - drag.top;
    const source = this.tiles[drag.index].getBoundingClientRect();
    const inRow = inSpan(y, source.top, source.bottom);
    const inColumn = inSpan(x, source.left, source.right);
    const inSource = inRow && inColumn;
    let step = 0;
    if (inSource) step = Math.abs(dx) >= Math.abs(dy) ? Math.sign(dx) : Math.sign(dy) * SIZE;
    else if (inRow) step = x < source.left ? -1 : 1;
    else if (inColumn) step = y < source.top ? -SIZE : SIZE;

    let pair = null;
    let fraction = 0;
    let exchange = false;
    let landed = false;
    const second = drag.index + step;
    if (adjacent(drag.index, second)) {
      const candidate = this.positionPair(drag.index, second, source);
      const { target } = candidate;
      const horizontal = Math.abs(step) === 1;
      const beforeTarget = horizontal ? x < target.left : y < target.top;
      const afterTarget = horizontal ? x >= target.right : y >= target.bottom;
      landed = !beforeTarget && !afterTarget;
      const offset = (horizontal ? dx : dy) * Math.sign(step);
      // 真正落进邻格立即命中。格间缝隙容许短滑，超过目标格则结束预览。
      const withinReach = step > 0 ? !afterTarget : !beforeTarget;
      if (landed || (withinReach && offset >= dragSlop)) {
        pair = candidate;
        fraction = Math.min(1, Math.max(0, offset / Math.hypot(pair.x, pair.y)));
        exchange = landed || !inSource || fraction >= swipeFraction;
      }
    }

    // 手势改向时先撤销上一对图案。已经拖远的指针回到原格也不会触发点选。
    if (drag.pair?.second !== pair?.second) this.clearDragOffset(drag.pair);
    drag.pair = pair;
    drag.fraction = fraction;
    drag.moved ||= exchange || Math.abs(dx) >= Math.max(dragSlop, source.width * swipeFraction) ||
      Math.abs(dy) >= Math.max(dragSlop, source.height * swipeFraction);
    if (pair) {
      for (const [index, sprite] of pair.sprites.entries()) sprite.style.transform = swapTransform(pair, index, fraction);
      pair.sprites[0].classList.add('match3-dragging');
      this.tiles[pair.second].classList.add('match3-drag-target');
    }
    // 一旦进入目标格，立即取走手势并播放剩余交换动画。持续按住或松手不能再次提交。
    if (landed || (released && exchange)) {
      this.swap(drag.index, pair.second, this.takeDrag());
    } else if (released) {
      // 松手位置也参与命中判断；轻点继续走选中道具或棋子的原有入口。
      this.recoilDrag(this.takeDrag());
      if (inSource && !drag.moved) this.pick(drag.index);
    }
  }

  // 清空手势后再释放捕获，避免捕获丢失事件重复清理同一次操作。
  takeDrag() {
    const drag = this.drag;
    if (!drag) return null;
    this.drag = null;
    const tile = this.tiles[drag.index];
    if (tile.hasPointerCapture(drag.pointer)) tile.releasePointerCapture(drag.pointer);
    return drag;
  }

  // 平移结束后移除指针预览，只保留棋盘自身的格子与选中样式。
  clearDragOffset(pair) {
    if (!pair) return;
    for (const sprite of pair.sprites) sprite.style.removeProperty('transform');
    pair.sprites[0].classList.remove('match3-dragging');
    this.tiles[pair.second].classList.remove('match3-drag-target');
  }

  // 取消指针时从现有偏移回弹，再次按下可立即中止这段动画。
  cancelDrag(event) {
    if (this.drag && (!event || event.pointerId === this.drag.pointer)) this.recoilDrag(this.takeDrag());
  }

  // 方向键只在棋盘内部移动，回车和空格沿用按钮的原生点击。
  navigate(event, index) {
    if (event.key === 'Escape') {
      this.cancelDrag();
      this.select(null);
    }
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -SIZE, ArrowDown: SIZE }[event.key];
    if (!delta) return;
    event.preventDefault();
    if (adjacent(index, index + delta)) this.tiles[index + delta].focus({ preventScroll: true });
  }

  // 选中状态与键盘焦点相互独立，允许先选中再移动到第二格。
  select(index) {
    this.tiles[this.selected]?.setAttribute('aria-pressed', 'false');
    this.selected = index;
    this.tiles[index]?.setAttribute('aria-pressed', 'true');
  }

  // 选好相邻棋子后优先交换，单点飞梭或徽章则在原位触发。
  pick(index) {
    if (!this.revision || this.busy || this.drag) return;
    if (adjacent(this.selected, index)) this.swap(this.selected, index);
    else if (canActivate(this.game.board[index])) this.swap(index, index);
    else {
      this.select(index === this.selected ? null : index);
      this.playSound('select');
    }
  }

  // 拖动和点选交换都只能在上一轮结算完成后发起。
  swap(first, second, drag) {
    if (this.busy || !this.revision) return;
    this.cancelRecoil();
    this.select(null);
    void this.request('match3-move', { first, second }, drag);
  }

  // 离开或切换安装实例立即作废旧响应。每次进入都从主进程读取当前棋局。
  setSession(session) {
    if (this.session === session) return;
    this.session = session;
    this.generation++;
    this.clearMotion();
    this.clearNotice();
    this.sound.stopEffects('match3');
    this.game = this.displayed = this.revision = null;
    this.busy = false;
    this.select(null);
    this.dialog.returnValue = '';
    if (this.dialog.open) this.dialog.close();
    this.root.removeAttribute('data-loaded');
    this.board.inert = this.restart.disabled = true;
    this.bossSwitch.disabled = true;
    this.board.setAttribute('aria-busy', 'false');
    delete this.status.dataset.state;
    this.status.textContent = '';
    if (session) void this.request('match3-open');
  }

  // 命中邻格或松手提交时启动交换，主进程同时校验、结算并保存。较慢时保留交换后的图案位置。
  async request(action, move, drag) {
    if (!this.session || this.busy) return;
    const generation = this.generation;
    const current = () => generation === this.generation;
    this.clearNotice();
    this.busy = true;
    // 重开也可能在按住棋子时开始，进入结算前先结束仍在捕获的手势。
    this.clearDragOffset(this.takeDrag()?.pair);
    this.restart.disabled = true;
    this.board.setAttribute('aria-busy', 'true');
    this.setStatus('saving');

    const previous = this.game;
    const pair = move && move.first !== move.second ? drag?.pair ?? this.positionPair(move.first, move.second) : null;
    const fraction = drag?.fraction ?? 0;
    const outbound = pair && !reducedMotion.matches ? this.slide(pair, fraction, 1, fraction === 1 ? 0 : 172 - fraction * 22) : [];
    this.clearDragOffset(pair);
    const arrived = finished(outbound);
    if (pair) this.playSound('swap');

    try {
      const result = await this.command(action, { ...move, session: this.session, revision: this.revision });
      if (!current()) return;
      this.game = result.game;
      this.revision = result.revision;
      if (action === 'match3-open') {
        this.bossSwitch.checked = result.bossMode !== false;
        this.bossSwitch.disabled = false;
      }
      this.setStatus('saved');
      if (!move) {
        await this.artReady;
        return;
      }

      await arrived;
      if (!current()) return;
      if (result.refreshed || !result.rounds.length) {
        if (!result.refreshed) this.playSound('invalid');
        await this.rebound(pair, outbound);
        return;
      }
      // 先更新两个落点，再取消保留位置的动画，浏览器只绘制交换完成的一帧。
      if (pair) {
        const board = [...previous.board];
        [board[move.first], board[move.second]] = [board[move.second], board[move.first]];
        this.paint({ ...previous, board });
        this.cancelAnimations(outbound);
      }
      await this.replay(result.rounds, current);
      if (current()) this.showReward(previous, result);
    } catch {
      // 写入失败时显示最后确认的棋盘，重新读取前不允许继续交换。
      if (current()) {
        this.revision = null;
        this.setStatus('error');
        await arrived;
        if (current()) await this.rebound(pair, outbound);
      }
    } finally {
      if (current()) {
        this.clearMotion();
        this.select(null);
        this.busy = false;
        if (this.game) this.paint(this.game);
        this.root.toggleAttribute('data-loaded', !!this.game);
        this.board.inert = !this.revision;
        this.board.setAttribute('aria-busy', 'false');
        this.restart.disabled = false;
        this.restart.querySelector('span').textContent = t(this.revision ? 'match3.restart' : 'match3.retry');
      }
    }
  }

  // 语言变化只更新当前回放帧的文字，棋盘不会提前跳到结算后的结果。
  translate() {
    if (this.status.dataset.state) this.setStatus(this.status.dataset.state);
    if (this.displayed) this.paint(this.displayed);
    if (!this.busy && this.session) this.restart.querySelector('span').textContent = t(this.revision ? 'match3.restart' : 'match3.retry');
  }

  // 正常存档静默完成，只在读写失败时于棋盘上方显示可恢复的错误提示。
  setStatus(state) {
    this.status.dataset.state = state;
    this.status.textContent = state === 'error' ? t('match3.error') : '';
  }

  // 先显示通关，再显示本次获得的道具和洗牌。新操作可以直接开始。
  showReward(previous, result) {
    const notices = [];
    const { level } = levelProgress(result.game);
    if (level > previous.level) {
      notices.push([t('match3.passed', { 0: level.toLocaleString(locale) }), 1550]);
      this.playSound('level');
    }
    const award = result.rounds.flatMap(round => round.awarded).at(-1);
    if (award !== undefined) notices.push([t('match3.gained', { 0: t('match3.' + pieceName(award)) }), 1000]);
    if (result.shuffled) notices.push([t('match3.shuffled'), 850]);
    if (notices.length) this.notice(notices);
  }

  // 动画逐轮回放与直接恢复存档都使用同一关卡算法。
  paintScore(game) {
    const { level, points, target } = levelProgress(game);
    this.level.textContent = t('match3.level', { 0: level.toLocaleString(locale) });
    this.points.textContent = points.toLocaleString(locale) + ' / ' + target.toLocaleString(locale);
    this.progress.max = target;
    this.progress.value = points;
    this.score.textContent = game.score.toLocaleString(locale);
  }

  // 保留原生棋格和图片节点，连消时只替换发生变化的图案。
  paint(frame) {
    const languageChanged = this.paintedLocale !== locale;
    this.paintedLocale = locale;
    // 交换预览和最后一帧通常没有分数变化，避免读屏器反复播报相同的总分。
    if (languageChanged || this.displayed?.score !== frame.score || this.displayed?.level !== frame.level ||
        this.displayed?.points !== frame.points) this.paintScore(frame);
    this.displayed = frame;
    frame.board.forEach((piece, index) => {
      const tile = this.tiles[index];
      const changed = tile.dataset.piece !== String(piece);
      if (!changed && !languageChanged) return;
      const name = pieceName(piece);
      const label = [t('match3.' + name)];
      if (piece === ROW || piece === COLUMN) label.push(t(piece === COLUMN ? 'match3.vertical' : 'match3.horizontal'));
      tile.setAttribute('aria-label', label.join(' · '));
      if (!changed) return;
      tile.dataset.piece = piece;
      tile.classList.toggle('match3-power', piece >= ROW);
      // 竖向飞梭使用独立素材，让龙娘头像始终保持正立。
      const spriteName = piece === COLUMN ? 'dragon-dash-vertical' : name;
      tile.querySelector('img').src = this.artwork.get(spriteName).src;
    });
  }

  // 固定提示栏始终存在，只更新内容，较早的计时器不能清除新消息。
  notice([[text, duration], ...remaining]) {
    clearTimeout(this.noticeTimer);
    this.feedback.textContent = text;
    this.noticeTimer = setTimeout(() => {
      if (remaining.length) this.notice(remaining);
      else this.clearNotice();
    }, duration);
  }

  // 切换会话或开始下一步时一并撤销还未显示的提示。
  clearNotice() {
    clearTimeout(this.noticeTimer);
    this.feedback.textContent = '';
  }

  // 保留动画的首尾帧，允许同批棋子错峰开始，直到新棋盘或反向动画已准备好才移除。
  animate(element, frames, duration, easing = 'ease-out', delay = 0) {
    const animation = element.animate(frames, { duration, easing, delay, fill: 'both' });
    this.animations.add(animation);
    return animation;
  }

  // 清理指定动作时同步删除跟踪引用。
  cancelAnimations(animations) {
    for (const animation of animations) {
      this.animations.delete(animation);
      animation.cancel();
    }
  }

  // 新会话、最小化和动效偏好变化共用同一清理入口。
  clearMotion() {
    this.clearDragOffset(this.takeDrag()?.pair);
    this.cancelRecoil();
    this.cancelAnimations(this.animations);
    for (const tile of this.board.querySelectorAll('.match3-clear')) tile.classList.remove('match3-clear');
    this.effects.replaceChildren();
  }

  // 从手指或上一段动画的实际偏移接着移动，避免回到起点再交换。
  slide(pair, from, to, duration) {
    return pair.sprites.map((sprite, index) => this.animate(sprite,
      { transform: [swapTransform(pair, index, from), swapTransform(pair, index, to)] },
      duration, 'cubic-bezier(.24, .72, .32, 1)'));
  }

  // 短拖或取消指针时不请求主进程，直接从当前偏移回到格心。
  recoilDrag({ pair, fraction }) {
    if (pair && !reducedMotion.matches) {
      const animations = this.recoil = this.slide(pair, fraction, 0, 150);
      void finished(animations).then(() => { if (this.recoil === animations) this.cancelRecoil(); });
    }
    this.clearDragOffset(pair);
  }

  // 新的指针操作或会话可以撤销还在回弹的预览。
  cancelRecoil() {
    if (this.recoil) this.cancelAnimations(this.recoil);
    this.recoil = null;
  }

  // 无效交换从已到达的位置原路弹回，两段动画共用同一个端点。
  async rebound(pair, outbound) {
    if (!pair || reducedMotion.matches || !outbound.some(animation => this.animations.has(animation))) return;
    const back = this.slide(pair, 1, 0, 154);
    this.cancelAnimations(outbound);
    await finished(back);
    this.cancelAnimations(back);
  }

  // 按列加速下落，少量错峰后轻柔落定；同列的原有棋子与顶部补充棋子始终保持格距。
  fall(drops) {
    const distance = this.tiles[SIZE].getBoundingClientRect().top - this.tiles[0].getBoundingClientRect().top;
    const duration = Math.min(480, 290 + Math.max(...drops) * 24);
    const compression = Math.min(3.5, distance * .045);
    return drops.flatMap((steps, position) => {
      if (!steps) return [];
      const entering = Math.floor(position / SIZE) < steps;
      const frames = [
        { transform: 'translateY(' + -steps * distance + 'px)', opacity: entering ? .35 : 1, easing: 'cubic-bezier(.43, .05, .75, .7)' },
        { offset: .84, transform: 'translateY(' + compression + 'px)', opacity: 1, easing: 'cubic-bezier(.2, .68, .35, 1)' },
        { transform: 'none', opacity: 1 },
      ];
      return [this.animate(this.tiles[position].firstElementChild, frames, duration, 'linear', (position % SIZE) * 9)];
    });
  }

  // 每轮播放对应的道具音或普通消除音，连消各轮再次播放同一个普通消除原声。
  async replay(rounds, current) {
    for (const [index, round] of rounds.entries()) {
      if (!current()) return;
      const reduced = reducedMotion.matches;
      const { cues, lead } = paintMatch3Effects(this.effects, this.tiles, round, reduced);
      if (index) {
        this.notice([[t('match3.combo', { 0: (index + 1).toLocaleString(locale) }), 850]]);
      }
      if (!cues.size) this.playSound('match');
      for (const [cue, delay] of cues) this.playSound(cue, delay);
      // 道具发光后才消失，未完成的等待也能在离开时直接取消。
      if (lead) {
        const windup = this.animate(this.effects, [], lead);
        await finished([windup]);
        this.cancelAnimations([windup]);
        if (!current()) return;
      }
      const brief = reduced || reducedMotion.matches;
      const cleared = round.cleared.map(position => this.tiles[position]);
      const fading = cleared.map(tile => {
        tile.classList.add('match3-clear');
        return this.animate(tile.firstElementChild, brief ? { opacity: [1, .25] } : [
          { transform: 'scale(1)', opacity: 1 },
          { offset: .26, transform: 'scale(1.09)', opacity: 1 },
          { transform: 'scale(.28)', opacity: 0 },
        ], brief ? 64 : 172);
      });
      await finished(fading);
      if (!current()) return;

      // 短暂保留被消除后的空格，待玩家看清消除结果后再开始重力补充。
      if (!brief && !reducedMotion.matches) {
        const pause = this.animate(this.effects, [], 65);
        await finished([pause]);
        this.cancelAnimations([pause]);
        if (!current()) return;
      }
      // 替换图案、施加各格下落起点并清理消除末帧，过程中不交还浏览器绘制。
      this.paint(round);
      const falling = brief || reducedMotion.matches ? [] : this.fall(round.drops);
      this.cancelAnimations(fading);
      for (const tile of cleared) tile.classList.remove('match3-clear');
      await finished(falling);
      if (!current()) return;

      this.cancelAnimations(falling);
      this.effects.replaceChildren();
      if (round.drops.some(Boolean)) this.playSound('drop');
      if (round.awarded.length) this.playSound('award');
    }
  }
}
