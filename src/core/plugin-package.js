import fs from 'node:fs/promises';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import { isDragonFace } from '../shared/expression.js';
import { STABLE_VERSION } from '../shared/releases.js';
import { t } from '../shared/i18n.js';
import { pluginSettings } from '../shared/plugins.js';
import { isPackId } from '../shared/character-packs.js';
import { parseCharacterPack } from './character-pack.js';
import { OFFICIAL_PLUGINS } from './official-plugins.js';
export { OFFICIAL_PLUGINS, WATER_ID } from './official-plugins.js';

const MB = 1024 * 1024;
// 大型角色仅放宽总量，单张图片和普通规则包的限制保持原样。
const PACK_LIMIT = 64 * MB, PACK_ENTRIES = 384;
const MAX_PACKAGE = 12 * MB,
  MAX_TOTAL = 24 * MB,
  MAX_ENTRIES = 96;
const image = /\.(png|webp)$/i,
  sound = /\.(wav|mp3)$/i;

// 错误保留字段路径，作者能定位到有问题的规则。
function check(ok, field) {
  if (!ok) throw new Error(t('plugins.invalid', { field }));
}

// 允许常见中文文件夹名，同时拒绝跨平台有歧义的路径。
function safeName(name) {
  return (
    name.length <= 220 &&
    name
      .split('/')
      .every(
        (part) =>
          part &&
          part !== '.' &&
          part !== '..' &&
          !/^(?:com[1-9]|lpt[1-9]|aux|con|nul|prn)(?:\.|$)/i.test(part) &&
          !/[\x00-\x1f\\:*?"<>|]|[. ]$/.test(part)
      )
  );
}

// 不把 ZIP 条目直接解压到磁盘。先逐项核验目录、类型、实际大小和 CRC。
export async function archiveFiles(buffer, verified = false) {
  check(buffer.length <= PACK_LIMIT, 'ZIP ≤ 64 MiB');
  const zip = await fromBufferPromise(buffer, { strictFileNames: true, validateEntrySizes: true });
  const files = new Map(),
    seen = new Set();
  let total = 0;
  try {
    check(zip.entryCount <= PACK_ENTRIES, 'ZIP ≤ 384');
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName.normalize('NFC');
      const directory = name.endsWith('/');
      const mode = (entry.externalFileAttributes >>> 16) & 0xf000;
      const key = name.toLowerCase();
      check(
        safeName(directory ? name.slice(0, -1) : name) &&
          !seen.has(key) &&
          (!mode || mode === (directory ? 0x4000 : 0x8000)) &&
          !entry.isEncrypted(),
        name
      );
      seen.add(key);
      if (directory || name.startsWith('__MACOSX/') || /(^|\/)\.DS_Store$/.test(name)) continue;
      check(entry.uncompressedSize <= 5 * MB && entry.uncompressedSize + total <= PACK_LIMIT, name);
      const chunks = [];
      let bytes = 0;
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        bytes += chunk.length;
        total += chunk.length;
        check(bytes <= entry.uncompressedSize && total <= PACK_LIMIT, name);
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      check(bytes === entry.uncompressedSize && crc32(body) === entry.crc32, name);
      files.set(name, body);
    }
  } finally {
    zip.close();
  }
  const roots = [...files.keys()].filter((n) => /^(?:[^/]+\/)?manifest\.json$/.test(n));
  check(roots.length === 1, 'manifest.json');
  if (!verified && (buffer.length > MAX_PACKAGE || total > MAX_TOTAL || seen.size > MAX_ENTRIES))
    check(json(files, roots[0]).schemaVersion === 3, 'ZIP ≤ 12 MiB / 96 / 24 MiB');
  const root = roots[0].slice(0, -'manifest.json'.length);
  check(
    [...files.keys()].every((n) => n.startsWith(root)),
    'ZIP'
  );
  return new Map([...files].map(([n, b]) => [n.slice(root.length), b]));
}

// 读取前限制字节数，文件选择框与本地缓存使用同一限制。
export async function readPluginZip(file) {
  const handle = await fs.open(file, 'r');
  try {
    const stat = await handle.stat();
    check(stat.isFile() && stat.size > 0 && stat.size <= PACK_LIMIT, 'ZIP ≤ 64 MiB');
    const buffer = Buffer.alloc(stat.size);
    const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
    check(bytesRead === stat.size, 'ZIP');
    return parsePlugin(await archiveFiles(buffer));
  } catch (error) {
    throw new Error(t('plugins.importError') + ' ' + error.message.slice(0, 300));
  } finally {
    await handle.close();
  }
}

