import '../require-test-desktop.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { _electron } from 'playwright';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-snow-'));
const artifacts = path.join(root, '.artifacts/snow-settings');
const binary = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_FIXTURE_HOME: directory, DRAGONGIRL_DATA_DIR: directory };
delete env.ELECTRON_RUN_AS_NODE;
const report = {};
let app, page, session;

// 只在隔离的测试窗口计数，记录真实动画回调的耗时，以及资源申请与释放的配对情况。
function observeSnow() {
  const data = window.snowAudit = { frames: 0, workMs: 0, timers: 0, peakTimers: 0, mounts: 0, observers: 0, listeners: 0 };
  const active = new Set();
  // 刷新回调可能只检查时钟。必须实际重绘侧栏画布才算一帧，空回调不能抬高帧率。
  const context = CanvasRenderingContext2D.prototype, clear = context.clearRect;
  let sampling = false, painted = false;
  context.clearRect = function (...args) {
    if (sampling && this.canvas.classList.contains('sidebar-snow')) painted = true;
    return clear.apply(this, args);
  };
  const start = window.requestAnimationFrame.bind(window), stop = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = fn => {
    if (fn.name !== 'tickSnow') return start(fn);
    const id = start(time => {
      // 先从预约集合移除当前回调，再允许它申请下一帧，以便发现重复运行的动画。
      active.delete(id);
      data.timers = active.size;
      const before = performance.now();
      sampling = true;
      painted = false;
      try { fn(time); } finally { sampling = false; }
      if (painted) data.frames++;
      data.workMs += performance.now() - before;
    });
    active.add(id);
    data.timers = active.size;
    data.peakTimers = Math.max(data.peakTimers, data.timers);
    return id;
  };
  window.cancelAnimationFrame = id => {
    active.delete(id);
    data.timers = active.size;
    stop(id);
  };
  window.ResizeObserver = class extends ResizeObserver {
    // 只追踪观察飘雪画布的实例。
    observe(target, options) {
      if (target.matches('.sidebar-snow') && !this.snow) { this.snow = true; data.observers++; data.mounts++; }
      super.observe(target, options);
    }
    // 同一个观察器重复断开也只计一次。
    disconnect() {
      if (this.snow) { this.snow = false; data.observers--; }
      super.disconnect();
    }
  };
  for (const [method, change] of [['addEventListener', 1], ['removeEventListener', -1]]) {
    const original = EventTarget.prototype[method];
    EventTarget.prototype[method] = function(type, callback, ...args) {
      if ((callback?.name === 'sync' && ((this === document && type === 'visibilitychange') ||
          (this instanceof MediaQueryList && type === 'change'))) ||
          (callback?.name === 'refreshPalette' && this === document && type === 'dashboard-theme-change'))
        data.listeners += change;
      return original.call(this, type, callback, ...args);
    };
  }
}

// 通过正式设置表单保存，覆盖自定义选择框、持久化与桌面实时推送。
async function save(enabled, speed, style) {
  await page.locator('[data-tab="settings"]').click();
  await page.locator('#snow-enabled').setChecked(enabled);
  for (const [field, value] of [['snow-speed', speed], ['snow-style', style]]) {
    if (!enabled) {
      assert.ok(await page.locator('[data-select="' + field + '"]').isDisabled());
      continue;
    }
    await page.locator('[data-select="' + field + '"]').click();
    await page.locator('#' + field + '-list [data-value="' + value + '"]').click();
  }
  await page.locator('#save-settings').click();
  await page.waitForFunction(() => !document.querySelector('#save-settings').disabled &&
    document.querySelector('#dirty-hint').dataset.dirty === 'false');
  const stored = JSON.parse(await fs.readFile(path.join(directory, 'settings.json'), 'utf8'));
  assert.equal(stored.snowEnabled, enabled);
  if (enabled) assert.deepEqual([stored.snowSpeed, stored.snowStyle], [speed, style]);
  await page.waitForFunction(on => document.querySelector('.sidebar-snow').hidden === !on, enabled);
}

