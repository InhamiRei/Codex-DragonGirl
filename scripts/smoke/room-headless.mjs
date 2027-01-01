import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { chromium } from 'playwright';
import { buildFiles, envelope, signedPackage } from '../release/plugin-dist.mjs';
import { OfficialChannel } from '../../src/core/official-channel.js';
import { checkWalkways } from './room-walkways.mjs';
import { checkTransitions } from './room-loading.mjs';
import { checkRoomNavigation } from './room-dashboard.mjs';
import { orbitCamera } from '../../plugins/room/view/camera.js';
import * as T from '../../plugins/room/view/vendor/three.module.min.js';
import { readLayout, defaults, RISE, onFloor, STORE_VERSION } from '../../plugins/room/view/layout.js';
import { homeFloors } from '../../plugins/room/view/decoration/placement.js';
import { defaultMounts } from '../../plugins/room/view/decoration/mounts.js';

// 只在静音无界面内核运行，禁止继承调试器和系统桌面。
if (process.env.PWDEBUG) throw Error('仅支持静默无头检查');
// 分组方便只重验本轮受影响的独立场景，默认覆盖完整路径。
const suite = process.argv[2] ?? 'all';
const cityGroups = [
  'venues',
  'city-angles',
  'city-journeys',
  'city-map',
  'city-input',
  'city-animation',
  'city-faults',
  'city-geometry',
  'city-bench',
  'city-frames',
];
assert.ok(
  [
    ...cityGroups,
    'all',
    'home',
    'map',
    'city',
    'ramen',
    'market',
    'entry',
    'paths',
    'street',
    'life',
    'loading',
    'profiles',
    'carousel',
    'wardrobe',
    'fallback',
    'residents',
    'journey',
    'repaint',
    'poses',
    'shopping',
    'outings',
    'housework',
    'companions',
    'commands',
    'interaction',
    'interaction-input',
    'interaction-locales',
    'follow',
    'decoration',
    'seams',
    'timing',
    'longLife',
    'performance',
    'smooth',
    'camera',
    'nameplates',
    'sequences',
    'sightlines',
    'survey',
    'gymVisits',
  ].includes(suite),
);
// 完整入口和两个可独立计时的分组共用触摸模拟、冻结时钟与签名包。
const interaction = ['interaction', 'interaction-input', 'interaction-locales'].includes(suite);
const directory = process.env.DG_ROOM_SHOTS;
if (directory) await fs.mkdir(directory, { recursive: true });
const appVersion = '1.11.0',
  origin = 'https://room.invalid/';
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const input = await buildFiles('room');
// 性能对照只允许读取指定的旧版代码副本。旧版也须经打包、临时签名和相同的官方通道回读。
const reference = suite === 'performance' && process.env.DG_ROOM_REFERENCE;
if (reference) {
  const files = new Map();
  for (const side of ['package', 'view']) {
    const dir = path.join(reference, side);
    for (const relative of await fs.readdir(dir, { recursive: true })) {
      const file = path.join(dir, relative);
      if ((await fs.lstat(file)).isFile())
        files.set(
          (side === 'view' ? 'view/' : '') + relative.split(path.sep).join('/'),
          await fs.readFile(file),
        );
    }
  }
  // 与打包器一致，带上宿主共用的加载样式和当时引擎的许可。
  files.set('view/room-loading.css', input.files.get('view/room-loading.css'));
  const key = 'view/vendor/three.module.min.js';
  const license = await fs.readFile(path.join(reference, 'LICENSE-three.txt'), 'utf8');
  files.set(key, Buffer.concat([Buffer.from('/*\n' + license + '\n*/\n'), files.get(key)]));
  input.files = files;
  input.manifest = JSON.parse(files.get('manifest.json'));
  assert.equal(input.manifest.id, 'official.room');
  assert.equal(input.manifest.version, '1.3.2');
}
const pkg = signedPackage(privateKey, input, appVersion);
if (reference) assert.equal(pkg.info.sha256, process.env.DG_ROOM_REFERENCE_HASH);
const config = {
  publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
  catalog: envelope(privateKey, 'index', { revision: 1, entries: [pkg.signed] }),
};
const channel = new OfficialChannel(config, { hostVersion: appVersion, directory: '.' });
const { view } = await channel.open(pkg.signed, pkg.bytes);
const old = JSON.parse(
  await fs.readFile(new URL('../../tests/fixtures/room-v1.json', import.meta.url), 'utf8'),
);
const types = {
  html: 'text/html', css: 'text/css', js: 'text/javascript', webp: 'image/webp',
  wav: 'audio/wav', mp3: 'audio/mpeg',
};
// 默认使用 Chromium 的图形后端。macOS 可额外指定 Metal，对比同分辨率下的真实 GPU 和软件光栅化。
const metal = process.env.DG_ROOM_METAL === '1';
const retina = Boolean(process.env.DG_ROOM_RETINA);
if (metal) assert.equal(process.platform, 'darwin', 'Metal 专项检查仅适用于 macOS');
const browser = await chromium.launch({
  headless: true,
  args: [
    '--mute-audio',
    '--disable-audio-output',
    '--disable-notifications',
    // 仅让 WebGL 走 Metal，普通网页的按钮阴影保持确定性光栅化，避免重新分块时出现色阶偏差。
    ...(metal ? ['--enable-gpu', '--use-angle=metal'] : []),
    ...(retina || metal ? ['--disable-gpu-rasterization'] : []),
  ],
});
const errors = [];
try {
  if (['all', 'home', 'loading'].includes(suite))
    await checkRoomNavigation(
      browser,
      path.resolve(process.env.DG_ROOM_APP ?? '.'),
      input.manifest,
      directory,
    );
  const page = await browser.newPage({
    viewport: { width: 1060, height: 765 },
    deviceScaleFactor: retina ? 2 : 1,
    // 在城市入口、服装栏和互动用例中模拟触控，不访问桌面设备。
    hasTouch: interaction || ['city-input', 'wardrobe'].includes(suite),
    serviceWorkers: 'block',
    offline: true,
  });
  page.setDefaultTimeout(23000);
  page.on('pageerror', (error) => {
    console.error(error.message);
    errors.push(error.message);
  });
  // 非法顶点可能只触发渲染库日志，和脚本错误一样判为失败。
  page.on('console', (msg) => {
    if (msg.type() === 'warning' && /GL_INVALID|Framebuffer is incomplete|NaN/.test(msg.text()))
      errors.push(msg.text());
    if (msg.type() === 'error') {
      const error = msg.text().slice(0, 2500);
      if (!errors.includes(error)) console.error(error);
      errors.push(error);
    }
  });
  // 监听动态赋值，包括指针移开后马上被删除的 title。文档标题与读屏名称不受影响。
  if (!reference)
    await page.addInitScript(() => {
      const titles = new MutationObserver(([record]) => {
        console.error('小屋写入了悬停提示 ' + (record.target.id || record.target.tagName));
      });
      titles.observe(document, { attributes: true, attributeFilter: ['title'], subtree: true });
    });
  // 仅接收签名包内的资源，禁止任何网络访问和源码目录回退。
  await page.route('**/*', (route) => {
    const url = route.request().url(),
      file = url.slice(origin.length);
    if (!url.startsWith(origin) || !view.has(file)) return route.abort();
    return route.fulfill({
      contentType: types[file.split('.').at(-1)],
      body: view.get(file),
      headers: {
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; media-src 'self'",
      },
    });
  });
  // 只模拟隔离视图的宿主接口，临时页面存储与用户数据没有关联。
  await page.addInitScript(
    // 按当前分组决定是否固定生活时钟。
    (freeze) => {
      if (freeze && !sessionStorage.getItem('fixedTime'))
        sessionStorage.setItem('fixedTime', '1780286460000');
      // 无头时钟只改变应用读取的实时时间。请求动画帧和 WebGL 调度使用真实时钟。
      if (sessionStorage.getItem('fixedTime')) {
        window.roomTime = Number(sessionStorage.getItem('fixedTime'));
        // 只冻结测试页的作息时钟，真实绘制帧仍由内核调度。
        Date.now = () => window.roomTime;
      }
      window.officialPlugin = {
        // 初始化时只读取临时页面数据。
        load: async () => ({
          locale: sessionStorage.getItem('locale') ?? 'zh-CN',
          probe: sessionStorage.getItem('probe') === 'yes',
          visible: true,
          dark: false,
          save: JSON.parse(sessionStorage.getItem('save')),
          settings: JSON.parse(sessionStorage.getItem('settings')) ?? {},
          volume: 0,
        }),
        // 偏好只写入临时页面，可模拟宿主拒绝保存的情况。
        preference: async (key, value) => {
          if (window.rejectPreference) throw Error('模拟偏好写入失败');
          const values = JSON.parse(sessionStorage.getItem('settings')) ?? {};
          sessionStorage.setItem('settings', JSON.stringify({ ...values, [key]: value }));
        },
        // 记录插件交来的完整快照。
        save: async (data) => {
          if (window.rejectSave) throw Error('模拟写入失败');
          sessionStorage.setItem('save', JSON.stringify(data));
          window.writeCount = (window.writeCount ?? 0) + 1;
        },
        // 保留可见性回调，用于模拟挂载和恢复。
        onState: (listener) => {
          window.setState = listener;
        },
        // 仅记录隔离页已交接，首帧需另外检查。
        ready: async () => {
          document.body.dataset.ready = 'true';
        },
        // 测试关闭意图，不会退出本机应用。
        close: () => {
          window.closedByUser = true;
        },
      };
    },
    [
      ...cityGroups,
      'home',
      'all',
      'entry',
      'map',
      'city',
      'ramen',
      'market',
      'street',
      'life',
      'loading',
      'journey',
      'residents',
      'interaction',
      'interaction-input',
      'interaction-locales',
      'follow',
      'decoration',
      'wardrobe',
    ].includes(suite),
  );
  // 必须等待实际绘制和桥接握手完成。
  async function ready() {
    await page.waitForSelector('body[data-ready=true]');
    await page.waitForSelector('#travel', { state: 'hidden' });
    assert.equal(await page.locator('#warning').isVisible(), false);
    assert.equal(await page.locator('[data-level]').count(), 4);
    assert.equal(await page.locator('footer,[data-area]').count(), 0);
    if (!reference) assert.equal(await page.locator('[title],svg title').count(), 0);
  }
  // 检查画布实际像素及布局，截图只取无头页面。
  async function capture(name) {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    const size = await page.evaluate(() => [
      document.body.scrollWidth,
      innerWidth,
      document.body.scrollHeight,
      innerHeight,
    ]);
    assert.ok(size[0] <= size[1] && size[2] <= size[3], name + ' 发生溢出');
    if (directory) console.log('检查画面', name, new Date().toISOString());
    return page.screenshot({ ...(directory ? { path: path.join(directory, name + '.png') } : {}) });
  }
  // 从米制坐标投影到临时页面，再通过真实的指针接口点选；无须访问插件内的场景对象。
  async function project(floor, x, z, h = 0, editing = false, top = true) {
    const box = await page.locator('#apartment').evaluate((canvas) => {
      const { x, y, width, height } = canvas.getBoundingClientRect();
      return { x, y, width, height, clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight,
        panel: document.getElementById('room-edit-panel').offsetHeight };
    });
    const lens = orbitCamera(box, () => {});
    lens.camera.aspect = box.clientWidth / box.clientHeight;
    lens.floor(floor);
    if (editing) lens.previewHeight(box.clientHeight - box.panel);
    lens.edit(editing);
    if (top) lens.top();
    const p = new T.Vector3(x, Math.max(0, floor - 1) * RISE + h, z).project(lens.camera);
    return [box.x + (1 + p.x) * box.width * 0.5, box.y + (1 - p.y) * box.height * 0.5];
  }
  // 保存由模拟宿主接收，与当前选择及视角无关。
  const saved = () => page.evaluate(() => JSON.parse(sessionStorage.getItem('save')));
  // 验证视图和按钮选中状态同步。
  async function verifyFloor(id) {
    assert.equal(await page.getAttribute('body', 'data-floor'), String(id));
    assert.equal(await page.getAttribute('[data-level="' + id + '"]', 'aria-pressed'), 'true');
    assert.equal(await page.locator('#piece,#edit,#turn,#undo,#motion').count(), 0);
    assert.equal(await page.locator('#decorate').count(), 0);
  }
  // 同屏验证画布确实占满底部，键盘和点击都不会再产生紫色描边。
  async function verifyEdges() {
    const edges = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      const s = getComputedStyle(canvas);
      return [
        s.outlineStyle,
        s.boxShadow,
        s.borderWidth,
        canvas.getBoundingClientRect().bottom,
        innerHeight,
        document.querySelector('main').getBoundingClientRect().left,
      ];
    });
    assert.deepEqual(edges.slice(0, 3), ['none', 'none', '0px']);
    assert.equal(edges[3], edges[4]);
    assert.equal(edges[5], 0);
  }
  // 高分屏冷启动时在导航提交后直接监听就绪，不等到首批图形指令已排队才安装观察者。
  // 保留完整的载入和可见性断言，另记录两次帧回调，区分视图握手与图形后端的首次合成。
  if (retina) {
    await page.addInitScript(() => {
      const times = (window.startupTimes = {});
      const observer = new MutationObserver(() => {
        if (document.body?.dataset.ready !== 'true') return;
        observer.disconnect();
        times.ready = performance.now();
        requestAnimationFrame(() => {
          times.first = performance.now();
          requestAnimationFrame(() => {
            times.second = performance.now();
          });
        });
      });
      observer.observe(document, { attributes: true, attributeFilter: ['data-ready'], subtree: true });
    });
  }
  if (
    ['performance', 'smooth', 'city-journeys', 'city-frames', 'city-animation', 'city-bench'].includes(suite)
  ) {
    const { instruments } = await import('./room-living.mjs');
    if (suite === 'city-frames') {
      const { viewMeter } = await import('./room-city.mjs');
      await page.addInitScript(viewMeter);
    }
    if (process.env.DG_TRACE_RESOURCES === '1') {
      const { recordAllocations } = await import('./room-city.mjs');
      await page.addInitScript(recordAllocations);
    }
    await page.addInitScript(instruments);
  }
  // 在隔离页模拟内核禁用工作线程，回退路径仍必须显示真实模型和读档画面。
  if (suite === 'fallback')
    await page.addInitScript(() => {
      window.modelAttempts = 0;
      window.Worker = class {
        // 只有此用例阻止临时页启动离线建模线程。
        constructor() {
          window.modelAttempts++;
          throw new DOMException('本页禁用工作线程', 'NotSupportedError');
        }
      };
    });
  if (['profiles', 'residents', 'wardrobe'].includes(suite)) {
    // 记录真正从后台建模器返回的骨架和动画，防止加载失败后在主线程悄悄降级。
    await page.addInitScript(() => {
      window.modelReport = [];
      const Base = window.Worker;
      window.Worker = class extends Base {
        // 只监听临时视图里的 Worker 消息，不更改数据。
        constructor(...args) {
          super(...args);
          this.addEventListener('message', ({ data }) =>
            window.modelReport.push([data?.name, data?.meshes?.length, data?.clips?.length]),
          );
        }
      };
    });
  }
  await page.goto(origin + 'index.html', { waitUntil: retina ? 'commit' : 'load' });
  await ready();
  if (retina) {
    await page.waitForLoadState('load');
    await page.waitForFunction(() => window.startupTimes.second > 0);
    const times = await page.evaluate(() => window.startupTimes);
    console.log('高分屏初次就绪和帧时刻（毫秒）', times);
    assert.ok(times.ready < 23000 && times.first >= times.ready && times.second > times.first);
    assert.ok(times.second - times.ready < 23000, '图形后端首次合成超过 23 秒');
  }
  if (!reference) await verifyFloor(1);
  if (interaction) {
    const { checkInteraction } = await import('./room-interaction.mjs');
    await checkInteraction({ page, ready, project, saved, view, suite });
    assert.deepEqual(errors, []);
    console.log(suite, '无头验收通过', pkg.info.sha256);
  }
  if (suite === 'follow') {
    const { checkFollow } = await import('./room-follow.mjs');
    await checkFollow({ page, ready, saved });
    assert.deepEqual(errors, []);
    console.log('跟随选择、跨层定位、店员交班及闲置回归通过', pkg.info.sha256);
  }
  if (suite === 'decoration') {
    const measure = process.env.DG_ROOM_EDIT_ENTRY === '1';
    if (measure) {
      const { measureEntry } = await import('./room-decoration-entry.mjs');
      await measureEntry({ page, project });
    } else {
      const { checkDecoration } = await import('./room-decoration.mjs');
      const { checkEditView } = await import('./room-edit-view.mjs');
      await checkDecoration({ page, ready, project, saved, verifyFloor, capture: directory && capture,
        checkEditView: (page) => checkEditView(page, directory && capture) });
    }
    assert.deepEqual(errors, []);
    console.log(measure ? '主屋装修入场测量完成' : '装修、跨层、草稿、保存失败恢复、新布局试用与通行检查通过', pkg.info.sha256);
  }
  if (['profiles', 'residents', 'wardrobe'].includes(suite)) {
    const results = await page.evaluate(() => window.modelReport);
    console.log('首个建模任务', results);
    assert.ok(results[0]?.[0] === 'DragonGirl' && results[0][1] > 12 && results[0][2] >= 9);
  }
  // 需要检验手动光照的分组从真实设置入口开启。默认自动时段由 timing 和 profiles 独立验收。
  if (
    [...cityGroups, 'all', 'entry', 'home', 'map', 'city', 'ramen', 'market', 'street', 'life'].includes(
      suite,
    )
  ) {
    await page.click('#prefs');
    await page.click('[data-clock="custom"]');
    await page.click('#close-settings');
    await page.click('#day');
  }
  // 用实际绘制画布回读后端和缓冲分辨率。指定设备验证时，静默回落到软件绘制也应报告失败。
  if (metal || retina || cityGroups.includes(suite)) {
    const output = await page.evaluate(() => {
      const canvas = document.querySelector('#apartment'),
        gl = canvas.getContext('webgl2');
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return {
        driver: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown',
        width: gl.drawingBufferWidth,
        height: gl.drawingBufferHeight,
        css: [canvas.clientWidth, canvas.clientHeight],
      };
    });
    console.log('实际图形后端和画布', output);
    if (metal) assert.match(output.driver, /Metal/);
    if (retina)
      assert.deepEqual(
        [output.width, output.height],
        output.css.map((n) => n * 2),
      );
  }
  // 扩建专项通过实际签名包完成，每组都沿用同一套离线、静音的用户数据副本。
  if (cityGroups.includes(suite)) {
    const { checkCity } = await import('./room-city.mjs');
    await checkCity({
      page,
      origin,
      arrived,
      capture,
      saved,
      ready,
      errors,
      pkg,
      suite,
      metal,
      retina,
      directory,
      view,
    });
    assert.deepEqual(errors, []);
    console.log('城市专项通过', suite, pkg.info.sha256);
  }
  // 住宅分组不需要先访问城市，保证首帧不受地图和商铺资源影响。
  async function homeSuite() {
    const first = await capture('all');
    assert.ok(first.length > 30000, '画布没有足够的渲染内容');
    await page.locator('#apartment').focus();
    await verifyEdges();
    const box = await page.locator('#apartment').boundingBox();
    // 真实的四个按钮均需经过中间姿态；切到减弱动态效果后再核对精确落点。
    async function settle() {
      await page.waitForFunction(() => !document.querySelector('canvas').hasAttribute('data-moving'));
    }
    for (const id of ['plus', 'minus', 'top', 'home']) {
      const moving = await page.locator('#' + id).evaluate((button) => {
        button.click();
        return document.querySelector('canvas').dataset.moving;
      });
      assert.equal(moving, 'true', id + ' 没有开始动画');
      await settle();
    }
    // 首层门扇可点开、点击门垫关上，开合与镜头操作都不修改存档。
    const doorway = await project(1, 10.57, -0.432, 1.13, false, false);
    await page.mouse.move(...doorway);
    assert.equal(await page.getAttribute('#apartment', 'data-action'), 'door');
    await page.mouse.click(...doorway);
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'true');
    await page.waitForSelector('canvas:not([data-swing])');
    const opened = await capture('opened');
    assert.notDeepEqual(opened, first);
    await page.keyboard.press('f');
    await page.waitForSelector('canvas:not([data-swing])');
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'false');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.click('#top');
    assert.equal(await page.getAttribute('#apartment', 'data-moving'), null);
    const mat = await project(1, 10.57, -1.216, 0.06);
    await page.mouse.click(...mat);
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'true');
    await page.mouse.click(...mat);
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'false');
    assert.deepEqual(readLayout(await saved()), defaults());
    await page.click('#home');
    // 连击门把的第二次可能穿过已打开的门洞。仍应只开一次并对准门外的等候区。
    await page.mouse.dblclick(...doorway);
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'true');
    const nearOpen = await capture('entry-open');
    assert.ok(!nearOpen.equals(opened), '入口没有拉近');
    await page.keyboard.press('f');
    const nearClosed = await capture('entry-close');
    assert.ok(!nearClosed.equals(nearOpen) && !nearClosed.equals(first));
    await page.click('#home');
    // 等候区对准户门，走廊另一端对准电梯。两处都需要与实体门的对应镜头逐像素相符。
    // 默认透视会先碰到户门。俯视时射线直达门垫之外的空地，不误触门把。
    await page.click('#top');
    const queueFloor = await project(1, 10.59, -2.263, 0);
    await page.mouse.move(...queueFloor);
    assert.notEqual(await page.getAttribute('#apartment', 'data-action'), 'door');
    await page.mouse.dblclick(...queueFloor);
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'false');
    const hall = await capture('entry-hall');
    assert.ok(hall.equals(nearClosed), '访客等候区与户门应聚焦同一区域');
    await page.click('#home');
    await page.mouse.dblclick(...(await project(1, 10.59, -4.317, 0, false, false)));
    const corridorEnd = await capture('entry-end');
    assert.ok(!corridorEnd.equals(hall), '远端应聚焦电梯');
    await page.click('#home');
    const elevator = await project(1, 10.63, -5.476, 1.29, false, false);
    await page.mouse.move(...elevator);
    assert.equal(await page.getAttribute('#apartment', 'data-action'), 'lift');
    await page.mouse.dblclick(...elevator);
    assert.ok(corridorEnd.equals(await capture('entry-lift')), '走廊深处与电梯门应聚焦同一区域');
    assert.equal(await page.getAttribute('#apartment', 'data-door-open'), 'false');
    assert.equal(await page.getAttribute('#apartment', 'data-lift-floor'), '30');
    await page.click('#home');
    if (suite === 'entry') return;
    // 拖动期间与停止后的同一帧必须完全相同，包括镜面和环境遮蔽。
    await page.mouse.move(126, 351);
    await page.mouse.down();
    await page.mouse.move(174, 361);
    const held = await capture('moving');
    await page.mouse.up();
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 228)));
    const stopped = await capture('settled');
    assert.ok(held.equals(stopped), '视角静止后不应改变材质和光效');
    await page.click('#home');
    // 真实房间的环绕、平移与双击聚焦。所有输入只投递到无界面页面。
    await page.mouse.move(112, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(520, box.y + box.height / 2, { steps: 3 });
    await page.mouse.up();
    assert.notDeepEqual(await capture('reverse'), first);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(428, box.y + box.height * 0.469);
    await page.mouse.up({ button: 'right' });
    await page.mouse.wheel(0, -125);
    await page.click('#home');
    await page.mouse.dblclick(...(await project(1, 3.31, 1.24, 0.41, false, false)));
    assert.notDeepEqual(await capture('sofa'), first);
    if (directory) {
      for (const [name, x, z] of [
        ['bed', -4.88, -3.87],
        ['deck', 0.6, 5.751],
      ]) {
        await page.click('#home');
        await page.mouse.dblclick(...(await project(1, x, z, 0.22, false, false)));
        await capture(name);
      }
    }
    for (const [floor, mode] of [
      [1, 'golden'],
      [1, 'night'],
      [2, 'day'],
      [3, 'day'],
      [0, 'golden'],
      [0, 'night'],
    ]) {
      await page.click('[data-level="' + floor + '"]');
      await verifyFloor(floor);
      await page.click('#' + mode);
      const frame = await capture('level-' + floor + '-' + mode);
      assert.ok(frame.length > 30000);
      assert.notDeepEqual(frame, first);
    }
    if (directory) {
      // 低角度与拉近检查供人工核对玻璃反射、地平线和分区遮挡。
      for (const [floor, room, x, z, mode] of [
        [2, 'gym', -4.801, -1.418, 'day'],
        [2, 'game', 1.81, 1.19, 'golden'],
        [3, 'library', -4.423, -3.311, 'day'],
        [3, 'piano', 2.59, -2.964, 'golden'],
        [3, 'garden', -0.264, 1.61, 'night'],
      ]) {
        await page.click('[data-level="' + floor + '"]');
        await page.click('#' + mode);
        await page.mouse.dblclick(...(await project(floor, x, z, 0, false, false)));
        await capture(room);
      }
      await page.click('[data-level="1"]');
      await page.mouse.move(163, 401);
      await page.mouse.down();
      await page.mouse.move(165, 305);
      await page.mouse.up();
      for (const mode of ['day', 'golden', 'night']) {
        await page.click('#' + mode);
        await capture('horizon-' + mode);
      }
      await page.click('[data-level="0"]');
    }
    // 整栋视角直接点选三楼，再用顶部按钮回到首层。
    await page.mouse.click(...(await project(0, 2.51, 1.583, RISE * 2 + 0.282, false, false)));
    await verifyFloor(3);
    await page.click('#day');
    await page.click('[data-level="1"]');
    // 上行命中真实踏板，下行穿过楼板洞口，两跑楼梯都可双向通行。
    for (const [from, to, x] of [
      [1, 2, 7.15],
      [2, 3, 8.5],
      [3, 2, 8.5],
      [2, 1, 7.15],
    ]) {
      await page.click('#top');
      const target = await project(from, x, -2.093, from > to ? 0 : 1.68);
      await page.mouse.move(...target);
      assert.equal(
        await page.getAttribute('#apartment', 'data-stair'),
        String(to),
        '楼梯 ' + from + ' → ' + to,
      );
      await page.mouse.click(...target);
      await verifyFloor(to);
    }
    assert.deepEqual(readLayout(await saved()), defaults());
    // 普通浏览状态下，旋转、组合键、移动、撤销和还原均不能写回位置。
    await page.click('#prefs');
    assert.equal(await page.locator('#decorate').count(), 0);
    assert.ok(await page.isVisible('#decorate-hint'));
    // 静音无头页面操作隔墙选项，只修改显示设置，不改变家具和楼层。
    assert.equal(await page.getAttribute('#wall-mode [aria-pressed="true"]', 'data-walls'), 'auto');
    for (const mode of ['low', 'full']) {
      await page.click('[data-walls="' + mode + '"]');
      await page.waitForSelector('[data-walls="' + mode + '"][aria-pressed="true"]');
      assert.equal((await saved()).wallMode, mode);
      assert.deepEqual((await saved()).layout, defaults());
    }
    await page.click('#close-settings');
    await page.waitForSelector('#room-edit');
    await page.click('#top');
    const start = await project(1, 1.11, 1.75, 0.46);
    const end = await project(1, 0.06, 1.53, 0.46);
    await page.mouse.move(...start);
    await page.mouse.down();
    await page.mouse.move(...end, { steps: 4 });
    for (const key of ['r', 'Shift+R', 'Control+r', 'Meta+r', 'Alt+r']) await page.keyboard.press(key);
    await page.mouse.up();
    await verifyEdges();
    assert.deepEqual(readLayout(await saved()), defaults());
    for (const id of [1, 2, 3]) {
      await page.click('[data-level="' + id + '"]');
      await verifyFloor(id);
      await page.keyboard.press('r');
      assert.equal(await page.locator('#undo,#restore,#turn,#piece,#edit,#actions').count(), 0);
    }
    const configured = readLayout(await saved());
    await page.click('#map');
    await arrived('map');
    await page.click('#back');
    await arrived('home');
    await verifyFloor(3);
    assert.deepEqual(readLayout(await saved()), configured);
    // 持久化失败应提示，原档保留。下一次用户操作可正常保存。
    const previous = await saved();
    await page.evaluate(() => {
      window.rejectSave = true;
    });
    await page.click('#night');
    await page.waitForSelector('#status[data-error=true]');
    assert.deepEqual(await saved(), previous);
    await page.evaluate(() => {
      window.rejectSave = false;
    });
    await page.click('#golden');
    assert.equal((await saved()).clock.period, 'golden');
    await page.reload();
    await ready();
    assert.equal(await page.getAttribute('#golden', 'aria-pressed'), 'true');
    assert.deepEqual(readLayout(await saved()), defaults());
    assert.equal(await page.getAttribute('#wall-mode [aria-pressed="true"]', 'data-walls'), 'full');
    // 用上一版的布局和当前角色快照验证安装试运行，不能推进作息或覆盖时钟。
    const previousRoom = { version: 2, layout: defaults(), clock: (await saved()).clock, life: (await saved()).life };
    previousRoom.layout.telescope[2] = 1;
    await page.evaluate((save) => {
      window.setState({ visible: false, dark: false });
      sessionStorage.setItem('save', JSON.stringify(save));
      sessionStorage.setItem('probe', 'yes');
    }, previousRoom);
    await page.reload();
    await ready();
    assert.deepEqual(await saved(), { ...previousRoom, version: STORE_VERSION, floors: homeFloors(), mounts: defaultMounts() });
    assert.equal(await page.evaluate(() => window.writeCount), 1);
    // 注入旧包测试数据后执行真实试运行协议，只有校验成功的迁移副本会写入。
    old.layout.seatE[2] = 3;
    await page.evaluate((save) => {
      window.setState({ visible: false, dark: false });
      sessionStorage.setItem('save', JSON.stringify(save));
      sessionStorage.setItem('probe', 'yes');
      sessionStorage.setItem('locale', 'en-US');
    }, old);
    await page.reload();
    await ready();
    assert.deepEqual(await saved(), { version: STORE_VERSION, layout: readLayout(old), floors: homeFloors(), mounts: defaultMounts() });
    assert.equal(await page.evaluate(() => window.writeCount), 1);
    await page.evaluate(() => {
      sessionStorage.removeItem('probe');
      window.setState({ visible: false, dark: true });
      window.setState({ visible: true, dark: true });
    });
    await page.reload();
    await ready();
    // 页面不可见期间不绘制，图形上下文重新创建后保持当前存档和交互。
    const beforeLoss = await saved();
    const supported = await page.evaluate(() => {
      const gl = document.querySelector('canvas').getContext('webgl2');
      window.resetWebGL = gl.getExtension('WEBGL_lose_context');
      if (!window.resetWebGL) return false;
      window.resetWebGL.loseContext();
      return true;
    });
    if (supported) {
      await page.waitForSelector('#warning:not([hidden])');
      await page.evaluate(() => window.resetWebGL.restoreContext());
      await page.waitForSelector('#warning[hidden]', { state: 'attached' });
      await page.click('#home');
      assert.deepEqual(await saved(), beforeLoss);
      console.log('无头图形上下文恢复检查通过');
    } else console.log('跳过图形上下文恢复，运行环境未提供 WEBGL_lose_context');
    await page.setViewportSize({ width: 692, height: 586 });
    await capture('compact');
    await verifyEdges();
    await page.setViewportSize({ width: 394, height: 566 });
    await page.click('#prefs');
    await capture('narrow');
    await page.click('#close-settings');
    await verifyEdges();
    await page.click('#back');
    assert.ok(await page.evaluate(() => window.closedByUser));
    // 不认识的高版本存档只显示提示，不能以空房覆盖。
    await page.evaluate(() => {
      window.setState({ visible: false, dark: false });
      sessionStorage.setItem('save', JSON.stringify({ version: 999, layout: {} }));
    });
    await page.reload();
    await page.waitForSelector('#warning:not([hidden])');
    assert.equal((await saved()).version, 999);
    assert.equal(await page.evaluate(() => window.writeCount ?? 0), 0);
    assert.deepEqual(errors, []);
    console.log('小屋验签、三层和整栋、楼梯、日夜、焦点、装修入口、拖动、迁移和重载通过', pkg.info.sha256);
  }
  // 每个入口要等到目标场景的首帧就绪和导航遮罩消失。
  async function arrived(id) {
    await page.waitForSelector('body[data-location="' + id + '"]');
    await page.waitForSelector('#travel[hidden]', { state: 'attached' });
    assert.equal(await page.locator('#warning').isVisible(), false);
  }
  // 让真实时钟驱动同一条行人路线。仅测试时在页面内加速，不跳过到达/过门/加载检查。
  async function march(id) {
    await page.waitForFunction((expected) => {
      if (
        !document.querySelector('#travel').hidden ||
        document.querySelector('#apartment').dataset.actorPlace === expected
      )
        return true;
      window.roomTime += 623;
      return false;
    }, id);
  }
  // 地图可以从各个标记和建筑实体进入，任何浏览动作都不能改写住宅布置。
  async function citySuite() {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // 在地图脚本还没下载时取消，保留住宅焦点和已选位置，首次加载不能接管旧的点击。
    const cancelled = await page.evaluate(() => {
      const map = document.getElementById('map'),
        edit = document.getElementById('people'),
        travel = document.getElementById('travel');
      const right = map.getBoundingClientRect().left > edit.getBoundingClientRect().right;
      map.click();
      const visible = !travel.hidden && map.inert;
      document.getElementById('back').click();
      return [right, visible, travel.hidden, document.body.dataset.location];
    });
    assert.deepEqual(cancelled, [true, true, true, 'home']);
    await page.click('#map');
    await arrived('map');
    const pins = page.locator('#pins button');
    assert.equal(await pins.count(), 25);
    const onMap = page.locator('#pins button:not([data-covered])');
    for (const id of ['home', 'market', 'ramen'])
      assert.equal(await page.locator('[data-destination="' + id + '"]').getAttribute('data-covered'), null);
    for (const mode of ['day', 'golden', 'night']) {
      await page.click('#' + mode);
      const data = await capture('city-' + mode);
      assert.ok(data.length > 30000);
    }
    await page.click('#day');
    await page.click('#top');
    await capture('city-top');
    await page.click('#home');
    await page.click('#plus');
    await capture('city-zoom');
    await page.click('#home');
    await page.setViewportSize({ width: 416, height: 542 });
    await capture('city-small');
    assert.ok((await onMap.count()) >= 3);
    const rects = await onMap.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()));
    for (const [i, r] of rects.entries()) {
      assert.ok(r.width > 0 && r.left >= 0 && r.right <= 416 && r.top > 0 && r.bottom <= 542);
      for (const o of rects.slice(0, i))
        assert.ok(r.right <= o.left || r.left >= o.right || r.bottom <= o.top || r.top >= o.bottom);
    }
    await page.setViewportSize({ width: 1060, height: 765 });
    await page.click('#home');
    const landmark = page.locator('[data-destination="home"]');
    const oldPosition = await landmark.boundingBox();
    // 地图标记跟随平移、旋转和复位，拖动不能误打开建筑。
    await page.mouse.move(390, 514);
    await page.mouse.down();
    await page.mouse.move(443, 565, { steps: 2 });
    await page.mouse.up();
    await page.waitForFunction(
      (x) => Math.abs(document.querySelector('[data-destination=home]').getBoundingClientRect().x - x) > 17,
      oldPosition.x,
    );
    // 地图与房间的右键拖动统一为平移，Shift 拖动和 Q/E 都可以环绕。
    await page.mouse.move(193, 601);
    await page.mouse.down({ button: 'right' });
    await page.mouse.move(316, 629, { steps: 2 });
    await page.mouse.up({ button: 'right' });
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await page.mouse.move(440, 644, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Shift');
    await capture('city-orbit');
    await page.click('#home');
    await page.click('[data-destination="home"]');
    await march('home');
    await arrived('home');
    assert.deepEqual(readLayout(await saved()), defaults());
    assert.deepEqual(errors, []);
    console.log('地图首帧、25 个地标、时段、窄屏、返回住宅通过', pkg.info.sha256);
  }
  // 通道检查可单独重验，保持与整条导航路径相同的签名包和检查标准。
  async function verifyWalkways(name) {
    const report = await page.evaluate(checkWalkways, name);
    assert.ok(report.checked > 1000 && report.triangles > 10000);
    console.log('店内实景通道检查通过', report);
  }
  if (suite === 'paths') {
    for (const name of ['ramen', 'market']) await verifyWalkways(name);
    assert.deepEqual(errors, []);
    console.log('两处店内通道与街景检查通过', pkg.info.sha256);
  }
  // 店铺从真实地图建筑进入，依次检查时段、双击特写、俯视、环绕与返回路径。
  async function storeSuite(name) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.click('#map');
    await arrived('map');
    await page.click('#home');
    // 重置相机的矩阵后，地标要在下一帧投影。只按更新后的真实屋顶位置点击。
    await capture(name + '-map-frame');
    const label = '[data-destination="' + name + '"]';
    const pin = await page.locator(label).boundingBox();
    const point = [pin.x + pin.width / 2, pin.y + pin.height + 42];
    await page.mouse.move(...point);
    assert.equal(await page.getAttribute('#apartment', 'data-action'), name);
    await page.mouse.click(...point);
    await march(name);
    await arrived(name);
    assert.equal(await page.isVisible('#edit'), false);
    assert.equal(await page.isVisible('#floors'), false);
    await verifyEdges();
    const frames = [];
    for (const mode of ['day', 'golden', 'night']) {
      await page.click('#' + mode);
      const data = await capture(name + '-' + mode);
      assert.ok(data.length > 30000);
      for (const frame of frames) assert.ok(!frame.equals(data));
      frames.push(data);
    }
    await page.click('#day');
    const spots =
      name === 'ramen'
        ? [
            [0.477, 0.56],
            [0.362, 0.297],
            [0.238, 0.693],
            [0.717, 0.692],
          ]
        : [
            [0.248, 0.639],
            [0.616, 0.326],
            [0.327, 0.287],
            [0.528, 0.554],
            [0.828, 0.628],
          ];
    const b = await page.locator('#apartment').boundingBox();
    for (const [i, [u, v]] of spots.entries()) {
      await page.mouse.dblclick(b.x + b.width * u, b.y + b.height * v);
      const focus = await capture(name + '-detail-' + i);
      assert.ok(!focus.equals(frames[0]));
      await page.click('#home');
    }
    await page.click('#top');
    await capture(name + '-top');
    await page.click('#home');
    await page.mouse.move(236, 375);
    await page.mouse.down();
    await page.mouse.move(648, 351, { steps: 3 });
    await page.mouse.up();
    await capture(name + '-reverse');
    await verifyWalkways(name);
    await page.keyboard.press('Escape');
    await arrived('map');
    assert.equal(await page.locator(label).getAttribute('data-origin'), '');
    await page.click('#back');
    await arrived(name);
    await page.click('#home');
    await page.click('#map');
    await arrived('map');
    await page.click(label);
    await march(name);
    await arrived(name);
    await page.click('#back');
    await arrived('map');
    await page.click('[data-destination=home]');
    await march('home');
    await arrived('home');
    assert.deepEqual(readLayout(await saved()), defaults());
    assert.deepEqual(errors, []);
    console.log(
      name + ' 建筑和标记均可进店，室内特写、时段、环绕、返回路径、住宅存档隔离通过',
      pkg.info.sha256,
    );
  }
  // 只比较实际无头画面的两个区域，分辨车船移动、整幅画面变色与完全静止。
  async function changedPixels(before, after) {
    return page.evaluate(
      async ([a, b]) => {
        // 解码同一无头视口内的截图，不读用户桌面或外部文件。
        async function decode(encoded) {
          const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
          const image = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(image.width, image.height),
            c = canvas.getContext('2d');
          c.drawImage(image, 0, 0);
          return c.getImageData(0, 0, image.width, image.height);
        }
        const left = await decode(a),
          right = await decode(b);
        let road = 0,
          river = 0,
          total = 0;
        for (let j = 0; j < left.data.length; j += 4) {
          const delta = Math.max(
            ...[0, 1, 2].map((offset) => Math.abs(left.data[j + offset] - right.data[j + offset])),
          );
          if (delta < 12) continue;
          const y = Math.floor((j * 0.25) / left.width) / left.height,
            x = ((j * 0.25) % left.width) / left.width;
          if (y < 0.102) continue;
          if (y > 0.55 && y < 0.8) road++;
          if (y > 0.215 && y < 0.358 && x > 0.052 && x < 0.856) river++;
          total++;
        }
        return { road, river, total, fraction: total / (left.width * left.height) };
      },
      [before.toString('base64'), after.toString('base64')],
    );
  }
  // 此分组使用真实帧调度，另检查离开与恢复时的显卡绘制状态。
  async function lifeSuite() {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      window.batches = 0;
      const gl = document.querySelector('canvas').getContext('webgl2');
      // 地图用实例批次，近景车轮与蒸汽使用独立网格，同时统计四类 WebGL 提交。
      for (const method of ['drawElementsInstanced', 'drawElements', 'drawArraysInstanced', 'drawArrays']) {
        const submit = gl[method].bind(gl);
        // 只统计这个无头页面提交的绘制调用。
        gl[method] = (...args) => {
          window.batches++;
          return submit(...args);
        };
      }
    });
    // 验证下一批移动被提交，避免把两次初次加载误判为持续动画。
    async function running() {
      const n = await page.evaluate(() => window.batches);
      await page.waitForFunction((v) => window.batches > v + 80, n);
    }
    // 剩余的上一帧完整绘制结束后，不允许后台继续提交实例。
    async function quiet() {
      const [before, after] = await page.evaluate(async () => {
        for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve));
        const n = window.batches;
        await new Promise((resolve) => setTimeout(resolve, 431));
        return [n, window.batches];
      });
      assert.equal(after, before, '暂停后仍在提交绘制指令');
    }
    await page.click('#map');
    await arrived('map');
    assert.equal(await page.locator('#motion').count(), 0);
    assert.equal(await page.isVisible('#map'), false);
    await running();
    const a = await capture('life-day-a');
    await running();
    await page.waitForTimeout(732);
    const b = await capture('life-day-b');
    const diff = await changedPixels(a, b);
    console.log('地图车道与河面实测变化像素', diff);
    assert.ok(diff.road > 120 && diff.river > 65 && diff.fraction < 0.15);
    await page.evaluate(() => window.setState({ visible: false, dark: false }));
    await quiet();
    const c = await capture('paused');
    await page.waitForTimeout(226);
    assert.ok(c.equals(await capture('paused-later')), '后台应停止绘制');
    await page.evaluate(() => window.setState({ visible: true, dark: false }));
    await page.click('#night');
    await running();
    await capture('life-night');
    await page.evaluate(() => window.setState({ visible: false, dark: false }));
    await quiet();
    await page.evaluate(() => window.setState({ visible: true, dark: false }));
    await running();
    for (const name of ['ramen', 'market']) {
      await page.click('[data-destination="' + name + '"]');
      await march(name);
      await arrived(name);
      await running();
      const shot = await capture(name + '-traffic');
      await running();
      const diff = await changedPixels(shot, await capture(name + '-traffic-later'));
      console.log(name + ' 外景变化像素', diff.total);
      assert.ok(diff.total > 65 && diff.fraction < 0.31);
      await page.evaluate(() => window.setState({ visible: false, dark: false }));
      await quiet();
      await page.evaluate(() => window.setState({ visible: true, dark: false }));
      await page.click('#map');
      await arrived('map');
      await running();
    }
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const held = await capture('reduced');
    await page.waitForTimeout(285);
    assert.ok(held.equals(await capture('reduced-still')), '减弱动态和固定时钟下，城市保持安静');
    await page.click('#home');
    await page.click('[data-destination=home]');
    await march('home');
    await arrived('home');
    await page.evaluate(() => window.setState({ visible: false, dark: false }));
    await quiet();
    assert.equal(await page.isVisible('#motion'), false);
    assert.deepEqual(readLayout(await saved()), defaults());
    assert.deepEqual(errors, []);
    console.log('动态地图车船、店外车流、移除暂停、后台停帧、恢复和减少动态效果通过', pkg.info.sha256);
  }
  if (
    [
      'profiles',
      'carousel',
      'wardrobe',
      'fallback',
      'residents',
      'journey',
      'repaint',
      'poses',
      'shopping',
      'outings',
      'housework',
      'companions',
      'commands',
      'seams',
      'timing',
      'longLife',
      'performance',
      'smooth',
      'camera',
      'nameplates',
      'sequences',
      'sightlines',
      'survey',
      'gymVisits',
    ].includes(suite)
  ) {
    const checks = await import('./room-living.mjs');
    await checks[suite]({
      page,
      ready,
      capture,
      project,
      errors,
      origin,
      saved,
      verifyEdges,
      march,
      arrived,
      changedPixels,
      reference,
    });
    assert.deepEqual(errors, []);
    console.log(suite + ' 验收通过', pkg.info.sha256);
  }
  if (suite === 'life') await lifeSuite();
  // 实测玩家贴地转到侧面的角度，逐方向检查道路和街口，覆盖店外近景与远处天际线。
  async function streetSuite() {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    for (const name of ['ramen', 'market']) {
      await page.click('#map');
      await arrived('map');
      await page.click('[data-destination="' + name + '"]');
      await march(name);
      await arrived(name);
      const yaw = name === 'ramen' ? 0.357 : 0.511,
        pitch = name === 'ramen' ? 0.619 : 0.571;
      const previews = new Set();
      for (const [i, angle] of [-0.758, 0, 0.77, 1.57, 2.326, 3.142, -2.356, -1.571].entries()) {
        await page.click('#home');
        await page.click(i % 3 === 1 ? '#day' : i % 3 === 2 ? '#golden' : '#night');
        const dx = (yaw - angle) / 0.00754,
          dy = ((i === 0 ? 0.304 : 0.234) - pitch) / 0.00543;
        await page.mouse.move(437, 479);
        await page.mouse.down();
        await page.mouse.move(437 + dx, 479 + dy);
        await page.mouse.up();
        const p = await capture(name + '-street-' + i);
        assert.ok(p.length > 78000);
        previews.add(p.length);
        // 拉到最远后检视路口和天际线。沿街斜看和顺着道路正看分别覆盖转角与街道尽头。
        if (i === 0 || i === 3) {
          await page.click('#minus');
          await page.click('#minus');
          const wide = await capture(name + '-wide-' + i);
          assert.ok(wide.length > 78000 && !wide.equals(p));
        }
      }
      assert.equal(previews.size, 8);
      await page.click('#day');
      await page.click('#home');
      await capture(name + '-front');
      await page.click('#map');
      await arrived('map');
      await page.click('[data-destination=home]');
      await march('home');
      await arrived('home');
    }
    assert.deepEqual(errors, []);
    console.log('双店低角度八方位、街巷与正面全景通过', pkg.info.sha256);
  }
  // 加载分组单独运行，确保三个模块均是首次读取，不复用其它分组的场景缓存。
  if (suite === 'loading') {
    await checkTransitions(page, origin, arrived, capture, march);
    assert.deepEqual(errors, []);
    console.log('探头横条、四个目的地、取消重入、减弱动态和存档隔离通过', pkg.info.sha256);
  }
  if (suite === 'street') await streetSuite();
  if (['all', 'map', 'city'].includes(suite)) await citySuite();
  for (const name of ['ramen', 'market']) if (['all', 'city', name].includes(suite)) await storeSuite(name);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  if (suite === 'all') {
    // 商店一组以从电梯回家结束。手动开门必须从无人处于门洞的独立住宅开始，避免串用上一组来访状态。
    await page.evaluate(() => {
      window.setState({ visible: false, dark: false });
      sessionStorage.removeItem('save');
    });
    await page.reload();
    await ready();
    await page.click('#prefs');
    await page.click('[data-clock="custom"]');
    await page.click('#close-settings');
    await page.click('#day');
  }
  if (['all', 'home', 'entry'].includes(suite)) await homeSuite();
  if (!reference) assert.equal(await page.locator('[title],svg title').count(), 0);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
