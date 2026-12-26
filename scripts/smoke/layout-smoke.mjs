import { _electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { languageFor, languageOptions } from '../../src/core/locales.js';
import { MATCH3_ID } from '../../src/shared/plugins.js';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-layout-'));
const binary = process.env.DRAGONGIRL_TEST_EXECUTABLE || process.env.DRAGONGIRL_TEST_BINARY;
const screenshots = process.env.DRAGONGIRL_LAYOUT_SCREENSHOTS;
const cases = [], errors = [];
let application;

// 测试账户、账本和历史都从隔离目录读取，额度和软件更新由本机测试进程提供。
async function seed(user, data, locale) {
  const homes = [path.join(user, '.codex'), path.join(user, 'other')];
  const recordDir = path.join(data, 'account-tests');
  await fs.mkdir(recordDir, { recursive: true });
  await fs.writeFile(path.join(data, 'settings.json'), JSON.stringify({
    mode: 'desktop', locale, notifications: false, motion: false, manualHomes: [homes[1]], showProFiveHourQuota: true,
    aliases: { [homes[1]]: 'Design and Engineering Account With a Very Long Display Name' },
    prices: { 'custom-model-with-a-long-name-for-a-team-project': { input: 2, cached: .2, output: 10 } },
  }));
  for (const [index, home] of homes.entries()) {
    const sessions = path.join(home, 'sessions');
    await fs.mkdir(sessions, { recursive: true });
    const time = new Date().toISOString();
    const id = 'layout-test-' + index;
    const log = [
      { type: 'session_meta', payload: { id, creator_account_id: 'test-' + index, cwd: '/example/project-layout-geometry-for-international-strings' } },
      { type: 'turn_context', payload: { model: index ? 'fixture-model-with-a-long-unpriced-name' : 'gpt-6.1-sol' } },
      { type: 'event_msg', payload: { type: 'task_started', turn_id: id } },
      { type: 'token_usage_record', payload: { thread_id: id, turn_id: id, response_id: id,
        usage: { input_tokens: 765432100, cached_input_tokens: 666666600, output_tokens: 54321000, total_tokens: 819753100 } } },
      { type: 'event_msg', payload: { type: 'task_complete', turn_id: id } },
    ];
    await fs.writeFile(path.join(sessions, 'sample.jsonl'), log.map((row) => JSON.stringify({ ...row, timestamp: time })).join('\n'));
  }
  const id = randomUUID();
  await fs.writeFile(path.join(recordDir, id + '.json'), JSON.stringify({
    id, schemaVersion: 1, status: 'completed', kind: 'pelican', model: 'gpt-6.2-astra', effort: 'medium',
    format: 'html', prompt: 'Create a standalone 2D animation.', createdAt: Date.now(), revision: 1,
    results: [
      { instanceId: 'example-a', name: 'Design and Engineering Account With a Very Long Display Name', plan: 'Pro 100', status: 'completed',
        durationMs: 529831, usage: { totalTokens: 9876543210 }, text: '<!doctype html><html><body>Example of a complete answer.</body></html>' },
      { instanceId: 'example-b', name: 'Second account', plan: 'Enterprise', status: 'failed', durationMs: 82931,
        error: 'The fixture received a very long error message about the simulated model run. Something failed along the way and this can be inspected later.', text: '' },
    ],
  }));
}

// 逐个量实际文字行与容器边缘，不能只看窗口最外层有没有滚动条。
async function geometry(page, targets) {
  return page.evaluate((targets) => {
    const findings = [];
    const tolerance = 1.75;
    const excluded = 'svg, canvas, .visually-hidden, #chart-tooltip';
    // 横向可滚动的内容区由自身的滚动模型展示，文字仍须留在单个控件内。
    function checkRange(parent, rects, label, root) {
      let checkHeight = true;
      for (let owner = parent; owner && root.contains(owner); owner = owner.parentElement) {
        if (owner.matches(excluded)) break;
        const style = getComputedStyle(owner);
        if (style.display === 'inline' || style.display === 'contents') continue;
        if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none') break;
        if (['auto', 'scroll'].includes(style.overflowY)) checkHeight = false;
        if (['auto', 'scroll'].includes(style.overflowX)) break;
        const bounds = owner.getBoundingClientRect();
        const button = owner.matches('button');
        const checkVertical = checkHeight && (button || ['hidden', 'clip'].includes(style.overflowY));
        const overflow = rects.some((rect) => rect.left < bounds.left - tolerance || rect.right > bounds.right + tolerance
          || (checkVertical && (rect.top < bounds.top - tolerance || rect.bottom > bounds.bottom + tolerance)));
        if (overflow) {
          findings.push({ label: label.slice(0, 130), owner: owner.id ? '#' + owner.id : owner.tagName + '.' + [...owner.classList].join('.'),
            parent: parent.id ? '#' + parent.id : parent.tagName + '.' + [...parent.classList].join('.'),
            width: Math.round(bounds.width), textWidth: Math.round(Math.max(...rects.map((rect) => rect.width))) });
          break;
        }
      }
    }
    for (const root of Array.from(document.querySelectorAll(targets))) {
      if (root.closest('[hidden]') || !root.getClientRects().length) continue;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        const label = text.textContent.trim();
        const parent = text.parentElement;
        if (!label || parent.closest('[hidden],' + excluded) || getComputedStyle(parent).visibility !== 'visible') continue;
        const range = document.createRange();
        range.setStart(text, text.textContent.indexOf(label));
        range.setEnd(text, text.textContent.indexOf(label) + label.length);
        const rects = Array.from(range.getClientRects()).filter((rect) => rect.width > 0 && rect.height > 0);
        if (rects.length) checkRange(parent, rects, label, root);
      }
      for (const image of root.querySelectorAll('button img')) {
        if (image.closest('[hidden]') || !image.getClientRects().length) continue;
        const button = image.closest('button');
        const box = button.getBoundingClientRect();
        const child = image.getBoundingClientRect();
        if (child.left < box.left - tolerance || child.right > box.right + tolerance)
          findings.push({ label: button.textContent.trim() + ' [image]', owner: button.className || button.outerHTML.slice(0, 40), width: Math.round(box.width) });
      }
    }
    const scroll = document.querySelector('#content-scroll');
    if (scroll && scroll.scrollWidth > scroll.clientWidth + tolerance)
      findings.push({ label: 'outer horizontal overflow', owner: '#content-scroll', width: scroll.clientWidth, textWidth: scroll.scrollWidth });
    return findings;
  }, targets);
}

