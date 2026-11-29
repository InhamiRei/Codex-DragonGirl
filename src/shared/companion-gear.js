export const COMPANION_GEAR = new Map();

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
