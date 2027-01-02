import '../require-test-desktop.mjs';
import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { languageFor, languageOptions, systemLocaleFor } from '../../src/core/locales.js';
import { SYSTEM_LOCALE } from '../../src/shared/i18n.js';
import { ART_STYLES } from '../../src/shared/art-styles.js';
import { RELEASE_DATES } from '../../src/shared/release-dates.js';
import { DASHBOARD_THEMES } from '../../src/shared/dashboard-theme.js';
import { MATCH3_ID } from '../../src/shared/plugins.js';
import { PIECES } from '../../plugins/match3/shared/match3.js';
import { readReleaseVersion } from '../release/release-payload.mjs';
import { installRoleFixtures } from './installed-roles.mjs';

const root = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const version = await readReleaseVersion(root);
const [[previousVersion, previousDate]] = RELEASE_DATES;
const previousTag = 'v' + previousVersion;
const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-i18n-'));
const preferences = path.join(directory, 'settings.json');
const preview = process.env.DRAGONGIRL_CHANGELOG_SCREENSHOT;
const binary = process.env.DRAGONGIRL_TEST_EXECUTABLE || process.env.DRAGONGIRL_TEST_BINARY;
const env = { ...process.env, DRAGONGIRL_TEST: '1', DRAGONGIRL_MONITOR_TEST: '1',
  DRAGONGIRL_DATA_DIR: directory, DRAGONGIRL_FIXTURE_HOME: directory };
delete env.ELECTRON_RUN_AS_NODE;
const errors = [];
let application;

// 五种公开来源覆盖六种界面语言，港繁与台繁复用同一套公告译文。
const resetSamples = {
  en: ['Current status', 'Resets', 'Avg. reset interval', 'Longest wait', '6 days ago', '5.9d', '67.7d', 'The reset is complete.'],
  'zh-CN': ['当前状态', '重置次数', '平均重置间隔', '最长等待', '6天前', '5.9天', '67.7天', '重置已完成。'],
  'zh-TW': ['目前狀態', '重置次數', '平均重置間隔', '最長等待', '6 天前', '5.9天', '67.7天', '重設已完成。'],
  ja: ['現在の状況', 'リセット数', '平均リセット間隔', '最長待ち時間', '6 日前', '5.9日', '67.7日', 'リセットが完了しました。'],
  ko: ['현재 상태', '리셋 횟수', '평균 리셋 간격', '최장 대기', '6일 전', '5.9일', '67.7일', '리셋이 완료되었습니다.'],
};

// 保留真实 IPC、语言切换与页面渲染入口，只给来源站应答安排隔离样本。
async function mockResetSource() {
  await application.evaluate((_, samples) => {
    const { resets } = globalThis.__dragonGirlApp.dashboard;
    resets.fetch = async (url) => {
      const { pathname, searchParams } = new URL(url);
      const language = pathname.endsWith('.md') ? pathname.slice(1, -3).replace(/^index$/, 'en') : searchParams.get('locale') || 'en';
      const [heading, count, average, longest, age, interval, waiting, translation] = samples[language];
      const timestamp = '2026-12-03T07:47:17.000Z';
      if (pathname.endsWith('.md')) return new Response([
        '# Reset samples', '', '## Latest', '', `**${age}** · \`${timestamp}\` · Regular`, '', `## ${heading}`, '',
        `- **${count}:** 1`, `- **${average}:** ${interval}`, `- **${longest}:** ${waiting}`,
      ].join('\n'));
      return Response.json({ events: [{ tweet_id: '2128395632465576043', announced_at: timestamp, reset_type: 'regular',
        text: samples.en[7], display_text: translation }], stats: { total: 1, last_reset_at: timestamp } });
    };
  }, resetSamples);
}