// 让消息队列和观察器完成工作，再通过 Chromium 强制回收并采样堆、DOM 和外部缓冲。
async function memory() {
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
  await session.send('HeapProfiler.collectGarbage');
  const heap = await session.send('Runtime.getHeapUsage');
  const dom = await session.send('Memory.getDOMCounters');
  const residentKiB = await app.evaluate(({ app }) => {
    const pid = globalThis.__dragonGirlApp.dashboard.window.webContents.getOSProcessId();
    const metrics = app.getAppMetrics();
    return { renderer: metrics.find(p => p.pid === pid)?.memory.workingSetSize,
      gpu: metrics.find(p => p.type === 'GPU')?.memory.workingSetSize };
  });
  return { heap: heap.usedSize, backing: heap.backingStorageSize, ...dom, residentKiB };
}

// 走真实的后台快照入口反复启停，结束时回到同一状态，便于比较内存。
async function cycle(count) {
  const mounts = await page.evaluate(() => window.snowAudit.mounts);
  await app.evaluate((_, count) => {
    const { dashboard, monitor } = globalThis.__dragonGirlApp;
    const snapshot = monitor.snapshot();
    for (let i = 0; i < count; i++) {
      for (const snowEnabled of [true, false]) {
        dashboard.window.webContents.send('dg:monitor', { ...snapshot,
          settings: { ...snapshot.settings, snowEnabled, snowSpeed: 'fast', snowStyle: 'crystals' } });
      }
    }
  }, count);
  // 逐次核对创建数量，防止 IPC 尚未送达时提前测量。
  await page.waitForFunction(expected => window.snowAudit.mounts >= expected &&
    document.querySelector('.sidebar-snow').hidden && !window.snowAudit.timers, mounts + count);
}

// 窗口可见时，检查禁用动效后没有新的动画回调。
async function assertStopped() {
  await page.waitForFunction(() => window.snowAudit.timers === 0, null, { timeout: 5000 });
  const first = await page.evaluate(() => window.snowAudit.frames);
  await delay(1200);
  assert.equal(await page.evaluate(() => window.snowAudit.frames), first);
}

// Windows 可能挂起整个隐藏页面，等它回答再 show 会互相等待。
// 在应用处理完可见性消息后记录帧数，由测试进程恢复窗口，再读取结果。
async function verifyVisibility(minimize) {
  await page.evaluate(() => {
    const states = window.snowVisibility = {};
    window.stopVisibilityAudit = window.dragonGirl.onDashboardVisibility(visible => {
      const { frames, timers } = window.snowAudit;
      if (!visible) states.hidden ??= { frames, timers };
      else if (states.hidden) states.restored ??= { frames, timers };
    });
  });
  await app.evaluate((_, minimize) => {
    const win = globalThis.__dragonGirlApp.dashboard.window;
    if (minimize) win.minimize(); else win.hide();
  }, minimize);
  await delay(1200);
  const hidden = await app.evaluate((_, minimize) => {
    const win = globalThis.__dragonGirlApp.dashboard.window;
    const stopped = minimize ? win.isMinimized() : !win.isVisible();
    if (minimize) win.restore(); else win.show();
    return stopped;
  }, minimize);
  assert.ok(hidden, '管理窗口未隐藏或最小化');
  await page.waitForFunction(() => !document.hidden && window.snowAudit.timers === 1 &&
    window.snowAudit.frames > window.snowVisibility.restored?.frames, null, { timeout: 5000 });
  const states = await page.evaluate(() => {
    window.stopVisibilityAudit();
    return window.snowVisibility;
  });
  assert.equal(states.hidden.timers, 0);
  assert.equal(states.restored.frames, states.hidden.frames, '窗口不可见期间仍在绘制飘雪');
}

