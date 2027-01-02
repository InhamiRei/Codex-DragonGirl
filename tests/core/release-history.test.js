import test from 'node:test';
import assert from 'node:assert/strict';
import { ReleaseHistory } from '../../src/core/release-history.js';
import { languageFor, languageOptions, systemLocaleFor } from '../../src/core/locales.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { defaultCatalog, diagnosticText, SYSTEM_LOCALE, useLanguage, releaseTranslation, t } from '../../src/shared/i18n.js';
import { modelLabel, originLabel, instanceLabel, windowLabel } from '../../src/shared/presentation.js';
import { AlertTracker } from '../../src/core/quota.js';
import { rpcError } from '../../src/core/rpc.js';
import { RELEASE_DATES } from '../../src/shared/release-dates.js';
import { RELEASE_API, RELEASES_URL, releaseUrl } from '../../src/shared/releases.js';

// 六种语言都由目录发现，旧式下划线设置也会转换成标准标签。
test('语言目录自动列出已安装语言并覆盖离线发布历史', () => {
  const locales = new Set(languageOptions().map(({ locale }) => locale));
  const titles = [
    ['zh-CN', '更新日志'], ['en-US', 'Changelog'], ['zh-HK', '更新日誌'],
    ['zh-TW', '更新日誌'], ['ja-JP', '更新履歴'], ['ko-KR', '변경 내역'],
  ];
  for (const [required] of titles) assert.ok(locales.has(required));
  assert.equal(normalizeSettings().locale, SYSTEM_LOCALE);
  assert.equal(normalizeSettings({ locale: 'en_US' }).locale, 'en-US');
  assert.equal(normalizeSettings({ locale: 'zh_HK' }).locale, 'zh-HK');
  assert.equal(normalizeSettings({ locale: 'zh_TW' }).locale, 'zh-TW');
  assert.equal(normalizeSettings({ locale: 'ja_JP' }).locale, 'ja-JP');
  assert.equal(normalizeSettings({ locale: 'ko_KR' }).locale, 'ko-KR');
  assert.equal(normalizeSettings({ locale: 'unknown' }).locale, SYSTEM_LOCALE);
  try {
    for (const [locale, label] of titles) {
      useLanguage(languageFor(locale));
      assert.equal(t('changelog.title'), label);
      // 区分角色动作与自动续接入口。早期更新说明中的路径也要能在同一语言的设置中找到。
      const tabs = ['ui.appearance', 'actions.tab', 'ui.sound', 'ui.bubble', 'resume.tab', 'ui.statistics', 'ui.instance', 'ui.data'];
      const tabNames = tabs.map(key => t(key).trim());
      assert.equal(new Set(tabNames).size, tabs.length, locale + ' 设置标签重复 ' + tabNames.join(' / '));
      assert.ok(releaseTranslation('1.11.0').some(line => line.includes(t('resume.tab'))), locale);
      // 离线更新说明必须用该语言的真实入口名，便于用户按说明穿上、预览和恢复装扮。
      const cosplay = languageFor(locale).catalog.releases['1.11.3'];
      assert.deepEqual(releaseTranslation('1.11.3'), cosplay);
      const details = cosplay.slice(1).join(' ');
      for (const key of ['ui.companion-setup', 'companion-config.cosplay', 'dragon-gear.femme-soule',
        'actions.tab', 'femme.dances', 'dragon-gear.restore']) {
        assert.ok(details.includes(t(key)), locale + ' 缺少真实入口 ' + key);
      }
      // 六语分别包含卡片、同频轮播和独立发布的小屋，保留上一版的动作设置与角色记录。
      const cycleNotes = languageFor(locale).catalog.releases['1.11.2'];
      assert.equal(cycleNotes.length, 4, locale);
      assert.ok(cycleNotes[3].includes('1.5.6'), locale);
      assert.deepEqual(releaseTranslation('1.11.2'), cycleNotes);
      const notes = languageFor(locale).catalog.releases['1.11.1'];
      assert.equal(notes.length, 5, locale);
      assert.ok(notes[1].includes(t('actions.tab')), locale);
      assert.match(notes[3], /14/, locale);
      assert.deepEqual(releaseTranslation('1.11.1'), notes);
      assert.ok(releaseTranslation('1.11.0').length >= 5, locale);
      const current = releaseTranslation('1.10.5');
      assert.equal(current.length, 4);
      assert.match(current[1], /100%.*125%.*150%/);
      assert.match(current.at(-1), /Codex/);
      assert.match(releaseTranslation('1.10.4').at(-1), /Tokens/);
      assert.equal(releaseTranslation('1.10.3').length, 2);
      assert.equal(releaseTranslation('1.10.2').length, 4);
      for (const [version] of RELEASE_DATES) assert.ok(releaseTranslation(version).length > 1, version);
    }
    // 离线历史收录上一版的实际发布时间，当前版本由应用提供，不能提前编造日期。
    assert.deepEqual(RELEASE_DATES.slice(0, 6), [
      ['1.11.2', '2026-12-31T09:03:14Z'],
      ['1.11.1', '2026-12-31T08:47:46Z'],
      ['1.11.0', '2026-12-31T03:14:43Z'],
      ['1.10.7', '2026-12-28T08:27:17Z'],
      ['1.10.6', '2026-12-27T06:42:35Z'],
      ['1.10.5', '2026-12-25T08:12:33Z'],
    ]);
    assert.equal(RELEASE_DATES.some(([version]) => version === '1.10.8'), false);
    assert.equal(RELEASE_DATES.some(([version]) => version === '1.11.3'), false);
  } finally {
    useLanguage(languageFor('zh-CN'));
  }
});