// 六语验收动态公告、来源显示值、英文原文的朗读语言，以及窄窗宽度。
async function checkResets(page, locale) {
  // 插件页在每个语言包下验收标题、安装入口和窄窗排版。
  const labels = languageFor(locale).catalog.messages;
  await page.locator('[data-tab="plugins"]').click();
  const installWater = page.locator('[data-plugin="official.water"] .plug-install');
  await installWater.waitFor();
  assert.equal(await page.locator('#title').textContent(),labels['plugins.title']);
  assert.equal(await installWater.textContent(), labels['plugins.install']);
  assert.equal(await page.locator('#content-scroll').evaluate(scroll=>scroll.scrollWidth>scroll.clientWidth+1),false);
  const source = locale === 'zh-HK' ? 'zh-TW' : locale.startsWith('zh-') ? locale : locale.split('-')[0];
  const [, , , , age, average, longest, translation] = resetSamples[source];
  const { messages } = languageFor(locale).catalog;
  await page.locator('[data-tab="reset-tracker"]').click();
  assert.equal(await page.locator('#title').textContent(), messages['resets.title']);
  assert.equal(await page.locator('#reset-refresh').textContent().then((value) => value.trim()), messages['resets.refresh']);
  await page.locator('#reset-last-relative').filter({ hasText: age }).waitFor();
  assert.equal(await page.locator('#reset-average').textContent(), average);
  assert.equal(await page.locator('#reset-longest').textContent(), longest);
  const announcement = page.locator('.reset-record').first();
  assert.equal(await announcement.locator('.reset-message').textContent(), translation);
  assert.equal(await announcement.locator('.reset-message').getAttribute('lang'), source);
  assert.equal(await announcement.locator('.reset-original').isVisible(), source !== 'en');
  assert.equal(await announcement.locator('.reset-original-text').getAttribute('lang'), 'en');
  assert.equal(await announcement.locator('.reset-original-text').textContent(), resetSamples.en[7]);
  assert.equal(await page.locator('#reset-weekdays span').count(), 7);
  assert.equal(await page.locator('#content-scroll').evaluate((scroll) => scroll.scrollWidth > scroll.clientWidth + 1), false);
}