// 记录相邻两帧的真实绘制参数，核对切档只改变位移，同一批雪花的半径和数量保持一致。
async function verifyFallSpeed() {
  await page.locator('.sidebar-snow').evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const clear = ctx.clearRect.bind(ctx), arc = ctx.arc.bind(ctx);
    const frames = window.snowFrames = { previous: [], current: [] };
    ctx.clearRect = (...args) => {
      frames.previousTime = frames.time;
      frames.time = performance.now();
      frames.previous = frames.current;
      frames.current = [];
      clear(...args);
    };
    ctx.arc = (x, y, radius, ...args) => {
      frames.current.push({ y, radius });
      arc(x, y, radius, ...args);
    };
  });
  let reference;
  for (const [speed, multiplier] of [['slow', 1], ['normal', 2], ['fast', 4]]) {
    await save(true, speed, 'dots');
    // 仅取样时暂停自动走时，避免 tick 和 clearRect 两次读数跨过毫秒边界。
    // 主动推进十帧后再读最后两帧，跳到暂停点时的首帧不参与测速。
    await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
    let frames;
    try {
      await page.clock.runFor(500);
      frames = await page.evaluate(() => window.snowFrames);
    } finally {
      await page.clock.resume();
    }
    const { current, previous, time, previousTime } = frames;
    assert.ok(current.length > 1 && current.length === previous.length);
    const radii = current.map(flake => flake.radius);
    const interval = (time - previousTime) / 1000;
    assert.ok(interval > 0 && interval <= 0.15);
    const offsets = current.map((flake, i) => (flake.y - previous[i].y) / interval);
    reference ??= { radii, offsets };
    assert.deepEqual(radii, reference.radii);
    const falling = offsets.filter((dy, i) => dy > 0 && reference.offsets[i] > 0);
    assert.ok(falling.length >= current.length / 2);
    offsets.forEach((dy, i) => {
      if (dy > 0 && reference.offsets[i] > 0)
        assert.ok(Math.abs(dy - multiplier * reference.offsets[i]) < 0.02, JSON.stringify({ speed, dy, baseline: reference.offsets[i], interval }));
    });
  }
  // 恢复画布原方法，后续长时间积雪测量不产生逐帧记录。
  await page.locator('.sidebar-snow').evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    delete ctx.clearRect;
    delete ctx.arc;
    delete window.snowFrames;
  });
}

// 仅在两分钟积雪厚度的模拟阶段接管飘雪回调。上方实际一分钟帧率测试不使用模拟时间。
function captureSnowFrames() {
  const start = window.requestAnimationFrame;
  window.requestAnimationFrame = function (callback) {
    if (callback.name !== 'tickSnow') return start.call(window, callback);
    window.requestAnimationFrame = start;
    const began = performance.now();
    // 保留一个可取消的浏览器帧编号，不让页面上其他组件跟着加速。
    const timer = start.call(window, () => {});
    window.advanceSnow = () => {
      const previous = Object.getOwnPropertyDescriptor(performance, 'now');
      let now = began, pending = callback;
      try {
        Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
        // 逐次消费应用请求的下一帧。若应用漏调或重复请求，立即报告。
        window.requestAnimationFrame = next => {
          if (next.name !== 'tickSnow') return start.call(window, next);
          if (pending) throw Error('飘雪重复申请下一帧');
          pending = next;
          return timer;
        };
        for (let frame = 0; frame < 2400; frame++) {
          now += 50;
          const next = pending;
          pending = null;
          next(now);
        }
      } finally {
        window.requestAnimationFrame = start;
        if (previous) Object.defineProperty(performance, 'now', previous);
        else delete performance.now;
        delete window.advanceSnow;
      }
    };
    return timer;
  };
}

// 同一实际窗口分别按三档速度运行相同的模拟时长，从画布像素读取积雪厚度。
async function accumulatedDepth(speed) {
  await save(false);
  await page.evaluate(captureSnowFrames);
  await save(true, speed, 'dots');
  return page.locator('.sidebar-snow').evaluate(canvas => {
    window.advanceSnow();
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
    let sum = 0;
    for (let x = 0; x < width; x++) {
      let y = height - 1;
      while (y >= 0 && data[(y * width + x) * 4 + 3] > 160) y--;
      sum += height - 1 - y;
    }
    return sum / width / devicePixelRatio;
  });
}

