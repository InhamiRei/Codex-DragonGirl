import { localizedFields, t } from '../shared/i18n.js';
import { CHARACTERS } from '../shared/characters.js';
import { packOutfit } from '../shared/character-packs.js';
import { packPortrait } from './pack-portrait.js';
import { DRAGON_GEAR, dragonLook, dragonOutfit } from '../shared/dragon-gear.js';
import { artPreviewSheet, artStyleFor, artStyleSlot } from '../shared/art-styles.js';
import { KANNA_OUTFITS, kannaOutfit } from '../shared/kanna-outfits.js';
import { loadDragonPortrait, paintDragonPortrait } from './dragon-portrait.js';
import { EYE_ARTWORK } from '../shared/gaze.js';
import { MARO_OUTFITS, maroOutfit } from '../shared/maro-outfits.js';
import { loadMaroOutfitLayer, paintMaroOutfitLayer } from './maro-outfit.js';
import { companionSize, loadCompanionPortrait } from './companion-art.js';

const ASSET_ORIGIN = 'dragon://app/';
const SVG_NS = 'http://www.w3.org/2000/svg';

// 格式 3 角色包和内置角色共用调色盘入口，保留各自的选项和保存指令。
const STYLE_PALETTE = DRAGON_GEAR.find(slot => slot.id === 'white-art');

// 识别宿主画风卡和插件的标准画风槽，普通部件继续使用自己的缩略图。
function isStyleSlot(slot) {
  return slot?.id === 'white-art' || slot?.id === 'style';
}

// 连线落在各款发型都露出的部件上，发型连线指向刘海。
const GEAR_TARGETS = {
  horns: [385, 235],
  'white-art': [278, 554],
  eyes: [420, 746],
  hair: [1001, 444],
  cosplay: [1120, 620],
  clothes: [780, 1130],
};

// 部件各有独立的透明缩略图，连线终点仍按立绘的原生像素记录。
const ORIGINAL_GEAR = {
  maro: {
    artTarget: [260, 448],
    parts: [
      { id: 'tuft', label: 'companion-config.hair-tuft', target: [278, 152] },
      { id: 'eyes', label: 'companion-config.eyes', target: [440, 620] },
      { id: 'hair', label: 'companion-config.hairstyle', target: [843, 272] },
      { id: 'clothes', label: 'companion-config.outfit', target: [686, 932], setting: 'maroOutfitId', choices: MARO_OUTFITS },
    ].map((part) => localizedFields(part, 'label')),
  },
  // 兔帽、瞳孔、发饰和服饰各用原版部件，连线沿用原画坐标。
  kokkoro: {
    artTarget: [196, 534],
    parts: [
      { id: 'hat', label: 'companion-config.bunny-hat', target: [309, 275] },
      { id: 'eyes', label: 'companion-config.eyes', target: [393, 734] },
      { id: 'accessory', label: 'companion-config.hair-ornament', target: [1012, 680] },
      { id: 'clothes', label: 'companion-config.outfit', target: [641, 1174] },
    ].map((part) => localizedFields(part, 'label')),
  },
  // 连线分别落在康娜的左角、蓝瞳、右侧发珠和披肩绣边上。
  kanna: {
    artTarget: [252, 510],
    parts: [
      { id: 'horns', label: 'companion-config.horns', target: [265, 287] },
      { id: 'eyes', label: 'companion-config.eyes', target: [452, 682] },
      { id: 'beads', label: 'companion-config.hair-beads', target: [1005, 999] },
      { id: 'clothes', label: 'companion-config.outfit', target: [740, 1164], setting: 'kannaOutfitId', choices: KANNA_OUTFITS },
    ].map((part) => localizedFields(part, 'label')),
  },
};

// 分类卡和下方选项共用缩略图布局。
function gearView(className, tagName, item, label = item.name) {
  const tile = document.createElement(tagName);
  if (tagName === 'button') tile.type = 'button';
  tile.className = 'dragon-gear-item ' + className;
  const visual = document.createElement('span');
  visual.className = 'dragon-gear-visual';
  const image = document.createElement('img');
  image.alt = '';
  image.decoding = 'async';
  if (item.icon) image.src = ASSET_ORIGIN + item.icon;
  const name = document.createElement('span');
  name.className = 'dragon-gear-name';
  name.textContent = label;
  visual.append(image);
  tile.append(visual, name);
  return { tile, visual, image, name };
}

