import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { COMPOSER_LEFT_SHIFT, COMPOSER_UP_SHIFT } from '../../src/shared/composer-placement.js';

// 独立桌面验收：使用真实透明窗口和指定窗口的视频捕获，账号、路由及日志均为隔离夹具。
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-composer-smoke-'));
const user = await fs.realpath(temp);
const home = path.join(user, '.codex');
const data = path.join(user, 'data');
const binary = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const preview = process.env.DRAGONGIRL_COMPOSER_SCREENSHOTS;
const threadOne = '01a2a111-1111-7111-8111-111111111111';
const threadTwo = '01a2a222-2222-7222-8222-222222222222';
let application, routes;

// 合成的通用工具栏模拟真实定位所需的圆环、模型文字、麦克风及发送按钮关系。
const fixture = `<!doctype html><html><head><meta charset="utf-8"><style>
  :root { color-scheme: light; --page:#f7f7f7; --panel:#fff; --ink:#222; --ring:#ddd; --track:#777; }
  :root[data-theme=dark] { color-scheme:dark; --page:#181818; --panel:#242424; --ink:#eee; --ring:#444; --track:#aaa; }
  body { margin:0; background:var(--page); color:var(--ink); font:13px system-ui; }
  .box { position:absolute; bottom:15px; left:0; right:0; margin:auto; width:min(820px,90%); height:100px; border-radius:20px; background:var(--panel); }
  .row { position:absolute; display:flex; justify-content:space-between; align-items:center; bottom:8px; left:16px; right:9px; height:28px; }
  .controls { display:flex; align-items:center; gap:14px; white-space:nowrap; }
  .send { width:28px;height:28px;border-radius:50%;background:#315cac;display:grid;place-items:center;color:white;font-size:19px; }
  #ring { width:12px;height:12px; } #mic { width:17px;height:19px; flex:none; }
  </style></head><body><div class="box"><div class="row"><span>＋ &nbsp; Permission</span><div class="controls">
  <svg id="ring" viewBox="0 0 12 12"><circle cx="6" cy="6" r="5.2" stroke="var(--ring)" stroke-width="1.5" fill="none"/><path d="M 6 0.8 A 5.2 5.2 0 0 1 10.8 4" stroke="var(--track)" stroke-width="1.5" fill="none"/></svg>
  <span id="model">Sample Model</span>
  <svg id="mic" viewBox="0 0 17 19" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><rect x="4.7" y="3" width="6" height="9" rx="3"/><path d="M 3 10.5 V 11 A 4.7 4.7 0 0 0 12.4 11 V 10.5 M 7.7 15.7 V 17"/></svg>
  <span class="send">↑</span></div></div></div></body></html>`;

// 任务开始与用量记录按真实协议写入，避免测试直接构造主进程展示值。
function line(type, payload, seconds = 0) {
  return JSON.stringify({ type, payload, timestamp: new Date(Date.now() + seconds * 1000).toISOString() }) + '\n';
}
// 计算包含缓存输入的完整 Tokens 数量，用于合成日志。
function counts(input, output, cached) {
  return { input_tokens: input, output_tokens: output, cached_input_tokens: cached, total_tokens: input + output };
}
// 等待窗口与 Worker 实际达到预期状态，不用固定睡眠替代验收。
async function until(check, message) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(message + '：' + JSON.stringify(await state().catch(() => null)));
}

// 从实际控制器获取透明窗口几何与已接受的路由数据。
async function state() {
  return application.evaluate(() => {
    const overlay = globalThis.__dragonGirlApp.dashboard.composerOverlay;
    return { visible: overlay.window?.isVisible() || false, ready: !!overlay.ready,
      usage: overlay.usage, anchor: overlay.anchor, bounds: overlay.window?.getBounds(), worker: !!overlay.worker,
      target: overlay.target?.frame?.id, capture: overlay.capture?.sourceId, status: overlay.status,
      frame: overlay.target?.frame, preferredWidth: overlay.preferredWidth, textFits: overlay.textFits, lastAnchor: overlay.lastConfirmedAnchorAt,
      permissionRequested: globalThis.composerPermissionRequested || 0 };
  });
}

