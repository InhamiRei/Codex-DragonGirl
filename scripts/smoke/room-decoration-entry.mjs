import assert from 'node:assert/strict';

// 固定视口，同一次载入分别记录首次与再次进入。以点击事件为起点，等待首帧 GPU 栅栏及实际家具拾取。
export async function measureEntry({ page, project }) {
  // 先手动切到俯视，避免把用户实际观察角度的差异计入拖动和取景对照。
  await page.click('#top');
  await page.waitForSelector('#apartment[data-moving]', { state: 'detached' });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  for (const attempt of [1, 2]) {
    await page.evaluate(() => {
      const canvas = document.querySelector('#apartment');
      const gl = canvas.getContext('webgl2');
      const data = window.entrySample = { reads: 0, readMs: 0 };
      const original = gl.readPixels;
      window.restoreReads = () => { gl.readPixels = original; };
      gl.readPixels = function(...args) {
        const t = performance.now();
        try { return original.apply(gl, args); }
        finally { data.reads++; data.readMs += performance.now() - t; }
      };
      const start = () => {
        const t = performance.now();
        const elapsed = () => Math.round(performance.now() - t);
        window.entryElapsed = elapsed;
        queueMicrotask(() => requestAnimationFrame(() => {
          const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          const check = () => {
            const result = gl.clientWaitSync(fence, 0, 0);
            if (result === gl.TIMEOUT_EXPIRED) return requestAnimationFrame(check);
            gl.deleteSync(fence);
            if (result === gl.WAIT_FAILED) throw Error('WebGL fence failed');
            data.frame = elapsed();
          };
          requestAnimationFrame(check);
        }));
        const ready = () => {
          const clip = document.querySelector('#room-cards').getBoundingClientRect();
          const cards = [...document.querySelectorAll('#room-cards [data-thumb]')].filter((node) => {
            const box = node.getBoundingClientRect();
            return box.left < clip.right && box.right > clip.left && box.top < clip.bottom && box.bottom > clip.top;
          });
          if (cards.length && cards.every((node) => node.dataset.ready === 'true' ||
            (node.tagName === 'CANVAS' && node.getContext('2d').getImageData(0, 0, node.width, node.height)
              .data.some((n, i) => i % 4 === 3 && n > 200)))) data.cards = elapsed();
          else requestAnimationFrame(ready);
        };
        requestAnimationFrame(ready);
      };
      document.querySelector('#room-edit').addEventListener('click', start, { once: true });
    });
    await page.click('#room-edit');
    await page.waitForFunction(() => !!window.entrySample.frame);
    const p = await project(1, 1.11, 1.75, 0.46, true);
    await page.mouse.move(...p);
    await page.mouse.down();
    await page.mouse.move(p[0] - 18, p[1]);
    assert.ok(await page.isVisible('[data-edit-action=cancel]'));
    await page.evaluate(() => { window.entrySample.drag = window.entryElapsed(); });
    // 只测拿起，撤销本次手势，让下一轮继续用相同位置和相同存档。
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.waitForFunction(() => !!window.entrySample.cards);
    const result = await page.evaluate(() => {
      window.restoreReads();
      const gl = document.querySelector('#apartment').getContext('webgl2');
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return { ...window.entrySample, renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown' };
    });
    console.log('入场测量（毫秒）', attempt, JSON.stringify(result));
    await page.click('#room-edit-exit');
    await page.waitForFunction(() => +document.querySelector('#apartment').dataset.visibleActors > 0);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  }
}