// 连线作为卡片的装饰，延伸到立绘且不会拦截点击或键盘操作。
function addGearLink(tile) {
  const link = document.createElementNS(SVG_NS, 'svg');
  link.classList.add('dragon-slot-link');
  link.setAttribute('aria-hidden', 'true');
  link.setAttribute('focusable', 'false');
  const line = document.createElementNS(SVG_NS, 'polyline');
  const dot = document.createElementNS(SVG_NS, 'circle');
  dot.setAttribute('r', '3');
  link.append(line, dot);
  tile.append(link);
  return { link, line, dot };
}

// 共用两侧部件布局，选择角色后同步桌宠和对应的立绘。
export class CompanionConfigView {
  // 先创建角色按钮，打开配置页时才载入头像、立绘和部件缩略图。
  constructor(root, { selectCharacter, saveGear, toast, characters = CHARACTERS }) {
    this.root = root;
    this.selectCharacter = selectCharacter;
    this.saveGear = saveGear;
    this.toast = toast;
    this.chooser = root.querySelector('#companion-chooser');
    this.wardrobe = root.querySelector('.dragon-wardrobe');
    this.columns = [root.querySelector('#dragon-equipment-left'), root.querySelector('#dragon-equipment-right')];
    this.picker = root.querySelector('.dragon-gear-picker');
    this.options = root.querySelector('#dragon-gear-options');
    this.previousPage = this.picker.querySelector('[data-page="previous"]');
    this.nextPage = this.picker.querySelector('[data-page="next"]');
    // 翻页和触控板滚动只浏览卡片，只有点击选项才提交选择。
    this.previousPage.addEventListener('click', () => this.pageOptions(-1));
    this.nextPage.addEventListener('click', () => this.pageOptions(1));
    this.options.addEventListener('scroll', () => this.updateOptionPages(), { passive: true });
    this.options.addEventListener('keydown', (event) => this.focusChoice(event));
    new ResizeObserver(() => this.updateOptionPages()).observe(this.picker);
    this.portrait = root.querySelector('#dragon-config-portrait');
    this.slots = new Map();
    this.characterButtons = new Map();
    this.setCharacters(characters);
    new ResizeObserver(() => this.updateGearLinks()).observe(this.wardrobe);
  }

  // 角色包安装、停用和卸载后替换头像列表，丢弃已经失效的预览。
  setCharacters(characters) {
    // 切换语言也会更新整份列表。只恢复原本在头像上的焦点，不能抢走其他页面的输入。
    const document = this.root.ownerDocument;
    const active = document.activeElement;
    const focusedId = [...this.characterButtons].find(([, button]) => button === active)?.[0];
    this.characters = characters;
    this.characterButtons.clear();
    this.chooser.replaceChildren();
    for (const { id, name, avatar } of characters) {
      const button = document.createElement('button');
      button.type = 'button';
      // 头像使用专用的小图，按钮直接用角色名字作为可访问名称。
      const image = document.createElement('img');
      image.alt = '';
      image.width = image.height = 28;
      image.decoding = 'async';
      image.loading = 'lazy';
      image.src = ASSET_ORIGIN + avatar;
      const label = document.createElement('span');
      label.textContent = name;
      button.append(image, label);
      // 选中状态由已保存的角色决定，点击时清除自定义原画覆盖。
      button.addEventListener('click', () => {
        if (button.getAttribute('aria-pressed') !== 'true') void this.commit(() => this.selectCharacter(id));
      });
      if (this.pending) button.setAttribute('aria-disabled', 'true');
      this.characterButtons.set(id, button);
      this.chooser.append(button);
    }
    if (this.settings) this.update(this.settings);
    if (focusedId) this.restoreFocus(this.characterButtons.get(focusedId));
  }

  // 打开页面时呈现已选角色，并收起上次展开的部件。
  open(settings) {
    this.showSlot(null);
    this.update(settings);
  }

  // 只保存展开的编号，始终从当前角色的部件表读取最新选项。
  get activeSlot() {
    return this.slots.get(this.activeSlotId)?.slot;
  }

