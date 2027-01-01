import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildFiles, envelope, signedPackage } from '../../scripts/release/plugin-dist.mjs';
import { OfficialChannel } from '../../src/core/official-channel.js';
import { PluginManager } from '../../src/main/plugins.js';
import { languageFor, languageOptions } from '../../src/core/locales.js';
import {
  defaults,
  fits,
  footprint,
  onFloor,
  levels,
  flights,
  pieces,
  readLayout,
  views,
  RISE,
  STORE_VERSION,
  LEFT,
  RIGHT,
  REAR,
  entrance,
} from '../../plugins/room/view/layout.js';
import { aperture, steps } from '../../plugins/room/view/stairs.js';
import { slabParts } from '../../plugins/room/view/shell.js';
import { orbitCamera } from '../../plugins/room/view/camera.js';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { arc, transition } from '../../plugins/room/view/motion.js';
import { maxDoorAngle, doorEdge, visitorRoute } from '../../plugins/room/view/entrance.js';
import { pinLayout } from '../../plugins/room/view/travel.js';
import { labels } from '../../plugins/room/view/labels.js';

const legacy = JSON.parse(await fs.readFile(new URL('../fixtures/room-v1.json', import.meta.url), 'utf8'));

// 宿主首次打开和从地图回家的文字一致，切至其他地点时需要各自的本地化状态。
test('探头横条的四个目的地覆盖六种语言，住宅入口文案与宿主一致', () => {
  for (const { locale } of languageOptions()) {
    const text = labels(locale);
    assert.equal(text.loadingHome, languageFor(locale).catalog.messages['plugins.roomLoading']);
    const hints = [text.loadingHome, text.loadingMap, text.loadingMarket, text.loadingRamen];
    assert.equal(new Set(hints).size, 4);
    for (const hint of hints) {
      assert.ok(typeof hint === 'string' && hint.endsWith('…'));
      assert.doesNotMatch(hint, /[0-9]%/);
    }
  }
});

// 无界面测试只检查三层区域、相机与语言，不启动 Electron 或调用系统设备。
test('三层住房区域、家具编号和六语名称齐全，主屋装修入口与设置说明分离', async () => {
  const names = levels.flatMap((row) => row.rooms);
  assert.deepEqual(names, [
    'bed',
    'bath',
    'office',
    'dining',
    'lounge',
    'terrace',
    'entrance',
    'gym',
    'guest',
    'billiards',
    'bar',
    'library',
    'music',
    'garden',
  ]);
  assert.deepEqual(Object.keys(views).sort(), names.slice().sort());
  assert.equal(new Set(pieces.map((p) => p.id)).size, pieces.length);
  assert.equal(pieces.length, 92);
  assert.equal(levels[0].edge - levels[0].glass, 4);
  assert.ok(levels.slice(1).every((row) => row.edge <= levels[0].glass));
  assert.ok(levels[2].edge - levels[2].glass > 3.9);
  assert.equal(RIGHT - LEFT, 17.1);
  const text = await fs.readFile(new URL('../../plugins/room/view/index.html', import.meta.url), 'utf8');
  const tags = [...text.matchAll(/data-(?:label|text)="([^"]+)"/g)].map((m) => m[1]);
  assert.doesNotMatch(text, /<footer|data-area|<nav/);
  assert.doesNotMatch(text, /id="(?:edit|motion|turn|undo|restore|actions|piece)"|aria-keyshortcuts="R"/);
  assert.doesNotMatch(text, /id="decorate"|data-text="locked"/);
  assert.match(text, /id="decorate-hint" data-text="editSetting"/);
  for (const id of ['room-edit', 'room-edit-exit', 'room-piece']) assert.ok(text.includes('id="' + id + '"'));
  for (const { locale } of languageOptions()) {
    const translation = labels(locale);
    for (const key of ['editHint', 'editNudge', 'editSelect', 'editPick', 'editPlace', 'editExit', 'editTransfer', 'editTransferGroup'])
      assert.ok(translation[key], locale + ' ' + key);
    assert.ok(translation.clockAuto && translation.locate && translation.people);
    for (const key of tags) assert.ok(translation[key], locale + ' ' + key);
    for (const p of pieces) assert.ok(translation.names[p.kind], locale + ' ' + p.id);
  }
});

