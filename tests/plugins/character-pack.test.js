import assert from 'node:assert/strict';
import { test } from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { archiveFiles, parsePlugin, readPluginFolder } from '../../src/core/plugin-package.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { packOutfit } from '../../src/shared/character-packs.js';
import { CHARACTERS } from '../../src/shared/characters.js';
import { useLanguage } from '../../src/shared/i18n.js';
import { CompanionConfigView } from '../../src/renderer/companion-config.js';
import { PluginManager } from '../../src/main/plugins.js';
import { pluginZip } from '../fixtures/plugin-zip.js';
import { pagedCharacter } from '../fixtures/character-pagination.js';

const sample = await readPluginFolder('examples/plugins/character');
const idle = 'assets/idle.webp';

// 保留真实的角色选择、部件筛选和展开逻辑，只替换需要浏览器的绘制步骤。
function configView(characters) {
  return Object.assign(Object.create(CompanionConfigView.prototype), {
    characters, slots: new Map(),
    characterButtons: new Map(characters.map(({ id }) => [id, { querySelector: () => ({}), getAttribute() {}, setAttribute() {} }])),
    root: { dataset: {}, ownerDocument: {} },
    portrait: { parentElement: { style: {} }, dataset: {}, setAttribute() {} },
    options: { contains: () => false },
    // 用可比较的对象身份验证分类卡是否被重建。
    renderSlots(gear) {
      this.slots = new Map(gear.map(slot => [slot.id, { slot, name: {}, tile: { setAttribute() {} } }]));
    },
    // 记录最后一次重建的选项。
    renderOptions(slot) { this.rendered = slot; },
    // 单独记录翻译，区分文字刷新与选项重建。
    translateOptions(slot) { this.translatedLabel = slot.label; },
    // 无界面用例不绘制真实立绘。
    updateGear() {},
  });
}

// 无界面焦点替身模拟按钮随列表移除，只接受组件主动恢复的焦点。
test('换语言保留头像焦点，停用角色或隐藏画风后退回当前头像，外部焦点不变', async () => {
  const { manifest, size } = await readPluginFolder('examples/plugins/character-full');
  const role = { ...manifest.character, ...size, id: manifest.id, pack: true, name: '示例' };
  const dragon = CHARACTERS[0];
  const view = configView([dragon, role]);
  const doc = view.root.ownerDocument;
  // 只实现头像列表依赖的 DOM 方法，不加载图片、启动窗口或操作系统输入。
  doc.createElement = () => ({
    append() {}, addEventListener() {}, setAttribute() {}, getAttribute() {},
    // 记录控件焦点，验证恢复时不会滚动页面。
    focus(options) {
      assert.equal(options.preventScroll, true);
      doc.activeElement = this;
    },
  });
  view.chooser = {
    append() {},
    // 头像替换只使列表内部的旧按钮失效。
    replaceChildren() { if (doc.activeElement?.focus) doc.activeElement = null; },
  };
  view.open({ characterId: dragon.id });
  view.setCharacters([dragon, role]);
  doc.activeElement = view.characterButtons.get(role.id);
  view.setCharacters([dragon, { ...role, name: 'Example' }]);
  assert.equal(doc.activeElement, view.characterButtons.get(role.id));
  view.setCharacters([dragon]);
  assert.equal(doc.activeElement, view.characterButtons.get(dragon.id));
  view.setCharacters([dragon, role]);
  view.update({ characterId: role.id });
  view.showSlot('style');
  doc.activeElement = view.slots.get('style').tile;
  view.setCharacters([dragon]);
  assert.equal(view.activeSlot, undefined);
  assert.equal(doc.activeElement, view.characterButtons.get(dragon.id));
  // 自定义原画只隐藏画风卡，其它部件仍保留。
  doc.activeElement = view.slots.get('white-art').tile;
  view.settings = { characterId: dragon.id, characterAsset: 'custom.png' };
  view.updateDragonGear = view.updateGearLinks = () => {};
  CompanionConfigView.prototype.updateGear.call(view);
  assert.equal(doc.activeElement, view.characterButtons.get(dragon.id));
  const outside = doc.activeElement = {};
  view.setCharacters([dragon, role]);
  assert.equal(doc.activeElement, outside);
});

