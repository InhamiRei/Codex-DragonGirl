import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { artPreviewSheets, dragonStyleLayers, styledArtwork } from '../../scripts/release/release-payload.mjs';
import { SettingsStore, normalizeSettings } from '../../src/core/settings.js';
import { DRAGON_HAIRSTYLES, DRAGON_OUTFITS } from '../../src/shared/dragon-gear.js';
import { ART_STYLES, ART_STYLE_KEYS, artStyleFor, artStyleSlot, whiteEyelidBase } from '../../src/shared/art-styles.js';
import { KANNA_OUTFITS } from '../../src/shared/kanna-outfits.js';
import { MARO_OUTFITS } from '../../src/shared/maro-outfits.js';
import { loadWhiteEyeShape } from '../../src/renderer/white-blink.js';

// 旧字段继续承载龙娘的偏好，其他角色各有独立默认值。
test('画风兼容旧设置，换衣保留选择，重启保留发型和瞳色', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-white-art-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new SettingsStore(directory);
  const legacy = { dragonHairstyleId: 'twin-tails', dragonEyeId: 'custom', dragonEyeColor: '#987654' };
  await fs.writeFile(store.file, JSON.stringify(legacy));
  assert.equal((await store.load()).whiteArtStyle, 'original');
  assert.deepEqual(JSON.parse(await fs.readFile(store.file, 'utf8')), legacy);
  for (const invalid of [null, '../custom', 'unknown', 1])
    assert.equal(normalizeSettings({ whiteArtStyle: invalid }).whiteArtStyle, 'original');
  assert.deepEqual(ART_STYLES, ['original', 'pencil', 'papercut', 'wool', 'knit', 'enamel']);
  for (const style of ART_STYLES) {
    assert.equal(normalizeSettings({ whiteArtStyle: style }).whiteArtStyle, style);
    for (const { id } of DRAGON_OUTFITS)
      assert.equal(artStyleFor(normalizeSettings({ dragonOutfitId: id, whiteArtStyle: style }), 'dragon'), style);
  }
  await store.save((current) => ({ ...current, whiteArtStyle: 'enamel' }));
  await store.save((current) => ({ ...current, dragonOutfitId: 'pine-plaid' }));
  const saved = await new SettingsStore(directory).load();
  assert.equal(saved.whiteArtStyle, 'enamel');
  assert.equal(artStyleFor(saved, 'dragon'), 'enamel');
  assert.equal(saved.dragonHairstyleId, legacy.dragonHairstyleId);
  assert.equal(saved.dragonEyeColor, legacy.dragonEyeColor);
});

// 检验画风编号白名单与自定义立绘隔离，防止角色间互相覆盖。
test('四角色独立保存画风，自定义图片不会套用材质', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-actor-art-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = new SettingsStore(directory);
  const entries = Object.entries(ART_STYLE_KEYS);
  for (const [index, [id, key]] of entries.entries()) {
    assert.equal(artStyleFor(normalizeSettings({ whiteArtStyle: 'wool' }), id), id === 'dragon' ? 'wool' : 'original');
    for (const invalid of ['../wool', 'constructor', null, true, ['knit']])
      assert.equal(normalizeSettings({ [key]: invalid })[key], 'original');
    await store.save(current => ({ ...current, characterId: id, [key]: ART_STYLES[index + 1] }));
  }
  const saved = await new SettingsStore(directory).load();
  for (const [index, [id]] of entries.entries()) {
    assert.equal(artStyleFor(saved, id), ART_STYLES[index + 1]);
    assert.equal(artStyleFor({ ...saved, characterAsset: 'a'.repeat(32) + '.png' }, id), 'original');
  }
  assert.equal(artStyleFor(saved, 'constructor'), 'original');
});

// 透明立绘采用 VP8X 或无损 VP8L。两种格式的尺寸字段都以零为起点。
function verifyWebP(header, length, width, height, name) {
  assert.equal(header.toString('ascii', 0, 4), 'RIFF', name);
  assert.equal(header.readUInt32LE(4) + 8, length, name);
  if (header.toString('ascii', 8, 16) === 'WEBPVP8X') {
    assert.ok(header[20] & 0x10, name);
    assert.deepEqual([header.readUIntLE(24, 3) + 1, header.readUIntLE(27, 3) + 1], [width, height], name);
    return;
  }
  assert.equal(header.toString('ascii', 8, 16), 'WEBPVP8L', name);
  assert.equal(header[20], 0x2f, name);
  const size = header.readUInt32LE(21);
  assert.deepEqual([(size & 0x3fff) + 1, ((size >>> 14) & 0x3fff) + 1, (size >>> 28) & 1], [width, height, 1], name);
}

// 对照实际素材目录，孤立的旧画风、衣料或预览图不能悄悄随安装包分发。
test('画风目录与正式应用所用的文件清单一致', async () => {
  const slot = artStyleSlot('dragon');
  const expected = new Set([...styledArtwork(), ...artPreviewSheets(), ...dragonStyleLayers(),
    slot.icon, ...slot.choices.map(choice => choice.icon)]);
  const actual = new Set();
  const patterns = ['white-art/**/*', 'dragon-gear/styles/**/*', 'dragon-gear/white-art*',
    '*/art/**/*', '*/gear/art-*', '**/previews/**/*'];
  const root = 'assets/characters/';
  for await (const file of fs.glob(patterns, { cwd: new URL('../../' + root, import.meta.url) })) {
    if (/\.(png|webp)$/i.test(file)) actual.add(root + file.split(path.sep).join('/'));
  }
  assert.deepEqual(actual, expected);
});