// 官方插件和安装副本也须通过相同的内容校验，禁止跟随磁盘符号链接。
export async function readPluginFolder(root, officialId, installed = false) {
  const files = new Map();
  let total = 0;
  for (const name of await fs.readdir(root, { withFileTypes: true })) {
    if (name.name === '.DS_Store') continue;
    const names =
      name.name === 'assets' && name.isDirectory()
        ? (await fs.readdir(path.join(root, 'assets'))).filter((n) => n !== '.DS_Store').map((n) => 'assets/' + n)
        : [name.name];
    for (const item of names) {
      const file = path.join(root, item);
      const stat = await fs.lstat(file);
      total += stat.size;
      check(files.size < PACK_ENTRIES && stat.isFile() && stat.size <= 5 * MB && total <= PACK_LIMIT, item);
      files.set(item, await fs.readFile(file));
    }
  }
  if (files.size > MAX_ENTRIES || total > MAX_TOTAL) check(json(files, 'manifest.json').schemaVersion === 3, 'assets');
  return parsePlugin(files, officialId, installed);
}

// 在交给图像解码器之前检查静态图的像素上限，拒绝动画容器。
export function validateMedia(name, b) {
  check(b.length >= 12 && b.length <= 5 * MB, name);
  if (sound.test(name)) {
    check(
      /\.wav$/i.test(name)
        ? b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE'
        : b.toString('ascii', 0, 3) === 'ID3' || (b[0] === 255 && (b[1] & 224) === 224),
      name
    );
    return;
  }
  let w, h;
  check(b.length >= 32 && b.length <= 2 * MB, name);
  if (/\.png$/i.test(name)) {
    check(
      b.toString('hex', 0, 8) === '89504e470d0a1a0a' && b.toString('ascii', 12, 16) === 'IHDR' && !b.includes('acTL'),
      name
    );
    w = b.readUInt32BE(16);
    h = b.readUInt32BE(20);
  } else {
    check(b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP', name);
    const format = b.toString('ascii', 12, 16);
    if (format === 'VP8X' && !(b[20] & 2)) {
      w = b.readUIntLE(24, 3) + 1;
      h = b.readUIntLE(27, 3) + 1;
    } else if (format === 'VP8 ') {
      w = b.readUInt16LE(26) & 16383;
      h = b.readUInt16LE(28) & 16383;
    } else if (format === 'VP8L') {
      w = (b.readUInt32LE(21) & 16383) + 1;
      h = ((b.readUInt32LE(21) >>> 14) & 16383) + 1;
    }
  }
  check(w > 0 && h > 0 && w <= 2048 && h <= 2048, name);
  return { width: w, height: h };
}

// 只接收普通 JSON 数据，拒绝不受支持的功能和原型保留键。
function json(files, name) {
  const body = files.get(name);
  check(body && body.length <= 128 * 1024, name);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body), (key, value) => {
      check(!['__proto__', 'constructor', 'prototype'].includes(key), name);
      return value;
    });
  } catch {
    check(false, name);
  }
}

// 字段名用于规则引用，不能把继承属性当成文档字段。
function keyName(value) {
  return (
    typeof value === 'string' && /^[a-z][a-zA-Z0-9_-]{0,39}$/.test(value) && !Object.hasOwn(Object.prototype, value)
  );
}

// 限制 JSON 中每一层可接受的键。
function fields(value, allowed, label) {
  check(value && typeof value === 'object' && !Array.isArray(value), label);
  for (const k of Object.keys(value)) check(allowed.split(' ').includes(k), label + '.' + k);
}

// 本地化文本可以只提供一种语言。
function validText(value, max = 180) {
  if (typeof value === 'string') return value.trim() && value.length <= max && !/[\u0000-\u0008]/.test(value);
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length > 0 &&
    Object.entries(value).every(
      ([k, line]) => /^[a-z]{2}(-[A-Z]{2})?$/.test(k) && typeof line === 'string' && validText(line, max)
    )
  );
}