// 首选系统语言决定自动用哪套词条，已保存的手动语言优先。
test('跟随系统匹配中日韩语言，其他语言回落英文，手动语言始终优先', () => {
  for (const [language, expected] of [
    ['zh-Hans', 'zh-CN'], ['zh-SG', 'zh-CN'], ['zh-Hant', 'zh-TW'], ['zh-TW', 'zh-TW'],
    ['zh-Hant-HK', 'zh-HK'], ['zh-MO', 'zh-HK'], ['yue-Hant-HK', 'zh-HK'],
    ['en-GB', 'en-US'], ['ja', 'ja-JP'], ['ja-JP', 'ja-JP'], ['ko', 'ko-KR'], ['ko-KR', 'ko-KR'],
    ['ja_US', 'ja-JP'], ['ko-US', 'ko-KR'], ['fr-CN', 'en-US'],
    ['POSIX', 'en-US'], ['', 'en-US'],
  ]) {
    const systemLocale = systemLocaleFor(language);
    const active = languageFor(normalizeSettings().locale, systemLocale);
    assert.equal(active.locale, expected, language);
    assert.equal(active.catalog, languageFor(expected).catalog);
    assert.equal(languageFor(normalizeSettings({ locale: 'ja-JP' }).locale, systemLocale).locale, 'ja-JP');
    assert.equal(languageFor('en-US', systemLocale).locale, 'en-US');
  }
});

// AppImage 目录使用 C 环境，消息语言优先级也必须与 Linux 环境一致。
test('Linux 语言读取 LC_ALL、LC_MESSAGES、LANG 并接受 POSIX 标签', () => {
  assert.equal(systemLocaleFor('zh-CN', { LC_ALL: 'C', LANG: 'zh_CN.UTF-8' }), 'en-US');
  assert.equal(systemLocaleFor('zh-CN', { LC_ALL: 'C.UTF-8' }), 'en-US');
  assert.equal(systemLocaleFor('en-US', { LC_ALL: '', LC_MESSAGES: 'zh_HK.UTF-8', LANG: 'fr_FR.UTF-8' }), 'zh-HK');
  assert.equal(systemLocaleFor('en-US', { LANG: 'zh_TW.UTF-8@traditional' }), 'zh-TW');
  assert.equal(systemLocaleFor('en-US', { LC_MESSAGES: 'ja_JP.UTF-8', LANG: 'ko_KR.UTF-8' }), 'ja-JP');
  assert.equal(systemLocaleFor('en-US', { LANG: 'ko_KR.UTF-8' }), 'ko-KR');
});

