import { PACK_SLOTS } from '../shared/character-packs.js';

// 格式 3 仅声明角色数据。每个素材引用都需要经过与插件封面相同的文件名检查。
export function parseCharacterPack(role, { fields, asset, check, validText, keyName, image }) {
  const art = new Set();
  // 待机、叠加和动作帧必须使用同一原画坐标，头像和选项缩略图例外。
  function picture(file, aligned = true) {
    asset(file, image, 'character.' + String(file));
    if (aligned) art.add(file);
  }
  // 眼睛和动作只支持有限数据，插件无法指定程序入口或任意图形指令。
  function portrait(value) {
    fields(value, 'idle happy sad blink gaze motions', 'portrait');
    picture(value.idle);
    for (const key of ['happy', 'sad', 'blink']) if (value[key] !== undefined) picture(value[key]);
    if (value.gaze !== undefined) {
      fields(value.gaze, 'pupils x y', 'gaze');
      picture(value.gaze.pupils);
      for (const key of ['x', 'y'])
        check(Number.isInteger(value.gaze[key]) && value.gaze[key] >= 0 && value.gaze[key] <= 96, 'gaze.' + key);
    }
    if (value.motions !== undefined) {
      check(Array.isArray(value.motions) && value.motions.length <= 16, 'motions');
      const ids = new Set();
      for (const motion of value.motions) {
        fields(motion, 'id name frames', 'motion');
        check(keyName(motion.id) && !ids.has(motion.id) && validText(motion.name, 48), 'motion.id / name');
        ids.add(motion.id);
        check(Array.isArray(motion.frames) && motion.frames.length && motion.frames.length <= 120, 'frames');
        let duration = 0;
        for (const frame of motion.frames) {
          fields(frame, 'image ms', 'frame');
          check(Number.isInteger(frame.ms) && frame.ms >= 16 && frame.ms <= 5000, 'frame.ms');
          picture(frame.image);
          duration += frame.ms;
        }
        check(duration <= 30000, 'motion.duration');
      }
    }
  }
  fields(role, 'portrait slots dialogue', 'character');
  portrait(role.portrait);
  const slots = role.slots ?? {}, declared = new Map();
  fields(slots, PACK_SLOTS.join(' '), 'slots');
  for (const key of PACK_SLOTS) {
    if (!Object.hasOwn(slots, key)) continue;
    const slot = slots[key], ids = new Set();
    fields(slot, 'label choices', key);
    check(validText(slot.label, 30) && Array.isArray(slot.choices) && slot.choices.length && slot.choices.length <= 48, key);
    for (const choice of slot.choices) {
      fields(choice, 'id name icon portrait layer when', key);
      check(keyName(choice.id) && !ids.has(choice.id) && validText(choice.name, 48), key + '.id / name');
      ids.add(choice.id);
      if (choice.icon !== undefined) picture(choice.icon, false);
      if (choice.layer !== undefined) picture(choice.layer);
      if (choice.portrait !== undefined) {
        check(key === 'preset' || key === 'style', key + '.portrait');
        portrait(choice.portrait);
      }
      if (choice.when !== undefined) {
        fields(choice.when, PACK_SLOTS.join(' '), key + '.when');
        for (const [parent, id] of Object.entries(choice.when)) check(declared.get(parent)?.has(id), key + '.when.' + parent);
      }
    }
    declared.set(key, ids);
  }
  if (role.dialogue !== undefined) {
    fields(role.dialogue, 'chat complete cancelled error', 'dialogue');
    for (const lines of Object.values(role.dialogue))
      check(Array.isArray(lines) && lines.length > 0 && lines.length <= 100 && lines.every(line => validText(line)), 'dialogue');
  }
  return art;
}
