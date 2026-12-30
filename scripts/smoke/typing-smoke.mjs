import '../require-test-desktop.mjs';
import { installRoleFixtures } from './installed-roles.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

// 真正追加测试会话，由任务监听器、主进程和桌宠共同完成状态切换。
const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-typing-'));
const sessions = path.join(temporary, 'user/.codex/sessions');
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: path.join(temporary, 'data'), DRAGONGIRL_FIXTURE_HOME: path.join(temporary, 'user') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.DRAGONGIRL_LIVE_VERIFY;
const errors = [];
let app;

async function until(check, message) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await delay(40);
  }
  throw Error(message + ' ' + errors.join(', '));
}

async function record(id, type, subagent = false) {
  const line = (kind, payload) => JSON.stringify({ type: kind, timestamp: new Date().toISOString(), payload }) + '\n';
  const meta = type === 'task_started' ? line('session_meta', { id, ...(subagent && { source: { subagent: {} } }) }) : '';
  const kind = ['reasoning', 'function_call'].includes(type) ? 'response_item' : 'event_msg';
  await fs.appendFile(path.join(sessions, id + '.jsonl'), meta + line(kind, { type, turn_id: id + '-1' }));
  await app.evaluate(() => globalThis.__dragonGirlApp.monitor.reconcileTaskLogs());
}

// 与桌面通知相同的待办和解除路径。每条待办使用独立编号，避免第一条解除时提早恢复动作。
async function waitEvent(event, resolved = false) {
  await app.evaluate((_, { event, resolved }) => {
    const { monitor } = globalThis.__dragonGirlApp;
    monitor.receiveTaskEvents([], [], [{ home: monitor.instances[0].id, thread: 'main', turn: 'main-1',
      event, resolved, request: 'request-' + event, name: '测试待办', time: Date.now() }]);
  }, { event, resolved });
}

async function configure(settings) {
  await app.evaluate(async (_, prefs) => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    await monitor.saveSettings(current => ({ ...current, ...prefs }), { refreshUsage: false });
    await dashboard.updatePets();
  }, settings);
}