  // 同一角色的资源更新也需要刷新立绘，但只有换角色才重置展开状态。
  syncCharacter(character, translate) {
    const switched = this.character?.id !== character.id;
    // 角色被停用时旧部件会一同移除，焦点应交还给回退角色的头像。
    const active = this.root.ownerDocument.activeElement;
    const lostGear = switched && active && (this.options.contains(active) ||
      [...this.slots.values()].some(card => card.tile === active));
    if (switched) this.showSlot(null);
    if (this.character !== character) this.preview = null;
    this.character = character;
    // 以当前预览角色为准，为头像小卡、部件卡和连线提供同一套配色。
    this.root.dataset.character = character.id;
    const original = ORIGINAL_GEAR[character.id];
    const { width, height } = character.pack ? character : original ? companionSize(character) : EYE_ARTWORK;
    const resized = this.portrait.width !== width || this.portrait.height !== height;
    if (switched || resized) {
      this.portrait.width = width;
      this.portrait.height = height;
      this.portrait.parentElement.style.aspectRatio = width + ' / ' + height;
      delete this.portrait.dataset.asset;
      delete this.portrait.dataset.hairstyle;
      delete this.portrait.dataset.outfit;
      delete this.portrait.dataset.tone;
      delete this.portrait.dataset.artStyle;
    }
    this.portrait.setAttribute('aria-label', t('companion-config.preview-for', { name: character.name }));

    // 固定部件沿用原版图，可切换的服饰从内置清单读取。
    const gear = character.pack ? this.packSelection.slots : original ? original.parts.map((part) => ({
      ...part,
      choices: part.choices ?? [{ name: t('companion-config.original-part', { part: part.label }), icon: `assets/characters/${character.id}/gear/${part.id}.webp` }],
    })) : DRAGON_GEAR;
    // 所有角色的画风入口都位于左列正中，保留各自的连线坐标。
    if (original) gear.splice(1, 0, { ...artStyleSlot(character.id), target: original.artTarget });
    this.syncSlots(gear, switched || resized, translate);
    if (lostGear) this.restoreFocus();
  }

  // 只有分类顺序、类型或连线布局改变时才重建两列卡片。
  syncSlots(gear, layoutChanged, translate) {
    const previous = this.activeSlot;
    const cards = [...this.slots.values()];
    const rebuild = layoutChanged || cards.length !== gear.length ||
      gear.some((slot, index) => slot.id !== cards[index].slot.id || slot.setting !== cards[index].slot.setting);
    if (rebuild) {
      const focused = !layoutChanged && cards.find(card => card.tile === this.root.ownerDocument.activeElement);
      this.renderSlots(gear);
      if (focused) this.restoreFocus(this.slots.get(focused.slot.id)?.tile);
    } else {
      for (const slot of gear) {
        const card = this.slots.get(slot.id);
        card.slot = slot;
        if (card.name.textContent !== slot.label) card.name.textContent = slot.label;
      }
    }
    if (!previous) return;
    const slot = this.activeSlot;
    if (!slot) {
      const focused = this.options.contains(this.root.ownerDocument.activeElement);
      this.showSlot(null);
      if (focused) this.restoreFocus();
      return;
    }
    const changed = previous.setting !== slot.setting || previous.choices.length !== slot.choices.length ||
      slot.choices.some((item, index) => item.id !== previous.choices[index].id ||
        item.icon !== previous.choices[index].icon);
    if (changed) {
      this.renderOptions(slot, true);
    } else if (translate || previous.label !== slot.label ||
      slot.choices.some((item, index) => item.name !== previous.choices[index].name)) {
      this.translateOptions(slot);
    }
  }

  // 选项或分类已移除时，回到仍可操作的上一级按钮。
  restoreFocus(tile) {
    (tile ?? this.characterButtons.get(this.character?.id))?.focus({ preventScroll: true });
  }

