import '../require-test-desktop.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREA, COLUMN, DRAGON, GAME_VERSION, PIECES, ROW, SIZE, canActivate, canSwap, findMove, levelProgress, validGame } from '../../plugins/match3/shared/match3.js';
import { MATCH3_AUDIO_FILES } from '../../plugins/match3/shared/match3-audio.js';
import { MATCH3_ID } from '../../src/shared/plugins.js';

// 使用隔离的应用数据、假账户目录和真实桌面窗口，不接触玩家的存档。
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-game-'));
const data = path.join(temp, 'data');
const legacyFile = path.join(data, 'match3.json');
const binary = process.env.DRAGONGIRL_TEST_EXECUTABLE || process.env.DRAGONGIRL_TEST_BINARY;
const preview = process.env.DRAGONGIRL_MATCH3_SCREENSHOTS;
const errors = [];
let application, page, file;
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_FIXTURE_HOME: path.join(temp, 'home'), DRAGONGIRL_DATA_DIR: data };
delete env.ELECTRON_RUN_AS_NODE;

// 从插件导航进入当前管理窗口，重开后继续观察页面错误。
async function openPlugins(window = page) {
  if (page !== window) {
    page = window;
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => errors.push(error.message));
  }
  // 关窗重开时原生窗口会先于首份快照出现。等待导航绑定，不能在空页面上抢先点击。
  await page.locator('#app-version').filter({ hasText: /v\d/ }).waitFor();
  await page.locator('[data-tab="plugins"]').click();
  await page.locator('[data-tab="plugins"][aria-current="page"]').waitFor();
  const card = page.locator(`[data-plugin="${MATCH3_ID}"]`);
  await card.waitFor();
  return card;
}

// 用官方卡片打开棋盘，核对安装实例存档和从应用协议加载的图片。
async function openGame(card) {
  // 隔离 Mac 重开管理页后可能只恢复可见性。确认原生窗口获得焦点，再开始棋盘交互和逐帧采样。
  if (process.platform === 'darwin') {
    await application.evaluate(({ app }) => {
      const win = globalThis.__dragonGirlApp.dashboard.window;
      if (!win.isFocused()) {
        app.focus({ steal: true });
        win.focus();
      }
    });
    await page.waitForFunction(() => document.hasFocus() && !document.hidden);
  }
  await card.locator('.plug-play').click();
  await ready();
  assert.equal(await page.locator('#title').textContent(), '龙娘消消乐');
  assert.equal(await page.locator('.header-actions').isVisible(), false);
  assert.equal(await page.locator('.main-nav [data-tab="plugins"]').getAttribute('aria-current'), 'page');
  assert.equal(await page.locator('#plugin-import').isVisible(), false);
  assert.equal(await page.locator('#match3-board button').count(), 64);
  await page.locator('#match3 img').evaluateAll(images => Promise.all(images.map(image => image.decode())));
  const folder = await application.evaluate((_, id) => globalThis.__dragonGirlApp.dashboard.plugins.store.items.get(id).folder, MATCH3_ID);
  file = path.join(folder, 'match3.json');
}

// 源码和成品共用隔离数据目录，应用重启后仍然使用同一次安装。
async function launch() {
  application = await electron.launch({ cwd: root, env, ...(binary ? { executablePath: binary, args: [] } : { args: [root] }) });
  const dashboard = window => window.url().endsWith('/dashboard.html');
  return openPlugins(application.windows().find(dashboard) ?? await application.waitForEvent('window', { predicate: dashboard }));
}

// 等待动画结束，而不是固定等待若干毫秒。
async function ready() {
  await page.locator('#match3-board[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('#match3-status').getAttribute('data-state'), 'saved');
  assert.equal(await page.locator('#match3-status').textContent(), '');
}

// 从真实按钮和分数读取画面，逐格比对磁盘存档。
async function snapshot() {
  await ready();
  const saved = JSON.parse(await fs.readFile(file, 'utf8'));
  assert.ok(validGame(saved));
  assert.deepEqual(await page.locator('#match3-board button').evaluateAll(tiles =>
    tiles.map(tile => Number(tile.dataset.piece))), saved.board);
  assert.equal(await page.locator('#match3-score').textContent(), saved.score.toLocaleString('zh-CN'));
  // 从保存的累计分核对当前关、本关进度和目标分数。
  const { level, points, target } = levelProgress(saved);
  assert.equal(await page.locator('#match3-level').textContent(), '第 ' + level.toLocaleString('zh-CN') + ' 关');
  assert.equal(await page.locator('#match3-points').textContent(), points.toLocaleString('zh-CN') + ' / ' + target.toLocaleString('zh-CN'));
  assert.deepEqual(await page.locator('#match3-progress').evaluate(bar => [bar.value, bar.max]), [points, target]);
  return saved;
}

// 总分紧跟副标题，舞动龙娘占据标题左侧的固定槽位，播放与否都不改变页头高度和操作按钮位置。
async function checkHeaderLayout() {
  const dancer = page.locator('#match3-dance img');
  await dancer.evaluate(image => image.decode());
  assert.ok(await dancer.isVisible());
  // 读取应用协议实际提供的动画容器，核对原 GIF 的六个关键姿势之间的真实停顿与循环设置。
  const animation = await dancer.evaluate(async image => {
    const response = await fetch(image.src);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const durations = [];
    let loop;
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const chunk = String.fromCharCode(...bytes.subarray(offset, offset + 4));
      const length = view.getUint32(offset + 4, true);
      if (chunk === 'ANIM') loop = view.getUint16(offset + 12, true);
      if (chunk === 'ANMF') durations.push(view.getUint16(offset + 20, true) + 65536 * bytes[offset + 22]);
      offset += 8 + length + (length % 2);
    }
    return { durations, loop };
  });
  assert.deepEqual(animation, { durations: [40, 40, 90, 120, 130, 120], loop: 0 });
  const geometry = await page.evaluate(() => {
    const rect = selector => document.querySelector(selector).getBoundingClientRect();
    const header = rect('.page-header');
    const score = rect('#match3-header-total');
    const subtitle = rect('#subtitle-copy');
    const heading = rect('.page-heading');
    const title = rect('#title');
    const actions = rect('#match3-actions');
    const art = rect('#match3-dance img');
    const content = rect('#content-scroll');
    const frame = rect('.match3-frame');
    const info = rect('.match3-info');
    // 临时隐藏动画，确认预留槽位能稳定标题、总分、页头高度和右侧按钮。
    const picture = document.querySelector('#match3-dance');
    const layout = () => ['.page-header', '.page-heading', '#title', '#match3-header-total', '#match3-actions'].map(selector => {
      const { x, y, width, height } = rect(selector);
      return [x, y, width, height];
    });
    const before = layout();
    picture.hidden = true;
    const after = layout();
    picture.hidden = false;
    return {
      scoreInHeader: score.top >= header.top && score.bottom <= header.bottom &&
        score.left >= subtitle.right && score.right <= actions.left && Math.abs(score.top - subtitle.top) < 3,
      dancerInHeader: art.top >= header.top && art.bottom <= header.bottom &&
        Math.abs(art.left - heading.left) < 1 && art.right <= title.left && title.right <= actions.left,
      unchanged: JSON.stringify(before) === JSON.stringify(after),
      gapDifference: Math.abs((frame.top - content.top) - (content.bottom - frame.bottom)),
      visible: frame.top >= content.top && info.bottom <= content.bottom + 1,
    };
  });
  assert.ok(geometry.scoreInHeader && geometry.dancerInHeader && geometry.unchanged && geometry.visible, JSON.stringify(geometry));
  assert.ok(geometry.gapDifference < 5, '棋盘上下留白应一致：' + JSON.stringify(geometry));
}