// 六种语言的入口、棋盘和返回按钮都使用当前译文，切换语言后保留同一棋局。
let previousBoard;
async function checkMatch3(page, locale) {
  const { messages } = languageFor(locale).catalog;
  const card = page.locator(`[data-plugin="${MATCH3_ID}"]`);
  await page.locator('[data-tab="plugins"]').click();
  assert.equal(await card.locator('.plug-title h2').textContent(), messages['match3.title']);
  const install = card.locator('.plug-install');
  if (!previousBoard) {
    assert.equal(await install.textContent(), messages['plugins.install']);
    await install.click();
  }
  const play = card.locator('.plug-play');
  assert.equal(await play.textContent(), messages[previousBoard ? 'match3.continue' : 'match3.start']);
  // 正式包在独立的 WebContentsView 内运行已验签页面，源码模式仍在管理页中显示棋盘。
  const opened = binary ? page.context().waitForEvent('page') : null;
  await play.click();
  if (opened) {
    page = await opened;
    await page.waitForURL(/^dg-module:\/\//);
  }
  await page.locator('#match3-board[aria-busy="false"]').waitFor();
  assert.equal(await page.locator('#title').textContent(), messages['match3.title']);
  assert.equal(await page.locator('#match3-status').textContent(), '');
  assert.equal(await page.locator('#match3-status').getAttribute('data-state'), 'saved');
  assert.equal(await page.locator('#match3-level').textContent(), messages['match3.level'].replace('{0}', '1'));
  assert.equal(await page.locator('#match3-completed').count(), 0);
  assert.equal(await page.locator('.match3-total span').textContent(), messages['match3.score']);
  assert.equal(await page.locator('.match3-boss-toggle span').textContent(), messages['match3.bossMode']);
  assert.equal(await page.locator('label[for="match3-progress"]').textContent(), messages['match3.progress']);
  assert.equal(await page.locator('#match3-restart span').textContent(), messages['match3.restart']);
  const pieces = await page.locator('#match3-board button').evaluateAll(tiles => tiles.map(tile => tile.dataset.piece));
  assert.equal(pieces.length, 64);
  // 棋盘复用已有按钮，换语言后同一颗普通棋子也要切换为对应语言的无障碍名称。
  const ordinary = pieces.findIndex(piece => Number(piece) < PIECES.length);
  assert.ok(ordinary >= 0);
  assert.equal(await page.locator('#match3-board button').nth(ordinary).getAttribute('aria-label'),
    messages['match3.' + PIECES[Number(pieces[ordinary])]]);
  if (previousBoard) assert.deepEqual(pieces, previousBoard);
  previousBoard = pieces;
  const back = page.locator('#match3-back');
  assert.equal(await back.textContent(), messages['plugins.back']);
  await back.click();
  await card.waitFor();
}

// 使用旧版无语言字段的设置启动，桌宠与管理窗口从同一组真实入口读取偏好。
async function launch() {
  application = await electron.launch({
    cwd: root,
    env,
    ...(binary ? { executablePath: binary, args: ['--enable-logging=stderr'] }
      : { args: ['--enable-logging=stderr', root] }),
  });
  const capture = (page) => page.on('pageerror', (error) => errors.push(error.message));
  application.windows().forEach(capture);
  application.on('window', capture);
  // 已在启动握手期间完成加载的窗口也需要验收。
  const dashboard = view => view.url().endsWith('/dashboard.html');
  const page = application.windows().find(dashboard)
    ?? await application.waitForEvent('window', { predicate: dashboard, timeout: 20000 });
  await page.locator('#app-version').filter({ hasText: 'v' + version }).waitFor();
  return page;
}

// 通过真实下拉和保存按钮切换语言，验证偏好已写入且托盘已收到新菜单。
async function chooseLanguage(page, value, expected = value) {
  const before = await page.locator('html').getAttribute('lang');
  const { catalog } = languageFor(expected);
  await application.evaluate(() => {
    const { companion } = globalThis.__dragonGirlApp;
    const { tray } = companion;
    if (companion.testTrayMenuLabels) return;
    companion.testTrayMenuLabels = [];
    const setContextMenu = tray.setContextMenu.bind(tray);
    // 记录提交给原生托盘的菜单，仍调用系统接口完成更新。
    tray.setContextMenu = (menu) => {
      companion.testTrayMenuLabels = menu.items.map((item) => item.label);
      setContextMenu(menu);
    };
  });
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="appearance"]').click();
  await page.locator('[data-select="interface-language"]').click();
  await page.getByRole('option').and(page.locator(`[data-value="${value}"]`)).click();
  await page.locator('#save-settings').click();
  await page.waitForFunction((expected) => document.documentElement.lang === expected, expected);
  await page.waitForFunction(() => !document.getElementById('save-settings').disabled);
  assert.equal(JSON.parse(await fs.readFile(preferences, 'utf8')).locale, value);
  const menu = await application.evaluate((_, changed) => {
    const { companion } = globalThis.__dragonGirlApp;
    return changed ? companion.testTrayMenuLabels : companion.buildMenu().items.map((item) => item.label);
  }, before !== expected);
  const menuLabel = catalog.messages['companion.switch-companion'];
  await checkThemeCopy(page, catalog.messages);
  await checkCompanionCopy(page, catalog.messages);
  assert.ok(menu.includes(menuLabel), `保存后托盘菜单应包含「${menuLabel}」，实际项目：${menu.join('、')}`);
}

