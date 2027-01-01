import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import { buildFiles } from '../release/plugin-dist.mjs';

// 只在家具模型或品类变化后运行。沿用插件自己的模型、材质和照明，试玩时无需读回 GPU。
if (process.env.PWDEBUG) throw Error('仅支持静默无头生成');
const { files } = await buildFiles('room');
const browser = await chromium.launch({ headless: true, args: ['--mute-audio', '--disable-audio-output'] });
try {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://catalog.invalid') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' });
    const body = files.get('view' + url.pathname);
    if (!body) return route.abort();
    return route.fulfill({ contentType: 'text/javascript', body });
  });
  await page.goto('https://catalog.invalid/');
  const { kinds, encoded } = await page.evaluate(async () => {
    const [T, { pieces }, { furnish }, { workshop, batchDetails }, { studioLight }] = await Promise.all([
      import('./vendor/three.module.min.js'), import('./layout.js'), import('./furniture.js'),
      import('./materials.js'), import('./optics.js'),
    ]);
    const kinds = [...new Set(pieces.map((item) => item.kind))].sort();
    const w = 144, h = 96, columns = 8, rows = Math.ceil(kinds.length / columns);
    const atlas = document.createElement('canvas');
    atlas.width = w * columns;
    atlas.height = h * rows;
    const ctx = atlas.getContext('2d');
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(w * 2, h * 2, false);
    const world = new T.Scene(), kit = workshop(), { makers } = furnish(kit);
    studioLight(world);
    world.environmentIntensity = 0.24;
    const sun = new T.DirectionalLight('#fff3e3', 2.04);
    sun.position.set(5, 10, 7);
    const side = new T.DirectionalLight('#dedbff', 0.72);
    side.position.set(-6, 6, -4);
    world.add(new T.HemisphereLight('#fffaff', '#dfdae7', 1.63), sun, side);
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 60);
    for (const [i, kind] of kinds.entries()) {
      const model = new T.Group();
      makers[kind](model);
      world.add(model);
      batchDetails(model);
      model.updateWorldMatrix(true, true);
      const box = new T.Box3().setFromObject(model);
      const center = box.getCenter(new T.Vector3()), size = box.getSize(new T.Vector3());
      const half = Math.max(0.1, (size.x * 0.84 + size.z * 0.54) * h / w,
        size.y * 0.84 + (size.z * 0.84 + size.x * 0.54) * 0.54) * 0.55;
      camera.top = half;
      camera.bottom = -half;
      camera.right = half * w / h;
      camera.left = -camera.right;
      camera.position.set(7, 8, 11).add(center);
      camera.lookAt(center);
      camera.updateProjectionMatrix();
      renderer.render(world, camera);
      const x = (i % columns) * w, y = Math.floor(i / columns) * h;
      ctx.drawImage(renderer.domElement, x, y, w, h);
      if (!ctx.getImageData(x, y, w, h).data.some((n, j) => j % 4 === 3 && n > 200))
        throw Error('未绘出家具 ' + kind);
      world.remove(model);
    }
    renderer.dispose();
    return { kinds, encoded: atlas.toDataURL('image/webp', 0.92) };
  });
  if (!encoded.startsWith('data:image/webp;base64,')) throw Error('无法生成 WebP');
  const data = Buffer.from(encoded.split(',')[1], 'base64');
  const dir = new URL('../../plugins/room/view/decoration/', import.meta.url);
  await fs.writeFile(new URL('furniture.webp', dir), data);
  await fs.writeFile(new URL('atlas.js', dir), '// 由 scripts/tools/room-furniture-atlas.mjs 生成，按类别固定索引。\n' +
    'export const atlas = ' + JSON.stringify(kinds.join(' ')) + ".split(' ');\n");
  console.log('已生成家具图集', kinds.length, '款', data.length, '字节');
} finally {
  await browser.close();
}