// 检查 Esc 立即覆盖整个窗口、缓慢模拟更新、99% 停留及关闭后原棋局不变。
async function checkBossMode(card, initial) {
  const toggle = page.locator('#match3-boss-mode');
  const cover = page.locator('#match3-boss-cover');
  assert.equal(await page.locator('.match3-boss-toggle kbd').innerText(), 'Esc');
  assert.equal(await toggle.isChecked(), true);
  await page.keyboard.press('Escape');
  await cover.waitFor();
  assert.equal(await cover.locator('h2').textContent(), '正在更新');
  assert.ok(await cover.evaluate(dialog => {
    const box = dialog.getBoundingClientRect();
    return box.top < 1 && box.left < 1 && box.width >= innerWidth - 1 && box.height >= innerHeight - 1 &&
      getComputedStyle(dialog).backgroundColor === 'rgb(255, 255, 255)';
  }));
  assert.equal(await page.locator('#match3-boss-progress').evaluate(progress => progress.value), 0);
  await page.waitForFunction(() => document.querySelector('#match3-boss-progress').value >= 1);
  assert.ok(await page.locator('#match3-boss-progress').evaluate(progress => progress.value <= 2));
  if (preview) await page.screenshot({ path: path.join(preview, 'match3-boss-mode.png'), scale: 'css' });
  // 仅在测试页面推进模拟时钟，不必实际等待四分钟即可核对封顶行为。
  await page.evaluate(() => {
    window.match3Clock = Date.now;
    Date.now = () => window.match3Clock() + 300000;
  });
  try {
    await page.waitForFunction(() => document.querySelector('#match3-boss-progress').value === 99);
    assert.equal(await page.locator('#match3-boss-percent').textContent(), '99%');
  } finally {
    await page.evaluate(() => { Date.now = window.match3Clock; delete window.match3Clock; });
  }
  await page.keyboard.press('Escape');
  await cover.waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(), initial);
  await toggle.uncheck();
  await page.locator('#match3-boss-mode:enabled').waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await cover.isVisible(), false);
  await page.locator('#match3-back').click();
  await openGame(card);
  assert.equal(await toggle.isChecked(), false);
  await toggle.check();
  await page.locator('#match3-boss-mode:enabled').waitFor();
  await page.locator('#match3-back').click();
  await card.waitFor();
  await page.keyboard.press('Escape');
  assert.equal(await cover.isVisible(), false);
  await openGame(card);
  assert.equal(await toggle.isChecked(), true);
  assert.deepEqual(await snapshot(), initial);
  console.log('防老板模式默认开启、Esc 双向切换、慢速 99% 封顶、开关持久化与页外限制通过。');
}

// 从真实棋格读取边缘和格心，窗口缩放后也能生成相同的手势。
async function dragGeometry(first, second) {
  const cells = page.locator('#match3-board button');
  const [source, target] = await Promise.all([cells.nth(first).boundingBox(), cells.nth(second).boundingBox()]);
  const start = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const end = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  return { source, target, start, end };
}

// 从格心开始一次持续按住的拖动，后续可以检查预览和按住时的真实交换。
async function beginDrag(first, second) {
  const { start, end } = await dragGeometry(first, second);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  return { start, end };
}

// 指针仍在原格内时只预览相向位移，也用于最小化前留下一次未提交的拖动。
async function dragPartway(first, second) {
  const { start, end } = await beginDrag(first, second);
  const delta = { x: (end.x - start.x) * .40, y: (end.y - start.y) * .40 };
  await page.mouse.move(start.x + delta.x, start.y + delta.y, { steps: 4 });
  const preview = await page.evaluate(([first, second]) => {
    const board = document.querySelector('#match3-board');
    const cells = board.querySelectorAll('button');
    // 按钮不动，两个图案容器相对各自格子的位移由真实矩形读取。
    const offset = index => {
      const button = cells[index].getBoundingClientRect();
      const sprite = cells[index].firstElementChild.getBoundingClientRect();
      return { x: sprite.x - button.x, y: sprite.y - button.y };
    };
    return { busy: board.getAttribute('aria-busy'), from: offset(first), to: offset(second) };
  }, [first, second]);
  assert.equal(preview.busy, 'false');
  for (const axis of ['x', 'y']) {
    assert.ok(Math.abs(preview.from[axis] - delta[axis]) < 2, '拖动图案实时跟随主轴');
    assert.ok(Math.abs(preview.to[axis] + delta[axis]) < 2, '邻格图案同步向相反方向移动');
  }
  return end;
}

// 拖动和点击都通过页面真实指针事件完成。
async function drag(first, second, checkPreview = false) {
  const end = checkPreview ? await dragPartway(first, second) : (await beginDrag(first, second)).end;
  await page.mouse.move(end.x, end.y, { steps: 6 });
  await page.mouse.up();
}

// 拦住一份已结算的响应，运动检查以真实状态为准，避免固定等待帧数。
async function holdNextCommand(action) {
  await application.evaluate((_, action) => {
    const { dashboard } = globalThis.__dragonGirlApp;
    const dispatch = dashboard.command.bind(dashboard);
    const held = Promise.withResolvers();
    dashboard.testMatch3Held = held.promise;
    dashboard.command = async (command, value) => {
      const result = await dispatch(command, value);
      if (command === 'plugins' && value?.action === action) {
        dashboard.command = dispatch;
        const waiting = Promise.withResolvers();
        dashboard.testReleaseMatch3 = waiting.resolve;
        held.resolve();
        await waiting.promise;
      }
      return result;
    };
  }, action);
}