// 核对角色包的条件部件及已经展开的选项。
test('完整示例换装时复用可见选项，保持展开并读取最新部件', async () => {
  const { manifest, size } = await readPluginFolder('examples/plugins/character-full');
  const role = { ...manifest.character, ...size, id: manifest.id, pack: true };
  const view = configView([role]);
  const gear = {};
  const settings = { characterId: role.id, packGear: { [role.id]: gear } };
  view.open(settings);
  for (const [id, choice] of Object.entries({ preset: 'badge', style: 'lavender', hair: 'stars',
    clothes: 'scarf', eyes: 'shine' })) {
    view.showSlot(id);
    const card = view.slots.get(id);
    const rendered = view.rendered;
    gear[id] = choice;
    view.update(settings);
    assert.equal(view.slots.get(id), card);
    assert.equal(view.rendered, rendered);
    assert.equal(view.activeSlot, view.packSelection.slots.find(slot => slot.id === id));
    assert.equal(view.packSelection.selected[id], choice);
  }

  view.showSlot('hair');
  gear.style = 'default';
  view.update(settings);
  assert.equal(view.rendered, view.activeSlot);
  assert.equal(view.packSelection.selected.hair, 'default');
  assert.ok(!view.activeSlot.choices.some(choice => choice.id === 'stars'));
  view.showSlot(null);
  view.update(settings);
  assert.equal(view.activeSlot, undefined);
});

test('刷新同一角色时只保留仍可用的分类，切换或重开时收起', async () => {
  const { manifest, size } = await readPluginFolder('examples/plugins/character-full');
  const role = { ...manifest.character, ...size, id: manifest.id, pack: true };
  const view = configView([role]);
  const settings = { characterId: role.id };
  view.open(settings);
  view.showSlot('style');
  const updated = structuredClone(role);
  updated.slots.style.choices[0].icon = updated.portrait.happy;
  for (const choice of updated.slots.eyes.choices) choice.when = { style: 'lavender' };
  view.characters = [updated];
  view.update(settings);
  assert.equal(view.activeSlot.id, 'style');
  assert.equal(view.rendered, view.activeSlot);
  assert.equal(view.activeSlot.choices[0].icon, updated.portrait.happy);
  assert.ok(!view.slots.has('eyes'));
  settings.packGear = { [role.id]: { style: 'lavender' } };
  view.update(settings);
  assert.equal(view.activeSlot.id, 'style');
  view.showSlot('eyes');
  settings.packGear[role.id].style = 'default';
  view.update(settings);
  assert.equal(view.activeSlot, undefined);
  view.showSlot('style');
  view.open(settings);
  assert.equal(view.activeSlot, undefined);
  view.showSlot('style');
  view.characters = [{ ...role, id: 'example.other' }];
  view.update(settings);
  assert.equal(view.activeSlot, undefined);
});

test('四个原版角色换画风和切换语言时保留选项，龙娘瞳色预览仅在收起时清空', () => {
  const view = configView(CHARACTERS);
  const catalog = { messages: { 'white-art.label': 'Art style' } };
  try {
    for (const character of CHARACTERS) {
      const settings = { characterId: character.id };
      view.update(settings);
      view.showSlot('white-art');
      const card = view.slots.get('white-art');
      const rendered = view.rendered;
      view.update({ ...settings, [view.activeSlot.setting]: 'pencil' });
      useLanguage({ locale: 'en-US', catalog });
      view.translate();
      assert.equal(view.slots.get('white-art'), card);
      assert.equal(view.rendered, rendered);
      assert.equal(view.translatedLabel, 'Art style');
      useLanguage();
    }
    view.update({ characterId: 'dragon' });
    view.showSlot('eyes');
    view.draftColor = '#009999';
    view.translate();
    assert.equal(view.draftColor, '#009999');
    view.showSlot(null);
    assert.equal(view.draftColor, null);
  } finally {
    useLanguage();
  }
});