  // 仅在布局变化时重建分类卡。画风保留调色盘，点击时按编号读取最新分类。
  renderSlots(gear) {
    const { width, height } = this.portrait;
    this.eyeTone = undefined;
    this.slots.clear();
    for (const column of this.columns) column.replaceChildren();
    for (const [index, slot] of gear.entries()) {
      const icon = isStyleSlot(slot) ? STYLE_PALETTE : slot.icon ? slot : slot.choices[0];
      const { tile, visual, image, name } = gearView('dragon-slot', 'button', icon, slot.label);
      const id = slot.id;
      tile.dataset.slot = id;
      tile.setAttribute('aria-controls', this.options.id);
      tile.setAttribute('aria-expanded', String(this.activeSlotId === id));
      tile.addEventListener('click', () => {
        this.showSlot(this.activeSlotId === id ? null : id);
        this.updateGear();
        // 先标出当前画风，再计算滚动范围，避免初次展开时选中底色短暂闪烁。
        if (isStyleSlot(this.activeSlot) || this.activeSlot?.setting === 'dragonCosplayId')
          this.picker.scrollIntoView({ block: 'nearest', container: 'nearest', behavior: 'instant' });
      });
      // 龙娘的瞳孔附加自选色标记，各款发型和服饰直接显示对应缩略图。
      if (slot.setting === 'dragonEyeId') {
        this.eyeSwatch = document.createElement('span');
        this.eyeSwatch.className = 'dragon-gear-swatch';
        this.eyeSwatch.hidden = true;
        this.eyeSwatch.setAttribute('aria-hidden', 'true');
        visual.append(this.eyeSwatch);
      }
      // 右列保留发型、发饰与服饰的原有位置。
      const left = index < Math.ceil(gear.length / 2);
      this.columns[left ? 0 : 1].append(tile);
      const target = this.character.pack ? [width * (left ? 0.25 : 0.75), height * (index + 1) / (gear.length + 1)]
        : slot.target ?? GEAR_TARGETS[slot.id];
      this.slots.set(slot.id, { slot, tile, image, name, ...addGearLink(tile), left, target });
    }
    this.updateGearLinks();
  }

  // 以卡片的内侧中点为起点，先水平引出，再折向对应部件。
  updateGearLinks() {
    const portrait = this.portrait.getBoundingClientRect();
    if (!portrait.width) return;
    const scale = portrait.width / this.portrait.width;
    for (const { tile, link, line, dot, left, target: [targetX, targetY] } of this.slots.values()) {
      if (tile.hidden) continue;
      const origin = link.getBoundingClientRect();
      const elbow = 0.75 * ((left ? portrait.left : portrait.right) - origin.left);
      const x = portrait.left - origin.left + targetX * scale;
      const y = portrait.top - origin.top + targetY * scale;
      line.setAttribute('points', `0,0 ${elbow},0 ${x},${y}`);
      dot.setAttribute('cx', x);
      dot.setAttribute('cy', y);
    }
  }

  // 同一时刻只展开一张卡，收起或换部件时丢弃未应用的瞳色预览。
  showSlot(id) {
    this.slots.get(this.activeSlotId)?.tile.setAttribute('aria-expanded', 'false');
    this.activeSlotId = id;
    this.draftColor = null;
    this.renderOptions(this.activeSlot);
  }

  // 译文变化时原位更新，保留调色板和横向分页的位置。
  translateOptions(slot) {
    const key = slot.setting ? 'companion-config.choose-part' : 'companion-config.original-part';
    this.options.setAttribute('aria-label', t(key, { part: slot.label }));
    for (const [index, item] of slot.choices.entries()) {
      const tile = this.options.children[index];
      const label = tile.querySelector('.dragon-gear-name');
      if (label.textContent !== item.name) label.textContent = item.name;
    }
  }

  // 刷新同一组时保留浏览位置，已移除的选项将焦点交还给分类。
  renderOptions(slot, refresh = false) {
    const active = this.root.ownerDocument.activeElement;
    const focused = refresh && this.options.contains(active);
    const focusId = focused && [...(this.choiceOptions ?? [])].find(([, tile]) => tile === active)?.[0];
    const colorFocused = focused && this.color?.input === active;
    const { scrollLeft, scrollTop } = this.options;
    this.picker.hidden = !slot;
    this.picker.toggleAttribute('data-art-styles', slot?.id === 'white-art');
    this.picker.removeAttribute('data-paged');
    this.options.replaceChildren();
    this.previewSheet = undefined;
    this.color = null;
    this.choiceOptions = null;
    // 同一组重建时，保留浏览位置。只有实际穿戴发生变化才重新定位。
    if (!refresh) this.selectedChoice = null;
    this.pageWidth = 0;
    if (!slot) {
      this.picker.removeAttribute('data-choices');
      return;
    }
    this.slots.get(slot.id).tile.setAttribute('aria-expanded', 'true');
    if (slot.setting === 'dragonEyeId') {
      this.showEyeOptions(slot);
    } else if (slot.setting) {
      this.showGearOptions(slot);
    } else {
      const { tile } = gearView('dragon-gear-option', 'div', slot.choices[0]);
      tile.dataset.selected = '';
      this.options.append(tile);
    }
    this.picker.toggleAttribute('data-choices', Boolean(this.choiceOptions));
    this.translateOptions(slot);
    if (this.pending) this.setOptionsDisabled(true);
    if (this.choiceOptions) {
      this.options.scrollTo({ left: 0, behavior: 'instant' });
      this.updateOptionPages();
    }
    if (refresh) {
      const target = colorFocused ? this.color?.input : this.choiceOptions?.get(focusId);
      if (focused) this.restoreFocus(target ?? this.slots.get(slot.id).tile);
      this.options.scrollTo({ left: scrollLeft, top: scrollTop, behavior: 'instant' });
      if (focused && target && !colorFocused) this.revealOption(target);
      this.updateOptionPages();
    }
  }

