const ROOT = 'assets/characters/';

function portraitChoice(role, id, name, options = {}) {
  const frames = `gear/${id}/`;
  const directory = ROOT + role + '/' + frames;
  return { id, name, icon: directory + 'icon.webp', image: directory + 'idle.webp',
    frames, scan: frames + 'goggles-down.png', ...options };
}

const GEMINI_GOGGLES = {
  id: 'goggles', label: '护目镜', setting: 'geminiGogglesId', target: [565, 320], portrait: true,
  choices: [
    { id: 'original', name: '原装护目镜', icon: ROOT + 'gemini/gear/goggles.webp' },
    portraitChoice('gemini', 'pixel', '像素墨镜'),
    portraitChoice('gemini', 'aviator', '金边飞行员'),
    portraitChoice('gemini', 'laser-glass', '银狼·镭射镜', { transparentLens: true }),
    portraitChoice('gemini', 'red-points', '卡米纳·红翼墨镜', { transparentLens: true }),
    portraitChoice('gemini', 'round', '五条悟·圆片墨镜'),
  ],
};

export const COMPANION_GEAR = new Map([
  ['gemini', [GEMINI_GOGGLES]],
]);

// 衣柜、设置导入和桌宠都从同一份装备清单读取原版样式及可选项。
export function gearChoice(slot, settings) {
  return slot.choices.find((item) => item.id === settings?.[slot.setting]) ?? slot.choices[0];
}

export function portraitGear(role, settings) {
  const slot = COMPANION_GEAR.get(role)?.find((part) => part.portrait);
  return slot ? gearChoice(slot, settings) : null;
}

export function companionSignatures(character, settings) {
  const extra = portraitGear(character?.id, settings)?.signature;
  return [character?.signature, extra].filter(Boolean);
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