try {
  await fs.mkdir(artifacts, { recursive: true });
  await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify({ mode: 'desktop', notifications: false }));
  app = await _electron.launch({ cwd: root, env, ...(binary ? { executablePath: binary, args: [] } : { args: [root] }) });
  app.process().stderr.on('data', chunk => {
    if (/FATAL|窗口页面已退出|snow-audit/.test(String(chunk))) console.error(String(chunk).trim());
  });
  page = app.windows().find(w => w.url().endsWith('/dashboard.html')) ??
    await app.waitForEvent('window', { predicate: w => w.url().endsWith('/dashboard.html') });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  // 等首次管理页就绪再装入探针，避免重载与桌面窗口首次导航竞争。
  await page.locator('#app-version').filter({ hasText: /v\d/ }).waitFor();
  await page.addInitScript(observeSnow);
  await page.reload();
  await page.locator('#app-version').waitFor();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.snowAudit.frames > 1);
  // 给隔离测试窗口明确的标题，便于同时运行正常的已安装应用。
  await page.evaluate(() => {
    document.title = '飘雪性能测试（临时数据）';
    document.querySelector('.dashboard-titlebar span').textContent = document.title;
  });
  await save(true, 'fast', 'crystals');
  await page.locator('.brand').screenshot({ path: path.join(artifacts, 'crystals.png') });
  // 取消草稿不能更改正在运行的动画，也不能覆盖已经保存的选项。
  await page.locator('#snow-enabled').uncheck();
  await page.locator('#cancel-settings').click();
  assert.ok(await page.locator('#snow-enabled').isChecked());
  assert.equal(await page.locator('#snow-style').inputValue(), 'crystals');
  await save(false);
  await assertStopped();
  assert.deepEqual(await page.locator('.sidebar-snow').evaluate(c => [c.width, c.height]), [0, 0]);
  session = await page.context().newCDPSession(page);
  await cycle(25);
  report.toggleMemory = [await memory()];
  for (let batch = 0; batch < 8; batch++) {
    await cycle(250);
    report.toggleMemory.push(await memory());
  }
  report.afterToggles = await page.evaluate(() => ({ ...window.snowAudit }));
  report.toggleCycles = 2025;
  const after = report.afterToggles;
  assert.deepEqual([after.timers, after.observers, after.listeners, after.peakTimers], [0, 0, 0, 1]);
  const first = report.toggleMemory[0], last = report.toggleMemory.at(-1);
  assert.ok(last.heap - first.heap < 1024 * 1024 && last.nodes <= first.nodes + 15 &&
    last.jsEventListeners <= first.jsEventListeners + 5, JSON.stringify(report.toggleMemory));
  console.log('反复开关后', JSON.stringify({ memory: report.toggleMemory, resources: after }));
  await fs.writeFile(path.join(artifacts, 'toggle-stress.json'), JSON.stringify({
    cycles: report.toggleCycles, memory: report.toggleMemory, resources: after,
  }, null, 2));

  await save(true, 'fast', 'crystals');
  // Playwright 会模拟前台焦点，恢复原生可见性后再验证真实的隐藏窗口。
  await page.waitForFunction(() => window.snowAudit.timers === 1);
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  await verifyVisibility(false);
  await verifyVisibility(true);
  // macOS 的 restore 可能先恢复可见性、后恢复焦点。先在真实前台确认仍在绘制，
  // 避免把后台暂停误判成减少动效；停帧时不依赖下一次屏幕刷新来读取断言。
  if (process.platform === 'darwin') {
    await app.evaluate(({ app }) => {
      app.focus({ steal: true });
      globalThis.__dragonGirlApp.dashboard.window.focus();
    });
    const previous = await page.evaluate(() => window.snowAudit.frames);
    await page.waitForFunction(n => document.hasFocus() && !document.hidden &&
      window.snowAudit.frames > n, previous, { timeout: 5000 });
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.hidden && matchMedia('(prefers-reduced-motion: reduce)').matches &&
    window.snowAudit.timers === 0, null, { polling: 50 });
  await assertStopped();
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => !matchMedia('(prefers-reduced-motion: reduce)').matches && window.snowAudit.timers === 1);
  await page.locator('[data-tab="overview"]').click();
  await app.evaluate(({ app }) => {
    const win = globalThis.__dragonGirlApp.dashboard.window;
    // 隔离桌面上从最小化恢复后，macOS 可能只恢复了窗口而应用仍在后台。
    if (process.platform === 'darwin') app.focus({ steal: true });
    win.focus();
    win.once('closed', () => console.warn('[snow-audit] 原生管理窗口已关闭'));
  });
  // 确认真正的前台状态，等待反复创建和销毁画布产生的临时对象回收后再测连续负载。
  await page.waitForFunction(() => document.hasFocus() && !document.hidden, null, { timeout: 5000 });
  await memory();
  await delay(2000);
  console.log('原生隐藏、最小化、恢复和减少动态效果验证通过。');

  // 在最高负载下真实运行一分钟，每十五秒记录回收后的内存和主线程占用。
  await session.send('Performance.enable');
  // 在同一个渲染器里记录无绘制任务的调度频率，帮忙区分托管桌面忙碌和绘图变慢。
  await page.evaluate(() => {
    window.referenceCount = 0;
    window.referenceTimer = setInterval(() => window.referenceCount++, 50);
  });
  // 主线程忙碌时间包括界面、脚本和绘制提交。
  const metrics = async () => Object.fromEntries((await session.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  // 强制 GC 会暂停渲染器。每段独立计量真实运行的 15 秒，回收和内存检查放在两段之间。
  let elapsed = 0, frames = 0, workMs = 0, busy = 0;
  report.runningMemory = [await memory()];
  // 在同一时刻采集绘图和对照计时器的次数。避免把分段之间强制回收期间的计数算入对照。
  const sampleTimers = () => page.evaluate(() => ({ ...window.snowAudit, ticks:window.referenceCount }));
  let ticks = 0;
  for (let sample = 0; sample < 4; sample++) {
    const baseline = await metrics(), work = await sampleTimers();
    await delay(15000);
    const end = await metrics(), result = await sampleTimers();
    elapsed += end.Timestamp - baseline.Timestamp;
    frames += result.frames - work.frames;
    ticks += result.ticks - work.ticks;
    workMs += result.workMs - work.workMs;
    busy += end.TaskDuration - baseline.TaskDuration;
    assert.equal(result.peakTimers, 1, '飘雪重复创建了计时器');
    report.runningMemory.push(await memory());
    console.log('快速档负载采样', sample + 1, JSON.stringify({
      heap:report.runningMemory.at(-1).heap, seconds:end.Timestamp-baseline.Timestamp,
      frames:result.frames-work.frames, reference:result.ticks-work.ticks, paintMs:result.workMs-work.workMs,
    }));
  }
  const reference = await page.evaluate(() => {
    clearInterval(window.referenceTimer);
    return { focused: document.hasFocus(), hidden: document.hidden };
  });
  reference.ticks = ticks;
  report.load = { seconds: elapsed, frames, meanFrameMs: workMs / frames, rendererBusyPercent: 100 * busy / elapsed, reference };
  assert.ok(frames > elapsed * 12, JSON.stringify(report.load));
  // 每段的首尾各允许一次取整误差，高刷屏不得让实际绘制频率突破 20 帧预算。
  assert.ok(frames <= elapsed * 20 + 8, JSON.stringify(report.load));
  assert.ok(report.runningMemory.at(-1).heap - report.runningMemory[0].heap < 1024 * 1024, JSON.stringify(report.runningMemory));
  console.log('快速档六角雪花持续运行', JSON.stringify(report.load));

  // 实际销毁并重开窗口，旧的 webContents 必须释放，每次只保留一个管理页。
  await session.detach();
  for (let i = 0; i < 5; i++) {
    const old = await app.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.webContents.id);
    const closed = page.waitForEvent('close');
    await app.evaluate(() => globalThis.__dragonGirlApp.dashboard.window.close());
    await closed;
    const opened = app.waitForEvent('window', { predicate: w => w.url().endsWith('/dashboard.html') });
    await app.evaluate(() => globalThis.__dragonGirlApp.dashboard.open());
    page = await opened;
    page.on('pageerror', error => errors.push(error.message));
    await page.locator('#app-version').filter({ hasText: /v\d/ }).waitFor();
    assert.ok(await app.evaluate(({ webContents }, id) => !webContents.fromId(id) &&
      webContents.getAllWebContents().filter(w => w.getURL().endsWith('/dashboard.html')).length === 1, old));
  }
  report.reopenedWindows = 5;
  await page.locator('[data-tab="settings"]').click();
  assert.equal(await page.locator('#snow-speed').inputValue(), 'fast');
  assert.equal(await page.locator('#snow-style').inputValue(), 'crystals');
  await page.clock.install();
  await page.reload();
  await page.locator('#app-version').filter({ hasText: /v\d/ }).waitFor();
  await verifyFallSpeed();
  report.depthAt120s = {};
  for (const speed of ['slow', 'normal', 'fast']) {
    report.depthAt120s[speed] = await accumulatedDepth(speed);
    console.log('已完成两分钟积雪测量', speed, report.depthAt120s[speed]);
  }
  const { slow, normal, fast } = report.depthAt120s;
  assert.ok(fast > normal + 1 && normal > slow + 0.3, JSON.stringify(report.depthAt120s));
  assert.deepEqual(errors, []);
  await fs.writeFile(path.join(artifacts, 'performance.json'), JSON.stringify(report, null, 2));
  console.log('两分钟积雪厚度', report.depthAt120s);
} finally {
  await app?.close().catch(() => {});
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