  // 按整行可用宽度判断是否需要箭头，按钮出现后再用实际视口计算两个端点。
  updateOptionPages() {
    if (!this.choiceOptions || !this.picker.clientWidth) return;
    const row = this.options;
    const paged = row.scrollWidth > this.picker.clientWidth + 1;
    this.picker.toggleAttribute('data-paged', paged);
    if (!paged) {
      // 箭头在宽窗口中消失时，键盘焦点回到当前选项。
      if (this.root.ownerDocument.activeElement === this.previousPage ||
        this.root.ownerDocument.activeElement === this.nextPage)
        this.restoreFocus(this.choiceOptions.get(this.selectedChoice));
      this.pageWidth = 0;
      return;
    }
    // 只有视口宽度改变时才校正位置。浏览其他页时，滚动事件不能把选中项拉回首页。
    if (this.pageWidth !== row.clientWidth) {
      this.pageWidth = row.clientWidth;
      const target = row.querySelector(':focus') ?? row.querySelector('[aria-pressed="true"]');
      if (target) this.revealOption(target);
    }
    const atStart = String(row.scrollLeft <= 1);
    const atEnd = String(row.scrollLeft + row.clientWidth >= row.scrollWidth - 1);
    if (this.previousPage.ariaDisabled !== atStart) this.previousPage.ariaDisabled = atStart;
    if (this.nextPage.ariaDisabled !== atEnd) this.nextPage.ariaDisabled = atEnd;
  }

  // 翻到相邻的一屏，最后一屏未排满时向左仍回到上一屏的起点。
  pageOptions(direction) {
    const button = direction < 0 ? this.previousPage : this.nextPage;
    if (button.ariaDisabled === 'true') return;
    const row = this.options;
    const page = direction < 0
      ? Math.ceil((row.scrollLeft - 1) / row.clientWidth) - 1
      : Math.floor((row.scrollLeft + 1) / row.clientWidth) + 1;
    row.scrollTo({ left: page * row.clientWidth, behavior: 'instant' });
    this.updateOptionPages();
  }

  // 仅在卡片越过可见边缘时横向滚动，保持预览在页面上的位置。
  revealOption(tile) {
    const box = tile.getBoundingClientRect(), viewport = this.options.getBoundingClientRect();
    if (box.left < viewport.left || box.right > viewport.right)
      tile.scrollIntoView({ block: 'nearest', inline: 'nearest', container: 'nearest', behavior: 'instant' });
  }

  // 方向键在卡片之间移动焦点，回车或空格沿用按钮原有的试穿操作。
  focusChoice(event) {
    if (!this.choiceOptions || event.altKey || event.ctrlKey || event.metaKey) return;
    const tile = event.target.closest('.dragon-gear-option');
    if (!tile) return;
    const neighbors = { ArrowLeft: tile.previousElementSibling, ArrowRight: tile.nextElementSibling,
      Home: this.options.firstElementChild, End: this.options.lastElementChild };
    if (!Object.hasOwn(neighbors, event.key)) return;
    event.preventDefault();
    const next = neighbors[event.key];
    if (next) {
      next.focus({ preventScroll: true });
      this.revealOption(next);
    }
  }

  // 画风、发型和服饰共用键盘可操作的款式按钮，保存时只提交当前部件。
  showGearOptions(slot) {
    const characterId = this.character.id;
    const slotId = slot.id;
    this.choiceOptions = new Map();
    for (const item of slot.choices) {
      // 画风图标等当前穿搭确定后再设置，避免先发出六次默认服饰的图片请求。
      const itemId = item.id;
      const { tile } = gearView('dragon-gear-option', 'button', slotId === 'white-art' ? { name: item.name } : item);
      tile.addEventListener('click', () => {
        if (tile.getAttribute('aria-pressed') !== 'true')
          void this.commit(() => this.saveGear({ characterId, slotId, itemId }));
      });
      this.choiceOptions.set(itemId, tile);
      this.options.append(tile);
    }
  }

