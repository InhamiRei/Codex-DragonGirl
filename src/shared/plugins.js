import { locale } from './i18n.js';

// 消消乐的宿主入口固定绑定此官方标识。
export const MATCH3_ID = 'official.match3';

// 只按已存在的语言键选取纯文本；第三方可以只提供一种语言。
export function pluginText(value, language = locale) {
  if (typeof value === 'string') return value;
  return value?.[language] ?? value?.['en-US'] ?? Object.values(value ?? {})[0] ?? '';
}

// 规则可以引用声明过的设置，不能计算表达式或访问对象属性。
export function parameter(value, settings) {
  return typeof value === 'string' && value.startsWith('$') ? settings[value.slice(1)] : value;
}

// 预览与实际气泡使用相同的插值，未知占位符保留为原文。
export function pluginMessage(value, metrics, random = Math.random, settings = {}) {
  const line = Array.isArray(value) ? value[Math.floor(random() * value.length)] : value;
  return pluginText(line).replace(/\{(count|total|unit|amount|settings\.[a-z][a-zA-Z0-9_-]*)\}/g, (_, key) => {
    if (key.startsWith('settings.')) return Object.hasOwn(settings, key.slice(9)) ? String(settings[key.slice(9)]) : _;
    return String(metrics[key] ?? '');
  });
}

// 只让内置控件读写文档声明的选项。导入新版本时按新范围调整，移除废弃字段。
export function pluginSettings(manifest, values = {}) {
  const data = {};
  for (const [key, field] of Object.entries(manifest.settings ?? {})) {
    let value = Object.hasOwn(values, key) ? values[key] : undefined;
    if (field.type === 'boolean' && typeof value === 'boolean') data[key] = value;
    else if (['number', 'range'].includes(field.type) && Number.isFinite(value))
      data[key] = Math.min(field.max, Math.max(field.min, Math.round(value)));
    else if (
      field.type === 'days' &&
      Array.isArray(value) &&
      value.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)
    )
      data[key] = [...new Set(value)];
    else if (field.type === 'time' && typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value))
      data[key] = value;
    else if (field.type === 'select' && field.options.includes(value)) data[key] = value;
    else if (field.type === 'text' && typeof value === 'string') data[key] = value.slice(0, 120);
    else data[key] = field.default;
  }
  return data;
}
