import { pluginText } from './plugins.js';

// 插件身份与图片地址分开保存，编号不能包含路径或原型键。
export function isPackId(id) {
  return typeof id === 'string' && id.length <= 80 && /^[a-z][a-z0-9_-]*(\.[a-z0-9_-]+)+$/.test(id);
}

// 只保留用户选择的部件编号，导入设置不允许写入图片路径或运行时句柄。
export function normalizePackGear(value) {
  const gear = {};
  for (const [id, slots] of Object.entries(value ?? {})) {
    if (!isPackId(id) || !slots || typeof slots !== 'object') continue;
    gear[id] = Object.fromEntries(Object.entries(slots).filter(([slot, item]) =>
      ['preset', 'hair', 'clothes', 'eyes', 'style'].includes(slot) &&
      typeof item === 'string' && /^[a-z][a-zA-Z0-9_-]{0,39}$/.test(item)));
  }
  return gear;
}

// 限定部件之间的依赖方向。前一项改变时只重选不再适用的后续部件。
export const PACK_SLOTS = ['preset', 'style', 'hair', 'clothes', 'eyes'];

// 预览和桌宠共用选择结果。整套立绘可独立声明表情，避免替换后出现旧衣服。
export function packOutfit(role, preferences) {
  const selected = {}, slots = [], layers = [];
  let portrait = role.portrait;
  for (const key of PACK_SLOTS) {
    const group = role.slots?.[key];
    if (!group) continue;
    const choices = group.choices.filter(item => Object.entries(item.when ?? {}).every(([slot, id]) => selected[slot] === id));
    if (!choices.length) continue;
    const choice = choices.find(item => item.id === preferences?.[key]) ?? choices[0];
    selected[key] = choice.id;
    if (choice.portrait) portrait = choice.portrait;
    if (choice.layer) layers.push(choice.layer);
    slots.push({ id: key, label: pluginText(group.label), setting: 'pack', choices: choices.map(item => ({
      id: item.id, name: pluginText(item.name), icon: item.icon ?? item.portrait?.idle ?? item.layer ?? role.avatar,
    })) });
  }
  return { portrait, selected, slots, layers };
}
