import assert from 'node:assert/strict';

// 同一张画布在上方保留操作空间，下方透出房间。比较实际 CSS 像素和绘制缓冲，不读取游戏私有变量。
export async function checkEditView(page, capture) {
  const original = page.viewportSize();
  async function measure() {
    return page.evaluate(async () => {
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const box = (id) => {
        const { x, y, width, height } = document.getElementById(id).getBoundingClientRect();
        return { x, y, width, height };
      };
      const canvas = document.getElementById('apartment'), panel = box('room-edit-panel');
      const bottom = document.elementFromPoint(innerWidth / 2, innerHeight - 21);
      return {
        frame: { canvas: box('apartment'), panel, tools: box('tools'), pixels: [canvas.width, canvas.height] },
        exposed: bottom === canvas,
        enabled: getComputedStyle(document.getElementById('room-edit-panel')).pointerEvents !== 'none',
        moving: canvas.hasAttribute('data-moving'),
      };
    });
  }
  for (const size of [original, { width: 320, height: 568 }]) {
    if (size !== original) await page.setViewportSize(size);
    const closed = await measure();
    assert.ok(closed.frame.panel.height < (size === original ? 140 : 150), '收起时应比原家具栏更矮');
    await page.selectOption('#room-piece', 'desk');
    assert.deepEqual((await measure()).frame, closed.frame, '选中组合不挤高顶栏和工具栏');
    for (const expanded of [false, true]) {
      if (expanded) await page.click('#room-expand');
      const grid = await measure();
      const { canvas, panel, tools } = grid.frame;
      assert.ok(grid.enabled && !grid.exposed);
      assert.ok(Math.abs(canvas.y + canvas.height - size.height) < 0.1);
      assert.ok(tools.y >= canvas.y && tools.y + tools.height <= panel.y);
      if (expanded) assert.ok(panel.height > closed.frame.panel.height && panel.height < 275);
      const compare = capture && !expanded && size === original;
      if (compare) {
        // 等入场扫光结束，三张只切渲染样式，不改变选中物、构图和家具布局。
        await page.waitForTimeout(320);
        await capture('room-same-view-grid');
      }
      await page.click('#room-view');
      const view = await measure();
      assert.ok(view.exposed && !view.enabled);
      assert.deepEqual(view.frame, grid.frame, '底栏隐藏仅释放输入，画布、工具和缓冲尺寸均不动');
      if (compare) await capture('room-same-view-preview');
      if (expanded && size === original) {
        // 真实预览里改变机位，在缓动结束前切回来，不能让残余镜头动作接着跑。
        const x = canvas.width / 2, y = (canvas.y + panel.y) / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 44, y - 23, { steps: 3 });
        await page.mouse.up();
        await page.click('#plus');
      }
      await page.click('#room-view');
      const back = await measure();
      assert.ok(!back.exposed && back.enabled && !back.moving);
      assert.deepEqual(back.frame, grid.frame);
      if (compare) await capture('room-same-view-back');
    }
    await page.click('#room-expand');
    await page.keyboard.press('Escape');
    assert.equal(await page.inputValue('#room-piece'), '');
  }
  await page.setViewportSize(original);
  await page.click('#home');
  await page.waitForSelector('#apartment[data-moving]', { state: 'detached' });
  await measure();
}
