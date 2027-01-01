import assert from 'node:assert/strict';
import { defaults, onFloor } from '../../plugins/room/view/layout.js';
import { readHome } from '../../plugins/room/view/decoration/storage.js';
import { mountById } from '../../plugins/room/view/decoration/mounts.js';

// 从真实 HUD、拾取射线和宿主存档三侧验证。测试页不暴露编辑会话或场景内部对象。
export async function checkDecoration({ page, ready, project, saved, verifyFloor, capture, checkEditView }) {
  const selected = () => page.inputValue('#room-piece');
  const action = (name) => page.locator('[data-edit-action="' + name + '"]');
  const countAt = (id) => onFloor(id).length + [...mountById.values()].filter((p) => p.level === id).length;
  const frames = () => page.evaluate(() => new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  async function enter() {
    await page.click('#room-edit');
    await page.waitForSelector('body[data-editing=true] #apartment[data-visible-actors="0"]');
    await frames();
    assert.ok(await page.isVisible('#room-edit-panel'));
    assert.ok(await page.isHidden('#map'));
    assert.ok(await page.isHidden('[data-level="0"]'));
    assert.ok(await action('undo').isDisabled());
  }
  async function floor(id) {
    await page.click('[data-level="' + id + '"]');
    await verifyFloor(id);
    assert.equal(await selected(), '');
    assert.equal(await page.locator('#room-piece option').count(), countAt(id) + 1);
    await frames();
  }
  await page.waitForFunction(() => !!JSON.parse(sessionStorage.getItem('save'))?.life);
  const initial = await saved();
  await page.click('#home');
  await page.waitForSelector('#apartment[data-moving]', { state: 'detached' });
  await enter();
  await checkEditView?.(page);
  assert.equal(await page.locator('#room-piece option').count(), countAt(1) + 1);
  // 读取卡片的 2D 像素，避免把空白图误判为已经加载。
  async function thumbnails() {
    await page.waitForFunction(() => {
      const cards = document.querySelector('#room-cards'), clip = cards.getBoundingClientRect();
      const shown = [...cards.querySelectorAll('canvas')].filter((node) => {
        const box = node.getBoundingClientRect();
        return box.left < clip.right && box.right > clip.left && box.top < clip.bottom && box.bottom > clip.top;
      });
      return shown.length > 0 && shown.every((node) => {
        const data = node.getContext('2d').getImageData(0, 0, node.width, node.height).data;
        return data.some((n, i) => i % 4 === 3 && n > 200);
      });
    });
  }
  await thumbnails();
  assert.ok(await page.locator('#room-cards [data-kind]').count() > 50);
  const thumbnail = await page.locator('[data-thumb="piano"]').elementHandle();
  if (capture) await capture('room-perspective');
  // 保留入场前的斜视角度。只有手动按俯视键后才改成从上往下取景。
  const seat = await project(1, 1.11, 1.75, 0.46, true, false);
  await page.mouse.click(...seat);
  assert.equal(await selected(), 'seatE');
  assert.equal(await page.innerText('#room-transfer'), '搬到');
  assert.equal(await page.locator('#floors [data-transfer]').count(), 2);
  assert.equal(await page.locator('[data-level="1"][data-transfer]').count(), 0);
  // 真正抓住表面，从斜视拖过空地。用宿主接收的米制坐标核对，关掉吸附排除取整误差。
  await action('snap').click();
  await page.mouse.move(...seat);
  await page.mouse.down();
  await page.mouse.move(...await project(1, -0.5, 1.03, 0.46, true, false), { steps: 5 });
  if (capture) await capture('room-grip');
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).draft?.layout.seatE[0] < 0);
  const [x, z] = (await saved()).draft.layout.seatE;
  assert.ok(Math.hypot(x + 0.5, z - 1.03) < 0.12, '斜视拖动偏离目标 ' + [x, z]);
  await action('undo').click();
  await action('snap').click();
  assert.ok(await action('undo').isDisabled());
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#floors [data-transfer]').count(), 0);
  await page.click('#top');
  await page.waitForSelector('#apartment[data-moving]', { state: 'detached' });
  await frames();
  if (capture) await capture('room-grid');

  // 从沙发旁直接拖离原位，重新点选确认实际移动，再尝试压住茶几。
  const start = await project(1, 1.11, 1.75, 0.46, true);
  const end = await project(1, 0.06, 1.53, 0.46, true);
  await page.mouse.move(...start);
  await page.mouse.down();
  assert.equal(await selected(), 'seatE');
  await page.mouse.move(...end, { steps: 4 });
  await page.mouse.up();
  assert.ok(await action('undo').isEnabled());
  await page.keyboard.press('Escape');
  assert.equal(await selected(), '');
  await page.mouse.click(...end);
  assert.equal(await selected(), 'seatE');
  await page.keyboard.press('r');
  await page.keyboard.press('Control+z');
  assert.ok(await action('redo').isEnabled());
  await page.keyboard.press('Control+y');
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).draft?.layout.seatE[2] === 2);
  const placed = (await saved()).draft.layout.seatE;
  await action('move').click();
  await page.mouse.move(...await project(1, 3.31, 1.24, 0, true));
  assert.ok(await page.locator('#room-edit-state[data-blocked]').count());
  await page.mouse.click(...await project(1, 3.31, 1.24, 0, true));
  await page.mouse.move(...end);
  assert.ok(await action('cancel').isVisible());
  assert.ok(await action('undo').isDisabled());
  assert.ok(await page.isVisible('#room-edit-state[data-blocked]'));
  assert.equal(await selected(), 'seatE');
  assert.deepEqual((await saved()).draft.layout.seatE, placed);
  if (capture) await capture('room-ghost');
  await page.click('#room-view');
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#room-edit-state[data-blocked]'));
  // 茶几与椅子重叠，重抓时不得切到茶几。拖到空地后角标先变绿，再松手落位。
  await page.mouse.move(...await project(1, 3.31, 1.24, 0.46, true));
  await page.mouse.down();
  await page.mouse.move(...await project(1, 0.78, 1.59, 0.46, true), { steps: 5 });
  assert.equal(await selected(), 'seatE');
  assert.equal(await page.locator('#room-edit-state[data-blocked]').count(), 0);
  assert.deepEqual((await saved()).draft.layout.seatE, placed);
  await page.mouse.up();
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).draft?.layout.seatE[0] > 0.5);
  assert.ok(await action('cancel').isHidden());
  if (capture) await capture('room-regrip');
  await action('undo').click();
  await page.waitForFunction((x) => JSON.parse(sessionStorage.getItem('save')).draft?.layout.seatE[0] === x, placed[0]);
  await action('move').click();
  await page.mouse.click(...await project(1, 3.31, 1.24, 0, true));
  assert.ok(await page.isVisible('#room-edit-state[data-blocked]'));
  await page.keyboard.press('Escape');
  assert.ok(await action('cancel').isHidden());
  assert.deepEqual((await saved()).draft.layout.seatE, placed);

  // 点当前层不动，点其他层直接拿起。取消后仍在原层，历史没有增加。
  await page.click('[data-level="1"]');
  assert.equal(await selected(), 'seatE');
  assert.ok(await action('cancel').isHidden());
  await page.click('[data-level="2"][data-transfer]');
  await verifyFloor(2);
  assert.ok(await action('cancel').isVisible());
  await page.keyboard.press('Escape');
  assert.ok(await action('cancel').isHidden());
  assert.equal(await page.locator('#floors [data-transfer]').count(), 0);
  assert.ok(await action('undo').isEnabled());
  await floor(3);
  await page.selectOption('#room-piece', 'grand');
  await action('move').click();
  assert.ok(await action('cancel').isVisible());
  await page.keyboard.press('Escape');
  assert.equal(await selected(), 'grand');
  assert.ok(await action('cancel').isHidden());
  await page.keyboard.press('Escape');
  await floor(1);
  assert.ok(await action('undo').isEnabled());
  await page.mouse.click(...end);
  assert.equal(await selected(), 'seatE');

  // 从画布拖回栏中，展开同款，按编号取出。同类型按全屋统计，已摆出的不能被自动搬走。
  const stock = async (n) => assert.equal(await page.innerText('#room-stored b'), String(n));
  const card = (kind) => page.locator('[data-kind="' + kind + '"]');
  const drag = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 6 });
    await page.mouse.up();
    await frames();
  };
  const center = async (item) => {
    const b = await item.boundingBox();
    return [b.x + b.width / 2, b.y + b.height / 2];
  };
  await drag(end, await center(page.locator('#room-stored')));
  await stock(1);
  assert.equal(await page.locator('#room-piece option[value=seatE]').count(), 0);
  await page.click('#room-stored');
  assert.match(await card('loungeSeat').innerText(), /1\/3/);
  await card('loungeSeat').click();
  assert.equal(await page.locator('#room-variants [data-instance]').count(), 3);
  await page.click('[data-instance=seatE]');
  await page.mouse.click(...end);
  await stock(0);
  await action('store').click();
  await stock(1);
  await drag(await center(card('loungeSeat')), end);
  await stock(0);
  await page.click('#room-stored');
  await page.click('#room-expand');
  await page.click('[data-filter=editPlay]');
  assert.equal(await card('piano').count(), 1);
  assert.ok(await thumbnail.evaluate((el) => el === document.querySelector('[data-thumb="piano"]')));
  await thumbnail.dispose();
  assert.equal(await card('loungeSeat').count(), 0);
  await thumbnails();
  if (capture) await capture('room-catalog');
  await card('piano').click();
  await verifyFloor(3);
  assert.equal(await selected(), 'grand');
  await page.click('#room-expand');
  assert.equal(await page.innerText('#room-transfer'), '整组搬到');
  assert.match(await page.getAttribute('[data-level="1"]', 'aria-label'), /整组搬到/);
  if (capture) await capture('room-transfer');
  await page.click('[data-level="1"][data-transfer]');
  assert.ok(await action('cancel').isVisible());
  await frames();
  const piano = await project(1, 0, 5.5, 0, true);
  await page.mouse.click(...await project(1, 0, 5.1, 0, true));
  assert.ok(await page.isVisible('#room-edit-state[data-blocked]'));
  await page.mouse.move(...start);
  if (capture) await capture('room-ghost-pair');
  await page.keyboard.press('Escape');
  await card('piano').click();
  await verifyFloor(3);
  await page.click('[data-level="1"][data-transfer]');
  await frames();
  await page.mouse.click(...piano);
  const has = (id) => page.locator('#room-piece option[value="' + id + '"]').count();
  assert.equal(await has('grand'), 1);
  assert.equal(await has('stoolGrand'), 1);
  await page.keyboard.press('Escape');
  await page.mouse.click(...await project(1, 0.07, 7.22, 0.51, true));
  assert.equal(await selected(), 'stoolGrand');
  await action('store').click();
  await stock(2);
  await action('undo').click();
  await stock(0);
  await action('undo').click();
  assert.equal(await has('grand'), 0);
  await action('redo').click();
  assert.equal(await has('grand'), 1);
  await page.click('#room-view');
  await frames();
  assert.ok(await page.isHidden('#room-edit-panel'));
  assert.equal(await page.locator('#floors [data-transfer]').count(), 0);
  assert.equal(await page.getAttribute('#apartment', 'data-visible-actors'), '0');
  if (capture) await capture('room-preview');
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#room-edit-panel'));
  assert.equal(await has('grand'), 1);
  // 双重确认对全层收纳和恢复默认都有效，也可按 Esc 取消。
  async function batch(action, confirm = true) {
    await page.click('#room-bulk');
    await page.click('[data-batch="' + action + '"]');
    if (confirm) await page.click('#room-accept');
    else await page.keyboard.press('Escape');
    await page.waitForSelector('#room-confirm', { state: 'hidden' });
  }
  await batch('clear', false);
  await stock(0);
  await batch('clear');
  await stock(countAt(1) + 2); // 额外搬来钢琴与琴凳。
  assert.equal(await page.locator('#room-piece option').count(), 1);
  await batch('reset');
  await stock(0);
  assert.equal(await has('grand'), 0);
  await action('undo').click();
  await stock(countAt(1) + 2);
  await action('undo').click();
  await stock(0);
  await page.selectOption('#room-piece', 'seatE');
  await action('store').click();
  await stock(1);
  await page.selectOption('#room-piece', 'grand');

  // 中途隐藏强制走一次宿主保存，模拟停留 31 秒，验证人物和存档没有接收试摆的变化。
  const writes = await page.evaluate(() => {
    const count = window.writeCount;
    window.roomTime += 31000;
    window.setState({ visible: false, dark: false, volume: 0 });
    return count;
  });
  await page.waitForFunction((n) => window.writeCount > n, writes);
  const frozen = await saved();
  assert.deepEqual(frozen.layout, initial.layout);
  assert.equal(frozen.life.clock, initial.life.clock);
  assert.equal(frozen.floors.grand, 3);
  assert.equal(frozen.draft.floors.seatE, 0);
  assert.equal(frozen.draft.floors.grand, 1);
  await page.evaluate(() => window.setState({ visible: true, dark: false, volume: 0 }));
  await ready();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.waitForSelector('body:not([data-editing]) #room-edit');
  await page.waitForFunction(() => +document.querySelector('#apartment').dataset.visibleActors > 0);
  assert.equal(await page.evaluate(() => window.closedByUser), undefined);
  await verifyFloor(1);
  // 草稿只在主动继续时恢复。放弃草稿后应还原到正式住宅。
  await page.evaluate(() => sessionStorage.setItem('fixedTime', String(window.roomTime)));
  await page.reload();
  await ready();
  await page.waitForSelector('body:not([data-editing]) #room-edit[data-draft]');
  assert.deepEqual((await saved()).layout, initial.layout);
  await enter();
  await stock(1);
  assert.equal(await has('grand'), 1);
  await batch('discard');
  await page.waitForSelector('body:not([data-editing]) #room-edit:not([data-draft])');
  assert.equal((await saved()).draft, undefined);
  await enter();
  await page.click('#top');
  await page.waitForSelector('#apartment[data-moving]', { state: 'detached' });
  await frames();
  await page.mouse.click(...start);
  assert.equal(await selected(), 'seatE');
  // 窄窗仍能旋转、撤销和退出，退出恢复原来的楼层。
  await page.keyboard.press('Escape');
  await floor(2);
  await page.selectOption('#room-piece', 'stoolA');
  for (const width of [581, 580, 320]) {
    await page.setViewportSize({ width, height: 568 });
    await frames();
    assert.ok(await page.evaluate(() => {
      const buttons = document.querySelectorAll('#room-transfer,#floors [data-transfer],#room-view,#room-edit-exit,#room-apply,#room-piece,#room-expand,#room-stored,.edit-controls button:not([hidden])');
      return [...buttons].every((node) => {
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
      });
    }), '试摆控件超出窗口 ' + width);
    if (capture && width === 320) await capture('room-narrow');
  }
  await page.click('#room-edit-exit');
  await page.waitForSelector('body:not([data-editing]) #room-edit');
  assert.equal(await page.locator('#floors [data-transfer]').count(), 0);
  await verifyFloor(1);
  assert.deepEqual((await saved()).layout, initial.layout);
  await page.setViewportSize({ width: 1060, height: 765 });
  await enter();
  await page.selectOption('#room-piece', 'sofa');
  await action('store').click();
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).draft?.floors.sofa === 0);
  // 主程序拒绝时旧布局、暂停的角色与草稿均可恢复。重试后收纳跨重启保留。
  await page.evaluate(() => { window.rejectSave = true; });
  await page.click('#room-apply');
  await page.waitForFunction(() => document.querySelector('#room-edit-note [data-error]'));
  assert.ok(await page.isVisible('#room-edit-panel'));
  assert.equal((await saved()).floors.sofa, 1);
  // 在宿主收下重试之前丢失图形上下文。恢复时场景、导航和入口必须使用同一份布局。
  const canReset = await page.evaluate(() => {
    window.rejectSave = false;
    window.resetGL = document.querySelector('#apartment').getContext('webgl2').getExtension('WEBGL_lose_context');
    if (!window.resetGL) return false;
    const api = window.officialPlugin;
    const save = api.save;
    api.save = async (data) => {
      api.save = save;
      await new Promise((resume) => { window.acknowledge = resume; });
      return save(data);
    };
    return true;
  });
  await page.click('#room-apply');
  if (canReset) {
    await page.waitForFunction(() => !!window.acknowledge);
    await page.evaluate(() => window.resetGL.loseContext());
    await page.waitForSelector('#warning:not([hidden])');
    assert.equal((await saved()).floors.sofa, 1);
    await page.evaluate(() => {
      window.acknowledge();
      window.resetGL.restoreContext();
    });
    await page.waitForSelector('#warning[hidden]', { state: 'attached' });
    await ready();
    await page.waitForSelector('#room-edit:not([data-draft])');
    await enter();
    await page.click('#top');
    await page.waitForSelector('#apartment[data-moving]', { state: 'detached' });
    await frames();
    await page.mouse.click(...await project(1, 3.12, -0.26, 0.54, true));
    assert.notEqual(await selected(), 'sofa');
    await page.click('#room-edit-exit');
    console.log('装修写入中图形上下文丢失与恢复通过');
  }
  await page.waitForSelector('body:not([data-editing]) #room-edit');
  assert.equal((await saved()).floors.sofa, 0);
  assert.equal((await saved()).draft, undefined);
  await page.reload();
  await ready();
  await enter();
  await stock(1);
  assert.equal(await has('sofa'), 0);
  await floor(3);
  await page.selectOption('#room-piece', 'grand');
  await page.click('[data-level="1"][data-transfer]');
  await frames();
  await page.mouse.click(...await project(1, 0, 5.5, 0, true));
  await page.click('#room-apply');
  await page.waitForSelector('body:not([data-editing]) #room-trial');
  const applied = await saved();
  assert.equal(applied.floors.grand, 1);
  assert.equal(applied.floors.stoolGrand, 1);
  assert.equal(applied.floors.sofa, 0);
  assert.equal(applied.draft, undefined);
  await page.click('#room-trial');
  await page.waitForFunction(() => ['grand','stoolGrand'].includes(JSON.parse(sessionStorage.getItem('save')).life.party[0].job?.site));

  // 一份几何上能放下、却堵住二层过道的草稿。另有未对齐的琴凳和孤立餐桌。
  const empty = Object.fromEntries(Object.keys(applied.floors).map((id) => [id, 0]));
  const draft = {
    layout: { ...defaults(), sofa: [5.775, -2.8, 1], stoolGrand: [2.71, -1.77, 2] },
    mounts: applied.mounts,
    floors: { ...empty, sofa: 2, table: 1, grand: 3, stoolGrand: 3 }, level: 2,
  };
  assert.deepEqual(readHome({ ...applied, draft }).draft, draft);
  await page.evaluate((value) => {
    window.setState({ visible: false, dark: false, volume: 0 });
    sessionStorage.setItem('save', JSON.stringify(value));
  }, { ...applied, draft });
  await page.reload();
  await ready();
  await enter();
  await verifyFloor(2);
  await page.click('#room-apply');
  await page.waitForSelector('#room-review[open]');
  assert.ok(await page.isVisible('#room-alert[data-blocked]'));
  assert.match(await page.innerText('#room-review'), /楼梯/);
  assert.ok(await page.locator('#room-review form button').evaluate((node) => {
    const b = node.getBoundingClientRect();
    return b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth &&
      document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === node;
  }), '通道诊断的返回键必须始终可见并可点击');
  assert.deepEqual((await saved()).floors, applied.floors);
  assert.deepEqual((await saved()).draft, draft);
  if (capture) await capture('room-passages');
  await page.click('#room-review form button');
  await page.selectOption('#room-piece', 'sofa');
  await action('store').click();
  await page.click('#room-alert:not([data-blocked])');
  await page.click('#room-review [data-align=grand]');
  await verifyFloor(3);
  assert.ok(await action('cancel').isVisible());
  assert.deepEqual((await saved()).draft.layout.stoolGrand, draft.layout.stoolGrand);
  await page.click('[data-level="1"][data-transfer]');
  await frames();
  await page.mouse.click(...await project(1, 0, 5.5, 0, true));
  await page.waitForFunction(() => JSON.parse(sessionStorage.getItem('save')).draft?.floors.stoolGrand === 1);
  assert.deepEqual((await saved()).draft.layout.stoolGrand, [0.07, 7.22, 0]);
  await page.click('#room-alert:not([data-blocked])');
  await page.waitForSelector('#room-review[open]');
  assert.equal(await page.locator('#room-review [data-align]').count(), 0);
  assert.match(await page.innerText('#room-review [data-site=table]'), /配套椅子/);
  if (capture) await capture('room-seats');
  await page.click('#room-review [data-site=table]');
  await verifyFloor(1);
  assert.equal(await selected(), 'table');
  assert.ok(await page.isVisible('#room-edit-state[data-warning]'));
  await page.click('#room-apply');
  await page.waitForSelector('body:not([data-editing]) #room-edit');
  assert.deepEqual((await saved()).floors, { ...empty, table: 1, grand: 1, stoolGrand: 1 });
  assert.ok(await page.isHidden('#room-trial'));
  await page.click('#map');
  await page.waitForSelector('body[data-location="map"]');
  assert.ok(await page.isHidden('#room-edit'));
}