// 记录不同尺寸和状态下的实际溢出，供第一次定位和修复后回归。
async function audit(page, locale, width, state, targets = '.sidebar,.page-header,.view:not([hidden]),.save-bar:not([hidden])') {
  cases.push({ locale, width, state, findings: await geometry(page, targets) });
}

// 记录已填充的正式账户示例，保留真实渲染与切换路径。
async function fixtureReadings() {
  await application.evaluate(() => {
    const { monitor, dashboard } = globalThis.__dragonGirlApp;
    for (const [index, instance] of monitor.instances.entries()) {
      const reset = Date.now() + 3 * 24 * 60 * 60 * 1000;
      const windows = [{ id: 'secondary', label: '周额度', remaining: 58, minutes: 10080, resetsAt: reset }];
      if (index) windows.unshift({ id: 'primary', label: '5 小时', remaining: 77, minutes: 300, resetsAt: Date.now() + 3 * 60 * 60 * 1000 });
      monitor.readings.set(instance.id, {
        account: { type: 'chatgpt', planType: index ? 'enterprise' : 'prolite', resetCredits: { count: 24 } },
        quota: { capturedAt: Date.now(), source: 'layout check', buckets: [{ id: 'codex', name: 'Codex', windows }] },
      });
    }
    // 让长别名、订阅额度和独立 API 读数出现在同一张卡片，不接触实际密钥库。
    const second = monitor.instances[1].id;
    const capturedAt = Date.now() - 86400000;
    monitor.apiUsage.snapshot = (id) => id === second ? {
      type: 'new-api-key', error: 'permissions', reading: { capturedAt, metrics: [
        { scope: 'key', kind: 'unlimited' }, { scope: 'key', kind: 'used', value: 1500, unit: 'points' },
        { scope: 'account', kind: 'balance', value: 1234567.123456, unit: 'EUR' },
      ] },
    } : null;
    monitor.publish();
    dashboard.updates.update({ status: 'available', installed: false, release: { version: '1.9.1', notes: '- A longer note about an update.\n- Another change.', published: new Date().toISOString(),
      asset: { format: 'setup', size: 99999999 } } });
  });
}