// 使用同一个已打开的窗口验证换语言后的开关说明、画风选项、选中提示和无障碍名称。
async function checkCompanionCopy(page, messages) {
  for (const [id, label, hint] of [
    ['snap-enabled', 'ui.snap-to-edges', 'ui.snap-to-a-nearby-screen-edge-after'],
    ['speech-enabled', 'ui.show-bubble-on-click', 'ui.show-bubble-on-click-description'],
    ['bubble-scale', 'ui.bubble-size', 'ui.bubble-size-description'],
  ]) {
    assert.equal(await page.locator('label[for="' + id + '"]').textContent(), messages[label]);
    assert.equal(await page.locator('#' + id).getAttribute('aria-describedby'), id + '-hint');
    assert.equal(await page.locator('#' + id + '-hint').textContent(), messages[hint]);
  }
  await page.locator('[data-tab="dragon-config"]').click();
  const trigger = page.locator('.dragon-slot[data-slot="white-art"]');
  assert.equal(await trigger.textContent(), messages['white-art.label']);
  assert.equal(await trigger.getAttribute('title'), messages['white-art.original']);
  await trigger.click();
  const choices = page.locator('#dragon-gear-options');
  assert.equal(await choices.getAttribute('aria-label'),
    messages['companion-config.choose-part'].replace('{part}', messages['white-art.label']));
  assert.deepEqual(await choices.locator('button').allTextContents(), ART_STYLES.map(id => messages['white-art.' + id]));
  // 键盘移动焦点不能提前应用画风，旧角色请求也应返回当前语言的提示。
  await choices.locator('button').first().press('ArrowRight');
  assert.equal(await choices.locator('button:focus').textContent(), messages['white-art.' + ART_STYLES[1]]);
  assert.equal(await choices.locator('[aria-pressed="true"]').textContent(), messages['white-art.original']);
  // 真实桌面切语言后检查分类、选项和辅助说明。浏览套装不能替用户换装。
  const cosplay = page.locator('.dragon-slot[data-slot="cosplay"]');
  assert.equal(await cosplay.textContent(), messages['companion-config.cosplay']);
  await cosplay.click();
  assert.equal(await choices.getAttribute('aria-label'),
    messages['companion-config.choose-part'].replace('{part}', messages['companion-config.cosplay']));
  assert.deepEqual(await choices.locator('button').allTextContents(),
    [messages['dragon-gear.restore'], messages['dragon-gear.femme-soule']]);
  assert.equal(await choices.locator('[aria-pressed="true"]').textContent(), messages['dragon-gear.restore']);
  await assert.rejects(page.evaluate(() => window.dragonGirl.command('dragon-equipment',
    { characterId: 'maro', slotId: 'white-art', itemId: 'wool' })), error => error.message.includes(messages['dashboard.art-style-unavailable']));
}

// 从真实表单读取主题标签、帮助、每个选项和窗口标题，验证换语言时同步刷新。
async function checkThemeCopy(page, messages) {
  const trigger = page.locator('[data-select="interface-theme"]');
  assert.equal(await page.locator('label[for="interface-theme"]').textContent(), messages['theme.title']);
  assert.equal(await trigger.getAttribute('aria-describedby'), 'interface-theme-description');
  assert.equal(await page.locator('#interface-theme-description').textContent(), messages['theme.description']);
  const options = await page.locator('#interface-theme option').allTextContents();
  assert.deepEqual(options, [messages['theme.system'], ...DASHBOARD_THEMES.map(({ label }) => messages[label])]);
  assert.equal(await page.locator('.dashboard-titlebar span').textContent(), messages['ui.gpt-dragongirl-usage-manager']);
}

// 检查各语言的离线时间轴、新版本、正式链接和窄窗口。
async function checkChangelog(page, language) {
  const { catalog } = languageFor(language);
  await page.locator('[data-tab="changelog"]').click();
  assert.equal(await page.locator('#title').textContent(), catalog.messages['changelog.title']);
  assert.equal(await page.locator('.release-entry').count(), RELEASE_DATES.length + 1);
  // 当前本机版本同时展示独立标题和逐条更新内容。
  const current = page.locator('.release-current');
  const [currentTitle, ...currentChanges] = catalog.releases[version] || [];
  assert.ok(currentChanges.length, `${language} 缺少 v${version} 更新日志`);
  assert.equal(await current.locator('.release-version').textContent(), 'v' + version);
  assert.equal(await current.locator('h2').textContent(), currentTitle);
  assert.deepEqual(await current.locator('.release-notes li').allTextContents(), currentChanges);
  assert.equal(await current.locator('time').count(), 0);
  const previous = page.locator('.release-entry').nth(1);
  assert.equal(await previous.locator('.release-version').textContent(), previousTag);
  assert.equal(await previous.locator('time').getAttribute('datetime'), previousDate);
  assert.equal(await previous.locator('h2').textContent(), catalog.releases[previousVersion][0]);
  const link = previous.locator('.release-link');
  assert.equal(await link.getAttribute('data-release-tag'), previousTag);
  assert.equal(await link.getAttribute('aria-label'), catalog.messages['changelog.details'] + ' ' + previousTag);
  assert.equal((await link.textContent()).trim(), '');
  assert.ok(await link.locator('svg').isVisible());
  assert.equal(await page.locator('.release-current .release-art').evaluate((art) => getComputedStyle(art, '::before').content), 'none');
  assert.equal(await page.locator('.release-current .release-link').isVisible(), false);
  for (const [width, height] of [[1160, 820], [880, 660]]) {
    // 系统边框占用的宽度因平台而异，等待网页实际获得的内容宽度。
    const contentWidth = await application.evaluate((_, size) => {
      const window = globalThis.__dragonGirlApp.dashboard.window;
      window.setSize(...size);
      return window.getContentSize()[0];
    }, [width, height]);
    await page.waitForFunction((expected) => window.innerWidth === expected, contentWidth);
    assert.equal(await page.locator('#content-scroll').evaluate((scroll) => scroll.scrollWidth > scroll.clientWidth + 1), false);
    // 每一段底线都与下一段同色并重叠，避免不同窗口下出现接缝。
    const continuous = await page.locator('.release-entry').evaluateAll((entries) => entries.slice(1).every((entry, index) => {
      const previous = entries[index];
      const previousRail = getComputedStyle(previous, '::before');
      const rail = getComputedStyle(entry, '::before');
      const previousEnd = previous.getBoundingClientRect().bottom - parseFloat(previousRail.bottom);
      const nextStart = entry.getBoundingClientRect().top + parseFloat(rail.top);
      return previousEnd > nextStart && previousRail.left === rail.left && previousRail.backgroundColor === rail.backgroundColor;
    }));
    assert.ok(continuous, `宽度 ${width} 时相邻时间轴底线应保持连续`);
    const card = await previous.locator('.release-card').boundingBox();
    const icon = await link.boundingBox();
    assert.ok(icon.y - card.y < 20 && card.x + card.width - icon.x - icon.width < 20, '发布图标应位于卡片右上角');
    if (preview && width === 1160) {
      await page.locator('#toast').waitFor({ state: 'hidden' });
      await page.screenshot({ path: path.join(preview, 'changelog-' + language + '.png') });
    }
  }
}

