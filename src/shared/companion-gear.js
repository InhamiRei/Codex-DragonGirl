const ROOT = 'assets/characters/';

function portraitChoice(role, id, name, options = {}) {
  const frames = `gear/${id}/`;
  const directory = ROOT + role + '/' + frames;
  return { id, name, icon: directory + 'icon.webp', image: directory + 'idle.webp',
    frames, scan: role === 'gemini' ? frames + 'goggles-down.png' : undefined, ...options };
}

const DEATH_NOTE_SIGNATURE = {
  id: 'write-note', label: '写小本本', duration: 5650, impact: 1820, anchor: [0.45, 0.91],
  frames: { write: 'write.webp', stroke: 'write-stroke.webp', impact: 'paper-receive.webp' },
  prop: 'gear/death-note/ryuk.webp',
};

const GEMINI_GOGGLES = {
  id: 'goggles', label: '护目镜', setting: 'geminiGogglesId', target: [565, 320], portrait: true,
  choices: [
    { id: 'original', name: '原装护目镜', icon: ROOT + 'gemini/gear/goggles.webp' },
    portraitChoice('gemini', 'pixel', '像素墨镜', { spin: true }),
    portraitChoice('gemini', 'aviator', '金边飞行员'),
    portraitChoice('gemini', 'laser-glass', '银狼·镭射镜', { transparentLens: true }),
    portraitChoice('gemini', 'red-points', '卡米纳·红翼墨镜', { transparentLens: true }),
    portraitChoice('gemini', 'round', '五条悟·圆片墨镜'),
  ],
};

const CLAUDE_BOOK = {
  id: 'book', label: '书本', setting: 'claudeBookId', target: [528, 1160], portrait: true,
  choices: [
    { id: 'original', name: '菊花手帐', icon: ROOT + 'claude/gear/book.webp' },
    portraitChoice('claude', 'death-note', '《死亡笔记》', { signature: DEATH_NOTE_SIGNATURE, spin: true }),
    portraitChoice('claude', 'monster-book', '《妖怪们的妖怪书》'),
    portraitChoice('claude', 'gaokao', '《5年高考3年模拟》'),
  ],
};

const CLAUDE_PAPER = {
  id: 'paper', label: '折纸', setting: 'claudePaperId', target: [605, 1070],
  choices: [
    { id: 'crane', name: '千纸鹤', prop: 'paper-crane.webp' },
    { id: 'butterfly', name: '紫藤纸蝶', prop: 'gear/paper-butterfly.webp' },
    { id: 'fox', name: '橘尾纸狐', prop: 'gear/paper-fox.webp' },
    { id: 'whale', name: '深海蓝鲸', prop: 'gear/paper-whale.webp' },
  ].map((item) => ({ ...item, icon: ROOT + 'claude/' + item.prop })),
};

export const COMPANION_GEAR = new Map([
  ['gemini', [GEMINI_GOGGLES]],
  ['claude', [CLAUDE_BOOK, CLAUDE_PAPER]],
]);

// 衣柜、设置导入和桌宠都从同一份装备清单读取原版样式及可选项。
export function gearChoice(slot, settings) {
  return slot.choices.find((item) => item.id === settings?.[slot.setting]) ?? slot.choices[0];
}

export function portraitGear(role, settings) {
  const slot = COMPANION_GEAR.get(role)?.find((part) => part.portrait);
  return slot ? gearChoice(slot, settings) : null;
}

export function paperGear(settings) {
  return gearChoice(CLAUDE_PAPER, settings);
}

export function companionSignatures(character, settings) {
  const gear = portraitGear(character?.id, settings);
  return [character?.signature, gear?.signature, portraitSpin(character, gear)].filter(Boolean);
}

// 有专用转身素材的换装继续使用当前配件，转身时也不会临时换回原装。
export function portraitSpin(character, gear) {
  return !gear?.image || gear.spin ? character?.spin : undefined;
}

export function companionGearChanged(role, before, after) {
  return COMPANION_GEAR.get(role)?.some((slot) => gearChoice(slot, before) !== gearChoice(slot, after)) ?? false;
}

export function normalizeCompanionGear(settings) {
  const gear = {};
  for (const slots of COMPANION_GEAR.values())
    for (const slot of slots) gear[slot.setting] = gearChoice(slot, settings).id;
  return gear;
}