// 楼梯、上下层开口与净空共用坐标；面积相同且没有一块楼板跨过井口。
test('两跑楼梯折返连通，踏步等高、顶面齐平，洞口上下贯通', () => {
  assert.equal(aperture(1), null);
  assert.deepEqual(
    flights.map((f) => [f.from, f.to]),
    [
      [1, 2],
      [2, 3],
    ],
  );
  assert.equal(flights[0].end, flights[1].start);
  for (const f of flights) {
    const treads = steps(f),
      slot = aperture(f.to),
      rect = [LEFT, RIGHT, REAR, levels[f.to - 1].edge];
    assert.equal(treads.at(-1).y, RISE);
    assert.ok(
      treads.every(
        (t, i) =>
          t.y > (treads[i - 1]?.y ?? 0) && t.rise < 0.2 && t.run >= 0.25 && t.z > slot.rear && t.z < slot.front,
      ),
    );
    const parts = slabParts(rect, slot);
    for (const [l, r, b, f] of parts)
      assert.ok(r <= slot.left || l >= slot.right || f <= slot.rear || b >= slot.front);
    const total = parts.reduce((area, [l, r, b, f]) => area + (r - l) * (f - b), 0);
    const expected = (RIGHT - LEFT) * (rect[3] - REAR) - (slot.right - slot.left) * (slot.front - slot.rear);
    assert.ok(Math.abs(total - expected) < 1e-8);
    for (const floor of [f.from, f.to]) {
      const layout = defaults(),
        piece = onFloor(floor).find((p) => p.w < 0.81 && p.d < 0.81);
      for (const z of [-3.73, -1.98, 0.19]) assert.ok(!fits(layout, piece, [f.x, z, 0]));
    }
  }
});

// 模拟不同宽高和四周视角，平面拾取应回到同一楼层的原物件中心。
test('三层全景在窄窗、桌面和宽屏中完整入镜，360° 环绕与楼层投影一致', () => {
  for (const [w, h] of [
    [402, 610],
    [1044, 708],
    [1832, 717],
  ]) {
    const lens = orbitCamera(
      {
        clientWidth: w,
        clientHeight: h,
        // 仅模拟绘图区域，顶部工具栏占据六十个逻辑像素。
        getBoundingClientRect: () => ({ left: 0, top: 60, width: w, height: h }),
      },
      () => {},
    );
    const { camera } = lens;
    camera.aspect = w / h;
    for (const floor of [0, 1, 2, 3]) {
      lens.floor(floor);
      for (let k = 0; k < 9; k++) {
        lens.update();
        for (const l of floor ? [levels[floor - 1]] : levels) {
          const base = (l.id - 1) * RISE;
          if (l.id === 1)
            for (const z of [REAR, entrance.front])
              for (const y of [-0.352, 3.008]) {
                const p = new T.Vector3(entrance.right, y, z).project(camera);
                assert.ok(Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1, '玄关必须完整入镜');
              }
          for (const x of [LEFT, RIGHT])
            for (const [y, z] of [
              [-0.353, REAR],
              [-0.353, l.edge],
              [3, REAR],
              [3, l.glass],
              [1.066, l.edge],
            ]) {
              const projected = new T.Vector3(x, base + y, z).project(camera);
              assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && Math.abs(projected.z) < 1);
            }
        }
        if (floor) {
          const obj = onFloor(floor)[0];
          const p = new T.Vector3(obj.x, (floor - 1) * RISE, obj.z);
          const q = p.clone().project(camera);
          assert.ok(lens.point(((q.x + 1) * w) / 2, 60 + ((1 - q.y) * h) / 2).distanceTo(p) < 1e-6);
        }
        lens.orbit(Math.PI / 4 / 0.00754, 0);
      }
    }
  }
});