// 拦截系统跳转命令，确认从图标按 Enter 会打开该卡片对应的正式版本。
async function checkReleaseIcon(page) {
  await application.evaluate(() => {
    const { dashboard } = globalThis.__dragonGirlApp;
    const dispatch = dashboard.command.bind(dashboard);
    // 记录界面提交的版本，不在本机浏览器里打开测试窗口。
    dashboard.command = (command, value) => {
      if (command === 'open-release-history') {
        dashboard.testOpenedRelease = value;
        return true;
      }
      return dispatch(command, value);
    };
  });
  await page.getByRole('button', { name: '查看发布说明 ' + previousTag, exact: true }).press('Enter');
  assert.equal(await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.testOpenedRelease), previousTag);
}

// 在两种系统动态效果设置下检查首次看到的卡片、日期和节点都直接呈现。
async function checkStaticTimeline(page) {
  const expected = { cardOpacity: '1', dateOpacity: '1', animations: 0 };
  for (const reducedMotion of ['no-preference', 'reduce']) {
    await page.emulateMedia({ reducedMotion });
    await page.locator('[data-tab="overview"]').click();
    await page.locator('[data-tab="changelog"]').click();
    const states = await page.locator('.release-timeline').evaluate((list) => {
      // 读取实际计算样式，滚动后立即检查新进入视口的条目。
      const readEntry = (entry) => ({
        cardOpacity: getComputedStyle(entry.querySelector('.release-card')).opacity,
        dateOpacity: getComputedStyle(entry.querySelector('.release-date')).opacity,
        animations: entry.getAnimations({ subtree: true }).length,
      });
      const opening = readEntry(list.firstElementChild);
      const older = list.children[9];
      older.scrollIntoView({ block: 'center', behavior: 'instant' });
      return [opening, readEntry(older)];
    });
    assert.deepEqual(states, [expected, expected]);
  }
  await page.emulateMedia({ reducedMotion: null });
}