  // 原色卡可一键恢复紫瞳，自选色卡单独打开原生调色板。
  showEyeOptions(slot) {
    const [original, custom] = slot.choices;
    const { tile: preset } = gearView('dragon-gear-option', 'button', original);
    preset.addEventListener('click', () => {
      if (preset.getAttribute('aria-pressed') !== 'true')
        void this.commit(() => this.saveGear({ slotId: slot.id, itemId: original.id }));
    });

    const picker = document.createElement('label');
    picker.className = 'dragon-gear-item dragon-gear-option dragon-color-picker';
    const chip = document.createElement('span');
    chip.className = 'dragon-color-chip';
    chip.setAttribute('aria-hidden', 'true');
    const name = document.createElement('span');
    name.className = 'dragon-gear-name';
    name.textContent = custom.name;
    const input = document.createElement('input');
    input.id = 'dragon-eye-color';
    input.type = 'color';
    // 拖动时更新立绘，选定颜色时直接应用到桌宠。
    input.addEventListener('input', () => {
      if (this.color?.input !== input) return;
      this.draftColor = input.value;
      this.updateDragonGear();
    });
    input.addEventListener('change', () => {
      if (this.color?.input === input)
        void this.commit(() => this.saveGear({ slotId: slot.id, itemId: custom.id, color: input.value }));
    });
    picker.append(chip, name, input);
    this.options.append(preset, picker);
    this.color = { preset, picker, chip, input };
  }

  // 原画和部件数据不随语言变化，头像标签和当前部件卡重新取用译文。
  translate() {
    for (const { id, name } of this.characters) {
      const button = this.characterButtons.get(id);
      button.querySelector('span').textContent = name;
    }
    if (this.settings) this.update(this.settings, true);
  }

  // 角色设置的推送同步选中状态，额度推送不重建部件控件。
  update(settings, translate = false) {
    this.settings = settings;
    const character = this.characters.find(item => item.id === settings.characterId) ?? this.characters[0];
    const gear = settings.packGear?.[character.id];
    const key = character.pack ? JSON.stringify(gear ?? {}) : null;
    if (translate || this.character !== character || this.packKey !== key) {
      this.packKey = key;
      this.packSelection = character.pack ? packOutfit(character, gear) : null;
      this.syncCharacter(character, translate);
    }
    for (const [id, button] of this.characterButtons) {
      const pressed = String(id === character.id && !settings.characterAsset);
      if (button.getAttribute('aria-pressed') !== pressed) button.setAttribute('aria-pressed', pressed);
    }
    this.updateGear();
  }

  // 同步当前角色的画风选择、款式缩略图和立绘。
  updateGear() {
    const { id, image } = this.character;
    if (this.character.pack) {
      const { slots, selected, portrait, layers } = this.packSelection;
      for (const slot of slots) {
        const choice = slot.choices.find(item => item.id === selected[slot.id]);
        if (isStyleSlot(slot)) {
          const tile = this.slots.get(slot.id).tile;
          if (tile.title !== choice.name) tile.title = choice.name;
          this.updateSelection(slot.id, choice.id);
        } else this.updateChoice(slot.id, choice);
      }
      this.queuePreview({ image: portrait.idle, pack: { portrait, layers }, artStyle: this.packKey });
      return;
    }
    const look = id === 'dragon' ? dragonLook(this.settings) : null;
    const artStyle = look?.artStyle ?? artStyleFor(this.settings, id);
    const artTile = this.slots.get('white-art').tile;
    // 导入自定义图时关闭内置角色正在展开的画风卡。
    const hidden = Boolean(this.settings.characterAsset);
    const cosplayTile = id === 'dragon' ? this.slots.get('cosplay').tile : null;
    if (artTile.hidden !== hidden) {
      // 隐藏按钮后浏览器会清空当前焦点，须在隐藏前记住它是否位于画风分类或其选项。
      const active = this.root.ownerDocument.activeElement;
      const styleOpen = this.activeSlot?.id === 'white-art' || this.activeSlot?.setting === 'dragonCosplayId';
      const lostStyle = hidden && (artTile === active || cosplayTile === active || (styleOpen && this.options.contains(active)));
      artTile.hidden = hidden;
      if (cosplayTile) cosplayTile.hidden = hidden;
      if (hidden && styleOpen) this.showSlot(null);
      if (lostStyle) this.restoreFocus();
      this.updateGearLinks();
    }
    const name = t('white-art.' + artStyle);
    if (artTile.title !== name) artTile.title = name;
    if (look) {
      this.updateDragonGear(look);
      return;
    }
    this.updateSelection('white-art', artStyle);
    let outfit;
    if (id === 'kanna') outfit = kannaOutfit(this.settings.kannaOutfitId);
    if (id === 'maro') outfit = maroOutfit(this.settings.maroOutfitId);
    if (outfit) this.updateChoice('clothes', outfit);
    this.queuePreview({ image, outfit, artStyle });
  }