// 离开棋盘后不依赖动画自然结束，也不会遗留捕获的指针或特效节点。
async function assertMotionCleared() {
  assert.deepEqual(await page.locator('#match3-board').evaluate(board => [
    board.getAnimations({ subtree: true }).filter(animation => !(animation instanceof CSSTransition)).length,
    board.querySelectorAll('.match3-clear, .match3-dragging, .match3-drag-target, .match3-sprite[style*="transform"]').length,
    board.querySelector('#match3-effects').childElementCount,
  ]), [0, 0, 0]);
}

// 验证真实协议可读取并解码所有素材，再用共用播放器离线渲染一次实际短音。
async function checkAudio() {
  const report = await page.evaluate(async files => {
    const { SoundEngine } = await import('./audio.js');
    const context = new OfflineAudioContext(2, 44100, 44100);
    const player = new SoundEngine({ createContext: () => context });
    player.settings = { soundEnabled: true, volume: .35 };
    const clips = await Promise.all(files.map(async id => {
      const buffer = await player.load(id);
      return { id, channels: buffer.numberOfChannels, duration: buffer.duration };
    }));
    const voice = await player.playEffect('match3', 'select');
    const samples = (await context.startRendering()).getChannelData(0);
    const unknown = await fetch('/plugins/match3/assets/audio/unknown.wav');
    return { clips, played: voice.id, audible: samples.some(value => Math.abs(value) > .001), rejected: unknown.status };
  }, Object.keys(MATCH3_AUDIO_FILES));
  assert.ok(report.clips.every(clip => clip.channels === 2 && clip.duration > 0 &&
    clip.duration < (clip.id === 'match3-level' ? 4 : 3)));
  assert.equal(report.played, 'match3-select');
  assert.equal(report.audible, true);
  assert.equal(report.rejected, 404);
}

// 观察游戏正常入口选择的声音，核对的是事件和保存在应用里的音量。
async function observeCues() {
  await page.evaluate(async () => {
    // 同一窗口重复调用时只清空记录，避免多层包装重复统计音效。
    if (window.match3Cues) {
      window.match3Cues.length = 0;
      return;
    }
    const { SoundEngine } = await import('./audio.js');
    const play = SoundEngine.prototype.playEffect;
    window.match3Cues = [];
    // 只观察棋盘通道，其他官方模块保持原始调用。
    SoundEngine.prototype.playEffect = function (channel, cue, delay) {
      if (channel !== 'match3') return play.call(this, channel, cue, delay);
      const event = { cue, enabled: this.settings.soundEnabled, volume: this.settings.volume };
      window.match3Cues.push(event);
      return play.call(this, channel, cue, delay).then(voice => {
        event.played = voice?.id ?? false;
        return voice;
      });
    };
  });
}

// 读取真实棋盘画布中的光效像素，避免仅凭 DOM 存在就判定动画已经显示。
async function observeEffects() {
  await page.evaluate(() => {
    const layer = document.querySelector('#match3-effects');
    const board = document.querySelector('#match3-board');
    window.match3EffectObserver?.disconnect();
    window.match3EffectFrames = [];
    const seen = new WeakSet();
    window.match3EffectObserver = new MutationObserver(() => {
      const canvas = layer.querySelector('.match3-power-canvas');
      if (!canvas || seen.has(canvas)) return;
      seen.add(canvas);
      const context = canvas.getContext('2d');
      const bounds = canvas.getBoundingClientRect();
      const scaleX = canvas.width / bounds.width, scaleY = canvas.height / bounds.height;
      const cells = [...board.querySelectorAll('button')].map(tile => {
        const box = tile.getBoundingClientRect();
        return { x: (box.left - bounds.left) * scaleX, y: (box.top - bounds.top) * scaleY,
          width: box.width * scaleX, height: box.height * scaleY };
      });
      const frames = [];
      window.match3EffectFrames.push(frames);
      // 每格在中心区域内均匀抽样，覆盖比例能区分整行、整列与 3×3 爆破。
      const sample = time => {
        const bytes = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const ratios = cells.map(cell => {
          let visible = 0;
          for (let row = 1; row <= 7; row++) for (let col = 1; col <= 7; col++) {
            const x = Math.floor(cell.x + cell.width * col / 8);
            const y = Math.floor(cell.y + cell.height * row / 8);
            if (bytes[(y * canvas.width + x) * 4 + 3] >= 48) visible++;
          }
          return visible / 49;
        });
        // 读取高分屏画布可能阻塞，持续时间按浏览器实际绘制这帧的时间统计。
        frames.push({ time, ratios });
      };
      let last = performance.now();
      sample(last);
      // 在整个播放期间抽取若干真实帧，减少读取画布对动画帧率的影响。
      const next = now => {
        if (!canvas.isConnected) return;
        if (now - last >= 30) {
          sample(now);
          last = now;
        }
        requestAnimationFrame(next);
      };
      requestAnimationFrame(next);
    });
    window.match3EffectObserver.observe(layer, { childList: true });
  });
}

// 汇总特效覆盖率和持续时间，单独的命中格至少应有一个真实可见帧。
async function effectReadback() {
  // 手势提交和动画起播之间有异步存档，等待画布实际出现后再等回放结束，避免读取上一局的空闲状态。
  await page.waitForFunction(() => window.match3EffectFrames.length > 0);
  const game = await snapshot();
  assert.ok(game.score > 0, '激活道具应实际结算并保存');
  const [frames] = await page.evaluate(() => window.match3EffectFrames);
  assert.ok(frames?.length > 1, '道具实际绘制多个可观察帧，采样帧数 ' + frames?.length);
  const visibleFrames = frames.filter(frame => frame.ratios.some(value => value > .02));
  assert.ok(visibleFrames.length > 1, '特效不能只有一闪即逝的单帧');
  const max = Array.from({ length: SIZE * SIZE }, (_, index) =>
    Math.max(...visibleFrames.map(frame => frame.ratios[index])));
  return { max, frames: visibleFrames,
    duration: visibleFrames.at(-1).time - visibleFrames[0].time };
}