try {
  const folder = path.join(home, 'sessions', '2026', '12', '23');
  await fs.mkdir(folder, { recursive: true });
  // 固定验收文案的语言，避免不同系统语言改变字形宽度和预期文本。
  await fs.mkdir(data, { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({ locale: 'zh-CN' }));
  const stateDB = new DatabaseSync(path.join(home, 'state_5.sqlite'));
  stateDB.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,rollout_path TEXT)');
  const files = [];
  for (const [index, id] of [threadOne, threadTwo].entries()) {
    const file = path.join(folder, `rollout-2026-12-23T04-00-00-${id}.jsonl`);
    files.push(file);
    const usage = index ? counts(200, 50, 100) : counts(1000, 200, 750);
    await fs.writeFile(file, line('session_meta', { id, source: 'cli' })
      + line('event_msg', { type: 'task_started', turn_id: 'one' }, 1)
      + line('event_msg', { type: 'token_count', info: { total_token_usage: usage } }, 2));
    stateDB.prepare('INSERT INTO threads VALUES (?,?)').run(id, file);
  }
  stateDB.close();
  routes = new DatabaseSync(path.join(home, '.codex-global-state.sqlite'));
  routes.exec('PRAGMA journal_mode=WAL; CREATE TABLE settings(scope TEXT,key TEXT,value TEXT,PRIMARY KEY(scope,key))');
  routes.prepare('INSERT INTO settings VALUES (?,?,?)').run('global', 'electron-renderer-content-owner', JSON.stringify('fixture'));
  const route = routes.prepare('INSERT OR REPLACE INTO settings VALUES (?,?,?)');
  route.run('electron-owner-atoms:fixture', 'desktop-last-route-v1', JSON.stringify(`/local/${threadOne}`));
  const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1', DRAGONGIRL_FIXTURE_HOME: user, DRAGONGIRL_DATA_DIR: data };
  delete env.ELECTRON_RUN_AS_NODE;
  application = await electron.launch({ cwd: root, env, ...(binary ? { executablePath: binary, args: [] } : { args: [root] }) });
  const dashboard = window => window.url().endsWith('/dashboard.html');
  const page = application.windows().find(dashboard) || await application.waitForEvent('window', { predicate: dashboard });
  await page.locator('[data-tab="settings"]').click();
  const option = page.locator('#show-composer-usage');
  await option.waitFor();
  assert.equal(await option.isChecked(), false);
  assert.equal((await state()).worker, false);

  // 在同一个 GUI 验收进程中创建独立的聊天夹具窗口，使用实际捕获源编号而不是假图像。
  await application.evaluate(async ({ BrowserWindow }, { markup, home }) => {
    const host = new BrowserWindow({ width: 1100, height: 680, show: false });
    globalThis.composerFixture = host;
    await host.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(markup));
    host.show();
    const { monitor } = globalThis.__dragonGirlApp;
    const frame = { id: Number(host.getMediaSourceId().split(':')[1]), ...host.getBounds() };
    monitor.processes = [{ pid: process.pid, home, frontmost: true, windows: [frame], platform: process.platform }];
    monitor.windowOrder = [frame.id]; monitor.normalWindows = [frame]; monitor.screenPermission = false;
    // 模拟真正的 Electron 录屏权限被拒绝，捕获器不能启动；授权入口由夹具记录，避免修改真实系统设置。
    const overlay = globalThis.__dragonGirlApp.dashboard.composerOverlay;
    overlay.capturePermission = () => 'denied';
    overlay.requestPermission = async () => { globalThis.composerPermissionRequested = (globalThis.composerPermissionRequested || 0) + 1; };
    monitor.emit('windows');
  }, { markup: fixture, home });
  await option.check();
  await page.locator('#save-settings').click();
  await until(async () => { const value = await state(); return value.status === 'permission' && value.permissionRequested === 1 && !value.worker && !value.capture; }, '未授权时没有提示或启动了捕获');
  assert.equal(await page.locator('#composer-permission').isVisible(), true);
  await page.locator('#composer-permission').click();
  await until(async () => (await state()).permissionRequested === 2, '录屏权限按钮未触发');
  // 真实 Electron 已获授权即可开始捕获，原生桥的窗口信息权限仍保持 false。
  await application.evaluate(() => {
    const overlay = globalThis.__dragonGirlApp.dashboard.composerOverlay;
    delete overlay.capturePermission;
    delete overlay.requestPermission;
    overlay.sync();
  });
  const initial = await until(async () => { const value = await state(); return value.visible && value.usage?.total === 1200 && value.textFits && value.preferredWidth ? value : null; }, '开启后未显示当前对话统计');
  assert.equal(initial.status, 'ready');
  assert.equal(await page.locator('#composer-permission').isVisible(), false);
  const overlayPage = application.windows().find(window => window.url().endsWith('/composer-usage.html'));
  assert.ok(overlayPage);
  assert.equal(await overlayPage.locator('#metrics').textContent(), '本轮 1.2K · 缓存 75.0%');
  await until(() => overlayPage.locator('#metrics').isVisible(), '两项文字未在悬浮窗中显示');

  // 检查真实画布墨迹四边都有安全留白，字形中心精确落在已识别的模型文字中心。
  const ink = await overlayPage.evaluate(() => {
    const canvas = document.querySelector('#metrics-canvas');
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let minX = width, maxX = -1, minY = height, maxY = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3] > 24) {
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const sx = canvas.clientWidth / width, sy = canvas.clientHeight / height;
    return { left: minX * sx, right: (maxX + 1) * sx, center: (minY + maxY + 1) / 2 * sy,
      top: minY * sy, bottom: (maxY + 1) * sy, width: canvas.clientWidth, height: canvas.clientHeight };
  });
  assert.ok(ink.left >= 2 && ink.right <= ink.width - 2 && ink.top >= 1 && ink.bottom <= ink.height - 1, JSON.stringify(ink));
  const scale = initial.anchor.scale * initial.frame.width / initial.anchor.width;
  assert.ok(Math.abs(initial.bounds.y + ink.center - (initial.frame.y + initial.frame.height * initial.anchor.y - COMPOSER_UP_SHIFT * scale)) < 1.5, '实际字形没有完成向上校准');
  assert.ok(Math.abs(initial.bounds.x + initial.bounds.width - (initial.frame.x + initial.frame.width * initial.anchor.right - COMPOSER_LEFT_SHIFT * scale)) < 1.5, '上下文圆环前的间距未调整');
  assert.ok(initial.bounds.width <= initial.preferredWidth + 2, '实际窗口没有按文字宽度收紧');

  // 在真实捕获窗口合成同一幅透明字形，确认捕获自己的文字时不触发空白宽度收缩或隐藏。
  const ownImage = await overlayPage.locator('#metrics-canvas').evaluate(canvas => canvas.toDataURL('image/png'));
  // 无边框的统计窗使用屏幕坐标，测试网页的 CSS 原点则在原生标题栏下方。
  const content = await application.evaluate(() => globalThis.composerFixture.getContentBounds());
  const example = application.windows().find(window => window.url().startsWith('data:text/html'));
  const ring = await example.locator('#ring').boundingBox();
  const left = initial.bounds.x - content.x, top = initial.bounds.y - content.y;
  assert.ok(Math.abs(top + ink.center - (ring.y + ring.height / 2)) < 6 && left + ink.right < ring.x,
    '统计字形应位于实际输入栏圆环左侧 ' + JSON.stringify({ left, top, ink, ring }));
  await application.evaluate(async (_, value) => {
    const overlay = globalThis.__dragonGirlApp.dashboard.composerOverlay;
    globalThis.composerHideEvents = 0;
    overlay.window.on('hide', () => { globalThis.composerHideEvents++; });
    await globalThis.composerFixture.webContents.executeJavaScript(`(()=>{const image=document.createElement('img');image.id='own-overlay';image.src=${JSON.stringify(value.image)};Object.assign(image.style,{position:'fixed',left:'${value.left}px',top:'${value.top}px',width:'${value.width}px',height:'${value.height}px',pointerEvents:'none',zIndex:'30'});document.body.append(image)})()`);
  }, { image: ownImage, left, top, width: initial.bounds.width, height: initial.bounds.height });
  const inkStart = Date.now();
  await until(async () => { const value = await state(); return value.lastAnchor > inkStart + 800 && value.visible && value.textFits; }, '捕获自身字形后统计未保持可见');
  assert.equal(await application.evaluate(() => globalThis.composerHideEvents), 0);
  // 只截取测试页内的合成输入框和实际渲染字形，避免将用户窗口或会话内容写入验收目录。
  if (preview) {
    await fs.mkdir(preview, { recursive: true });
    await example.locator('#own-overlay').evaluate(image => image.decode());
    await example.locator('.box').screenshot({ path: path.join(preview, 'composer-fixture.png'), scale: 'css' });
  }
  await application.evaluate(() => globalThis.composerFixture.webContents.executeJavaScript("document.querySelector('#own-overlay').remove()"));

  // 一次短暂丢帧不能导致隐藏，真实问答卡片取代输入栏时不能移动到侧栏的加载环。
  await application.evaluate(() => globalThis.composerFixture.webContents.executeJavaScript("document.querySelector('#ring').style.visibility='hidden'"));
  await until(async () => { const value = await state(); return Date.now() - value.lastAnchor > 700 && value.visible; }, '短暂圆环丢失时撤下了悬浮窗');
  assert.equal(await application.evaluate(() => globalThis.composerHideEvents), 0);
  await application.evaluate(() => globalThis.composerFixture.webContents.executeJavaScript("document.querySelector('#ring').style.visibility=''"));
  let restoredAt = Date.now();
  await until(async () => { const value = await state(); return value.visible && value.lastAnchor > restoredAt; }, '恢复圆环后未重新确认定位');

  await application.evaluate(async () => {
    globalThis.__dragonGirlApp.dashboard.composerOverlay.cursorOverOverlay = () => false;
    await globalThis.composerFixture.webContents.executeJavaScript(`(()=>{
    const ring=document.querySelector('#ring'), box=ring.getBoundingClientRect();ring.style.visibility='hidden';
    const panel=document.createElement('div');panel.id='question-spinner';Object.assign(panel.style,{position:'fixed',left:Math.max(10,box.left-285)+'px',top:(box.top-2)+'px',display:'flex',alignItems:'center',gap:'14px',zIndex:'20'});
    const fake=ring.cloneNode(true);fake.removeAttribute('id');fake.style.cssText='width:12px;height:12px;visibility:visible';
    const answer=document.createElement('span');answer.textContent='Loading';panel.append(fake,answer);document.body.append(panel);
  })()`);
  });
  const questionRight = (await state()).bounds.x + (await state()).bounds.width;
  // 等待识别超时期间持续检查原生窗口，任何一次跳到侧栏都算失败。
  await until(async () => {
    const value = await state();
    if (value.visible) assert.ok(Math.abs(value.bounds.x + value.bounds.width - questionRight) <= 5, '问答面板出现时悬浮窗错误移到左侧');
    return !value.visible && value.status === 'waiting-anchor';
  }, '真正的输入栏长时间不可见后没有收起');
  await application.evaluate(async () => {
    delete globalThis.__dragonGirlApp.dashboard.composerOverlay.cursorOverOverlay;
    await globalThis.composerFixture.webContents.executeJavaScript("document.querySelector('#question-spinner').remove();document.querySelector('#ring').style.visibility=''");
  });
  await until(async () => { const value = await state(); return value.visible && Math.abs(value.bounds.x + value.bounds.width - questionRight) <= 5; }, '答复问题后未恢复输入栏正确位置');

  // 持续生成大额本轮用量，覆盖数字长度改变及窗口宽度重新测量时的可见性。
  const previousHides = await application.evaluate(() => globalThis.composerHideEvents);
  for (const [index, input] of [10000000, 99900000, 100000000].entries()) {
    await fs.appendFile(files[0], line('event_msg', { type: 'token_count', info: {
      total_token_usage: counts(input, 200, Math.floor(input * .99)),
    } }, 10 + index));
    await until(async () => { const value = await state(); return value.visible && value.textFits && value.usage?.latest === input + 200; }, '持续用量更新时未完成绘制');
  }
  assert.equal(await application.evaluate(() => globalThis.composerHideEvents), previousHides, '同轮持续计数不应触发隐藏');

  // 模拟鼠标指针在真实窗口画面中覆盖悬浮文字区，同时保持捕获和日志更新。
  await application.evaluate(async () => {
    const overlay = globalThis.__dragonGirlApp.dashboard.composerOverlay;
    overlay.cursorOverOverlay = () => true;
    await globalThis.composerFixture.webContents.executeJavaScript(`(()=>{const ring=document.querySelector('#ring').getBoundingClientRect();const pointer=document.createElement('div');pointer.id='hover-pointer';Object.assign(pointer.style,{position:'fixed',left:(ring.left-34)+'px',top:(ring.top+2)+'px',width:'13px',height:'20px',background:'#222',clipPath:'polygon(0 0,0 100%,30% 65%,65% 100%,80% 85%,50% 57%,100% 57%)',zIndex:'20'});document.body.append(pointer)})()`);
  });
  const hoverStart = Date.now();
  const hovered = await until(async () => { const value = await state(); return value.lastAnchor > hoverStart + 600 && value.visible && value.textFits ? value : null; }, '鼠标停留文字区后悬浮条未保持显示');
  assert.ok(Math.abs(hovered.bounds.x + hovered.bounds.width - initial.bounds.x - initial.bounds.width) < 5);
  await application.evaluate(async () => {
    delete globalThis.__dragonGirlApp.dashboard.composerOverlay.cursorOverOverlay;
    await globalThis.composerFixture.webContents.executeJavaScript("document.querySelector('#hover-pointer').remove()");
  });

  // 输入区被其他窗口覆盖时，状态明确提示等待露出，恢复后继续显示同一会话。
  await application.evaluate(() => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    const bounds = dashboard.composerOverlay.window.getBounds();
    monitor.normalWindows.unshift({ id: 999999, ...bounds });
    dashboard.composerOverlay.sync();
  });
  await until(async () => { const value = await state(); return value.status === 'covered' && !value.visible; }, '遮挡时未反馈悬浮条状态');
  await application.evaluate(() => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    monitor.normalWindows = monitor.normalWindows.filter(item => item.id !== 999999);
    dashboard.composerOverlay.sync();
  });
  await until(async () => { const value = await state(); return value.status === 'ready' && value.visible; }, '解除遮挡后未恢复悬浮条');

  // 切换到更长的自定义模型名后应右对齐至移动后的圆环左侧。
  await application.evaluate(() => globalThis.composerFixture.webContents.executeJavaScript("document.querySelector('#model').textContent='An exceptionally longer custom model name'"));
  const long = await until(async () => { const value = await state(); return value.visible && value.bounds.x + value.bounds.width < initial.bounds.x + initial.bounds.width - 80 ? value : null; }, '更长模型名未带动悬浮窗左移');
  await application.evaluate(() => globalThis.composerFixture.webContents.executeJavaScript("document.documentElement.dataset.theme='dark';document.querySelector('#model').textContent='Sample Model'"));
  await until(async () => { const value = await state(); return value.visible && value.anchor.dark && value.bounds.x + value.bounds.width > long.bounds.x + long.bounds.width + 80; }, '深色或短模型名未更新定位');
  await application.evaluate(() => globalThis.composerFixture.webContents.setZoomFactor(1.25));
  await until(async () => { const value = await state(); return value.visible && value.anchor.scale >= 1.1; }, '输入栏缩放未更新');

  // 切换对话、开始新轮和追加实际用量时，直接由状态库和会话日志刷新。
  route.run('electron-owner-atoms:fixture', 'desktop-last-route-v1', JSON.stringify({ route: `/local/${threadTwo}` }));
  await until(async () => { const value = await state(); return value.usage?.total === 250 && value.visible && value.textFits; }, '切换对话后累计数值未更新');
  assert.equal(await overlayPage.locator('#metrics').textContent(), '本轮 250 · 缓存 50.0%');
  await fs.appendFile(files[1], line('event_msg', { type: 'task_started', turn_id: 'two' }, 3));
  await until(async () => (await state()).usage?.latest === 0, '新轮次未从零开始');
  await fs.appendFile(files[1], line('event_msg', { type: 'token_count', info: { total_token_usage: counts(300, 70, 180) } }, 4));
  await until(async () => (await state()).usage?.latest === 120, '运行中的新用量未更新');
  assert.equal(await overlayPage.locator('#metrics').textContent(), '本轮 120 · 缓存 60.0%');
  // 离开本地对话既要撤下文字也要真正停止视频轨道，返回时无需重新拨动开关。
  await overlayPage.evaluate(() => {
    const stop = MediaStreamTrack.prototype.stop;
    // 捕获视频元素不在 DOM 中，直接核对真实轨道从播放到结束的状态变化。
    MediaStreamTrack.prototype.stop = function () {
      const live = this.kind === 'video' && this.readyState === 'live';
      stop.call(this);
      if (live && this.readyState === 'ended') window.stoppedComposerVideo = true;
    };
  });
  route.run('electron-owner-atoms:fixture', 'desktop-last-route-v1', JSON.stringify('/home'));
  await until(async () => { const value = await state(); return !value.visible && !value.capture && !value.anchor && value.worker; }, '离开对话后仍在采集');
  await overlayPage.waitForFunction(() => window.stoppedComposerVideo === true);
  route.run('electron-owner-atoms:fixture', 'desktop-last-route-v1', JSON.stringify(`/local/${threadTwo}`));
  await until(async () => { const value = await state(); return value.visible && value.capture && value.usage?.latest === 120; }, '返回对话后没有恢复采集和计数');
  await option.uncheck();
  await page.locator('#save-settings').click();
  await until(async () => !(await state()).worker && !(await state()).ready, '关闭开关后仍在采集');
  console.log('输入栏 Tokens 桌面验收通过：稳定定位、短时漏帧、问答面板、自己的字形捕获、缩放、主题、模型长度、路由切换及实时计数。');
} finally {
  if (application) {
    await application.evaluate(() => globalThis.composerFixture?.destroy()).catch(() => {});
    await application.close().catch(() => {});
  }
  routes?.close();
  await fs.rm(temp, { recursive: true, force: true });
}