  // 发型和服饰的分类卡跟随当前穿戴的部件。
  updateChoice(slotId, item) {
    const image = this.slots.get(slotId).image;
    const icon = ASSET_ORIGIN + item.icon;
    if (image.src !== icon) image.src = icon;
    this.updateSelection(slotId, item.id);
  }

  // 只有展开的那一组需要同步选中状态，画风卡始终保留调色盘图标。
  updateSelection(slotId, selectedId) {
    if (this.activeSlot?.id !== slotId) return;
    for (const [id, tile] of this.choiceOptions) {
      const selected = id === selectedId;
      if (tile.getAttribute('aria-pressed') === String(selected)) continue;
      tile.toggleAttribute('data-selected', selected);
      tile.setAttribute('aria-pressed', String(selected));
      if (selected && this.selectedChoice !== id) this.revealOption(tile);
    }
    this.selectedChoice = selectedId;
  }

  // 独立读取发型、服饰和瞳色，让换装与调色共用同一张试穿预览。
  updateDragonGear(look = dragonLook(this.settings)) {
    const settings = this.settings;
    const { hairstyle, outfit, artStyle } = look;
    const parts = outfit.parts;
    this.updateSelection('cosplay', parts ? outfit.id : 'off');
    // 选普通部件时允许点回之前的款式，此时不把被整套覆盖的选项标为已穿戴。
    this.updateSelection('white-art', parts ? null : artStyle);
    this.updateChoice('hair', parts ? { icon: parts.hair } : hairstyle);
    this.updateChoice('clothes', parts ? { icon: parts.clothes } : outfit);
    for (const id of ['eyes', 'horns']) {
      const card = this.slots.get(id);
      const icon = ASSET_ORIGIN + (parts?.[id] ?? card.slot.choices[0].icon);
      if (card.image.src !== icon) card.image.src = icon;
      if (id === 'horns' && this.activeSlotId === id) {
        const option = this.options.querySelector('img');
        if (option.src !== icon) option.src = icon;
        this.options.querySelector('.dragon-gear-name').textContent = parts ? outfit.name : card.slot.choices[0].name;
      }
    }
    const savedTone = look.tone;
    if (this.eyeTone !== savedTone) {
      this.eyeTone = savedTone;
      this.eyeSwatch.hidden = savedTone === null;
      if (savedTone !== null) this.eyeSwatch.style.backgroundColor = savedTone;
    }
    const tone = this.draftColor ?? savedTone;
    if (this.color) {
      const { preset, picker, chip, input } = this.color;
      const value = tone ?? settings.dragonEyeColor;
      if (this.color.value !== value) {
        this.color.value = value;
        if (input.value !== value) input.value = value;
        chip.style.backgroundColor = value;
      }
      if (this.color.tone !== tone || this.color.cosplay !== Boolean(parts)) {
        this.color.cosplay = Boolean(parts);
        this.color.tone = tone;
        preset.toggleAttribute('data-selected', !parts && tone === null);
        preset.setAttribute('aria-pressed', String(!parts && tone === null));
        picker.toggleAttribute('data-selected', tone !== null);
      }
    }
    // 自选色草稿与画风小样都针对选定新部件后恢复的日常穿搭。
    const preview = this.draftColor ? dragonLook({ ...settings, dragonCosplayId: 'off' }) : look;
    this.queuePreview({ ...preview, image: hairstyle.image, tone });
  }