// 区分不同楼层的碰撞，地毯可铺在家具下面，楼梯和通道始终保留。
test('旋转会重算占地，冲突、越界、缺失、未知或非法布局不覆盖原存档', () => {
  const layout = defaults();
  assert.deepEqual(readLayout({ version: STORE_VERSION, layout }), layout);
  const chair = pieces.find((p) => p.id === 'seatE');
  const stool = pieces.find((p) => p.id === 'stool');
  assert.ok(fits(layout, chair, [chair.x, chair.z, 2]));
  const table = pieces.find((p) => p.id === 'table');
  assert.deepEqual(footprint(table, [0, 0, 1]), [0, 0, table.d, table.w]);
  assert.equal(fits(layout, table, [table.x, table.z, 1]), false);
  assert.ok(fits(layout, stool, [4.3, 2.115, 0]));
  for (const pose of [
    [0, 3.65, 0],
    [0, 8, 0],
    [0, -3, 0],
    [7.149, -1.08, 0],
    layout.bed,
    layout.table,
    [NaN, 1, 0],
    [0, 0, -1],
    [0, 0, 1.5],
    [0, 0, 5],
    ['2', 1, 1],
    null,
  ]) {
    assert.equal(fits(layout, stool, pose), false);
    assert.throws(() => readLayout({ version: STORE_VERSION, layout: { ...layout, stool: pose } }));
  }
  for (const v of [
    {},
    { version: STORE_VERSION + 1, layout },
    { version: 1, layout },
    { version: STORE_VERSION, layout: {} },
    { version: STORE_VERSION, layout: { ...layout, alien: [0, 0, 0] } },
  ])
    assert.throws(() => readLayout(v));
  assert.deepEqual(layout, defaults());
});

// 夹具来自上版发布的默认户型，手工移动过的家具保留朝向，只有阳台整体外移。
test('旧版首发和个性化存档可迁移，异常旧档不会被替换', () => {
  assert.deepEqual(readLayout(legacy), defaults());
  const custom = structuredClone(legacy);
  custom.layout.seatE[2] = 3;
  custom.layout.telescope = [1.08, 4.451, 2];
  const pristine = structuredClone(custom),
    migrated = readLayout(custom);
  for (const [id, [x, z, r]] of Object.entries(custom.layout))
    assert.deepEqual(migrated[id], [x, z > 2.9 ? z + 1.25 : z, r]);
  assert.deepEqual(custom, pristine);
  assert.deepEqual(readLayout({ version: STORE_VERSION, layout: migrated }), migrated);
  migrated.seatE[2] = 0;
  assert.deepEqual(custom, pristine);
  for (const position of [[0, -3, 0], [5, 5, 1], [1, 1, 7], custom.layout.bed]) {
    const damaged = structuredClone(legacy);
    damaged.layout.telescope = position;
    assert.throws(() => readLayout(damaged));
  }
});

