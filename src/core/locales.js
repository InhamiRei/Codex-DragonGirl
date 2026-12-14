import { readFileSync, readdirSync } from 'node:fs';
import { defaultCatalog, DEFAULT_LOCALE, SYSTEM_LOCALE, useLanguage } from '../shared/i18n.js';

const directory = new URL('../../locales/', import.meta.url);
const catalogs = new Map([[DEFAULT_LOCALE, defaultCatalog]]);
const ENGLISH_LOCALE = 'en-US';

// 接受标准语言标签，旧式下划线写法导入时会自动规范化。
function canonicalLocale(value) {
  if (typeof value !== 'string') return '';
  try { return Intl.getCanonicalLocales(value.replaceAll('_', '-'))[0] || ''; }
  catch { return ''; }
}

// 只从安装目录读取标准文件名，后台统计和启动助手无需解析其他语言。
function catalogFor(locale) {
  if (!catalogs.has(locale)) {
    let catalog = null;
    try {
      const data = JSON.parse(readFileSync(new URL(locale + '.json', directory), 'utf8'));
      if (typeof data?.name === 'string' && data.name.trim() && data.messages
        && typeof data.messages === 'object' && !Array.isArray(data.messages)
        && Object.values(data.messages).every((value) => typeof value === 'string')) catalog = data;
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('语言文件无法读取：', locale, error.message);
    }
    if (catalog) catalogs.set(locale, catalog);
    return catalog;
  }
  return catalogs.get(locale);
}

// 保留已安装的手动选择，缺省或失效的偏好跟随系统。
export function normalizeLocale(value, fallback = SYSTEM_LOCALE) {
  if (catalogs.has(value)) return value;
  const locale = canonicalLocale(value);
  return locale && locale !== SYSTEM_LOCALE && catalogFor(locale) ? locale : fallback;
}

// Linux 优先读取消息语言环境，中文区分地区，日语和韩语使用各自的内置译文。
export function systemLocaleFor(preferredLanguage, environment = {}) {
  const languageTag = environment.LC_ALL || environment.LC_MESSAGES || environment.LANG || preferredLanguage;
  // 去掉 POSIX 语言环境的编码及修饰符，C 与未识别语言统一选英文。
  const canonical = canonicalLocale(String(languageTag ?? '').trim().split(/[.@]/, 1)[0]);
  if (!canonical) return ENGLISH_LOCALE;
  const { language, script, region } = new Intl.Locale(canonical);
  if (language === 'ja') return 'ja-JP';
  if (language === 'ko') return 'ko-KR';
  if (language !== 'zh' && language !== 'yue') return ENGLISH_LOCALE;
  if (script !== 'Hans') {
    if (region === 'HK' || region === 'MO') return 'zh-HK';
    if (script === 'Hant' || region === 'TW') return 'zh-TW';
  }
  return DEFAULT_LOCALE;
}

let options;
// 打开设置所用的语言列表只生成一次，文件名必须与标准语言标签一致。
export function languageOptions() {
  options ??= readdirSync(directory).flatMap((file) => {
    const locale = file.slice(0, -5);
    if (!file.endsWith('.json') || !locale || locale === SYSTEM_LOCALE || canonicalLocale(locale) !== locale) return [];
    const catalog = catalogFor(locale);
    return catalog ? [{ locale, name: catalog.name }] : [];
  });
  return options;
}

// 把系统跟随偏好解析为窗口可用的语言标签及译文。
export function languageFor(value, systemLocale = ENGLISH_LOCALE) {
  const preference = normalizeLocale(value);
  const locale = preference === SYSTEM_LOCALE ? normalizeLocale(systemLocale, DEFAULT_LOCALE) : preference;
  return { locale, catalog: catalogs.get(locale) };
}

// 主进程菜单、通知和对话框共享当前界面语言。
export function applyLanguage(value, systemLocale) {
  const language = languageFor(value, systemLocale);
  useLanguage(language);
  return language;
}