// 使用真实游戏触发单个道具，逐项检查方向、同色目标和火焰裁切；截图用于成品验收。
async function checkSinglePower(card, base, piece, kind, { reduced = false } = {}) {
  const origin = 27;
  const board = Object.assign([...base], { [origin]: piece });
  await loadFixture(card, board);
  await observeEffects();
  const cells = page.locator('#match3-board button');
  if (piece === DRAGON) await drag(origin, origin + 1);
  else await cells.nth(origin).click();
  await page.locator('#match3-effects canvas.match3-power-canvas').waitFor();
  // 实际正常回放中截取峰值附近的帧，并为减少动态效果模式使用静态画面。
  if (preview && !reduced) {
    await page.waitForFunction(() => {
      const [frames] = window.match3EffectFrames;
      return frames?.filter(frame => frame.ratios.some(value => value > .12)).length >= 4;
    });
    await page.screenshot({ path: path.join(preview, 'power-' + kind + '.png'), scale: 'css' });
  }
  const effect = await effectReadback();
  assert.ok(effect.duration >= (reduced ? 90 : 200),
    '道具清晰可见并持续多个真实帧 ' + JSON.stringify({ kind, reduced, duration: effect.duration, frames: effect.frames.length }));
  if (piece === ROW || piece === COLUMN) {
    const first = piece === ROW ? 24 : 3;
    const last = piece === ROW ? 31 : 59;
    if (!reduced) {
      const stride = piece === ROW ? 1 : SIZE;
      for (let i = first; i <= last; i += stride) assert.ok(effect.max[i] > .02, kind + ' 命中格 ' + i);
    }
    assert.ok(effect.frames.some(frame => frame.ratios[first] > .02 && frame.ratios[last] > .02),
      kind + ' 必须同时从头像向两个相反方向发射');
  } else if (piece === AREA) {
    const area = new Set([18, 19, 20, 26, 27, 28, 34, 35, 36]);
    for (const index of area) assert.ok(effect.max[index] > .02, '徽章命中格 ' + index);
    assert.ok(effect.max.every((value, index) => area.has(index) || value === 0), '爆破必须裁切在真实 3×3 范围');
  } else {
    const color = board[origin + 1];
    for (let i = 0; i < board.length; i++) {
      if (board[i] === color && i !== origin + 1) assert.ok(effect.max[i] > .02, '祝福同色目标 ' + i);
    }
  }
  await assertMotionCleared();
  console.log(kind + (reduced ? ' 静态特效' : ' 实际特效') + ' 可见 ' + Math.round(effect.duration) + 'ms');
}

// 只改测试启动目录中的当前实例，使用真正的保存、打开和移动命令检验确定性道具布局。
async function loadFixture(card, board) {
  await page.locator('#match3-back').click();
  const game = { version: GAME_VERSION, score: 0, level: 1, points: 0, board };
  await application.evaluate(async (_, game) => {
    const store = globalThis.__dragonGirlApp.dashboard.plugins.hosts.get('official.match3').match3.store;
    await store.save(game);
    store.game = game;
  }, game);
  await openGame(card);
  assert.deepEqual(await snapshot(), game);
}

// 只固定下一步补位，避免随机补进的冰或道具改变后续测试所需的落点。
async function fixNextRefill() {
  await application.evaluate(() => {
    const { store } = globalThis.__dragonGirlApp.dashboard.plugins.hosts.get('official.match3').match3;
    const apply = store.apply;
    store.apply = function (action, move) {
      if (action !== 'match3-move') return apply.call(this, action, move);
      const originalRandom = Math.random;
      let seed = 45;
      Math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
      try {
        return apply.call(this, action, move);
      } finally {
        Math.random = originalRandom;
        store.apply = apply;
      }
    };
  });
}

// 固定补充棋子的随机序列，通过真实移动命令产生三轮普通消除并观察实际起播的音频节点。
async function checkOrdinaryCascade(card, board) {
  await loadFixture(card, board);
  await observeCues();
  await fixNextRefill();
  await drag(26, 27);
  // 在第一轮重力补充的真实中间帧检查时序、位移与顶部新棋子的淡入，确保填充过程可见。
  const falling = await page.waitForFunction(() => {
    const board = document.querySelector('#match3-board');
    const animations = board.getAnimations({ subtree: true }).filter(animation => {
      const frames = animation.effect?.getKeyframes();
      return frames?.[0]?.transform?.startsWith('translateY(-') && frames.at(-1).transform === 'none';
    });
    const incoming = animations.find(animation => Number(animation.effect.getKeyframes()[0].opacity) < 1);
    const moving = animations.find(animation => {
      const progress = animation.effect.getComputedTiming().progress;
      const sprite = animation.effect.target.getBoundingClientRect();
      const frame = board.getBoundingClientRect();
      return progress > .15 && progress < .75 && sprite.bottom > frame.top && sprite.top < frame.bottom;
    });
    if (!incoming || !moving) return false;
    const transform = new DOMMatrixReadOnly(getComputedStyle(moving.effect.target).transform);
    return { duration: moving.effect.getTiming().duration, displacement: transform.m42,
      incomingOpacity: Number(incoming.effect.getKeyframes()[0].opacity),
      lastOpacity: Number(incoming.effect.getKeyframes().at(-1).opacity) };
  });
  const drop = await falling.jsonValue();
  assert.ok(drop.duration >= 310 && drop.displacement < -2 && drop.incomingOpacity < 1 && drop.lastOpacity === 1, JSON.stringify(drop));
  // 使用实际连消通知和字体墨迹核对圆角提示框的左右视觉留白。
  const combo = page.locator('#match3-feedback span');
  await page.waitForFunction(() => document.querySelector('#match3-feedback span').textContent === '2 连消!');
  const padding = await combo.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect(), box = element.getBoundingClientRect();
    const style = getComputedStyle(element), canvas = document.createElement('canvas').getContext('2d');
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const ink = canvas.measureText(element.textContent);
    return { left: text.left - ink.actualBoundingBoxLeft - box.left, right: box.right - text.left - ink.actualBoundingBoxRight };
  });
  assert.ok(Math.abs(padding.left - padding.right) < 4, '连消提示左右视觉间距应一致：' + JSON.stringify(padding));
  assert.equal((await snapshot()).score, 54);
  const sounds = await page.evaluate(() => window.match3Cues.filter(event => ['match', 'combo'].includes(event.cue)));
  assert.deepEqual(sounds.map(event => [event.cue, event.played]), Array.from({ length: 3 }, () => ['match', 'match3-match']));
  await assertMotionCleared();
}

