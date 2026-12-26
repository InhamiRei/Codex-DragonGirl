import { installRoleFixtures } from './installed-roles.mjs';
import { pluginZip, communityFiles } from '../../tests/fixtures/plugin-zip.js';
import { WATER_ID, readPluginFolder } from '../../src/core/plugin-package.js';
import { MATCH3_ID } from '../../src/shared/plugins.js';
import { newGame } from '../../plugins/match3/shared/match3.js';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-plugins-'));
const data = path.join(directory, 'data'),
  user = path.join(directory, 'home');
const executablePath = process.env.DRAGONGIRL_TEST_EXECUTABLE;
const env = {
  ...process.env,
  DRAGONGIRL_TEST: '1',
  DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: data,
  DRAGONGIRL_FIXTURE_HOME: user,
};
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
let application, page;

// 使用空白账号与隔离配置，源码和安装后的测试共用同一组真实窗口操作。
async function launch() {
  await installRoleFixtures(env);
  application = await electron.launch({
    ...(executablePath ? { executablePath, args: [] } : { args: [root] }),
    env,
    timeout: 30000,
  });
  application.on('window', (w) => w.on('pageerror', (e) => errors.push(e.message)));
  for (let i = 0; i < 250; i++) {
    page = application.windows().find((w) => w.url().endsWith('/dashboard.html'));
    if (page) break;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
  assert.ok(page, errors.join(' / '));
  page.setDefaultTimeout(8000);
  await page.locator('[data-tab=plugins]').click();
  await page.locator('#plugins .plug-card').first().waitFor();
}

// 可选保留截图供本地布局检查。
async function snapshot(name) {
  if (process.env.DRAGONGIRL_PLUGIN_SHOTS)
    await page.screenshot({ scale: 'css', path: path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS, name + '.png') });
}

// 只替换系统选文件步骤，读取、预览、版本判断和写入均走真实主进程。
async function chooseZip(files) {
  const archive = path.join(directory, '社区插件.zip');
  await fs.writeFile(archive, pluginZip(files, '远眺提醒/'));
  await application.evaluate(({ dialog }, filename) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] });
  }, archive);
  await page.locator('#plugin-import').click();
}