// 真实签名封装、验签安装和离线重启均使用临时数据，视图试运行另由无头专项覆盖。
test('小屋独立签名、版本限制、侧栏启停、升级和保留存档重装', async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'dg-room-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const input = await buildFiles('room');
  assert.equal(input.kind, 'view');
  const pkg = signedPackage(privateKey, input, '1.11.0');
  const config = {
    publicKey: publicKey.export({ format: 'pem', type: 'spki' }),
    baseURL: 'https://room.invalid/',
    catalog: envelope(privateKey, 'index', { revision: 1, entries: [pkg.signed] }),
  };
  const id = 'official.room';
  // 包与宿主的边界来自 manifest 和当前收录的模块，不能把更新写死为小于当前版本。
  const host = JSON.parse(await fs.readFile(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.equal(host.dependencies?.three, undefined);
  const expected = new OfficialChannel(config, { hostVersion: '1.11.0', directory });
  const altered = Buffer.from(pkg.bytes);
  altered[altered.length - 1] ^= 1;
  await assert.rejects(expected.open(pkg.signed, altered));
  const opened = await expected.open(pkg.signed, pkg.bytes);
  assert.equal(opened.manifest.version, input.manifest.version);
  assert.equal(opened.view.has('index.html'), true);
  // 两个进程不能共享页面上下文，签名插件必须自带同一份样式和两张轻量图片。
  const loadingCss = await fs.readFile(new URL('../../src/renderer/room-loading.css', import.meta.url));
  assert.deepEqual(opened.view.get('room-loading.css'), loadingCss);
  assert.equal(opened.view.get('decoration/furniture.webp').toString('ascii', 8, 12), 'WEBP');
  for (const file of ['loading/dragon.webp', 'loading/blink.webp']) {
    assert.equal(opened.view.get(file).toString('ascii', 8, 12), 'WEBP');
    assert.ok(opened.view.get('room.css').toString().includes(file));
  }
  for (const [file, source] of opened.view) {
    if (!file.endsWith('.js') || file.startsWith('vendor/')) continue;
    for (const match of source.toString().matchAll(/(?:from\s+|import\(\s*)['"]([^'"]+)['"]/g)) {
      // 子目录按发起模块的位置解析相对路径，路径不能越过已验签的视图根目录。
      assert.match(match[1], /^\.{1,2}\//);
      const resolved = path.posix.join(path.posix.dirname(file), match[1]);
      assert.ok(
        !resolved.startsWith('../') && opened.view.has(resolved),
        file + ' 引用不存在的模块 ' + match[1],
      );
    }
  }
  const old = new OfficialChannel(config, { hostVersion: '1.10.7', directory });
  assert.equal(old.entries.has(id), false);
  await assert.rejects(old.open(pkg.signed, pkg.bytes));
  const mirror = path.join(directory, 'mirror');
  await fs.mkdir(mirror);
  await fs.writeFile(path.join(mirror, pkg.info.sha256 + '.zip'), pkg.bytes);
  // 主程序只认识独立页面和 JSON 快照，不导入模型实现。
  async function start() {
    const channel = new OfficialChannel(config, { hostVersion: '1.11.0', directory, mirror });
    channel.manual = true;
    const host = {
      // 测试替身不挂载真实菜单。
      primary: { updateMenu() {} },
      pets: new Map(),
      monitor: { directory, settings: {} },
      moduleHost: {
        // 关闭时不创建或销毁桌面窗口。
        close() {},
        // 仅校验签名资源与旧档，不展示原生视图。
        probe: async (plugin) => {
          assert.ok(plugin.view.get('vendor/three.module.min.js').includes('The MIT License'));
          for (const file of [
            'scene',
            'stairs',
            'camera',
            'city',
            'studio',
            'leisure',
            'outdoors',
            'optics',
            'atmosphere',
            'motion',
            'entrance',
            'district',
            'market',
            'ramen',
            'shops',
            'travel',
          ])
            assert.ok(plugin.view.has(file + '.js'));
          for (const id of [
            'dragon-girl',
            'da-fei-yu',
            'jiqi-cat',
            'claude-girl',
            'doubao-girl',
            'glm-girl',
            'kimi-girl',
            'grok-girl',
            'qwen-girl',
          ]) {
            assert.ok(plugin.view.has('actors/' + id + '.js'));
            assert.ok(plugin.view.has('portraits/' + id + '.webp'));
          }
          return {};
        },
      },
    };
    const manager = new PluginManager(host, null, channel);
    await manager.start();
    assert.deepEqual(manager.store.warnings, []);
    return manager;
  }
  const first = await start();
  t.after(() => first.stop());
  assert.equal(first.roomShortcut(), null);
  await first.command('install', { id });
  assert.equal(first.roomShortcut().id, id);
  const save = { version: STORE_VERSION, layout: defaults() };
  save.layout.telescope[2] = 1;
  await first.store.saveView(first.store.items.get(id), save);
  await first.command('toggle', { id, enabled: false });
  assert.equal(first.roomShortcut(), null);
  await first.command('toggle', { id, enabled: true });
  const nextInput = await buildFiles('room');
  // 模拟下一补丁版本，避免以后正常升级时倒退版本。
  const nextVersion = nextInput.manifest.version.replace(/\d+$/, (n) => String(Number(n) + 1));
  nextInput.manifest.version = nextVersion;
  nextInput.files.set('manifest.json', Buffer.from(JSON.stringify(nextInput.manifest)));
  const newer = signedPackage(privateKey, nextInput, '1.11.0');
  await fs.writeFile(path.join(mirror, newer.info.sha256 + '.zip'), newer.bytes);
  config.catalog = envelope(privateKey, 'index', { revision: 2, entries: [newer.signed] });
  await fs.writeFile(path.join(mirror, 'catalog.json'), JSON.stringify(config.catalog));
  await first.updater.check();
  assert.equal(first.store.items.get(id).pkg.manifest.version, nextVersion);
  const second = await start();
  t.after(() => second.stop());
  assert.deepEqual(second.store.items.get(id).state.save, save);
  assert.equal(second.roomShortcut().id, id);
  await second.command('remove', { id, keepData: true });
  assert.equal(second.roomShortcut(), null);
  await second.command('install', { id });
  assert.deepEqual(second.store.items.get(id).state.save, save);
});

// 逐角度测量整个门扇到门内接待点、门外等候点的净距；开到位后完整路线可供交互逻辑复用。
test('访客可从电梯到户门等候，开门扫掠不经过两人，通向客厅的走廊及平台不能摆家具', () => {
  const { width, doorX, doorZ, host, waiting, passage, landing } = entrance;
  assert.deepEqual(visitorRoute, [entrance.lift, waiting, entrance.threshold, entrance.inside, landing]);
  assert.ok(entrance.inside[1] - 0.29 > passage[0] && entrance.inside[1] + 0.29 < passage[1]);
  const hinge = [doorX + width / 2, doorZ];
  assert.deepEqual(doorEdge(0), [hinge[0] - width, doorZ]);
  for (let i = 0; i <= 180; i++) {
    const [x, z] = doorEdge((i * maxDoorAngle) / 180);
    assert.ok(Math.abs(Math.hypot(x - hinge[0], z - hinge[1]) - width) < 1e-6);
    for (let j = 0; j <= 50; j++) {
      const dx = hinge[0] + ((x - hinge[0]) * j) / 50,
        dz = hinge[1] + ((z - hinge[1]) * j) / 50;
      for (const [u, v] of [host, waiting]) assert.ok(Math.hypot(dx - u, dz - v) > 0.458);
    }
  }
  assert.ok(doorEdge(maxDoorAngle)[0] > doorX + width / 2);
  const stool = pieces.find((p) => p.id === 'stool');
  for (const [x, z] of visitorRoute) assert.equal(fits({}, stool, [x, z, 0]), false);
});

// 连点变焦从原目标继续，拖拽可中止，慢帧下也不能一次从头跳到尾。
test('四个相机操作有中间帧，回正走最短角度，手动接管不会继续旧过渡', () => {
  const steps = [];
  const frame = transition(540, (v) => steps.push(v));
  for (const now of [1, 1001, 2001, 3001, 4001]) frame(now);
  assert.ok(steps[0] > 0 && steps[0] < 0.05 && steps[1] < 0.5 && steps.at(-1) === 1);
  assert.ok(Math.abs(arc(2 * Math.PI * 7 - 0.102, 0.043) - 0.145) < 1e-8);
  const lens = orbitCamera({ clientWidth: 1035, clientHeight: 668 }, () => {});
  lens.camera.aspect = 1035 / 668;
  lens.floor(1);
  const initial = lens.camera.position.clone();
  // 从相机三维位置反推真实取景距离。
  const range = () => lens.camera.position.distanceTo(lens.target);
  const start = range();
  let tick = 0;
  // 手动推动镜头的时间轴，不读取系统刷新率。
  function advance() {
    lens.advance((tick += 16));
    lens.update();
  }
  // 到达终点后不应再请求帧。
  function settle() {
    for (let i = 0; i < 41 && lens.moving; i++) advance();
    assert.equal(lens.moving, false);
  }
  lens.zoomBy(1.2);
  advance();
  assert.ok(range() < start && range() > start / 1.2);
  lens.zoomBy(1.2);
  settle();
  assert.ok(Math.abs(range() - start / 1.44) < 1e-5);
  lens.zoomBy(1 / 1.44);
  settle();
  assert.ok(Math.abs(range() - start) < 1e-5);
  lens.top(true);
  advance();
  assert.equal(lens.moving, true);
  lens.pan(84, 5);
  assert.equal(lens.moving, false);
  const paused = lens.target.clone();
  advance();
  assert.ok(paused.equals(lens.target));
  lens.orbit(158, 29);
  lens.update();
  assert.ok(initial.distanceTo(lens.camera.position) > 3);
  lens.home(true);
  advance();
  assert.ok(lens.moving);
  settle();
  assert.ok(initial.distanceTo(lens.camera.position) < 0.0001);
});

// 超窄窗口、长语言和相机接近侧面时，三个按钮可以在同一个投影点上下排开。
test('地图地点标签不会重叠、越过画布或落在镜头按钮下方', () => {
  for (const width of [321, 396, 724, 1228])
    for (const y of [-12, 124, 307, 515]) {
      const height = 508;
      const pins = pinLayout(
        [136, 181, 126].map((w, i) => ({ x: width - 9 + i * 7, y: y + i * 2, width: w, height: 36 })),
        width,
        height,
      );
      for (const [i, p] of pins.entries()) {
        assert.ok(p.x >= p.width / 2 && p.x + p.width / 2 <= width);
        assert.ok(p.y >= p.height + 10 && p.y <= height);
        if (Math.abs(p.y - height / 2) < 96) assert.ok(p.x + p.width / 2 < width - 45);
        for (const q of pins.slice(i + 1))
          assert.ok(Math.abs(p.x - q.x) > (p.width + q.width) / 2 || Math.abs(p.y - q.y) > p.height + 6);
      }
    }
});