// 真实点击普通棋子和龙娘头像，比较按下前、持续按住及选中完成后三种状态的图案尺寸。
async function checkSelectedSize(card, board) {
  await loadFixture(card, Object.assign([...board], { 0: DRAGON }));
  const tiles = page.locator('#match3-board button');
  for (const index of [26, 0]) {
    const tile = tiles.nth(index);
    const image = tile.locator('img');
    // 等待该图片上的过渡结束后再读取真实矩形，避免仅比较样式声明。
    const size = () => image.evaluate(async element => {
      await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => {})));
      const { width, height } = element.getBoundingClientRect();
      return { width, height, transform: getComputedStyle(element).transform };
    });
    const initial = await size();
    const box = await tile.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    assert.deepEqual(await size(), initial, '按住棋子时图案尺寸不变');
    await page.mouse.up();
    assert.equal(await tile.getAttribute('aria-pressed'), 'true');
    assert.deepEqual(await size(), initial, '选中棋子时图案尺寸不变');
    await tile.click();
    assert.equal(await tile.getAttribute('aria-pressed'), 'false');
  }
  await assertMotionCleared();
}

// 固定棋局中的右移可消除三颗棋子，走错方向、漏提交或重复提交都能被发现。
async function checkDragTargets(card, board) {
  const first = 26;
  const second = 27;
  const wrong = first + SIZE;
  assert.ok(canSwap(board, first, second));
  assert.equal(canSwap(board, first, wrong), false);
  const tiles = page.locator('#match3-board button');
  const targets = page.locator('#match3-board .match3-drag-target');
  await application.evaluate(() => {
    const { dashboard } = globalThis.__dragonGirlApp;
    const dispatch = dashboard.command.bind(dashboard);
    dashboard.testMatch3Moves = [];
    // 记录实际到达主进程的目标格，每次仍由真实命令校验、保存和回放。
    dashboard.command = (command, value) => {
      if (command === 'plugins' && value?.action === 'match3-move') dashboard.testMatch3Moves.push([value.first, value.second]);
      return dispatch(command, value);
    };
  });
  const moves = () => application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testMatch3Moves);
  // 读回存档并消费本次手势的命令记录，确保一次手势只提交一次。
  const assertMove = async (expected = [first, second]) => {
    assert.ok((await snapshot()).score >= 9);
    assert.deepEqual(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testMatch3Moves.splice(0)), [expected]);
    await assertMotionCleared();
  };

  // 原格里轻微抖动仍可点选，也不能从原格直接跳到隔格或斜对角。
  await loadFixture(card, board);
  const initial = await snapshot();
  const { start } = await beginDrag(first, second);
  await page.mouse.move(start.x + 2, start.y + 1);
  await page.mouse.up();
  assert.equal(await tiles.nth(first).getAttribute('aria-pressed'), 'true');
  await tiles.nth(first).click();
  // 一次指针事件直接到隔格或斜对角时未命中任何相邻格，因此不触发交换。
  for (const destination of [second + 1, second + SIZE]) {
    const { end } = await beginDrag(first, destination);
    await page.mouse.move(end.x, end.y);
    await page.mouse.up();
  }
  assert.deepEqual(await snapshot(), initial);
  assert.deepEqual(await moves(), []);

  // 从原格右边缘到目标左边缘，只跨越缝隙和两侧很短的距离。
  const { source, target } = await dragGeometry(first, second);
  const nearSource = source.x + source.width - 1;
  const nearTarget = target.x + 1;
  assert.ok(nearTarget - nearSource < source.width * .2);
  await page.mouse.move(nearSource, start.y);
  await page.mouse.down();
  await page.mouse.move(nearTarget, start.y + 3);
  // 保持按住，必须已经实际计分和保存；继续拖动到其他格也不能再次提交。
  const whileHeld = await snapshot();
  assert.ok(whileHeld.score >= 9, '鼠标未松开时已完成一次真实交换');
  assert.deepEqual(await moves(), [[first, second]]);
  const further = await dragGeometry(second, second + 1);
  await page.mouse.move(further.end.x, further.end.y, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await snapshot(), whileHeld);
  await assertMove();

  // 先向下移动并显示下方邻格，再横向划进右格。原邻格的偏移与轮廓同时清除。
  await loadFixture(card, board);
  const aim = await beginDrag(first, second);
  const down = (aim.end.x - aim.start.x) * .25;
  await page.mouse.move(aim.start.x, aim.start.y + down);
  assert.ok(await tiles.nth(wrong).evaluate(tile => tile.classList.contains('match3-drag-target')));
  assert.deepEqual(await moves(), []);
  await page.mouse.move(aim.end.x, aim.start.y + down, { steps: 3 });
  const redirected = await snapshot();
  assert.ok(redirected.score >= 9);
  assert.deepEqual(await moves(), [[first, second]]);
  assert.equal(await tiles.nth(wrong).locator('.match3-sprite[style*="transform"]').count(), 0);
  assert.equal(await targets.count(), 0);
  await page.mouse.up();
  assert.deepEqual(await snapshot(), redirected);
  await assertMove();

  // 无效方向在按住时也正常走主进程校验与回弹，继续移动或松手不会重复交换。
  await loadFixture(card, board);
  await observeCues();
  const rejected = await beginDrag(first, wrong);
  await page.mouse.move(rejected.end.x, rejected.end.y);
  assert.deepEqual(await snapshot(), initial);
  assert.deepEqual(await moves(), [[first, wrong]]);
  assert.ok(await page.evaluate(() => window.match3Cues.some(event => event.cue === 'invalid' && event.played === 'match3-invalid')));
  await page.mouse.move(aim.end.x, aim.end.y, { steps: 4 });
  await page.mouse.up();
  assert.deepEqual(await snapshot(), initial);
  assert.deepEqual(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testMatch3Moves.splice(0)), [[first, wrong]]);
  await assertMotionCleared();

  // 在原格内已达到短滑距离时仍可改向，松手才提交该短滑。
  await loadFixture(card, board);
  await dragPartway(first, second);
  assert.deepEqual(await moves(), []);
  await page.mouse.up();
  await assertMove();

  // 触屏取消后解除捕获；鼠标随后只有松手事件到达右格，也应以新落点为准。
  await loadFixture(card, board);
  const cdp = await page.context().newCDPSession(page);
  try {
    const { start, end, source } = await dragGeometry(first, second);
    const wrongPoint = { x: start.x, y: start.y + source.height * .25 };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [wrongPoint] });
    assert.ok(await tiles.nth(wrong).evaluate(tile => tile.classList.contains('match3-drag-target')));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    assert.equal(await targets.count(), 0);
    assert.deepEqual(await snapshot(), initial);

    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...start, button: 'left', buttons: 1, clickCount: 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...wrongPoint, button: 'left', buttons: 1 });
    assert.ok(await tiles.nth(wrong).evaluate(tile => tile.classList.contains('match3-drag-target')));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...end, button: 'left', buttons: 0, clickCount: 1 });
    await assertMove();

    // 将同一个可消除的棋局转置，使用触屏向下拖动。保持触点不松也必须完成交换。
    const transposed = Array.from(board, (_, index) => board[(index % SIZE) * SIZE + Math.floor(index / SIZE)]);
    const vertical = [19, 27];
    assert.ok(canSwap(transposed, ...vertical));
    await loadFixture(card, transposed);
    const geometry = await dragGeometry(...vertical);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [geometry.start] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [geometry.end] });
    const touchHeld = await snapshot();
    assert.ok(touchHeld.score >= 9, '触点未松开时已实际交换');
    assert.deepEqual(await moves(), [vertical]);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.deepEqual(await snapshot(), touchHeld);
    await assertMove(vertical);
  } finally {
    await cdp.detach();
  }
}

