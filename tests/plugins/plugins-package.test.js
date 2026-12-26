import test from 'node:test';
import assert from 'node:assert/strict';
import { OFFICIAL_PLUGINS, WATER_ID, archiveFiles, parsePlugin, readPluginFolder } from '../../src/core/plugin-package.js';
import { pluginZip, communityFiles } from '../fixtures/plugin-zip.js';
import { MATCH3_ID, pluginMessage, pluginSettings, pluginText } from '../../src/shared/plugins.js';

const water = await readPluginFolder('plugins/water/package', WATER_ID);
const files = communityFiles(water);

// 确认内容与外层目录名无关，官方来源由主程序决定。
test('官方目录和社区 ZIP 使用同一格式、素材和默认选项', async () => {
  for (const prefix of ['', '饮水示例/']) {
    const result = parsePlugin(await archiveFiles(pluginZip(files, prefix)));
    assert.deepEqual(result.spec, water.spec);
    assert.deepEqual(result.defaults, water.defaults);
    assert.deepEqual(result.files, files);
  }
  assert.throws(() => parsePlugin(water.files));
});

// 每个官方目录必须与白名单中的标识匹配，社区 ZIP 无法声明宿主入口。
test('官方包按标识逐项验证，社区不能冒用官方标识或宿主字段', async () => {
  assert.deepEqual(OFFICIAL_PLUGINS, { [WATER_ID]: 'water', [MATCH3_ID]: 'match3' });
  const folder = 'plugins/match3/package';
  const game = await readPluginFolder(folder, MATCH3_ID);
  assert.equal(game.official, true);
  assert.deepEqual(game.spec.rules, []);
  assert.deepEqual(game.assets, ['assets/dragon.webp']);
  await assert.rejects(readPluginFolder(folder, WATER_ID));
  assert.throws(() => parsePlugin(water.files, MATCH3_ID));
  for (const pkg of [water, game]) {
    const archive = await archiveFiles(pluginZip(pkg.files));
    assert.throws(() => parsePlugin(archive));
  }
  const community = new Map(game.files);
  const manifest = { ...game.manifest, id: 'official.other' };
  community.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => parsePlugin(community));
  assert.throws(() => parsePlugin(community, manifest.id));
  manifest.id = 'community.match3';
  manifest.host = MATCH3_ID;
  community.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  assert.throws(() => parsePlugin(community));
});

// 未声明文件、危险路径、重复文件、异常大小和越权动作须在安装前失败。
test('不接受危险归档、越权动作、坏图及无效引用', async () => {
  for (const extra of ['../x', '/etc/x', 'folder\\file', 'MANIFEST.JSON', 'test.js', 'assets/extra.png']) {
    await assert.rejects(async () => parsePlugin(await archiveFiles(pluginZip([...files, [extra, 'x']]))));
  }
  await assert.rejects(archiveFiles(pluginZip([...files, ['assets/icon.png', Buffer.alloc(6 * 1024 * 1024)]])));
  for (const change of ['missing', 'shell', 'field', 'unknown', 'image', 'bubble-image', 'show-image', 'frequency']) {
    const bad = new Map(files),
      spec = structuredClone(water.spec);
    if (change === 'missing') bad.delete('assets/drop.wav');
    if (change === 'shell') spec.commands.drink.actions.push({ type: 'exec' });
    if (change === 'field') spec.rules[0].minutes = '$image';
    if (change === 'unknown') spec.rules[0].url = 'file:///';
    if (change === 'frequency') spec.rules[0].minutes = 0;
    if (change === 'image') bad.set('assets/cup.png', Buffer.alloc(128));
    if (change === 'bubble-image') spec.rules[0].actions[0].image = water.manifest.icon;
    if (change === 'show-image') spec.rules[0].actions[0].showImage = true;
    bad.set('rules.json', Buffer.from(JSON.stringify(spec)));
    assert.throws(() => parsePlugin(bad), change);
  }
});