// 设置默认值与后续保存使用相同的取值域。
function checkSettings(settings) {
  check(
    settings && typeof settings === 'object' && !Array.isArray(settings) && Object.keys(settings).length <= 32,
    'settings'
  );
  for (const [key, f] of Object.entries(settings)) {
    const loc = 'manifest.json.settings.' + key;
    fields(f, 'type label default min max options', loc);
    check(keyName(key) && validText(f.label, 64), loc);
    const d = f.default;
    switch (f.type) {
      case 'number':
      case 'range':
        check(
          [f.min, d, f.max].every(Number.isSafeInteger) && f.min >= 0 && f.min <= d && d <= f.max && f.max <= 1000000,
          loc
        );
        break;
      case 'days':
        check(Array.isArray(d) && d.length <= 7 && d.every((n) => Number.isInteger(n) && n >= 0 && n < 7), loc);
        break;
      case 'time':
        check(typeof d === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(d), loc);
        break;
      case 'text':
        check(typeof d === 'string' && d.length <= 120, loc);
        break;
      case 'boolean':
        check(typeof d === 'boolean', loc);
        break;
      case 'select':
        check(
          Array.isArray(f.options) &&
            f.options.length <= 30 &&
            f.options.every((o) => typeof o === 'string' && o.length <= 60) &&
            f.options.includes(d),
          loc
        );
        break;
      default:
        check(false, loc + '.type');
    }
  }
}

// 仅兼容磁盘中已安装的旧包，移除提醒配图和只用于配图的设置，保留其他能力与记录。
function removeLegacyBubbleMedia(manifest, spec, assets) {
  const imageSettings = new Set();
  for (const entry of [...spec.rules, ...Object.values(spec.commands ?? {})]) {
    for (const action of entry.actions) {
      if (action.type !== 'bubble') continue;
      if (typeof action.showImage === 'string') imageSettings.add(action.showImage.slice(1));
      action.text ??= manifest.name;
      delete action.image;
      delete action.showImage;
    }
  }
  const remaining = JSON.stringify(spec);
  for (const key of imageSettings) {
    if (!remaining.includes(JSON.stringify('$' + key)) && !remaining.includes('{settings.' + key + '}'))
      delete manifest.settings[key];
  }
  for (const file of assets) {
    if (image.test(file) && file !== manifest.icon) assets.delete(file);
  }
}

// 新版面板只能声明有限的控件和命令引用，所有文字由宿主转成纯文本。
function checkPanel(panel, num, command) {
  check(Array.isArray(panel) && panel.length > 0 && panel.length <= 24, 'rules.json.panel');
  const ids = new Set();
  const keys = { text: 'text', progress: 'label metric target', button: 'command', timer: 'label minutes offline', list: 'label' };
  for (const [index, control] of panel.entries()) {
    const loc = 'rules.json.panel[' + index + ']';
    const type = control?.type;
    check(typeof type === 'string' && Object.hasOwn(keys, type), loc + '.type');
    fields(control, 'id type ' + keys[type], loc);
    check(keyName(control.id) && !ids.has(control.id), loc + '.id');
    ids.add(control.id);
    if (type === 'text') check(validText(control.text), loc + '.text');
    else if (type === 'button') check(command(control.command), loc + '.command');
    else check(validText(control.label, 64), loc + '.label');
    if (type === 'progress') {
      check(['count', 'total'].includes(control.metric), loc + '.metric');
      check(num(control.target, 1), loc + '.target');
    }
    if (type === 'timer') {
      check(num(control.minutes, 1, 1440), loc + '.minutes');
      check(control.offline === undefined || ['pause', 'continue'].includes(control.offline), loc + '.offline');
    }
  }
}

// 旧版允许未知插值按原文展示，给作者提示但不阻断已有插件的安装和升级。
function templateWarnings(spec, settings) {
  const warnings = new Set();
  // 只核对实际可插值的文字，不扫描第三方输入的任务或普通标签。
  function inspect(text, field) {
    for (const match of JSON.stringify(text ?? '').matchAll(/\{settings\.([^{}]{1,80})\}/g)) {
      if (!Object.hasOwn(settings, match[1])) warnings.add('rules.json · ' + field + ' · ' + match[0]);
    }
  }
  for (const [key, item] of [...spec.rules.map((rule, i) => ['rules[' + i + ']', rule]),
    ...Object.entries(spec.commands ?? {}).map(([id, c]) => ['commands.' + id, c])])
    item.actions.forEach((action, i) => inspect(action.text, key + '.actions[' + i + '].text'));
  spec.panel?.forEach((control, i) => inspect(control.text, 'panel[' + i + '].text'));
  return [...warnings];
}