// 截图只在显式提供输出目录时生成。
async function capture(name) {
  if (!preview) return;
  await page.mouse.move(0, 0);
  await page.locator('#match3-feedback span').waitFor({ state: 'hidden' });
  await page.screenshot({ path: path.join(preview, name + '.png'), animations: 'disabled', scale: 'css' });
}

// 喝水卡片也使用相同的卸载选择，恢复后可从正式历史查询读到保存的记录。
async function checkWaterRetention() {
  await page.locator('#match3-back').click();
  const water = page.locator('[data-plugin="official.water"]');
  await water.locator('.plug-install').click();
  const id = 'official.water';
  await page.evaluate(id => window.dragonGirl.command('plugins', { action: 'backfill', id, amount: 175, time: Date.now() - 1000 }), id);
  await water.locator('.plug-remove').click();
  await page.locator('.plug-dialog .plug-keep-data').click();
  await water.locator('.plug-install').waitFor();
  assert.equal(await water.locator('.plug-install').textContent(), '恢复并启用');
  await water.locator('.plug-install').click();
  const history = await page.evaluate(id => window.dragonGirl.command('plugins', { action: 'history', id }), id);
  assert.deepEqual(history.rows.map(row => row.amount), [175]);
  console.log('喝水记录在页面选择保留数据并重装后仍存在。');
}