// 从相同目录安装官方游戏，停用可续玩，确认卸载后旧档只迁移一次。
async function match3() {
  const card = page.locator(`[data-plugin="${MATCH3_ID}"]`);
  const source = path.join(data, 'match3.json');
  const saved = { ...newGame(), score: 730 };
  await fs.writeFile(source, JSON.stringify(saved));
  // 独立版的棋盘只存在于沙箱，必须在实际隔离视图中读取并验证续玩和卸载。
  if (await page.locator('.plug-refresh').count()) {
    const openScore = async expected => {
      await card.locator('.plug-play').click();
      await page.waitForFunction(async value => (await window.dragonGirl.command('plugins', { action: 'list' }))
        .items.some(item => item.manifest.id === value && item.hasSave), MATCH3_ID);
      await assert.doesNotReject(async () => {
        for (let attempt = 0; attempt < 120; attempt++) {
          const score = await application.evaluate(async () => {
            const active = globalThis.__dragonGirlApp.dashboard.moduleHost.active;
            return active?.wc.executeJavaScript("document.querySelector('#match3-board[aria-busy=false]') && document.querySelector('#match3-score').textContent");
          });
          if (score === String(expected)) return;
          await new Promise(resolve => setTimeout(resolve, 75));
        }
        assert.fail('隔离棋局分数不匹配');
      });
      await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.moduleHost.close());
    };
    await card.locator('.plug-install').click();
    await openScore(730);
    await assert.rejects(fs.access(source), { code: 'ENOENT' });
    await card.locator('.switch').uncheck();
    await card.locator('.plug-play:disabled').waitFor();
    await card.locator('.switch').check();
    await openScore(730);
    await card.locator('.plug-remove').click();
    await page.locator('.plug-delete-data').click();
    await card.locator('.plug-install').click();
    await openScore(0);
    await card.locator('.plug-remove').click();
    await page.locator('.plug-delete-data').click();
    await card.locator('.plug-install').waitFor();
    return;
  }
  await card.locator('.plug-icon img').evaluate((image) => image.decode());
  assert.equal(await card.locator('.plug-title h2').textContent(), '龙娘消消乐');
  assert.equal(await card.locator('.plug-play').count(), 0);
  assert.equal(await page.locator('.main-nav [data-tab="match3"]').count(), 0);
  await card.locator('.plug-install').click();
  await card.locator('.plug-play').filter({ hasText: '开始游戏' }).waitFor();
  assert.equal(await card.locator('.switch').isChecked(), true);
  await fs.access(source);
  // 从真实管理页 IPC 拿到当前会话编号，停用后同一编号应拒绝全部游戏命令。
  const session = await page.evaluate(async (id) => {
    const list = await window.dragonGirl.command('plugins', { action: 'list' });
    return list.items.find(({ manifest }) => manifest.id === id).match3.session;
  }, MATCH3_ID);
  await card.locator('.plug-play').click();
  await page.locator('#match3-board[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('#match3-score').textContent(), '730');
  await assert.rejects(fs.access(source), { code: 'ENOENT' });
  await page.locator('#match3-back').click();
  await card.locator('.plug-play').filter({ hasText: '继续游戏' }).waitFor();
  await card.locator('.switch').uncheck();
  await card.locator('.plug-play:disabled').waitFor();
  for (const action of ['match3-open', 'match3-move', 'match3-restart']) {
    await assert.rejects(page.evaluate((value) => window.dragonGirl.command('plugins', value),
      { action, id: MATCH3_ID, session }), /消消乐/);
  }
  await card.locator('.switch').check();
  await card.locator('.plug-play').click();
  await page.locator('#match3-board[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('#match3-score').textContent(), '730');
  await page.locator('#match3-back').click();
  await card.locator('.plug-remove').click();
  // 保留和删除是两个独立操作，默认焦点停在取消，错误占位不能当作卸载说明。
  const dialog = page.locator('.plug-dialog[open]');
  assert.match(await dialog.locator('p:not(.plug-error)').textContent(), /保留棋局.*永久清除/);
  assert.equal(await dialog.locator('button:focus').textContent(), '取消');
  assert.equal(await dialog.locator('.plug-keep-data').textContent(), '保留数据并卸载');
  assert.equal(await dialog.locator('.plug-delete-data').textContent(), '删除数据并卸载');
  await dialog.locator('.plug-delete-data').click();
  await card.locator('.plug-install').click();
  await card.locator('.plug-play').filter({ hasText: '开始游戏' }).click();
  await page.locator('#match3-board[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('#match3-score').textContent(), '0');
  await page.locator('#match3-back').click();
  await card.locator('.plug-remove').click();
  await dialog.locator('.plug-delete-data').click();
  await card.locator('.plug-install').waitFor();
}

// 使用新标识验证社区包的取消、安装、升级和回滚。
async function community() {
  const pkg = await readPluginFolder(path.join(root, 'plugins/water/package'), WATER_ID);
  const v1 = communityFiles(pkg);
  const initialManifest = JSON.parse(v1.get('manifest.json'));
  Object.assign(initialManifest.settings, {
    nickname: { type: 'text', label: '称呼', default: '主人' },
    style: { type: 'select', label: '模式', options: ['安静', '活泼'], default: '安静' },
    flag: { type: 'boolean', label: '额外开关', default: false },
    level: { type: 'range', label: '测试滑块', min: 0, max: 20, default: 5 },
  });
  v1.set('manifest.json', Buffer.from(JSON.stringify(initialManifest)));
  // 外部作者可组合连续打卡、撤销和收起；预览计数应与真实动作语义一致。
  const spec = JSON.parse(v1.get('rules.json'));
  const metrics = '次数 {count} · 累计 {total} {unit} · 最近 {amount} · {settings.nickname}';
  Object.assign(spec.commands.drink.actions.find(a => a.type === 'bubble'), { text: metrics, buttons: ['drink', 'undo'] });
  spec.commands.undo.actions.push({ type: 'bubble', text: metrics, buttons: ['dismiss'] });
  spec.commands.dismiss = { label: '收起提醒', actions: [{ type: 'dismiss' }] };
  v1.set('rules.json', Buffer.from(JSON.stringify(spec)));
  const card = page.locator('[data-plugin="sample.break"]');
  await chooseZip(v1);
  await page.locator('.plug-accept').waitFor();
  await page.locator('.plug-demo button').first().click();
  assert.match(await page.locator('.plug-demo .plugin-message').textContent(), /次数 1 .*累计 250 mL .*最近 250/);
  await page.locator('.plug-demo button').first().click();
  assert.match(await page.locator('.plug-demo .plugin-message').textContent(), /次数 2 .*累计 500 mL .*最近 250/);
  await page.locator('.plug-demo button').last().click();
  assert.match(await page.locator('.plug-demo .plugin-message').textContent(), /次数 1 .*累计 250 mL .*最近 250/);
  await snapshot('preview');
  await page.locator('.plug-demo button').click();
  await page.locator('.plug-demo').waitFor({ state: 'hidden' });
  await page.locator('.plug-demo-box > .text-button').first().click();
  await page.locator('.plug-demo').waitFor();
  await page.locator('.plug-preview .plug-controls button').first().click();
  assert.equal(await card.count(), 0);
  await chooseZip(v1);
  await page.locator('.plug-only').click();
  await card.waitFor();
  assert.deepEqual(await card.locator('.plug-title > span').allTextContents(), ['v1.0.0', '社区']);
  assert.equal(await card.locator('.switch').isChecked(), false);
  await card.locator('.switch').check();
  assert.equal(await card.locator('.plug-summary').count(), 0);
  await card.locator('.plug-detail').click();
  await page.locator('.plug-config').click();
  // 社区插件的额外控件全部通过正式设置界面保存，验证文本只作为内容处理。
  await page.locator('#plug-field-nickname').fill('<img onerror=alert(1)>');
  await page.locator('#plug-field-style').selectOption('活泼');
  await page.locator('#plug-field-flag').check();
  await page.locator('#plug-field-level').press('End');
  await page.locator('.plug-form button.primary').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('插件设置已保存'));
  const values = await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.plugins.store.items.get('sample.break').state.settings);
  assert.equal(values.nickname, '<img onerror=alert(1)>');
  assert.equal(values.style, '活泼');
  assert.equal(values.flag, true);
  assert.equal(values.level, 20);
  await page.locator('.plug-stats').click();
  await page.locator('.plug-record').click();
  await page.waitForFunction(() =>
    document.querySelector('.plug-summary')?.textContent.includes('250 mL')
  );
  const isPluginBubble = w => w.url().endsWith('/plugin-bubble.html');
  const externalBubble = application.windows().find(isPluginBubble) ?? await application.waitForEvent('window', { predicate: isPluginBubble });
  await externalBubble.waitForFunction(() => document.querySelector('#plugin-message')?.textContent.includes('<img onerror=alert(1)>'));
  assert.equal(await externalBubble.locator('img').count(), 0);
  await page.locator('.plug-back').click();
  const v2 = communityFiles(pkg, '2.0.0');
  const manifest = JSON.parse(v2.get('manifest.json'));
  manifest.settings.interval.min = 60;
  manifest.settings.interval.default = 65;
  v2.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  await chooseZip(v2);
  await page.locator('.plug-accept').click();
  await card.locator('.plug-detail').click();
  await page.locator('.plug-detail-card .index-state').waitFor();
  assert.match(await page.locator('.plug-detail-card').innerText(), /45 → 60/);
  assert.match(await page.locator('.plug-summary').innerText(), /250 mL/);
  await page.locator('.plug-back').click();
  await chooseZip(v1);
  await page.locator('.plug-preview .plug-error').waitFor();
  await page.locator('.plug-preview .plug-controls button').first().click();
  assert.match(await card.innerText(), /v2.0.0/);
  const bad = new Map(v2);
  bad.set('rules.json', Buffer.from('broken'));
  await chooseZip(bad);
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('rules.json'));
  assert.match(await card.innerText(), /v2.0.0/);
  const withImage = new Map(v2);
  const imageSpec = JSON.parse(withImage.get('rules.json'));
  imageSpec.rules[0].actions[0].image = manifest.icon;
  withImage.set('rules.json', Buffer.from(JSON.stringify(imageSpec)));
  await chooseZip(withImage);
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('.image'));
  assert.match(await card.innerText(), /v2.0.0/);
  // 社区包保留数据后重装同版本，预览要提示来源，旧记录和兼容设置要同时恢复。
  await card.locator('.plug-remove').click();
  await page.locator('.plug-dialog .plug-keep-data').click();
  await card.waitFor({ state: 'detached' });
  await chooseZip(v2);
  assert.match(await page.locator('.plug-preview .index-state').innerText(), /数据已保留/);
  await page.locator('.plug-accept').click();
  await card.locator('.plug-detail').click();
  assert.match(await page.locator('.plug-summary').innerText(), /250 mL/);
  await page.locator('.plug-config').click();
  assert.equal(await page.inputValue('#plug-field-interval'), '60');
  await page.locator('.plug-back').click();
  await card.locator('.plug-remove').click();
  await page.locator('.plug-dialog .plug-delete-data').click();
  await card.waitFor({ state: 'detached' });
}