// 各语言分别展开五个来源，长表单内部可滚动，同时保留可见的保存和关闭按钮。
async function apiUsageLayout(page, locale, width) {
  const { messages } = languageFor(locale).catalog;
  const dialog = page.locator('#api-usage-dialog');
  const open = page.locator('.account').nth(1).locator('[data-account-action="api-usage"]');
  await open.click();
  await dialog.locator('#api-usage-save:enabled').waitFor();
  const sources = dialog.locator('#api-usage-type');
  for (const type of ['sub2api', 'new-api-key', 'new-api', 'custom', 'openai']) {
    await sources.selectOption(type, { force: true });
    if (type === 'custom') {
      await dialog.locator('#api-usage-method').selectOption('POST', { force: true });
      await dialog.locator('#api-usage-auth').selectOption('query', { force: true });
    }
    assert.equal(await dialog.locator('#api-usage-type-value').textContent(), messages['api-usage.source-' + type]);
    assert.equal(await dialog.locator('[data-i18n="api-usage.help-' + type + '"]:visible').innerText(), messages['api-usage.help-' + type]);
    const visible = await dialog.evaluate((modal) => {
      const form = modal.querySelector('.api-usage-fields');
      const save = modal.querySelector('#api-usage-save').getBoundingClientRect();
      return form.scrollWidth <= form.clientWidth + 1 && save.bottom <= innerHeight && save.top >= form.getBoundingClientRect().bottom;
    });
    assert.ok(visible, `${locale} ${width} ${type} 用量配置按钮或表单越界`);
    await audit(page, locale, width, 'API usage · ' + type, '#api-usage-dialog');
    if (screenshots && width === 880 && type === 'new-api-key')
      await dialog.screenshot({ path: path.join(screenshots, 'api-key-' + locale + '.png'), animations: 'disabled' });
  }
  await dialog.locator('#api-usage-close').click();
  await dialog.waitFor({ state: 'hidden' });
}