// 用原生画布标定值验证资源尺寸，不允许将同一文件复制到不同的选项。
test('衣柜的每种画风都打包独立且带透明度的衣帽、立绘、动作与缩略图', async () => {
  const digests = new Set();
  const sizes = {
    maro: [[1254, 1254], [548, 428]],
    kokkoro: [[1299, 1211], [692, 560]],
    kanna: [[1254, 1254], [744, 528]],
  };
  const dragon = { crown: [1330, 2080], temples: [1572, 543], lining: [1330, 360] };
  for (const name of [...styledArtwork(), ...artStyleSlot('dragon').choices.map(item => item.icon)]) {
    const data = await fs.readFile(new URL('../../' + name, import.meta.url));
    const id = name.split('/')[2];
    const part = path.basename(name, '.webp');
    const frame = ['half', 'closed', 'happy', 'sad'].includes(part);
    let dimensions;
    if (id === 'dragon-gear') dimensions = name.includes('/styles/') ? dragon[part] ?? [1330, 1504] : [192, 171];
    else if (name.includes('/gear/')) dimensions = [192, 192];
    else if (part.startsWith('groom-')) dimensions = [1254, 774];
    else dimensions = sizes[id][frame ? 1 : 0];
    verifyWebP(data, data.length, ...dimensions, name);
    const hash = createHash('sha256').update(data).digest('hex');
    assert.ok(!digests.has(hash), name);
    digests.add(hash);
  }
  // 每个画风有 3 张龙娘共用图层、3 组四帧表情和每套麻吕服装的捋发图集。
  const perStyle = DRAGON_OUTFITS.length - 1 + 3 + 3 * 4 + MARO_OUTFITS.length * 2 + KANNA_OUTFITS.length + 1;
  assert.equal(digests.size, (ART_STYLES.length - 1) * perStyle + ART_STYLES.length * 4);
});

// 默认穿搭已有独立图标，其他发型与服饰应各有一份六格透明画风预览。
test('画风缩略图完整覆盖所有非默认穿搭', async () => {
  const digests = new Set();
  for (const name of artPreviewSheets()) {
    const data = await fs.readFile(new URL('../../' + name, import.meta.url));
    verifyWebP(data, data.length, 180 * ART_STYLES.length, 162, name);
    const hash = createHash('sha256').update(data).digest('hex');
    assert.ok(!digests.has(hash), name);
    digests.add(hash);
  }
  assert.equal(digests.size, DRAGON_HAIRSTYLES.length * DRAGON_OUTFITS.length - 1
    + MARO_OUTFITS.length - 1 + KANNA_OUTFITS.length - 1);
});

// 抽取文件头检查原有的全幅眼部与动作图层，无需解码整幅图。
async function verifyLayer(style, file, width, height) {
  const name = style + '/' + file + '.webp';
  const handle = await fs.open(new URL('../../assets/characters/white-art/' + name, import.meta.url));
  try {
    const header = Buffer.alloc(30);
    assert.equal((await handle.read(header)).bytesRead, header.length, name);
    assert.equal(header.toString('ascii', 8, 16), 'WEBPVP8L', name);
    verifyWebP(header, (await handle.stat()).size, width, height, name);
  } finally {
    await handle.close();
  }
}

// 按发型区分前额遮挡关系，验证实际使用的动作图层和眼睑曲线。
test('各画风包含每款发型的眼区、对应的双眼轮廓和实际使用的动作图层', async () => {
  for (const style of ART_STYLES) {
    for (const { id: hair } of DRAGON_HAIRSTYLES) {
      if (style !== 'original') await verifyLayer(style, hair, 1330, 1182);
      // 五款前发相同的发型只共享四种材质的图层，保留其余独立眼睑。
      const base = whiteEyelidBase(style, hair);
      const independent = hair === 'straight-bangs' || style === 'knit' || style === 'enamel';
      assert.equal(base, independent ? hair : 'loose');
      await verifyLayer(style, base + '-blink', 1330, 1182);
      await verifyLayer(style, base + '-clean', 1330, 1182);
      const eyes = await loadWhiteEyeShape(style, hair);
      assert.equal(eyes.length, 2);
      for (const { open, closed } of eyes) {
        for (const stroke of [open, closed]) {
          assert.ok(stroke.length >= 2);
          for (const [i, point] of stroke.entries()) {
            assert.ok(point.every(Number.isFinite));
            if (i) assert.ok(point[0] > stroke[i - 1][0], style + '/' + hair);
          }
        }
      }
    }
    if (style === 'original') continue;
    const perHair = style === 'knit' || style === 'enamel';
    if (!perHair) await verifyLayer(style, 'straight-bangs-forelock', 1330, 1182);
    await verifyLayer(style, 'prayer-hands', 1330, 1182);
    await verifyLayer(style, 'plate', 636, 298);
    await verifyLayer(style, 'bottle', 168, 318);
  }
});