// 模拟滚动视口，真实卡片尺寸与键盘事件由桌面验收覆盖。
test('角色包选项按整行宽度分页，翻页保持选中项，缩放后恢复可见位置', () => {
  const { manifest } = parsePlugin(pagedCharacter(sample));
  const view = configView([]);
  const { slots } = packOutfit(manifest.character);
  const selected = { getAttribute: () => 'true' };
  let paged = false;
  view.picker = {
    clientWidth: 847,
    // 模拟箭头出现后视口缩窄，完整内容宽度保持不变。
    toggleAttribute(name, enabled) { paged = enabled; },
  };
  view.previousPage = {};
  view.nextPage = {};
  view.options = {
    scrollLeft: 0,
    get clientWidth() { return paged ? 732 : view.picker.clientWidth; },
    get scrollWidth() { return view.activeSlot.choices.length * 122; },
    querySelector(selector) { return selector === ':focus' ? null : selected; },
    scrollTo({ left }) { this.scrollLeft = Math.max(0, Math.min(left, this.scrollWidth - this.clientWidth)); },
  };
  const revealed = [];
  view.revealOption = tile => revealed.push(tile);
  for (const slot of slots) {
    view.activeSlotId = slot.id;
    view.slots.set(slot.id, { slot });
    view.choiceOptions = new Map([[slot.choices[0].id, selected]]);
    view.pageWidth = 0;
    view.updateOptionPages();
    assert.equal(paged, true);
    assert.equal(view.previousPage.ariaDisabled, 'true');
    view.pageOptions(1);
    assert.ok(view.options.scrollLeft > 0);
    assert.equal(view.previousPage.ariaDisabled, 'false');
    view.updateSelection(slot.id, slot.choices[0].id);
    assert.deepEqual(revealed, [selected]);
    view.pageOptions(-1);
    assert.equal(view.options.scrollLeft, 0);
    view.picker.clientWidth = 1900;
    view.updateOptionPages();
    assert.equal(paged, false);
    view.picker.clientWidth = 847;
    view.updateOptionPages();
    assert.deepEqual(revealed, [selected, selected]);
    revealed.length = 0;
  }
  view.choiceOptions = null;
  view.updateOptionPages();
  assert.deepEqual(revealed, []);
});

// 从真实示例生成独立副本，每次测试只修改正在验证的字段。
function makeFiles(change) {
  const files = new Map(sample.files);
  const manifest = JSON.parse(files.get('manifest.json'));
  change(manifest, files);
  files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
  return files;
}

// 对照单图角色和已安装角色，确保重启后旧气泡兼容逻辑不会移除立绘。
test('角色插件只需清单和一张图，角色编号随偏好保存', async () => {
  const files = await archiveFiles(pluginZip(sample.files, '小龙/'));
  const pkg = parsePlugin(files, undefined, true);
  assert.equal(pkg.manifest.icon, idle);
  assert.deepEqual(pkg.assets, [idle]);
  assert.deepEqual(pkg.spec.rules, []);
  assert.equal(normalizeSettings({ characterId: pkg.manifest.id }).characterId, 'example.portrait');
  assert.equal(normalizeSettings({ characterId: '../../x' }).characterId, 'dragon');
  assert.deepEqual(packOutfit(pkg.manifest.character).slots, []);
});

// 同一包的每套立绘独立选择身体跟随，单图角色也能使用。
test('角色包可按立绘声明身体跟随，使用原图内的双眼中点', () => {
  const files = makeFiles(m => {
    const { character } = m;
    character.portrait.bodyMotion = { x: 0, y: 0 };
    character.slots = { preset: { label: '造型', choices: [
      { id: 'default', name: '默认' },
      { id: 'still', name: '静态', portrait: { idle } },
    ] } };
  });
  const pkg = parsePlugin(files);
  const role = pkg.manifest.character;
  assert.deepEqual(packOutfit(role).portrait.bodyMotion, { x: 0, y: 0 });
  assert.equal(packOutfit(role, { preset: 'still' }).portrait.bodyMotion, undefined);
  for (const bodyMotion of [true, null, {}, { x: 0 }, { x: -1, y: 0 }, { x: 0.5, y: 0 },
    { x: pkg.size.width, y: 0 }, { x: 0, y: pkg.size.height }, { x: 1, y: 1, extra: true }]) {
    assert.throws(() => parsePlugin(makeFiles(m => { m.character.portrait.bodyMotion = bodyMotion; })));
  }
  assert.throws(() => parsePlugin(makeFiles(m => {
    m.character.slots = { style: { label: '画风', choices: [
      { id: 'bad', name: '越界', portrait: { idle, bodyMotion: { x: 0, y: pkg.size.height } } },
    ] } };
  })));
});