try {
  await fs.mkdir(sessions, { recursive: true });
  await installRoleFixtures(env);
  app = await electron.launch({ ...(executablePath ? { executablePath, args: [], cwd: temporary } : { args: [root], cwd: root }), env });
  await until(() => app.evaluate(() => globalThis.__dragonGirlApp?.monitor.instances.length === 1), '测试实例未就绪');
  await configure({ mode: 'desktop', soundEnabled: false, notifications: false, autoFlip: false, motion: true });
  const page = app.windows().find(w => w.url().endsWith('/character.html'));
  page.on('pageerror', error => errors.push(error.message));
  // 进入及收回动作时也不允许键盘与其他手势同时显示。
  await page.evaluate(() => {
    const layers = ['dragon-typing', 'dragon-work'].map(id => document.getElementById(id));
    window.overlappingHands = false;
    const observer = new MutationObserver(() => {
      if (layers.every(canvas => !canvas.hidden)) window.overlappingHands = true;
    });
    for (const layer of layers) observer.observe(layer, { attributes: true, attributeFilter: ['hidden'] });
  });
  const action = name => page.isVisible('#character[data-work-action="' + name + '"] '
    + (name === 'typing' ? '#dragon-typing' : '#dragon-work'));
  const visible = () => action('typing');
  const hidden = () => page.evaluate(() => !document.querySelector('#character[data-work-action], '
    + '#dragon-typing:not([hidden]), #dragon-work:not([hidden])'));
  const moving = async (selector, message) => {
    const pixels = () => page.locator(selector).evaluate(canvas => canvas.toDataURL());
    const first = await pixels();
    await until(async () => await pixels() !== first, message);
  };
  const preview = name => app.evaluate((_, name) => globalThis.__dragonGirlApp.companion.showExpression(name, { preview: true }), name);
  const running = () => app.evaluate(() => [...globalThis.__dragonGirlApp.monitor.workingThreads.values()].filter(t => !t.terminal).length);
  await until(() => app.evaluate(() => globalThis.__dragonGirlApp.companion.characterModel().visible), '桌宠没有显示');
  assert.ok(await hidden());
  await record('child', 'task_started', true);
  await record('child', 'task_complete');
  await until(() => app.evaluate(() => globalThis.__dragonGirlApp.monitor.seenTaskTurns.size === 1), '子任务日志未处理');
  assert.equal(await running(), 0);
  assert.ok(await hidden(), '子任务单独执行不应触发工作动作');
  await record('main', 'task_started');
  await until(() => action('thinking'), '主任务开始后没有思考');
  await moving('#dragon-work', '思考没有动起来');
  await delay(330);
  const armPixels = await page.locator('#dragon-work').evaluate(canvas => {
    const { width, height } = canvas;
    const row = Math.floor(height * .97);
    const line = canvas.getContext('2d').getImageData(0, row, width, 1).data;
    const opaque = x => line[Math.floor(x * width / 1330) * 4 + 3] > 240;
    const right = canvas.getContext('2d').getImageData(Math.floor(width / 2), 0, Math.floor(width / 2), height).data;
    return { sleeve: opaque(465), extra: right.some((c, i) => i % 4 === 3 && c > 0) };
  });
  assert.deepEqual(armPixels, { sleeve: true, extra: false }, '托腮必须从原左袖接出，并完整保留右臂');
  await record('parallel', 'task_started');
  await until(async () => await running() === 2 && await visible(), '没有详细阶段的并行任务未回退到敲键盘');
  await delay(380);
  await moving('#dragon-typing', '双手未运动');
  await record('parallel', 'turn_aborted');
  await until(async () => await running() === 1, '中止未释放对应任务');
  assert.ok(await visible());
  await record('main', 'reasoning');
  await until(() => action('thinking'), '推理事件未切回思考');
  await record('main', 'function_call');
  await until(visible, '调用工具时未切回敲键盘');

  await waitEvent('approval');
  await until(async () => await action('waiting') && await page.isVisible('#wait-badge')
    && !await page.isVisible('#dragon-typing'), '等待批准时没有暂停键盘并保留信封');
  await moving('#dragon-work', '等待确认没有动起来');
  await waitEvent('question');
  await until(() => page.isVisible('#wait-badge span:text-is("2")'), '第二个待办未显示');
  await waitEvent('approval', true);
  await until(() => page.isVisible('#wait-badge span:text-is("1")'), '批准后信封计数未更新');
  assert.ok(await action('waiting'), '仍在等回答时提前恢复敲键盘');
  await waitEvent('question', true);
  await until(async () => await visible() && !await page.isVisible('#wait-badge'), '待办解除后没有接上原动作');

  await configure({ typingEnabled: false });
  await until(hidden, '未响应工作状态动作开关');
  for (const name of ['thinking', 'waiting', 'celebrate']) {
    await preview(name);
    await until(() => action(name), '关闭自动时未能预览 ' + name);
  }
  await preview('typing');
  await until(visible, '关闭自动时应可手动预览');
  await until(hidden, '手动预览未按时收起');
  await configure({ typingEnabled: true });
  await until(visible, '重开后未接上当前任务');
  await preview('prayer');
  await until(hidden, '合掌与键盘重叠');
  await until(visible, '合掌后没有恢复敲键盘');
  await preview('omurice');
  await until(hidden, '蛋包饭与键盘重叠');
  await until(visible, '蛋包饭后没有恢复敲键盘');
  await configure({ characterId: 'maro' });
  await until(hidden, '其他角色误用龙娘的手部');
  await configure({ characterId: 'dragon', dragonHairstyleId: 'ponytail', dragonOutfitId: 'pine-plaid', flip: true });
  await until(visible, '换装后没有恢复工作');
  await configure({ motion: false });
  await until(hidden, '关闭动画反馈后仍在敲键盘');
  await configure({ motion: true });
  await until(visible, '开启动画反馈后未恢复');
  await record('main', 'task_complete');
  await until(async () => await running() === 0 && await action('celebrate')
    && await page.isVisible('#character[data-expression="happy"]') && !await page.isVisible('#dragon-typing'),
    '最后一个主任务完成后没有收起键盘并配合开心表情庆祝');
  await moving('#dragon-work', '庆祝没有动起来');
  await until(hidden, '庆祝结束后没有恢复待机');
  await record('failed', 'task_started');
  await until(() => action('thinking'), '失败测试未收到开始事件');
  await record('failed', 'task_failed');
  await until(async () => await hidden() && await page.isVisible('#character[data-expression="sad"]'),
    '任务失败应保留伤心表情，不应庆祝');
  await record('cancelled', 'task_started');
  await until(() => action('thinking'), '取消测试未收到开始事件');
  await record('cancelled', 'turn_aborted');
  await until(async () => await running() === 0 && await hidden(), '单个任务取消后没有回到待机');
  assert.equal(await page.evaluate(() => window.overlappingHands), false, '动作切换时同时画出了两组手');
  assert.deepEqual(errors, []);
  console.log('工作状态动作通过：思考、敲键盘、等待与恢复、完成庆祝、失败、并行、取消、预览、动作互斥、换装和设置。');
} finally {
  await app?.close();
  await fs.rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