// 同一份旧缓存切换语言后立即按当前语言显示，账号别名保持用户输入。
test('账户来源、限流诊断和额度提醒随界面语言变化', () => {
  const error = rpcError({ code: 429 });
  try {
    for (const { locale } of languageOptions()) {
      const language = languageFor(locale);
      const { messages } = language.catalog;
      useLanguage(language);
      assert.equal(diagnosticText(error), messages['diagnostic.rate-limit']);
      assert.equal(originLabel('默认目录'), messages['origin.default']);
      assert.equal(modelLabel('未知模型'), messages['dashboard.unknown-model']);
      const custom = { home: '/test', name: '默认 Codex' };
      assert.equal(instanceLabel(custom, { aliases: { '/test': custom.name } }), custom.name);
      const quota = { capturedAt: 100, buckets: [{ id: 'test', windows: [
        { id: 'primary', label: '旧缓存', minutes: 300, remaining: 12, resetsAt: 200 },
      ] }] };
      assert.equal(new AlertTracker().evaluate('home', quota, 15, 100)[0].text,
        t('quota.remaining-alert', { window: windowLabel(300), percent: 12 }));
    }
  } finally {
    useLanguage(languageFor('zh-CN'));
  }
});

// 自定义语言不完整时，单个无效的版本说明不会导致整页时间轴加载失败。
test('版本说明缺失或结构无效时回落到原文', () => {
  try {
    for (const notes of [undefined, [], 'invalid', [null]]) {
      useLanguage({ locale: 'en-US', catalog: { messages: {}, releases: { '1.9.0': notes } } });
      assert.deepEqual(releaseTranslation('1.9.0'), defaultCatalog.releases['1.9.0']);
    }
  } finally {
    useLanguage(languageFor('zh-CN'));
  }
});

// 随包的译文必须覆盖同一组词条、版本和语录，并能代入原有变量。
test('新语言目录完整保留词条、占位符与台词结构', () => {
  const base = languageFor('en-US').catalog;
  for (const { locale: tag } of languageOptions()) {
    const { catalog } = languageFor(tag);
    assert.deepEqual(Object.keys(catalog.messages).sort(), Object.keys(base.messages).sort(), tag);
    for (const [key, source] of Object.entries(base.messages)) {
      // 日期、百分比等格式参数的位置可调整，名称与数量必须一致。
      const fields = (text) => (text.match(/\{[^{}\s]+\}/g) || []).map((field) =>
        ({ '{套餐}': '{plan}', '{额度}': '{quota}', '{今日用量}': '{tokens}' })[field] || field).sort();
      assert.ok(catalog.messages[key].trim(), `${tag} ${key}`);
      assert.deepEqual(fields(catalog.messages[key]), fields(source), `${tag} ${key}`);
    }
    assert.deepEqual(Object.keys(catalog.releases).sort(), Object.keys(base.releases).sort(), tag);
    for (const [version, notes] of Object.entries(base.releases))
      assert.equal(catalog.releases[version].length, notes.length, `${tag} ${version}`);
    for (const [character, groups] of Object.entries(base.dialogues))
      for (const [kind, lines] of Object.entries(groups))
        assert.equal(catalog.dialogues[character][kind].length, lines.length, `${tag} ${character} ${kind}`);
  }
});

// 只读取正式版本，重复打开时共用请求，发布页地址始终由固定仓库生成。
test('发布历史共用请求并忽略草稿、预发布和非法标签', async () => {
  let requests = 0;
  const official = { tag_name: 'v1.9.0', published_at: '2026-12-07T08:00:00Z', name: '1.9.0', body: '- Change' };
  const history = new ReleaseHistory(async (url, options) => {
    requests++;
    assert.equal(url, RELEASE_API + '?per_page=12');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    return Response.json([official, { ...official, tag_name: 'v1.9.1', draft: true },
      { ...official, tag_name: 'v1.9.2', prerelease: true }, { ...official, tag_name: 'https://example.org' }]);
  });
  try {
    const first = history.read();
    assert.equal(history.read(), first);
    assert.deepEqual(await first, [{ tag: 'v1.9.0', version: '1.9.0',
      published: official.published_at, title: official.name, notes: official.body }]);
    assert.equal((await history.read()).length, 1);
    assert.equal(requests, 1);
    assert.equal(releaseUrl('v1.9.0'), RELEASES_URL + '/tag/v1.9.0');
    assert.equal(releaseUrl('https://example.org'), RELEASES_URL);
  } finally {
    await history.stop();
  }
});