// 从隔离桌面通知和会话日志走到实际信封。验收覆盖切换角色、气泡共存、自动解除和手动移除。
async function verifyWaitInbox() {
  const folder = path.join(data, 'test-desktop-logs');
  const thread = '33333333-3333-7333-8333-333333333333';
  const turn = '44444444-4444-7444-8444-444444444444';
  const db = new DatabaseSync(path.join(user, '.codex', 'state_5.sqlite'));
  try {
    db.exec('CREATE TABLE threads(id TEXT, name TEXT, source TEXT, thread_source TEXT, archived INTEGER)');
    db.prepare("INSERT INTO threads VALUES (?, '检查代码', 'vscode', 'user', 0)").run(thread);
  } finally { db.close(); }
  await fs.mkdir(folder, { recursive: true });
  const file = path.join(folder, 'codex-desktop-test.log');
  const character = application.windows().find(w => w.url().endsWith('/character.html'));
  const badge = character.locator('#wait-badge');
  character.setDefaultTimeout(8000);
  // 临时记录声音事件，不播放测试音效。其它派送入口在本次等待验收中都不应该收到调用。
  await application.evaluate(({ Notification }) => {
    const { monitor, dashboard, companion: pet } = globalThis.__dragonGirlApp;
    pet.hideBubble();
    pet.hidePluginBubble();
    pet.setScale(.5);
    monitor.settings.approvalSound = true;
    globalThis.__waitSignals = [];
    Notification.prototype.show = () => globalThis.__waitSignals.push('system');
    dashboard.plugins.task = () => globalThis.__waitSignals.push('plugin');
    const target = pet.windows.get('character').webContents;
    const original = target.send.bind(target);
    // 只拦截声音，保留角色和气泡的正常通信。
    target.send = (channel, ...args) => {
      if (channel === 'dg:sound') globalThis.__waitSignals.push(args[0]);
      else original(channel, ...args);
    };
  });
  // 写入完成后立即触发同一条增量检查路径，无需猜测定时器何时触发。
  const append = async (line) => {
    await fs.appendFile(file, new Date().toISOString() + ' info [desktop-notifications] ' + line + '\n');
    await application.evaluate(() => globalThis.__dragonGirlApp.monitor.reconcileTaskLogs());
  };
  // 计数来自同一角色窗口，检查数字时也确认按钮确实可见。
  const count = n => character.waitForFunction(expected => {
    const badge = document.getElementById('wait-badge');
    return expected === 0 ? badge.hidden : !badge.hidden && badge.textContent.trim() === String(expected);
  }, n);
  const item = JSON.stringify(['request_user_input_async', 'call_wait', 0]);
  const id = JSON.stringify(['profile', 'user', 'local', thread, turn, item]);
  await append('forward show kind=question notificationId=async-question-' + id);
  await count(1);
  assert.deepEqual(await application.evaluate(() => globalThis.__waitSignals), []);
  // 点击原客户端的通知仍然没有提交答案，同卡重复日志不会加一。
  await append('notification click open notificationId=async-question-' + id);
  await append('forward show kind=question notificationId=async-question-' + id);
  await append('show notification conversationId=' + thread + ' kind=permission requestId=57');
  await count(2);
  assert.deepEqual(await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    return [globalThis.__waitSignals, pet.bubbleVisible, pet.windows.has('wait-list')];
  }), [['approval'], false, false]);
  const opening = application.waitForEvent('window', { timeout:8000 });
  await badge.click();
  const list = await opening;
  list.setDefaultTimeout(8000);
  await list.locator('[data-event="question"]').filter({ hasText:'等你回答' }).waitFor();
  await list.locator('[data-event="approval"]').filter({ hasText:'等你批准' }).waitFor();
  assert.deepEqual(await list.locator('li strong').allTextContents(), ['检查代码', '检查代码']);
  assert.equal(await list.locator('time').first().textContent(), '刚刚');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('wait-list').isFocusable()), false);
  if (process.env.DRAGONGIRL_PLUGIN_SHOTS)
    await list.screenshot({ scale:'css', path:path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS,'wait-list.png') });
  await list.locator('#close').click();
  await character.locator('#wait-badge[aria-expanded="false"]').waitFor();
  await count(2);
  // 使用真实换装流程与同一只信封，不能因切角色清空、串色或重复发声。
  const colors = new Set();
  for (const [role, scale] of [['dragon', .6], ['maro', 1], ['kokkoro', 1.5], ['kanna', .5]]) {
    await application.evaluate(async (_, { role, scale }) => {
      const { dashboard, companion } = globalThis.__dragonGirlApp;
      // 绵羊帽和单马尾的外轮廓不同于默认散发，检查换装时的真实避让位置。
      if (role === 'dragon') await dashboard.monitor.saveSettings(settings => ({
        ...settings, dragonHairstyleId:'ponytail', dragonOutfitId:'milk-lamb',
      }), { refreshUsage:false });
      await dashboard.selectCharacter(role);
      companion.setScale(scale);
    }, { role, scale });
    await character.waitForFunction(role => {
      const asset = document.querySelector('#portrait')?.dataset.asset;
      return document.querySelector('#wait-badge').dataset.role === role && (role === 'dragon'
        ? document.querySelector('#portrait')?.dataset.outfit === 'milk-lamb' : asset?.includes('/' + role + '/'));
    }, role);
    await count(2);
    colors.add(await badge.locator('span').evaluate(node => getComputedStyle(node).backgroundColor));
    const bounds = await badge.boundingBox();
    assert.ok(bounds.width >= 35 && bounds.width <= 45 && bounds.height >= 35);
    // 点击框必须完整处于当前工作区，贴边的透明外框可以越界。
    assert.equal(await application.evaluate((_, box) => {
      const pet = globalThis.__dragonGirlApp.companion;
      const frame = pet.windows.get('character').getBounds(), area = pet.display.workArea;
      const x = frame.x + box.x, y = frame.y + box.y;
      return x >= area.x && x + box.width <= area.x + area.width &&
        y >= area.y && y + box.height <= area.y + area.height;
    }, bounds), true);
    if (process.env.DRAGONGIRL_PLUGIN_SHOTS)
      await character.screenshot({ scale:'css', path:path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS,'mail-' + role + '.png') });
  }
  assert.equal(colors.size, 4);
  await badge.click();
  await character.locator('#wait-badge[aria-expanded="true"]').waitFor();
  // 新气泡不能覆盖已展开列表，也不能覆盖或清除信封。
  await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.showBubble('用量保留', 'speech');
    pet.showPluginBubble({ text:'喝水保留', plugin:{ id:'test.mail', token:'keep', buttons:[] } });
  });
  await count(2);
  assert.deepEqual(await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    return [pet.orderedWindows().at(-1) === pet.windows.get('wait-list'), pet.waitListOpen, !!pet.gesture.active];
  }), [true, true, false]);
  // 真实格式的答复只移除提问，保留同一会话的审批。
  const text = '<send_user_message_question_reply>' + JSON.stringify([{ questionItemId:item, answer:'样例' }]) + '</send_user_message_question_reply>';
  const events = [{ type:'session_meta', payload:{ id:thread, source:'vscode' } },
    { type:'response_item', payload:{ type:'message', role:'user', content:[{ type:'input_text', text }] } }];
  await fs.writeFile(path.join(user, '.codex', 'sessions', 'answer.jsonl'),
    events.map(event => JSON.stringify({ timestamp:new Date(), ...event }) + '\n').join(''));
  await application.evaluate(() => globalThis.__dragonGirlApp.monitor.reconcileTaskLogs());
  await count(1);
  await list.locator('[data-event="question"]').waitFor({ state:'detached' });
  // 临时验证长列表可滚动和二次开关，过期的单条编号以及其它窗口发来的移除请求都不可用。
  await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    const time = Date.now();
    const extra = Array.from({ length:5 }, (_, i) => ({ home:companion.instanceId, name:'长对话名'.repeat(14),
      event:'question', time, thread:'another', turn:'next', request:'extra-' + i }));
    monitor.receiveTaskEvents([], [], extra);
  });
  await count(6);
  await list.waitForFunction(() => document.querySelectorAll('li').length === 6);
  assert.ok(await list.locator('#items').evaluate(node => node.scrollHeight > node.clientHeight && node.scrollWidth === node.clientWidth));
  const idToKeep = await list.locator('[data-event="approval"]').getAttribute('data-id');
  await character.evaluate(id => window.dragonGirl.dismissWait(Number(id)), idToKeep);
  await badge.click();
  await character.locator('#wait-badge[aria-expanded="false"]').waitFor();
  await count(6);
  await badge.click();
  await character.locator('#wait-badge[aria-expanded="true"]').waitFor();
  await application.evaluate(() => {
    const { monitor, companion } = globalThis.__dragonGirlApp;
    monitor.receiveTaskEvents([], [{ start:true, source:'主任务', home:companion.instanceId, thread:'another', turn:'following', time:Date.now()+1 }]);
  });
  await count(1);
  await list.waitForFunction(() => document.querySelectorAll('li').length === 1);
  await list.locator('[data-event="approval"] .dismiss').click();
  await count(0);
  assert.deepEqual(await application.evaluate(() => {
    const { companion:pet, monitor } = globalThis.__dragonGirlApp;
    return [globalThis.__waitSignals, monitor.pendingWaits.size, pet.windows.has('wait-list'),
      pet.bubbleVisible, pet.pluginBubbleVisible, pet.bubbleModel.text, pet.pluginBubbleModel.text];
  }), [['approval'], 0, false, true, true, '用量保留', '喝水保留']);
  console.log('星星信封通过：四角色、同卡去重、静音提问、审批提示音、列表收起、自动解除和手动移除');
}