// 从正常导航进入每一页，展开有固定尺寸的复杂控件。
async function dashboard(page, locale, width) {
  const nav = (tab) => page.locator('.main-nav [data-tab="' + tab + '"]').click();
  // 双帧让同步布局、字体和观察者都完成，避免读取上一个视图的边界。
  const settled = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // 同时检查隐藏弹窗中的文字按钮，避免局部样式覆盖通用留白。
  const tightButtons = await page.locator('button.text-button').evaluateAll(buttons => buttons.flatMap(button => {
    const style = getComputedStyle(button);
    const start = Number.parseFloat(style.paddingInlineStart), end = Number.parseFloat(style.paddingInlineEnd);
    return start >= 8 && Math.abs(start - end) < 0.5 ? [] : [{ id: button.id, start, end }];
  }));
  assert.deepEqual(tightButtons, [], `${locale} ${width} 文字按钮两侧应有对称留白`);
  await nav('overview');
  await page.locator('.account-api-summary').waitFor();
  await settled();
  const ledgerButton = page.locator('#goto-usage');
  // 在单双列布局中都核对按钮外框是否贴合卡片的内侧右边和底边。
  const footerOffset = await ledgerButton.evaluate(button => {
    const card = button.closest('.scope-note');
    const style = getComputedStyle(card);
    const panel = card.getBoundingClientRect();
    const action = button.getBoundingClientRect();
    const inline = style.direction === 'rtl' ? action.left - panel.left : panel.right - action.right;
    return {
      inline: inline - parseFloat(style.borderInlineEndWidth) - parseFloat(style.paddingInlineEnd),
      block: panel.bottom - action.bottom - parseFloat(style.borderBlockEndWidth) - parseFloat(style.paddingBlockEnd),
    };
  });
  assert.ok(Math.abs(footerOffset.inline) < 0.5 && Math.abs(footerOffset.block) < 0.5,
    `${locale} ${width} 详细账本按钮右下角偏移 ${JSON.stringify(footerOffset)} px`);
  await audit(page, locale, width, 'Overview');
  await apiUsageLayout(page, locale, width);
  // 固定 Chromium 的悬浮状态，避免测试机上的实际鼠标移动打断样式检查。
  const devTools = await page.context().newCDPSession(page);
  try {
    await devTools.send('DOM.enable');
    await devTools.send('CSS.enable');
    const { root: document } = await devTools.send('DOM.getDocument');
    const { nodeId } = await devTools.send('DOM.querySelector', { nodeId: document.nodeId, selector: '#goto-usage' });
    await devTools.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
    assert.equal(await ledgerButton.evaluate(button => getComputedStyle(button).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await ledgerButton.locator('[data-i18n]').evaluate(label => getComputedStyle(label).textDecorationLine), 'underline');
  } finally {
    await devTools.detach();
  }
  await ledgerButton.click();
  await page.locator('#toggle-filter').click();
  await page.locator('#thread-rows td:nth-child(7)').first().waitFor();
  assert.match(await page.locator('#thread-rows').textContent(), /project-layout-geometry-for-international-strings/);
  await settled();
  await audit(page, locale, width, 'Ledger filters, chart and records');
  const picker = page.locator('[data-select="filter-project"]');
  await picker.click();
  await page.locator('#filter-project-list').waitFor();
  await audit(page, locale, width, 'Project selector', '#filter-project-list');
  await picker.press('Escape');
  await page.locator('#toggle-filter').click();

  await nav('account-tests');
  await page.locator('#test-new').waitFor();
  await audit(page, locale, width, 'Account test form');
  await page.locator('[data-test-tab="history"]').click();
  await page.locator('.test-history-card').first().waitFor();
  await audit(page, locale, width, 'Account test history');
  await page.locator('.test-history-actions button').first().click();
  await page.locator('#test-detail').waitFor();
  await audit(page, locale, width, 'Account test results');
  await page.locator('[data-test-tab="new"]').click();

  await nav('dragon-config');
  const chooser = page.locator('.companion-chooser button');
  const tops = await chooser.evaluateAll((buttons) => buttons.map((button) => button.offsetTop));
  assert.equal(tops.length, 4);
  assert.ok(tops.every((top) => top === tops[0]), '最小窗口下所有角色选择应排在一行');
  for (const index of [0, 1, 2, 3]) {
    const choice = chooser.nth(index);
    await choice.click();
    await choice.and(page.locator('[aria-pressed="true"]')).waitFor();
    // 画风会使用多语言长名称，和其他部件一起核对换行与按钮边界。
    for (const slot of ['white-art', 'eyes', 'hair', 'clothes']) {
      const gear = page.locator('.dragon-slot[data-slot="' + slot + '"]');
      if (!await gear.count()) continue;
      await gear.click();
      await page.locator('.dragon-gear-option').first().waitFor();
      await settled();
      await audit(page, locale, width, 'Companion ' + index + ' · ' + slot);
      await gear.click();
    }
    if (screenshots && index === 0 && width === 880) {
      await page.locator('#content-scroll').evaluate((scroll) => { scroll.scrollTop = 0; });
      await page.screenshot({ path: path.join(screenshots, 'companion-' + locale + '.png'), animations: 'disabled' });
    }
  }
  // 每档尺寸核对插件卡和棋盘，收窄窗口后仍能看到整盘及重开按钮。
  await nav('plugins');
  const game = page.locator(`[data-plugin="${MATCH3_ID}"]`);
  await game.waitFor();
  if (await game.locator('.plug-install').count()) await game.locator('.plug-install').click();
  await game.locator('.plug-play').waitFor();
  await settled();
  await audit(page, locale, width, 'Plugin catalog');
  await game.locator('.plug-play').click();
  await page.locator('#match3-board[aria-busy="false"]').waitFor();
  await settled();
  await audit(page, locale, width, 'Match 3');
  assert.ok(await page.evaluate(() => {
    const scroll = document.querySelector('#content-scroll').getBoundingClientRect();
    return ['.match3-frame', '#match3-restart'].every(selector => {
      const bounds = document.querySelector(selector).getBoundingClientRect();
      return bounds.top >= scroll.top && bounds.bottom <= scroll.bottom + 1;
    });
  }), locale + ' ' + width + ' 棋盘及按钮应无需滚动即可使用');
  // 六语用各自的提示长文本验证固定留白，并核对道具图标、页头总分及当前关卡进度的布局。
  const { messages } = languageFor(locale).catalog;
  const notice = messages['match3.passed'].replace('{0}', (6000000).toLocaleString(locale));
  for (const stacked of width === 880 ? [false, true] : [false]) {
    const layout = await page.evaluate(({ notice, stacked }) => {
      const inner = document.querySelector('.content-inner');
      const feedback = document.querySelector('#match3-feedback span');
      // 控制内容区宽度触发堆叠，保留真实桌面窗口的最小尺寸。
      if (stacked) inner.style.width = '445px';
      const rect = selector => document.querySelector(selector).getBoundingClientRect();
      try {
        const before = rect('.match3-frame');
        feedback.textContent = notice;
        const frame = rect('.match3-frame');
        const info = rect('.match3-info');
        const message = rect('#match3-feedback span');
        const level = rect('#match3-level');
        const score = rect('#match3-score');
        const header = rect('.page-header');
        const progress = rect('#match3-progress');
        const guide = [...document.querySelectorAll('.match3-guide-icon')].map(slot => {
          const box = slot.getBoundingClientRect();
          const image = slot.firstElementChild.getBoundingClientRect();
          return { width: box.width, height: box.height, ratio: image.width / box.width,
            center: (image.x + image.width / 2) - (box.x + box.width / 2),
            label: slot.nextElementSibling.getBoundingClientRect().x };
        });
        return {
          feedback: message.height > 0 && message.bottom <= frame.top && message.left >= frame.left &&
            message.right <= frame.right && Math.abs(before.top - frame.top) < 1,
          aligned: stacked ? info.top >= frame.bottom : Math.abs(frame.top - info.top) < 1,
          overview: score.top >= header.top && score.bottom <= header.bottom && progress.top >= level.bottom,
          guide: guide.every((slot, index) => Math.abs(slot.width - slot.height) < 1 &&
            Math.abs(slot.width - guide[0].width) < 1 && Math.abs(slot.label - guide[0].label) < 1 &&
            Math.abs(slot.center) < 1 && Math.abs(slot.ratio - [1, .91, .86][index]) < .01),
        };
      } finally {
        feedback.textContent = '';
        inner.style.removeProperty('width');
      }
    }, { notice, stacked });
    assert.deepEqual(layout, { feedback: true, aligned: true, overview: true, guide: true }, locale + ' ' + width);
  }
  await page.locator('#match3-back').click();
  await game.waitFor();
  await nav('changelog');
  await settled();
  await audit(page, locale, width, 'Changelog');

  await nav('settings');
  for (const pane of ['appearance', 'sound', 'bubble', 'statistics', 'instances', 'data']) {
    await page.locator('[data-settings-tab="' + pane + '"]').click();
    if (pane === 'sound') {
      await page.locator('#sound-rows button').first().waitFor();
      const catalog = page.locator('#sound-library-list').locator('xpath=..');
      await catalog.evaluate((details) => { details.open = true; });
      await settled();
    }
    await audit(page, locale, width, 'Settings · ' + pane);
  }

  for (const dialog of ['#audio-editor', '#audio-rename']) {
    const modal = page.locator(dialog);
    if (!await modal.count()) continue;
    await modal.evaluate((element) => element.showModal());
    await audit(page, locale, width, dialog, dialog);
    await modal.evaluate((element) => element.close());
  }
  await page.locator('#app-update-button').click();
  await page.locator('#update-primary').waitFor();
  await audit(page, locale, width, 'Software update', '#app-update-dialog');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.updates.update({ status: 'ready', percent: 100 }));
  await page.waitForFunction(() => document.getElementById('update-primary').dataset.command === 'update-apply');
  await audit(page, locale, width, 'Software update ready', '#app-update-dialog');
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.updates.update({ status: 'available' }));
  await page.locator('#update-close').click();
}