  // 展开画风后，小图同步当前发型和服装。各张卡只展示图集里对应的一格。
  updateStyleSamples({ hairstyle, outfit }) {
    if (this.activeSlot?.id !== 'white-art') return;
    const sheet = artPreviewSheet(this.character.id, hairstyle,
      outfit?.parts ? dragonOutfit(this.settings.dragonOutfitId) : outfit);
    if (sheet === this.previewSheet) return;
    this.previewSheet = sheet;
    const { choices } = this.activeSlot;
    for (const [index, choice] of choices.entries()) {
      const image = this.choiceOptions.get(choice.id).querySelector('img');
      image.classList.toggle('art-preview-sheet', Boolean(sheet));
      image.style.objectPosition = sheet ? 100 * index / (choices.length - 1) + '% center' : '';
      image.src = ASSET_ORIGIN + (sheet ?? choice.icon);
    }
  }

  // 同一帧多次调色时只排队最后一个立绘请求。
  queuePreview(preview) {
    this.updateStyleSamples(preview);
    if (this.preview?.image === preview.image && this.preview.outfit === preview.outfit &&
      this.preview.tone === preview.tone && this.preview.artStyle === preview.artStyle) return;
    this.preview = preview;
    cancelAnimationFrame(this.previewFrame);
    this.previewFrame = requestAnimationFrame(() => void this.updatePortrait(preview));
  }

  // 切换角色或装备时只绘制最新的立绘请求，保留原画透明像素。
  async updatePortrait(preview) {
    const { image, hairstyle, outfit, tone, artStyle } = preview;
    const asset = ASSET_ORIGIN + image;
    try {
      if (preview.pack) {
        const picture = await packPortrait(preview.pack);
        if (this.preview !== preview) return;
        const context = this.portrait.getContext('2d');
        context.clearRect(0, 0, this.portrait.width, this.portrait.height);
        context.drawImage(picture, 0, 0);
        // 样式标签和当前图片在同一帧提交，切换期间不提前标记尚未解码的画风。
        if (this.packSelection.selected.style) this.portrait.dataset.artStyle = this.packSelection.selected.style;
        else delete this.portrait.dataset.artStyle;
      } else if (hairstyle) {
        const portrait = await loadDragonPortrait(asset, outfit, artStyle, { preview: true, tone });
        if (this.preview !== preview) return;
        paintDragonPortrait(this.portrait, portrait, tone);
        this.portrait.dataset.hairstyle = hairstyle.id;
        this.portrait.dataset.outfit = outfit.id;
        this.portrait.dataset.artStyle = portrait.dataset.artStyle || 'original';
        this.portrait.dataset.tone = tone ?? 'original';
      } else {
        // 画风立绘已含衣料，只有原版麻吕还要叠加逐帧服饰。
        const [portrait, layer] = await Promise.all([
          loadCompanionPortrait(this.character.id, artStyle, outfit),
          artStyle === 'original' && outfit?.layerDirectory ? loadMaroOutfitLayer(outfit, 'idle') : null,
        ]);
        if (this.preview !== preview) return;
        const context = this.portrait.getContext('2d');
        context.clearRect(0, 0, this.portrait.width, this.portrait.height);
        context.drawImage(portrait, 0, 0);
        paintMaroOutfitLayer(context, layer);
        this.portrait.dataset.artStyle = artStyle;
        if (outfit) this.portrait.dataset.outfit = outfit.id;
      }
      this.portrait.dataset.asset = asset;
    } catch {
      if (this.preview === preview) {
        this.preview = null;
        this.toast(t('companion-config.unavailable-preview', { name: this.character.name }));
      }
    }
  }

  // 保存时标记角色和部件选项暂不可用，保留亮度和键盘焦点。
  setOptionsDisabled(disabled) {
    for (const button of [...this.characterButtons.values(), ...this.options.querySelectorAll('button')]) {
      if (disabled) button.setAttribute('aria-disabled', 'true');
      else button.removeAttribute('aria-disabled');
    }
    // 原生调色板暂时禁止打开，避免保存期间编辑另一种颜色。
    if (this.color) this.color.input.disabled = disabled;
  }

  // 角色和部件共用保存顺序，避免快速点击后旧请求覆盖当前选择。
  async commit(save) {
    if (this.pending) return;
    this.pending = true;
    this.setOptionsDisabled(true);
    this.options.setAttribute('aria-busy', 'true');
    try {
      const settings = await save();
      this.draftColor = null;
      this.update(settings);
    } catch {
      // 保存失败时撤回预览，具体错误由命令入口显示。
      this.draftColor = null;
      this.update(this.settings);
    } finally {
      this.pending = false;
      this.setOptionsDisabled(false);
      this.options.removeAttribute('aria-busy');
    }
  }
}