try {
  if (preview) await fs.mkdir(preview, { recursive: true });
  // 角色为可选插件，成品需要在隔离目录预装后再检查六语菜单。
  if (binary) await installRoleFixtures(env);
  await fs.writeFile(preferences, JSON.stringify({ mode: 'desktop', notifications: false, motion: false }));
  const page = await launch();
  await mockResetSource();
  // 没有语言字段的旧设置也要跟随系统，管理窗口和托盘应使用同一套词条。
  const preferred = await application.evaluate(({ app }) => app.getPreferredSystemLanguages()[0] || app.getLocale());
  const detected = systemLocaleFor(preferred, process.platform === 'linux' ? env : undefined);
  const { messages } = languageFor(detected).catalog;
  assert.equal(await page.locator('html').getAttribute('lang'), detected);
  const initialMenu = await application.evaluate(() => globalThis.__dragonGirlApp.companion.buildMenu().items.map((item) => item.label));
  assert.ok(initialMenu.includes(messages['companion.switch-companion']));
  await page.locator('[data-tab="settings"]').click();
  await page.locator('[data-settings-tab="appearance"]').click();
  assert.equal(await page.locator('#interface-language').inputValue(), SYSTEM_LOCALE);
  assert.equal(await page.locator('#interface-language-value').textContent(), messages['language.system']);
  await chooseLanguage(page, 'zh-CN');
  assert.deepEqual(await page.locator('.main-nav button').allTextContents().then((names) => names.map((name) => name.trim())),
    ['账户总览', '用量账本', '账号测智', '陪伴配置', '重置检测', '龙娘插件', '更新日志', '系统设置']);
  await checkChangelog(page, 'zh-CN');
  await checkReleaseIcon(page);
  await checkStaticTimeline(page);
  await checkResets(page, 'zh-CN');
  await checkMatch3(page, 'zh-CN');
  // 用同一套真实表单依次保存六种语言中的每个可选项。
  const otherLocales = languageOptions().map(({ locale }) => locale).filter((locale) => !['zh-CN', 'en-US'].includes(locale));
  for (const value of [...otherLocales, 'en-US']) {
    await chooseLanguage(page, value);
    const { messages } = languageFor(value).catalog;
    assert.equal(await page.locator('#toast').textContent(), messages['dashboard.settings-saved']);
    assert.equal(await page.locator('#bubble-template').inputValue(), messages['bubble.default-template']);
    await checkChangelog(page, value);
    await checkResets(page, value);
    await checkMatch3(page, value);
  }
  // 确认动态页面、桌面菜单和语录均读取同一语言选择。
  for (const [view, heading] of [['overview', 'Account Overview'], ['usage', 'Usage Ledger'],
    ['account-tests', 'Account Tests'], ['dragon-config', 'Companion Setup']]) {
    await page.locator('[data-tab="' + view + '"]').click();
    assert.equal(await page.locator('#title').textContent(), heading);
  }
  assert.ok(await page.getByRole('button', { name: 'Kanna', exact: true }).isVisible());
  const menu = await application.evaluate(() => globalThis.__dragonGirlApp.companion.buildMenu().items.map((item) => item.label));
  assert.ok(menu.includes('Switch companion'));
  // 未收录的新版本可能没有正文，此时显示可读的发布页提示。
  await application.evaluate(() => globalThis.__dragonGirlApp.dashboard.updates.update({
    status: 'available', release: { version: '9.9.9', notes: '', published: '2026-12-08T00:00:00Z' },
  }));
  await page.locator('#app-update-button').click();
  assert.equal(await page.locator('#update-notes').innerText(),
    languageFor('en-US').catalog.messages['app-updates.see-the-github-release-page-for-details']);
  await page.locator('#update-close').click();
  await application.evaluate(() => globalThis.__dragonGirlApp.companion.speak());
  const bubble = application.windows().find((view) => view.url().endsWith('/bubble.html'));
  await bubble.waitForFunction(() => document.documentElement.lang === 'en-US');
  assert.match(await bubble.locator('#message').textContent(), /You make the wishes/);
  await application.close();
  const reopened = await launch();
  assert.equal(await reopened.locator('html').getAttribute('lang'), 'en-US');
  await chooseLanguage(reopened, 'zh-CN');
  await chooseLanguage(reopened, SYSTEM_LOCALE, detected);
  assert.equal(JSON.parse(await fs.readFile(preferences, 'utf8')).motion, false);
  assert.deepEqual(errors, []);
  console.log('跟随系统、语言持久化、时间轴及六种语言的换装入口、发布历史和重置检测均通过。');
} finally {
  await application?.close().catch(() => {});
  await fs.rm(directory, { recursive: true, force: true });
}