// 测量实际绘制的额度和完成气泡，文本气泡允许内部纵向滚动。
async function bubbles(locale) {
  const bubble = application.windows().find((window) => window.url().endsWith('/bubble.html'));
  await bubble.waitForFunction((expected) => document.documentElement.lang === expected, locale);
  await application.evaluate(() => {
    const { companion } = globalThis.__dragonGirlApp;
    companion.showBubble(companion.delegate.bubbleFor(companion), 'usage');
  });
  await bubble.locator('.quota-heading').first().waitFor();
  await audit(bubble, locale, 0, 'Quota bubble', '.bubble-content');
  const { messages } = languageFor(locale).catalog;
  // 使用当前语言的完成提示与指标名称，覆盖六种语言的真实排版长度。
  const completion = {
    title: messages['presentation.this-turn-is-complete'],
    metrics: [
      { label: messages['presentation.input'], value: '999.9M' },
      { label: messages['presentation.output'], value: '999.9M' },
      { label: messages['dashboard.cache-hit-rate'], value: '100%' },
    ],
  };
  await application.evaluate((_, completion) => {
    const { companion } = globalThis.__dragonGirlApp;
    companion.showBubble({ text: completion.title, completion }, 'notice');
  }, completion);
  await bubble.locator('.completion-title').waitFor();
  await audit(bubble, locale, 0, 'Completion bubble', '.bubble-content');
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.hideBubble());
}