// 共享清单与规则解析器只生成数据模型；新导入的插件只能使用纯文本气泡。
export function parsePlugin(files, officialId, installed = false, verified = false) {
  const manifest = json(files, 'manifest.json');
  const role = manifest.schemaVersion === 3;
  // 单图角色只需清单和图片，不引入后台规则、管理面板或可执行代码。
  if (role) check(!files.has('rules.json'), 'rules.json');
  const spec = role ? { rules: [] } : json(files, 'rules.json');
  fields(manifest, role ? 'schemaVersion id name author version description icon character'
    : 'schemaVersion id name author version description icon unit settings', 'manifest.json');
  const { id, name, author, version, description, unit, settings = {} } = manifest;
  const interactive = manifest.schemaVersion === 2;
  check(manifest.schemaVersion === 1 || interactive || role, 'manifest.json.schemaVersion');
  // ZIP 解析不传官方标识，整个 official.* 命名空间保留给宿主。
  const official = officialId !== undefined;
  check(
    isPackId(id) &&
      (official ? (Object.hasOwn(OFFICIAL_PLUGINS, officialId) || (verified && id.startsWith('official.'))) && id === officialId : !id.startsWith('official.')),
    'id'
  );
  check(typeof version === 'string' && STABLE_VERSION.test(version) && version.length <= 30, 'version');
  check(
    validText(name, 48) && typeof author === 'string' && validText(author, 60) && validText(description, 240),
    'name / author / description'
  );
  check(unit === undefined || (typeof unit === 'string' && validText(unit, 16)), 'unit');
  checkSettings(settings);
  const assets = new Set();
  // 只允许访问清单中使用到的包内平面资源。
  function asset(file, pattern, loc) {
    check(
      typeof file === 'string' &&
        /^assets\/[^/]+$/.test(file) &&
        safeName(file) &&
        pattern.test(file) &&
        files.has(file),
      loc
    );
    assets.add(file);
  }
  if (manifest.icon !== undefined) asset(manifest.icon, image, 'icon');
  const aligned = role && parseCharacterPack(manifest.character, { fields, asset, check, validText, keyName, image });
  if (role) manifest.icon ??= manifest.character.portrait.idle;
  fields(spec, interactive ? 'rules commands menu panel' : 'rules commands menu', 'rules.json');
  const { rules, commands = {}, menu = [] } = spec;
  check(
    Array.isArray(rules) &&
      rules.length <= 40 &&
      commands &&
      !Array.isArray(commands) &&
      typeof commands === 'object' &&
      Object.keys(commands).length <= 32,
    'rules / commands'
  );
  // 验证设置引用的类型及上下限，不能让用户选出无效的间隔。
  function ref(v, types, valid) {
    if (typeof v !== 'string' || !v.startsWith('$')) return valid(v);
    const field = Object.hasOwn(settings, v.slice(1)) ? settings[v.slice(1)] : null;
    return (
      field &&
      types.includes(field.type) &&
      valid(field.default) &&
      (!['number', 'range'].includes(field.type) || (valid(field.min) && valid(field.max)))
    );
  }
  // 时间按分钟比较，日期选择沿用星期日为零的约定。
  const time = (v) => ref(v, ['time'], (n) => typeof n === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(n));
  const num = (v, min = 0, max = 1000000) =>
    ref(v, ['number', 'range'], (n) => Number.isInteger(n) && n >= min && n <= max);
  const bool = (v) => ref(v, ['boolean'], (n) => typeof n === 'boolean');
  const command = (key) => keyName(key) && Object.hasOwn(commands, key);
  check(Array.isArray(menu) && menu.length <= 8 && menu.every(command), 'menu');
  if (interactive) checkPanel(spec.panel, num, command);
  const ids = new Set();
  // 规则和按钮共用动作表，最多一次写记录与一次气泡变更。
  function checkActions(actions, loc, manual) {
    check(Array.isArray(actions) && actions.length && actions.length <= 8, loc);
    const types = new Set();
    for (const [i, a] of actions.entries()) {
      const label = loc + '.actions[' + i + ']';
      check(a?.type && !types.has(a.type), label);
      types.add(a.type);
      if (a.type === 'bubble') {
        fields(a, installed ? 'type text image showImage buttons' : 'type text buttons', label);
        const lines = Array.isArray(a.text) ? a.text : [a.text];
        if (a.text !== undefined) check(lines.length && lines.every((l) => validText(l)), label + '.text');
        if (a.image !== undefined) asset(a.image, image, label + '.image');
        check(a.text !== undefined || (a.image && a.showImage === undefined), label);
        if (a.showImage !== undefined) check(bool(a.showImage), label + '.showImage');
        if (a.buttons !== undefined)
          check(Array.isArray(a.buttons) && a.buttons.length <= 2 && a.buttons.every(command), label + '.buttons');
      } else if (a.type === 'sound') {
        fields(a, 'type file', label);
        asset(a.file, sound, label + '.file');
      } else if (a.type === 'expression') {
        fields(a, 'type name', label);
        check(
          typeof a.name === 'string' && (['happy', 'sad', 'hair', 'prayer'].includes(a.name) || isDragonFace(a.name)),
          label + '.name'
        );
      } else if (a.type === 'record') {
        fields(a, 'type amount', label);
        check(a.amount === undefined || num(a.amount), label);
      } else if (a.type === 'timer' && manual) {
        fields(a, 'type rule minutes', label);
        check(
          rules.some((r) => r?.id === a.rule && r.on === 'interval') &&
            (a.minutes === undefined || num(a.minutes, 1, 1440)),
          label
        );
      } else {
        check(manual && ['history', 'undo', 'dismiss'].includes(a.type), label + '.type');
        fields(a, 'type', label);
      }
    }
    check(!(types.has('record') && types.has('undo')), loc);
  }
  for (const [key, c] of Object.entries(commands)) {
    fields(c, 'label actions', 'rules.json.commands.' + key);
    check(command(key) && validText(c.label, 32), 'rules.json.commands.' + key);
    checkActions(c.actions, 'rules.json.commands.' + key, true);
  }
  for (const [i, r] of rules.entries()) {
    const loc = 'rules.json.rules[' + i + ']';
    fields(r, 'id on minutes at start end days match conditions actions', loc);
    check(keyName(r.id) && !ids.has(r.id), loc + '.id');
    ids.add(r.id);
    check(['interval', 'clock', 'task.complete', 'task.error', 'quota', 'speak'].includes(r.on), loc + '.on');
    if (r.on === 'interval') check(num(r.minutes, 1, 1440), loc + '.minutes');
    if (r.on === 'clock') check(time(r.at), loc + '.at');
    if (r.start !== undefined || r.end !== undefined) check(time(r.start) && time(r.end), loc + '.start/end');
    if (r.days !== undefined)
      check(
        ref(r.days, ['days'], (d) => Array.isArray(d) && d.every((n) => Number.isInteger(n) && n >= 0 && n <= 6)),
        loc + '.days'
      );
    check(r.match === undefined || ['all', 'any'].includes(r.match), loc + '.match');
    const conditions = r.conditions ?? [];
    check(Array.isArray(conditions) && conditions.length <= 16, loc + '.conditions');
    for (const [index, c] of conditions.entries()) {
      const field = loc + '.conditions[' + index + ']';
      fields(c, 'type start end days value op', field);
      if (interactive && c.type === 'enabled') {
        fields(c, 'type value', field);
        check(bool(c.value), field + '.value');
        continue;
      }
      const op = c.op === undefined || ['lt', 'lte', 'eq', 'gt', 'gte'].includes(c.op);
      const valid =
        c.type === 'hours'
          ? time(c.start) && time(c.end)
          : c.type === 'days'
            ? ref(c.days, ['days'], (d) => Array.isArray(d) && d.every((n) => Number.isInteger(n) && n >= 0 && n < 7))
            : c.type === 'character'
              ? ['dragon', 'maro', 'kokkoro', 'kanna'].includes(c.value) || isPackId(c.value)
              : ['quota', 'chance'].includes(c.type)
                ? num(c.value, 0, 100)
                : ['cooldown', 'daily', 'count', 'total'].includes(c.type) && num(c.value);
      check(op && valid, field + '.value / op');
    }
    checkActions(r.actions, loc, false);
  }
  let size, pixels = 0;
  for (const [key, data] of files) {
    if (['manifest.json', 'rules.json'].includes(key)) continue;
    check(assets.has(key), key);
    const dimensions = validateMedia(key, data);
    if (role) {
      pixels += dimensions.width * dimensions.height;
      check(pixels <= 256 * 1024 * 1024, 'character.pixels');
      if (aligned.has(key)) {
        size ??= dimensions;
        check(size.width === dimensions.width && size.height === dimensions.height, key);
      }
    }
  }
  if (role) return { manifest, spec, files, size, warnings: [], assets: [...assets], defaults: {}, official };
  if (installed) removeLegacyBubbleMedia(manifest, spec, assets);
  return { manifest, spec, files, warnings: templateWarnings(spec, settings), assets: [...assets], defaults: pluginSettings(manifest), official };
}