// 官方包和社区包共用同一套角色数据校验，不以作者身份决定是否可跟随。
test('已核验的官方角色使用同样的身体跟随字段和边界', () => {
  const id = 'official.example';
  const files = makeFiles(m => {
    m.id = id;
    m.character.portrait.bodyMotion = { x: 1, y: 1 };
  });
  const pkg = parsePlugin(files, id, false, true);
  assert.deepEqual(pkg.manifest.character.portrait.bodyMotion, { x: 1, y: 1 });
  assert.throws(() => parsePlugin(makeFiles(m => {
    m.id = id;
    m.character.portrait.bodyMotion = { x: pkg.size.width, y: 1 };
  }), id, false, true));
});

// 代码、外部地址、伪造身份和未声明的文件不能进入角色包。
test('角色包拒绝越权输入和无效素材', () => {
  for (const change of [
    m => { m.id = 'official.portrait'; },
    m => { m.entry = 'start.js'; },
    m => { m.character.portrait.idle = 'https://example.org/idle.png'; },
    m => { m.character.portrait.happy = 'assets/missing.png'; },
    m => { m.character.portrait.gaze = { x: 1000, y: 1, pupils: idle }; },
    m => { m.character.portrait.motions = [{ id: 'wave', name: '招手', frames: [{ image: idle, ms: 0 }] }]; },
    m => { m.character.dialogue = { chat: [] }; },
    (_, files) => files.set('assets/extra.js', Buffer.from('0')),
    (_, files) => files.set('rules.json', Buffer.from('{"rules":[]}')),
    (_, files) => files.set(idle, Buffer.alloc(64)),
  ]) assert.throws(() => parsePlugin(makeFiles(change)));
});

// 后续部件只能依赖前面的造型，换一套衣服时不能误用原角色的表情。
test('角色可按需声明整套立绘、部件、眼睛、动作和语录', () => {
  const files = makeFiles((m, assets) => {
    assets.set('assets/coat.webp', assets.get(idle));
    Object.assign(m.character.portrait, { happy: idle, sad: idle, blink: idle,
      gaze: { pupils: idle, x: 2, y: 1 }, motions: [{ id: 'wave', name: '招手', frames: [{ image: idle, ms: 120 }] }] });
    m.character.dialogue = { chat: ['你好'], complete: [{ 'zh-CN': '完成', 'en-US': 'Done' }] };
    m.character.slots = {
      preset: { label: '造型', choices: [{ id: 'normal', name: '原版' },
        { id: 'coat', name: '外套', portrait: { idle: 'assets/coat.webp' } }] },
      hair: { label: '头发', choices: [{ id: 'braids', name: '双辫', layer: idle, when: { preset: 'normal' } }] },
    };
  });
  const pkg = parsePlugin(files, undefined, true);
  assert.equal(pkg.assets.length, 2);
  const role = pkg.manifest.character;
  assert.deepEqual(packOutfit(role).layers, [idle]);
  const outfit = packOutfit(role, { preset: 'coat', hair: 'braids' });
  assert.deepEqual(outfit.selected, { preset: 'coat' });
  assert.equal(outfit.portrait.happy, undefined);
  assert.equal(outfit.portrait.idle, 'assets/coat.webp');
  assert.deepEqual(packOutfit(role, { preset: 'missing' }).selected, { preset: 'normal', hair: 'braids' });
});

// 使用真实磁盘安装副本，测试停用、卸载与旧版本资源失效。
test('角色安装与更新后只开放当前安装实例的素材', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-role-'));
  const host = { primary: { updateMenu() {} }, pets: new Map(), monitor: { directory, settings: {} } };
  const manager = new PluginManager(host, 'plugins');
  t.after(async () => {
    await manager.stop();
    await fs.rm(directory, { recursive: true, force: true });
  });
  const id = sample.manifest.id;
  const file = path.join(directory, 'test.zip');
  await manager.start();
  let previousUrl;
  for (const version of ['1.0.0', '1.0.1']) {
    await fs.writeFile(file, pluginZip(makeFiles(m => { m.version = version; })));
    const { token, previous } = await manager.previewZip(file);
    await manager.command('accept', { token, previous, id, enabled: true });
    const role = manager.characters.find(role => role.id === id);
    const url = 'dragon://app/' + role.image;
    assert.deepEqual(manager.resource(url), sample.files.get(idle));
    if (previousUrl) assert.equal(manager.resource(previousUrl), null);
    previousUrl = url;
  }
  await manager.command('toggle', { id, enabled: false });
  assert.equal(manager.characters.some(role => role.id === id), false);
  await manager.command('remove', { id, keepData: false });
  assert.equal(manager.resource(previousUrl), null);
});