try {
  if (screenshots) await fs.mkdir(screenshots, { recursive: true });
  for (const { locale } of languageOptions()) {
    const user = path.join(temp, locale, 'user'), data = path.join(temp, locale, 'data');
    await seed(user, data, locale);
    const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1', DRAGONGIRL_DATA_DIR: data, DRAGONGIRL_FIXTURE_HOME: user };
    delete env.ELECTRON_RUN_AS_NODE;
    application = await _electron.launch({ cwd: root, env, ...(binary ? { executablePath: binary, args: [] } : { args: [root] }) });
    // 快速启动时管理窗口可能已存在，不能错过窗口创建事件。
    const isDashboard = window => window.url().endsWith('/dashboard.html');
    const page = application.windows().find(isDashboard)
      ?? await application.waitForEvent('window', { predicate: isDashboard, timeout: 16000 });
    for (const window of application.windows()) window.on('pageerror', (error) => errors.push(error.message));
    await page.locator('#accounts .account').nth(1).waitFor();
    await fixtureReadings();
    for (const [width, height] of [[880, 660], [1024, 720], [1160, 820]]) {
      // 系统边框占用的宽度因平台而异，等待网页实际获得的内容宽度。
      const contentWidth = await application.evaluate((_, size) => {
        const window = globalThis.__dragonGirlApp.dashboard.window;
        window.setSize(...size);
        return window.getContentSize()[0];
      }, [width, height]);
      await page.waitForFunction((w) => window.innerWidth === w, contentWidth);
      await dashboard(page, locale, width);
    }
    await bubbles(locale);
    await application.close();
    application = null;
  }
  const failures = cases.filter(({ findings }) => findings.length);
  for (const failure of failures) console.error(JSON.stringify(failure));
  assert.equal(failures.length, 0, '有页面内容超出所属容器');
  assert.deepEqual(errors, []);
  console.log(`已检查 ${cases.length} 个多语言页面、弹窗和气泡状态，文字及头像均在各自容器内。`);
} finally {
  await application?.close().catch(() => {});
  await fs.rm(temp, { recursive: true, force: true });
}