// 外部插件的七种设置类型和参数引用共用正式验证器，文本插值仅返回字面内容。
test('社区插件全部设置类型、引用、语言与纯文本能力符合接口约定', () => {
  const example = new Map(files);
  const manifest = JSON.parse(example.get('manifest.json'));
  Object.assign(manifest.settings, {
    nickname: { type: 'text', label: '称呼', default: '<img onerror=alert(1)>' },
    style: { type: 'select', label: '内容', options: ['安静', '活泼'], default: '安静' },
    flag: { type: 'boolean', label: '开关', default: true },
    delay: { type: 'range', label: '延迟', min: 1, max: 60, default: 5 },
  });
  const spec = JSON.parse(example.get('rules.json'));
  spec.rules.push({ id: 'fixed', on: 'clock', at: '$start', conditions: [{ type: 'daily', value: '$delay' }],
    actions: [{ type: 'bubble', text: { 'zh-CN': '{settings.nickname} · {settings.style} · {count}', 'en-US': 'Hello' } }] });
  example.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  example.set('rules.json', Buffer.from(JSON.stringify(spec)));
  const result = parsePlugin(example);
  const settings = pluginSettings(result.manifest, { ...result.defaults, delay: 100, style: '不存在', flag: false, days: [1, 1, 0] });
  assert.equal(settings.delay, 60);
  assert.equal(settings.style, '安静');
  assert.equal(settings.flag, false);
  assert.deepEqual(settings.days, [1, 0]);
  assert.equal(pluginMessage('{settings.nickname} · {settings.style} · {count}', { count: 2 }, Math.random, settings), '<img onerror=alert(1)> · 安静 · 2');
  assert.equal(pluginText({ 'en-US': 'Hello', 'zh-CN': '你好' }, 'ja-JP'), 'Hello');
  for (const [key, field] of Object.entries({ delay: { min: 6 }, style: { default: '不存在' }, flag: { default: 'true' },
    nickname: { default: '字'.repeat(121) }, start: { default: '25:00' }, days: { default: [7] } })) {
    const invalid = new Map(example);
    const broken = structuredClone(manifest);
    Object.assign(broken.settings[key], field);
    invalid.set('manifest.json', Buffer.from(JSON.stringify(broken)));
    assert.throws(() => parsePlugin(invalid), key);
  }
});

// 压缩包的重复文件、符号链接和 CRC 错误在读入内容前后均被拒绝。
test('外部 ZIP 拒绝大小写重复、符号链接条目及校验值损坏', async () => {
  await assert.rejects(archiveFiles(pluginZip([...files, ['Manifest.json', '{}']])));
  const symlink = pluginZip(files);
  const central = symlink.readUInt32LE(symlink.length - 6);
  symlink.writeUInt32LE(0xa000 << 16 >>> 0, central + 38);
  await assert.rejects(archiveFiles(symlink));
  const crc = pluginZip(files);
  const index = crc.readUInt32LE(crc.length - 6);
  crc.writeUInt32LE((crc.readUInt32LE(index + 16) + 1) >>> 0, index + 16);
  await assert.rejects(archiveFiles(crc));
});

// 已装旧包仍能恢复纯文字动作，配图开关消失，新的 ZIP 导入拒绝旧配图接口。
test('兼容已有配图插件的历史安装副本', () => {
  const old = new Map(files);
  const manifest = JSON.parse(old.get('manifest.json'));
  const spec = JSON.parse(old.get('rules.json'));
  manifest.settings.image = { type: 'boolean', label: '显示配图', default: true };
  Object.assign(spec.rules[0].actions[0], { image: manifest.icon, showImage: '$image' });
  old.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  old.set('rules.json', Buffer.from(JSON.stringify(spec)));
  assert.throws(() => parsePlugin(old));
  const installed = parsePlugin(old, undefined, true);
  assert.equal(installed.manifest.settings.image, undefined);
  assert.deepEqual(installed.spec, water.spec);
  assert.deepEqual(installed.defaults, water.defaults);
});