try {
  await fs.mkdir(data, { recursive: true });
  await fs.mkdir(env.DRAGONGIRL_FIXTURE_HOME, { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({
    locale: 'zh-CN', dashboardTheme: 'light', soundEnabled: true, volume: .35,
  }));
  if (preview) await fs.mkdir(preview, { recursive: true });
  // 旧版首关 498 分迁移为新版的 2490 本关进度，上方四连过关，下方五连生成龙娘。
  const board = Array.from({ length: SIZE * SIZE }, (_, index) => (Math.floor(index / SIZE) + index % SIZE) % PIECES.length);
  Object.assign(board, { 25: 1, 28: 1, 29: AREA, 30: COLUMN, 57: 1, 60: 1, 61: 1, 62: 0 });
  await fs.writeFile(legacyFile, JSON.stringify({ version: 2, board, score: 498 }));
  let card = await launch();
  assert.equal(await card.locator('.plug-play').count(), 0);
  assert.equal(await page.locator('.main-nav [data-tab="match3"]').count(), 0);
  await card.locator('.plug-install').click();
  assert.equal(await card.locator('.plug-play').textContent(), '开始游戏');
  await fs.access(legacyFile);
  await openGame(card);
  await assert.rejects(fs.access(legacyFile), { code: 'ENOENT' });
  const migrated = await snapshot();
  assert.deepEqual(migrated.board, board);
  assert.equal(migrated.score, 498);
  assert.equal(migrated.level, 1);
  assert.equal(migrated.points, 2490);
  await checkHeaderLayout();
  await checkBossMode(card, migrated);
  // 四张普通棋子与四张道具图均可由应用协议解码，并留出透明边角。
  const images = await page.locator('#match3 img').evaluateAll(items => {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    const sources = new Set();
    for (const image of items) {
      if (sources.has(image.src)) continue;
      if (image.naturalWidth !== 192 || image.naturalHeight !== 192) return -1;
      context.clearRect(0, 0, 32, 32);
      context.drawImage(image, 0, 0, 32, 32);
      if (context.getImageData(0, 0, 1, 1).data[3] > 8) return -1;
      sources.add(image.src);
    }
    return sources.size;
  });
  assert.equal(images, 8);
  // 竖向飞梭的头像应使用正立素材，避免再被样式整体旋转。
  const verticalDash = page.locator('#match3-board button').nth(30).locator('img');
  assert.match(await verticalDash.getAttribute('src'), /dragon-dash-vertical\.webp$/);
  assert.equal(await verticalDash.evaluate(image => getComputedStyle(image).rotate), 'none');
  // 比较实际图案和棋格内层的宽度，验证普通宝石与道具的显示比例。
  const ratios = await page.locator('#match3-board button img').evaluateAll(images => [0, 30].map(index => {
    const image = images[index];
    return image.getBoundingClientRect().width / image.parentElement.getBoundingClientRect().width;
  }));
  assert.ok(Math.abs(ratios[0] - 0.88) < 0.005 && Math.abs(ratios[1] - 0.95) < 0.005);
  await checkAudio();
  await observeCues();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const positionBefore = await page.locator('#match3-board').boundingBox();
  await fixNextRefill();
  await holdNextCommand('match3-move');
  await drag(19, 27, true);
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testMatch3Held);
  await page.waitForFunction(() => {
    const board = document.querySelector('#match3-board');
    const from = board.children[19].firstElementChild.getBoundingClientRect();
    const to = board.children[27].getBoundingClientRect();
    return board.getAttribute('aria-busy') === 'true' && Math.abs(from.top - to.top) < 1 && Math.abs(from.left - to.left) < 1;
  });
  assert.equal(Number(await page.locator('#match3-board button').nth(19).getAttribute('data-piece')), board[19]);
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testReleaseMatch3());
  const passed = await snapshot();
  assert.ok(passed.score >= 510 && passed.level >= 2);
  assert.equal(await page.locator('#match3-completed').count(), 0);
  assert.equal(passed.board[27], ROW);
  assert.match(await page.locator('#match3-board button').nth(27).locator('img').getAttribute('src'), /dragon-dash\.webp$/);
  assert.match(await page.locator('#match3-feedback').textContent(), /通关/);
  // 提示在独占网格行内，通关时棋盘和右侧保持原有位置，正常存档不显示提示。
  const notice = page.locator('#match3-feedback');
  const noticeBox = await notice.boundingBox();
  const frame = await page.locator('.match3-frame').boundingBox();
  const info = await page.locator('.match3-info').boundingBox();
  const positionAfter = await page.locator('#match3-board').boundingBox();
  assert.equal(await notice.getAttribute('role'), 'status');
  assert.equal(await notice.getAttribute('aria-live'), 'polite');
  assert.ok(noticeBox.height > 0 && noticeBox.y + noticeBox.height <= frame.y);
  assert.ok(Math.abs(noticeBox.x + noticeBox.width / 2 - (frame.x + frame.width / 2)) < 1);
  assert.ok(Math.abs(frame.y - info.y) < 1);
  assert.deepEqual(positionAfter, positionBefore);
  assert.equal(await page.locator('#match3-status').isVisible(), false);
  const firstCues = await page.evaluate(() => window.match3Cues);
  for (const cue of ['swap', 'match', 'drop', 'award', 'level'])
    assert.ok(firstCues.some(event => event.cue === cue && event.enabled && event.volume === .35), cue);
  await assertMotionCleared();
  await fixNextRefill();
  await drag(51, 59);
  const reward = await snapshot();
  assert.equal(reward.board[59], DRAGON);
  assert.match(await page.locator('#match3-board button').nth(59).locator('img').getAttribute('src'), /dragon-girl\.webp$/);
  await capture('match3-rewards');

  // 和相邻棋子交换龙娘头像，至少应获得对应颜色的整盘得分。
  const neighbor = [58, 60, 51].find(index => reward.board[index] < ROW) ?? 58;
  const count = reward.board.filter(piece => piece === reward.board[neighbor]).length;
  await fixNextRefill();
  await drag(59, neighbor);
  const blessing = await snapshot();
  assert.ok(blessing.score >= reward.score + 3 * (count + 1));
  console.log('四连自动过关，五连龙娘祝福生成并交换消色，累计得分', blessing.score);

  // 单点飞梭后在道具动画中关窗，验证恢复的是已经落盘的最终棋局。
  const dash = blessing.board.indexOf(ROW);
  assert.ok(dash >= 0);
  await fixNextRefill();
  await page.locator('#match3-board button').nth(dash).click();
  await page.locator('#match3-board[aria-busy="true"] .match3-power-canvas').waitFor();
  const closed = page.waitForEvent('close');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.close());
  await closed;
  const opened = application.waitForEvent('window', { predicate: window => window.url().endsWith('/dashboard.html') });
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.open());
  await openGame(await openPlugins(await opened));
  await observeCues();
  const resumed = await snapshot();
  assert.ok(resumed.score >= blessing.score + SIZE * 3);
  console.log('特殊棋子连锁中关闭、重开窗口后棋局正确，得分', resumed.score);

  // 取消重玩保持棋局；确认后只重置本关进度、生成新的棋盘，关数与累计得分不变。
  await page.locator('#match3-restart').click();
  await page.locator('#match3-confirm [value="cancel"]').click();
  assert.deepEqual(await snapshot(), resumed);
  await page.locator('#match3-restart').click();
  await page.locator('#match3-confirm [value="restart"]').click();
  await page.waitForFunction(() => document.querySelector('#match3-progress').value === 0 &&
    document.querySelector('#match3-board').getAttribute('aria-busy') === 'false');
  let game = await snapshot();
  assert.equal(game.score, resumed.score);
  assert.equal(game.level, resumed.level);
  assert.equal(game.points, 0);
  assert.notDeepEqual(game.board, resumed.board);
  // 重玩可以出现冰块与道具，无效交换回弹用两颗可手动移动的普通棋子验证。
  const tiles = page.locator('#match3-board button');
  const invalid = game.board.findIndex((piece, index) => piece < ROW && index % SIZE !== SIZE - 1 &&
    game.board[index + 1] < ROW && !canSwap(game.board, index, index + 1));
  assert.ok(invalid >= 0);
  await tiles.nth(invalid).click();
  await tiles.nth(invalid + 1).click();
  assert.deepEqual(await snapshot(), game);
  await assertMotionCleared();
  const reboundCues = await page.evaluate(() => window.match3Cues.map(event => event.cue));
  assert.ok(reboundCues.includes('select') && reboundCues.includes('invalid'));
  assert.equal(await page.locator('#match3-board [tabindex="0"]').count(), 1);

  // 正常动画和减少动态效果两种模式都能连续交换，拖动、键盘和点击轮流使用。
  for (let turn = 0; turn < 12; turn++) {
    if (turn === 4) await page.emulateMedia({ reducedMotion: 'reduce' });
    const [first, second] = findMove(game.board);
    if (turn % 3 === 0 || canActivate(game.board[first])) await drag(first, second);
    else if (turn % 3 === 1) {
      await tiles.nth(first).press('Enter');
      await page.keyboard.press(second === first + SIZE ? 'ArrowDown' : 'ArrowRight');
      await page.keyboard.press('Space');
    } else {
      await tiles.nth(first).click();
      await tiles.nth(second).click();
    }
    // 点击生成的原生键盘事件可能在下一次绘制前到达，等待实际得分变化再读取最终存档。
    try {
      await page.waitForFunction(previous => Number(document.querySelector('#match3-score').textContent.replaceAll(',', '')) > previous,
        game.score, { timeout: 8000 });
    } catch (error) {
      console.log('有效移动未结算', turn, first, second, await page.evaluate(() => ({
        busy: document.querySelector('#match3-board').getAttribute('aria-busy'),
        status: document.querySelector('#match3-status').dataset.state,
        selected: [...document.querySelectorAll('#match3-board button[aria-pressed="true"]')].map(tile => tile.dataset.piece),
        focused: document.activeElement?.getAttribute('aria-label'),
        cues: window.match3Cues?.slice(-6),
      })));
      throw error;
    }
    const result = await snapshot();
    assert.ok(result.score > game.score, '每一步有效交换都应增加分数');
    game = result;
  }
  // 最小化时故意保留一次拖动，恢复后棋盘应从存档重绘并能继续操作。
  await dragPartway(...findMove(game.board));
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.minimize());
  await page.locator('#match3:not([data-loaded])').waitFor({ state: 'attached' });
  await assertMotionCleared();
  await page.mouse.up();
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.restore());
  await page.locator('#match3[data-loaded]').waitFor();
  assert.deepEqual(await snapshot(), game);
  await page.locator('[data-tab="usage"]').click();
  await assertMotionCleared();
  await application.evaluate(() => globalThis.__dragonGirlApp.monitor.publish());
  await openGame(await openPlugins());
  assert.deepEqual(await snapshot(), game);
  assert.equal(await page.locator('#match3-board [tabindex="0"]').count(), 1);
  await capture('match3-light');
  console.log('拖动、键盘和点击共 12 步，切到账本再返回后得分', game.score);

  // 退出整个应用后再次验证磁盘恢复，切到深色主题并检查窄窗口。
  await application.close();
  card = await launch();
  assert.equal(await card.locator('.plug-play').textContent(), '继续游戏');
  await openGame(card);
  assert.deepEqual(await snapshot(), game);
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="appearance"]').click();
  await page.locator('[data-select="interface-theme"]').click();
  await page.getByRole('option').and(page.locator('[data-value="dark"]')).click();
  await page.locator('#save-settings').click();
  await page.waitForFunction(() => document.documentElement.dataset.dashboardTheme === 'dark');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.setSize(880, 660));
  await openGame(await openPlugins());
  await page.locator('#toast').waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(), game);
  await checkHeaderLayout();
  await capture('match3-dark');

  // 延迟一份已读取的棋局回应，在停用、启用和重装后送达，验证旧回应不能覆盖新棋局。
  await holdNextCommand('match3-open');
  await page.locator('#match3-back').click();
  await card.locator('.plug-play').click();
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testMatch3Held);
  const session = await page.evaluate(async (id) => {
    const { items } = await window.dragonGirl.command('plugins', { action: 'list' });
    return items.find(({ manifest }) => manifest.id === id).match3.session;
  }, MATCH3_ID);
  await page.evaluate((id) => window.dragonGirl.command('plugins', { action: 'toggle', id, enabled: false }), MATCH3_ID);
  await page.locator('#match3').waitFor({ state: 'hidden' });
  await assertMotionCleared();
  await card.locator('.plug-play:disabled').waitFor();
  for (const action of ['match3-open', 'match3-move', 'match3-restart']) {
    await assert.rejects(page.evaluate((value) => window.dragonGirl.command('plugins', value),
      { action, id: MATCH3_ID, session }), /消消乐/);
  }
  await card.locator('.switch').check();
  await openGame(card);
  assert.deepEqual(await snapshot(), game);
  const previousFile = file;
  await page.locator('#match3-back').click();
  await card.locator('.plug-remove').click();
  await page.locator('.plug-dialog .plug-keep-data').click();
  await card.locator('.plug-install').waitFor();
  assert.equal(await card.locator('.plug-install').textContent(), '恢复并启用');
  await assert.rejects(fs.access(previousFile), { code: 'ENOENT' });
  const retainedFile = path.join(path.dirname(previousFile) + '.retained', 'match3.json');
  assert.deepEqual(JSON.parse(await fs.readFile(retainedFile, 'utf8')), game);
  await card.locator('.plug-install').click();
  await openGame(card);
  assert.equal(file, previousFile);
  assert.deepEqual(await snapshot(), game);

  // 明确选择删除数据时才新建安装实例。
  await page.locator('#match3-back').click();
  await card.locator('.plug-remove').click();
  await page.locator('.plug-dialog .plug-delete-data').click();
  await card.locator('.plug-install').click();
  await openGame(card);
  assert.notEqual(file, previousFile);
  await assert.rejects(fs.access(previousFile), { code: 'ENOENT' });
  const fresh = await snapshot();
  assert.equal(fresh.score, 0);
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testReleaseMatch3());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await snapshot(), fresh);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const cleanBoard = Array.from({ length: SIZE * SIZE }, (_, index) =>
    (Math.floor(index / SIZE) + index % SIZE) % PIECES.length);
  await checkSelectedSize(card, cleanBoard);
  await checkDragTargets(card, Object.assign([...cleanBoard], { 11: 1 }));
  await checkOrdinaryCascade(card, Object.assign([...cleanBoard], { 11: 1 }));

  // 逐个实际激活，核对画布像素、双向龙息和裁剪面积，减少动效也保留清楚的定格。
  for (const [piece, kind] of [[ROW, 'row'], [COLUMN, 'column'], [DRAGON, 'blessing'], [AREA, 'flame']])
    await checkSinglePower(card, cleanBoard, piece, kind);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await checkSinglePower(card, cleanBoard, ROW, 'row', { reduced: true });
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  // 道具连锁使用实际命中范围和声音，所有叠加光效通过同一画布播放。
  const chain = Object.assign([...cleanBoard], { 26: ROW, 28: AREA, 29: COLUMN, 45: DRAGON });
  await loadFixture(card, chain);
  await observeEffects();
  await observeCues();
  await page.locator('#match3-board button').nth(26).click();
  const chainEffect = await effectReadback();
  const expected = new Set([24, 25, 26, 27, 28, 29, 30, 31, 19, 20, 21, 35, 36, 37, 5, 13, 45, 53, 61,
    ...chain.flatMap((piece, index) => piece === 0 ? [index] : [])]);
  for (const index of expected) assert.ok(chainEffect.max[index] > .02, '连锁绘制命中格 ' + index);
  for (const cue of ['breath', 'blessing', 'flame']) {
    const calls = await page.evaluate(cue => window.match3Cues.filter(event => event.cue === cue).length, cue);
    assert.equal(calls, 1, '同轮相同音色只请求一次');
  }
  await assertMotionCleared();

  // 双头像同时从各自落点扩散，整盘都出现可见星芒。
  await loadFixture(card, Object.assign([...cleanBoard], { 27: DRAGON, 28: DRAGON }));
  await observeEffects();
  await drag(27, 28);
  const double = await effectReadback();
  assert.ok(double.max.every(value => value > .02), '双祝福实际点亮整盘');
  await assertMotionCleared();
  await checkWaterRetention();
  assert.deepEqual(errors, []);
  console.log('迁移、启停、卸载重装、延迟响应、跨进程续玩、音频和棋盘特效验收通过', binary ?? '源码');
} finally {
  await application?.close().catch(() => {});
  await fs.rm(temp, { recursive: true, force: true });
}