try {
  await fs.mkdir(data);
  await fs.mkdir(path.join(user, '.codex', 'sessions'), { recursive: true });
  await fs.writeFile(
    path.join(data, 'settings.json'),
    JSON.stringify({ locale: 'zh-CN', mode: 'desktop', bubbleSeconds: 60 })
  );
  await launch();
  await snapshot('catalog');
  // 在隔离目录导出真实随包的模板和指南，验证成品中也能找到所有依赖。
  await application.evaluate(({ dialog, shell }, folder) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
    shell.showItemInFolder = () => {};
  }, directory);
  await page.locator('.plug-kit').click();
  await page.waitForFunction(() => document.querySelector('#toast')?.textContent.includes('已导出'));
  const kit = path.join(
    directory,
    (await fs.readdir(directory)).find((n) => n.startsWith('DragonGirl-Plugins-'))
  );
  await fs.access(path.join(kit, 'docs/plugins/AI.md'));
  await fs.access(path.join(kit, 'docs/plugins/README.en.md'));
  await fs.access(path.join(kit, 'docs/plugins/AI.en.md'));
  // 离线导出的面板能预览、安装、记录和恢复，预览清单不进入正式数据。
  const focus = await readPluginFolder(path.join(kit, 'examples/plugins/focus'));
  await chooseZip(focus.files);
  const preview = page.locator('.plug-dialog .plugin-panel');
  await preview.getByText('休眠或退出时暂停').waitFor();
  assert.match(await page.locator('.plug-dialog .plug-info').innerText(), /倒计时与轮数.*待办内容与勾选状态/);
  await preview.locator('input.panel-input').fill('只在预览');
  await preview.locator('.panel-add button').click();
  await preview.getByText('只在预览').waitFor();
  await page.locator('.plug-accept').click();
  const focusCard = page.locator('[data-plugin="' + focus.manifest.id + '"]');
  await focusCard.locator('.plug-detail').click();
  const panel = page.locator('#plugin-list .plugin-panel');
  await panel.locator('[data-operation="start"]').click();
  await panel.locator('[data-operation="pause"]').click();
  await panel.locator('[data-operation="resume"]').waitFor();
  assert.equal(await panel.locator('li').count(), 0);
  await panel.locator('input.panel-input').fill('写下今天的计划');
  await panel.locator('.panel-add button').click();
  await panel.getByText('写下今天的计划').waitFor();
  await panel.locator('li input').check();
  await panel.locator('[data-operation="invoke"]').click();
  await panel.getByText('1 / 4').waitFor();
  await page.locator('.plug-back').click();
  await focusCard.locator('.plug-detail').click();
  await panel.locator('[data-operation="resume"]').waitFor();
  assert.ok(await panel.locator('li input').isChecked());
  await snapshot('focus');
  await page.locator('.plug-back').click();
  await focusCard.locator('.plug-remove').click();
  await page.locator('.plug-dialog .confirm').click();
  await focusCard.waitFor({ state: 'detached' });
  console.log('交互面板的离线导出、预览隔离、倒计时、待办和进度通过');
  const example = await readPluginFolder(path.join(kit, 'examples/plugins/eye-break'));
  await chooseZip(example.files);
  await page.locator('.plug-accept').click();
  const extra = page.locator('[data-plugin="' + example.manifest.id + '"]');
  await extra.locator('.plug-detail').click();
  await page.locator('.plug-record').click();
  await page.waitForFunction(() => document.querySelector('#plugins .plug-summary strong')?.textContent === '1');
  await page.locator('.plug-back').click();
  await extra.locator('.plug-remove').click();
  await page.locator('.plug-dialog .confirm').click();
  await extra.waitFor({ state: 'detached' });
  const water = page.locator('[data-plugin="official.water"]');
  await water.locator('.plug-install').click();
  await water.locator('.plug-detail').waitFor();
  assert.equal(await water.locator('.plug-summary').count(), 0);
  assert.doesNotMatch(await water.innerText(), /Codex DragonGirl/);
  // 插件版本在来源标签前方，卸载和详情按钮使用相同的常态边框。
  assert.equal(await water.locator('.plug-title .plug-version + .plug-badge').textContent(), '官方');
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => {
    const card = document.querySelector('[data-plugin="official.water"]');
    return getComputedStyle(card.querySelector('.plug-remove')).borderColor ===
      getComputedStyle(card.querySelector('.plug-detail')).borderColor;
  });
  await snapshot('installed');
  await water.locator('.plug-detail').click();
  await page.locator('.plug-summary').waitFor();
  // 无打卡记录时仍能补记，统计按钮直接使用当前语言的计量单位。
  assert.equal(await page.locator('.plug-log').count(), 0);
  assert.equal(await page.locator('.plug-add').isVisible(), true);
  const amountMode = page.getByRole('button', { name: '毫升', exact: true });
  await amountMode.click();
  assert.equal(await amountMode.getAttribute('aria-pressed'), 'true');
  await page.getByRole('button', { name: '次数', exact: true }).click();
  await snapshot('empty-history');
  await page.locator('.plug-config').click();
  assert.equal(await page.locator('#plug-field-image').count(), 0);
  assert.equal(await page.inputValue('#plug-field-interval'), '45');
  await page.fill('#plug-field-interval', '30');
  await page.fill('#plug-field-start', '00:00');
  await page.fill('#plug-field-end', '00:00');
  await snapshot('settings');
  await page.locator('.plug-form button.primary').click();
  await page.waitForFunction(() => document.querySelector('#toast').textContent.includes('插件设置已保存'));
  await page.locator('.plug-stats').click();
  await page.locator('.plug-summary').waitFor();
  // 关管理窗后保留系统用量气泡并模拟到期，插件气泡独立显示且使用同一原版尺寸。
  await page.close();
  await application.evaluate(() => {
    const { dashboard, companion } = globalThis.__dragonGirlApp;
    const { plugins } = dashboard;
    companion.toggleBubble();
    const item = plugins.store.items.get('official.water');
    plugins.trigger(item, item.pkg.spec.rules[0]);
  });
  const match = (w) => w.url().endsWith('/plugin-bubble.html');
  const bubble = application.windows().find(match) ?? await application.waitForEvent('window', { predicate: match });
  await bubble.waitForFunction(
    () => document.querySelector('#plugin-message').textContent.length > 0
  );
  assert.equal(await bubble.locator('img').count(), 0);
  await bubble.waitForFunction(() => document.body.dataset.ready === 'true');
  await bubble.waitForTimeout(250);
  const layout = await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    return { system: pet.bubbleVisible && pet.windows.get('bubble').isVisible(),
      plugin: pet.pluginBubbleVisible && pet.windows.get('plugin-bubble').isVisible(),
      character: pet.character, bounds: pet.windows.get('plugin-bubble').getBounds(),
      systemBounds: pet.windows.get('bubble').getBounds() };
  });
  assert.ok(layout.system && layout.plugin);
  assert.ok(layout.bounds.y + layout.bounds.height <= layout.character.y);
  assert.deepEqual([layout.bounds.width, layout.bounds.height], [layout.systemBounds.width, layout.systemBounds.height]);
  // 两颗思绪泡实际绘制在同一条竖直线上，保留原版各自的宽高。
  const verticalTail = async () => bubble.evaluate(() => {
    const tail = document.querySelector('#tail');
    const first = getComputedStyle(tail, '::before');
    const second = getComputedStyle(tail, '::after');
    // 伪元素的实际中心同时考虑 left、宽度和自身横向平移。
    const center = (style) => parseFloat(style.left) + parseFloat(style.width) / 2 + new DOMMatrixReadOnly(style.transform).m41;
    return { direction: document.querySelector('#canvas').dataset.horizontal,
      aligned: Math.abs(center(first) - center(second)) < 0.5,
      sizes: [first.width, first.height, second.width, second.height] };
  });
  assert.deepEqual(await verticalTail(), { direction: 'center', aligned: true, sizes: ['14px', '10px', '8px', '6px'] });
  await snapshotBubble(bubble);
  // 固定档按标准画布计算。独立窗口、文字、按钮和两颗小泡应同倍率放大，不能重复乘角色比例。
  const scaleBubble = async (scale) => {
    const scales = await application.evaluate((_, value) => {
      const pet = globalThis.__dragonGirlApp.companion;
      pet.setAppearance({ ...pet.appearance, settings: { ...pet.appearance.settings, bubbleScale: value } });
      return [pet.bubbleModel.scale, pet.pluginBubbleModel.scale];
    }, scale);
    assert.deepEqual(scales, [scale, scale]);
    await bubble.waitForFunction(expected => document.body.dataset.ready === 'true' &&
      Number(document.documentElement.style.getPropertyValue('--bubble-scale')) === expected, scale);
  };
  // 比较真实缩放后的元素边界，不把设计画布上固定的 CSS 像素当作实际外观尺寸。
  const pluginSizes = async () => bubble.evaluate(() => {
    const canvas = document.getElementById('canvas');
    const factor = canvas.getBoundingClientRect().width / canvas.offsetWidth;
    const tail = document.getElementById('tail');
    const message = document.getElementById('plugin-message');
    const button = document.querySelector('.plugin-action');
    return { scale: factor, text: message.getBoundingClientRect().height, button: button.getBoundingClientRect().height,
      dots: ['::before', '::after'].map(part => parseFloat(getComputedStyle(tail, part).width) * factor) };
  });
  // 对照两种气泡的缩放和已打开的打卡状态，原临时配置在检查后恢复。
  const initialScale = await application.evaluate(() => globalThis.__dragonGirlApp.companion.appearance.settings.bubbleScale);
  await scaleBubble(1);
  const baseSize = await pluginSizes();
  for (const factor of [1.25, 1.5]) {
    await scaleBubble(factor);
    const scaled = await pluginSizes();
    assert.equal(scaled.scale, factor);
    assert.deepEqual(scaled.dots, [14 * factor, 8 * factor]);
    assert.ok(Math.abs(scaled.button - baseSize.button * factor) < 1);
    assert.ok(Math.abs(scaled.text - baseSize.text * factor) < 1);
    assert.equal((await verticalTail()).aligned, true);
  }
  // 复现右下角小角色配大气泡，验证首次点击只提到前面，轮流置前不会换语录、收起或误打卡。
  const systemBubble = application.windows().find(w => w.url().endsWith('/bubble.html'));
  await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.setScale(.5);
    pet.resetPosition();
  });
  // 左右贴边和移回中央时，通过真实窗口与 SVG 坐标核对头顶中线，正文和打卡按钮须完整可见。
  for (const fraction of [0, .5, 1]) {
    const position = await application.evaluate((_, fraction) => {
      const pet = globalThis.__dragonGirlApp.companion;
      const area = pet.display.workArea;
      pet.character.x = area.x + Math.round((area.width - pet.character.width) * fraction);
      pet.applyCharacter();
      return { x: pet.windows.get('plugin-bubble').getContentBounds().x, area,
        center: pet.character.x + pet.character.width / 2, left: pet.pluginBubbleModel.clipLeft, right: pet.pluginBubbleModel.clipRight };
    }, fraction);
    await bubble.waitForFunction(({ left, right }) => {
      const style = document.getElementById('plugin-card').style;
      return parseFloat(style.getPropertyValue('--clip-left')) === left &&
        parseFloat(style.getPropertyValue('--clip-right')) === right;
    }, position);
    const parts = await bubble.evaluate(() => {
      // SVG 主体和思绪泡链分别取中心，避免只检查两颗小泡互相对齐。
      const center = id => {
        const rect = document.getElementById(id).getBoundingClientRect();
        return rect.left + rect.width / 2;
      };
      const content = [...document.querySelectorAll('#plugin-message, .plugin-action')].map(node => {
        const { left, right } = node.getBoundingClientRect();
        return { left, right };
      });
      return { body: center('outline-path'), tail: center('tail'), content };
    });
    for (const x of [parts.body, parts.tail]) assert.ok(Math.abs(position.x + x - position.center) <= 1);
    for (const { left, right } of parts.content) {
      assert.ok(position.x + left >= position.area.x && position.x + right <= position.area.x + position.area.width);
    }
    assert.equal((await verticalTail()).aligned, true);
  }
  // 从两种气泡的真实可见区域点击，校验内容、层级和打卡记录。
  const verifyFront = async (front) => {
    const result = await application.evaluate(() => {
      const { dashboard, companion: pet } = globalThis.__dragonGirlApp;
      return [pet.frontBubble, pet.bubbleKind, pet.bubbleVisible, pet.pluginBubbleVisible,
        pet.coveredBubble(pet.frontBubble === 'bubble' ? 'plugin-bubble' : 'bubble'),
        dashboard.plugins.store.items.get('official.water').records.length];
    });
    assert.deepEqual(result, [front, 'usage', true, true, true, 0]);
  };
  await verifyFront('bubble');
  await bubble.locator('#plugin-message').click({ position: { x: 130, y: 10 } });
  await verifyFront('plugin-bubble');
  await systemBubble.locator('#bubble').click({ position: { x: 60, y: 80 } });
  await verifyFront('bubble');
  // 测试真正的按钮点击及延迟的旧编号，均只允许本轮成功一次。
  const original = await application.evaluate(() => globalThis.__dragonGirlApp.companion.pluginBubbleModel.plugin);
  await bubble.locator('.plugin-action').click({ timeout: 4000 });
  await verifyFront('plugin-bubble');
  const beforeDrink = await application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('plugin-bubble').getBounds());
  await bubble.locator('.plugin-action').click({ timeout: 4000 });
  await bubble.waitForFunction(() => document.querySelector('#plugin-message').textContent.includes('1'), null, {
    timeout: 4000,
  });
  const count = await application.evaluate((_, old) => {
    const { dashboard, companion } = globalThis.__dragonGirlApp;
    dashboard.plugins.interact(companion, old.id, 'drink', old.token);
    return dashboard.plugins.store.items.get(old.id).records.length;
  }, original);
  assert.equal(count, 1);
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.companion.bubbleVisible), true);
  const feedbackBounds = await application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('plugin-bubble').getBounds());
  assert.equal(feedbackBounds.width, Math.round(242 * 1.5));
  assert.deepEqual(feedbackBounds, beforeDrink, '打卡反馈不得改变气泡大小或位置');
  // 打卡后恢复原有比例，确认缩放只影响布局，且不会改写下一次提醒的设置。
  await application.evaluate((_, previous) => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.setScale(1);
    pet.setAppearance({ ...pet.appearance, settings: { ...pet.appearance.settings, bubbleScale: previous } });
  }, initialScale);
  await bubble.waitForFunction(() => Number(document.documentElement.style.getPropertyValue('--bubble-scale')) === 1);
  assert.deepEqual(await application.evaluate(() => globalThis.__dragonGirlApp.companion.windows.get('plugin-bubble').getBounds()),
    layout.bounds, '恢复默认后气泡位置或大小未还原');
  // 模拟第三方最长台词与两个长标题按钮，验证滚动和上下排列留在原版椭圆内。
  await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.showPluginBubble({ text: '较长台词需要在椭圆内滚动阅读。'.repeat(12), plugin: {
      id: 'test.layout', token: 'test-layout', buttons: [
        { key: 'first', label: '这是用于验证长动作按钮标题以及椭圆排版的选项' },
        { key: 'second', label: '这是另一个需要保持完整语义的较长按钮标题' },
      ],
    } });
  });
  await bubble.waitForFunction(() => document.body.dataset.ready === 'true' && document.querySelectorAll('.plugin-action').length === 2);
  const verifyFixedLayout = async () => {
    const native = await application.evaluate(() => {
      const pet = globalThis.__dragonGirlApp.companion;
      return [pet.windows.get('bubble').getBounds(), pet.windows.get('plugin-bubble').getBounds()];
    });
    assert.deepEqual([native[1].width, native[1].height], [native[0].width, native[0].height]);
    const inner = await bubble.evaluate(() => {
      const outline = document.querySelector('#outline-path');
      const matrix = outline.getScreenCTM().inverse();
      const message = document.querySelector('#plugin-message');
      const controls = [...document.querySelectorAll('.plugin-action')];
      // 测量每个控件的四角，长标题和滚动正文都必须完全在椭圆内部。
      const inside = [message, ...controls].every(node => {
        const r = node.getBoundingClientRect();
        return [r.left, r.right].every(x => [r.top, r.bottom].every(y =>
          outline.isPointInFill(new DOMPoint(x, y).matrixTransform(matrix))));
      });
      return { inside, scroll: message.scrollHeight > message.clientHeight, actions: controls.length,
        follows: controls.every(control => control.getBoundingClientRect().top >= message.getBoundingClientRect().bottom) };
    });
    assert.deepEqual(inner, { inside: true, scroll: true, actions: 2, follows: true });
    const tail = await verticalTail();
    if (tail.direction === 'center') assert.equal(tail.aligned, true);
  };
  await verifyFixedLayout();
  for (const scale of [0.5, 1.5, 1]) {
    const actual = await application.evaluate((_, value) => {
      const pet = globalThis.__dragonGirlApp.companion;
      pet.setScale(value);
      return pet.pluginBubbleModel.scale;
    }, scale);
    await bubble.waitForFunction(expected => document.body.dataset.ready === 'true' &&
      Number(document.documentElement.style.getPropertyValue('--bubble-scale')) === expected, actual);
    await verifyFixedLayout();
  }
  // 实际移动到屏幕上边缘时，插件翻至角色下方，泡链镜像且仍保持竖直。
  const originalCharacter = await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    const previous = { ...pet.character };
    pet.character.y = pet.display.workArea.y + 4;
    pet.applyCharacter();
    return previous;
  });
  await bubble.waitForFunction(() => document.querySelector('#canvas').dataset.side === 'below');
  assert.equal((await verticalTail()).aligned, true);
  assert.equal(await bubble.locator('#canvas').getAttribute('data-horizontal'), 'center');
  await application.evaluate((_, previous) => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.character = previous;
    pet.applyCharacter();
    // 系统任务、用量气泡可在插件之后显示，插件提醒仍保留独立操作窗口。
    pet.hideBubble();
    pet.showBubble('系统任务完成提示', 'notice');
  }, originalCharacter);
  await bubble.waitForFunction(() => document.querySelector('#canvas').dataset.side === 'above');
  // 两个窗口独立排版。插件已移回上方时，系统气泡仍可能在等自己的首帧测量回执。
  await systemBubble.waitForFunction(() => document.body.dataset.ready === 'true' &&
    document.querySelector('#message').textContent === '系统任务完成提示', null, { timeout:5000 });
  assert.equal(await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    return pet.frontBubble === 'plugin-bubble' && pet.bubbleVisible && pet.pluginBubbleVisible &&
      pet.bubbleModel.measuredRevision === pet.bubbleModel.revision &&
      pet.windows.get('bubble').isVisible() && pet.windows.get('plugin-bubble').isVisible();
  }), true);
  // 插件独立收起不会关闭系统任务气泡；宿主隐藏则同时关闭两个透明窗口。
  await bubble.locator('#plugin-message').click();
  assert.equal(await application.evaluate(async () => {
    const pet = globalThis.__dragonGirlApp.companion;
    for (let i = 0; i < 40 && pet.pluginBubbleVisible; i++) await new Promise(resolve => setTimeout(resolve, 25));
    return pet.bubbleVisible && !pet.pluginBubbleVisible;
  }), true);
  const hidden = await application.evaluate(async () => {
    const { companion, dashboard } = globalThis.__dragonGirlApp;
    const item = dashboard.plugins.store.items.get('official.water');
    dashboard.plugins.trigger(item, item.pkg.spec.rules[0]);
    companion.hideForFollow();
    await new Promise(resolve => setTimeout(resolve, 200));
    return [companion.bubbleVisible, companion.pluginBubbleVisible, companion.windows.get('bubble').isVisible(), companion.windows.get('plugin-bubble').isVisible()];
  });
  assert.deepEqual(hidden, [false, false, false, false]);
  await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.suppressedByFollow = false;
    pet.show();
  });
  // 无按钮、定时收起和常驻插件提醒均沿用原版尺寸；系统气泡的计时独立。
  const appearanceSettings = await application.evaluate(() => {
    const pet = globalThis.__dragonGirlApp.companion;
    const previous = pet.appearance.settings;
    pet.appearance = { ...pet.appearance, settings: { ...previous, bubbleSeconds: 1, pinnedBubble: true } };
    pet.showBubble('常驻系统气泡', 'notice');
    pet.appearance.settings = { ...pet.appearance.settings, pinnedBubble: false };
    pet.showPluginBubble({ text: '无按钮定时提示', plugin: { id: 'test.layout', token: 'timer-test', buttons: [] } });
    return previous;
  });
  await bubble.waitForFunction(() => document.body.dataset.ready === 'true' && document.querySelector('#plugin-message').textContent === '无按钮定时提示');
  assert.equal(await bubble.locator('.plugin-action').count(), 0);
  assert.equal(await application.evaluate(async () => {
    const pet = globalThis.__dragonGirlApp.companion;
    for (let i = 0; i < 100 && pet.pluginBubbleVisible; i++) await new Promise(resolve => setTimeout(resolve, 30));
    return pet.bubbleVisible && !pet.pluginBubbleVisible;
  }), true);
  const pinned = await application.evaluate(async () => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.appearance.settings = { ...pet.appearance.settings, pinnedBubble: true };
    pet.showPluginBubble({ text: '常驻插件提醒', plugin: { id: 'test.layout', token: 'pinned-test', buttons: [] } });
    await new Promise(resolve => setTimeout(resolve, 1300));
    return pet.bubbleVisible && pet.pluginBubbleVisible;
  });
  assert.equal(pinned, true);
  await application.evaluate((_, previous) => {
    const pet = globalThis.__dragonGirlApp.companion;
    pet.hideBubble();
    pet.hidePluginBubble();
    pet.appearance.settings = previous;
  }, appearanceSettings);
  await application.close();
  application = null;
  await launch();
  await page.locator('[data-plugin="official.water"] .plug-detail').click();
  await page.locator('.plug-config').click();
  assert.equal(await page.inputValue('#plug-field-interval'), '30');
  await page.locator('.plug-form .plug-controls button').first().click();
  // 原生菜单的历史入口与管理页共用一份记录。
  await application.evaluate(() => {
    const menu = globalThis.__dragonGirlApp.companion.buildMenu();
    const entry = menu.items.find((i) => i.label === '龙娘插件').submenu.items.find((i) => i.label === '喝水提醒');
    entry.submenu.items.find((i) => i.label === '查看喝水记录').click();
  });
  await page.locator('.plug-edit').first().waitFor();
  await page.locator('.plug-edit').first().click();
  await snapshot('record-editor');
  await page.locator('.plug-entry input[type=number]').fill('300');
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const localMidnight = new Date(midnight.getTime() - midnight.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  await page.locator('.plug-entry input[type=datetime-local]').fill(localMidnight);
  await page.locator('.plug-entry button.primary').click();
  await page.waitForFunction(() => document.querySelector('.plug-summary')?.textContent.includes('300 mL'));
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.plugins.store.items.get('official.water').records[0].time), midnight.getTime());
  await snapshot('history');
  await page.locator('.plug-delete').first().click();
  await page.locator('.plug-dialog .confirm').click();
  await page.locator('.plug-log-row').waitFor({ state: 'detached' });
  await page.waitForFunction(() => document.querySelector('.plug-summary strong')?.textContent === '0');
  assert.equal(await page.locator('.plug-log').count(), 0);
  await page.locator('.plug-back').click();
  const restoredWater = page.locator('[data-plugin="official.water"]');
  await restoredWater.locator('.plug-enable .switch').uncheck();
  await restoredWater.locator('.plug-enable .switch:not(:checked)').waitFor({ state: 'attached' });
  await restoredWater.locator('.plug-remove').click();
  await page.locator('.plug-dialog .confirm').click();
  // 应用已重启，使用新管理窗口里的喝水插件卡片。
  await page.locator(`[data-plugin="${WATER_ID}"] .plug-install`).waitFor();
  await match3();
  await community();
  await verifyWaitInbox();
  assert.deepEqual(errors, []);
  console.log('插件桌面检查通过', executablePath ?? '源码');
} catch (error) {
  console.error(
    errors,
    await page
      ?.locator('#plugins')
      .innerText({ timeout: 800 })
      .catch(() => ''),
    await page
      ?.locator('#toast')
      .textContent({ timeout: 800 })
      .catch(() => '')
  );
  throw error;
} finally {
  await application?.close();
  await fs.rm(directory, { recursive: true, force: true });
}

// 以桌宠实际比例检查文字和按钮。
async function snapshotBubble(bubble) {
  if (process.env.DRAGONGIRL_PLUGIN_SHOTS) {
    await bubble.screenshot({
      path: path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS, 'bubble.png'),
      omitBackground: true,
    });
    // 分别捕获真实透明窗口及其屏幕坐标，供布局验收合成预览。
    for (const view of ['character', 'bubble']) {
      const window = application.windows().find(w => w.url().endsWith('/' + view + '.html'));
      await window.screenshot({ path: path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS, 'system-' + view + '.png'), omitBackground: true, scale: 'css' });
    }
    await bubble.screenshot({ path: path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS, 'plugin-thought-bubble.png'), omitBackground: true, scale: 'css' });
    const bounds = await application.evaluate(() => {
      const pet = globalThis.__dragonGirlApp.companion;
      return Object.fromEntries(['character', 'bubble', 'plugin-bubble'].map(view => [view, pet.windows.get(view).getBounds()]));
    });
    await fs.writeFile(path.join(process.env.DRAGONGIRL_PLUGIN_SHOTS, 'bubble-layout.json'), JSON.stringify(bounds));
  }
}
