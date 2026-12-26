import test from 'node:test';
import assert from 'node:assert/strict';
import { snapCharacter, constrainCharacter, capturePlacement, restorePlacement, characterSize,
  resizeCharacter, placeBubble, bubbleDimensions, bubbleOutline, stageBounds, EDGE_MARGIN, BUBBLE_FRAME,
  placePluginBubble, bubbleBodiesOverlap } from '../../src/shared/geometry.js';
import { normalizeState } from '../../src/shared/state.js';
import { normalizeSettings } from '../../src/core/settings.js';
import { WAIT_LIST, waitBadgeBounds, waitListBounds } from '../../src/shared/wait-layout.js';

const display = { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 850 } };
const size = { width: 260, height: 231 };

// 透明窗口可以越过工作区，信封与列表都必须可见，左右贴边时列表不能挡住按钮。
test('四角色和自定义图在各档缩放、负坐标及窄屏下都能展开信封', () => {
  for (const area of [display.workArea, { x:-1430,y:-800,width:1430,height:800 }, { x:0,y:0,width:320,height:600 }]) {
    for (const scale of [.5, 1, 1.5]) {
      const dims = characterSize(scale, area);
      for (const x of [area.x, area.x + area.width - dims.width]) for (const y of [area.y, area.y + area.height - dims.height]) {
        const rect = { x, y, ...dims };
        for (const role of ['dragon','maro','kokkoro','kanna','custom']) {
          const badge = waitBadgeBounds(rect, area, role, true);
          const overhang = Math.max(0, rect.x - badge.x, badge.x + badge.width - rect.x - rect.width);
          const list = waitListBounds(rect, area, 8, true, overhang);
          assert.deepEqual(list, waitListBounds(rect, area, 4, true, overhang));
          for (const box of [badge, list]) {
            assert.ok(box.x >= area.x && box.x + box.width <= area.x + area.width);
            assert.ok(box.y >= area.y && box.y + box.height <= area.y + area.height);
          }
          if (area.width > 800) {
            assert.ok(badge.x >= list.x + list.width || badge.x + badge.width <= list.x);
            assert.equal(badge.x > rect.x + rect.width / 2, x === area.x);
          }
        }
      }
    }
  }
});

// 按 60% 角色的实际窗口核对新锚点，贴左换到右侧也保留相同的竖向位置和外侧距离。
test('信封向左下微调，贴左边时镜像外侧间距并保持原尺寸', () => {
  const rect = { x: 32, y: 32, width: 156, height: 139 };
  const visible = { x: 0, y: 0, width: 220, height: 203 };
  const badge = waitBadgeBounds(rect, visible, 'dragon', false);
  assert.deepEqual(badge, { x: 18, y: 39, width: 36, height: 36 });
  const mirrored = waitBadgeBounds(rect, { ...visible, x: 32, width: 188 }, 'dragon', true);
  assert.deepEqual(mirrored, { ...badge, x: visible.width - badge.x - badge.width });
});

// 信封外伸量包含装扮避让，列表在左右两侧均须给按钮保留完整的点击区域。
test('单条、多条与多实例待办框贴近信封，左右两侧的可见间距均为十像素', () => {
  const area = display.workArea;
  for (const overhang of [0, 14, 24, 32]) for (const count of [1, 4]) for (const named of [false, true]) {
    const rect = { x: area.width - 156, y: 700, width: 156, height: 139 };
    const left = waitListBounds(rect, area, count, named, overhang);
    assert.equal(rect.x - overhang - (left.x + left.width - WAIT_LIST.inset), 10);
    const right = waitListBounds({ ...rect, x: 0 }, area, count, named, overhang);
    assert.equal(right.x + WAIT_LIST.inset - (rect.width + overhang), 10);
  }
});

// 用不对称帽檐检查实际遮挡和翻转，避免把数字本身镜像。
test('信封只在头饰靠近时向外避让', () => {
  const rect = { x:32, y:32, width:160, height:160 };
  const mask = { width:160, height:160, alpha:new Uint8Array(160 * 160) };
  const area = stageBounds(rect);
  const initial = waitBadgeBounds(rect, area, 'dragon', false, mask);
  for (let y=0; y<32; y++) mask.alpha.fill(255, y*160+15, y*160+36);
  const moved = waitBadgeBounds(rect, area, 'dragon', false, mask);
  assert.ok(moved.x < initial.x && moved.y < initial.y);
  assert.deepEqual(waitBadgeBounds(rect, area, 'dragon', true, mask), initial);
});

// 同时验证左右和上下边，吸附依据角色而不是透明窗口边距。
test('四边与角落吸附，关闭吸附仍保留屏幕边界保护', () => {
  const area = display.workArea;
  assert.deepEqual(snapCharacter({ ...size, x: 20, y: 45 }, area), { ...size, x: 0, y: 25 });
  assert.deepEqual(snapCharacter({ ...size, x: 1155, y: 620 }, area), { ...size, x: 1180, y: 644 });
  assert.deepEqual(snapCharacter({ ...size, x: 20, y: 45 }, area, false), { ...size, x: 20, y: 45 });
  assert.equal(constrainCharacter({ ...size, x: -999, y: -999 }, area).y, 25);
});

// 多显示器左侧和上方可以使用负坐标，不应错误夹到主屏幕原点。
test('负坐标副屏可以吸附与恢复', () => {
  const secondary = { id: 2, workArea: { x: -1920, y: -100, width: 1920, height: 1080 } };
  const rect = snapCharacter({ ...size, x: -1910, y: -90 }, secondary.workArea);
  const saved = capturePlacement(rect, secondary);
  assert.deepEqual(restorePlacement(saved, secondary, size), rect);
  assert.equal(rect.x, -1920);
  assert.equal(rect.y, -100);
});

// 临时缩小显示器只限制当前显示，不改变原来的自由摆放比例。
test('工作区变化后仍保留自由位置意图', () => {
  const original = { ...size, x: 438, y: 360 };
  const saved = capturePlacement(original, display);
  const encoded = JSON.stringify(saved);
  const small = { id: 1, workArea: { x: 0, y: 25, width: 800, height: 550 } };
  const temporary = restorePlacement(saved, small, size);
  assert.ok(temporary.x >= 0 && temporary.x + size.width <= 800);
  assert.equal(JSON.stringify(saved), encoded);
  assert.deepEqual(restorePlacement(saved, display, size), original);
});

// 放大角色时已经吸附的右边和底边不应跳动。
test('调整大小保留底边与吸附边', () => {
  const original = restorePlacement(null, display, size);
  const saved = capturePlacement(original, display);
  const larger = resizeCharacter(original, { width: 325, height: 289 }, saved, display.workArea);
  assert.equal(larger.x + larger.width, original.x + original.width);
  assert.equal(larger.y + larger.height, original.y + original.height);
});

// 气泡在顶部空间不足时翻到下方，左右靠边时也不会跑出屏幕。
test('独立气泡自动避让上边与右边', () => {
  const top = placeBubble({ ...size, x: 1168, y: 37 }, display.workArea);
  assert.equal(top.side, 'below');
  assert.ok(top.bounds.x + top.bounds.width <= 1436);
  const bottom = placeBubble({ ...size, x: 12, y: 632 }, display.workArea);
  assert.equal(bottom.side, 'above');
  assert.ok(bottom.bounds.x >= 4);
});

// 新档位独立于角色比例，旧设置跟随角色；校验原生边界与小屏限幅共用同一倍率。
test('气泡固定档不受角色大小影响，插件和系统保持统一大小', () => {
  const area = display.workArea;
  assert.equal(normalizeSettings({}).bubbleScale, 'auto');
  assert.equal(bubbleDimensions(130, area).scale, 0.8);
  for (const choice of [1, 1.25, 1.5]) {
    const fixed = normalizeSettings({ bubbleScale: String(choice) }).bubbleScale;
    assert.equal(normalizeSettings({ bubbleScale: fixed }).bubbleScale, choice);
    for (const scale of [.5, 1, 1.5]) {
      const character = characterSize(scale, area);
      const dimensions = bubbleDimensions(character.width, area, fixed);
      assert.equal(dimensions.scale, choice);
      const size = bubbleDimensions(260, area, choice);
      assert.deepEqual(dimensions, size);
      for (const x of [area.x, area.x + area.width - character.width]) {
        const pet = { ...character, x, y: area.y + area.height - character.height };
        const system = placeBubble(pet, area, dimensions);
        const plugin = placePluginBubble(pet, area, dimensions);
        assert.equal(plugin.horizontal, 'center');
        // 系统窗口留在工作区内。头顶插件外框可越界，两颗小泡和椭圆必须同时居中。
        assert.ok(system.bounds.x >= area.x && system.bounds.x + dimensions.width <= area.x + area.width);
        const center = pet.x + pet.width / 2;
        assert.ok(Math.abs(plugin.bounds.x + plugin.tailX - center) <= .5);
        assert.ok(Math.abs(plugin.bounds.x + plugin.bounds.width / 2 - center) <= 1);
        assert.equal(plugin.clipLeft, Math.max(0, area.x - plugin.bounds.x) / choice);
        assert.equal(plugin.clipRight, Math.max(0, plugin.bounds.x + dimensions.width - area.x - area.width) / choice);
        for (const layout of [system, plugin]) {
          assert.equal(layout.bounds.width, dimensions.width);
          assert.equal(layout.bounds.height, dimensions.height);
          assert.ok(layout.bounds.y >= area.y && layout.bounds.y + dimensions.height <= area.y + area.height);
        }
      }
    }
  }
  // 非白名单数值、异常表单及缺失字段回到原版跟随，避免保存非法画布。
  for (const bubbleScale of [-1, 0, null, 'auto', '150%', Infinity, true, 3]) {
    assert.equal(normalizeSettings({ bubbleScale }).bubbleScale, 'auto');
  }
  const small = { x: -450, y: 0, width: 248, height: 180 };
  const reduced = bubbleDimensions(130, small, 1.5);
  assert.ok(reduced.width <= small.width - 8 && reduced.height <= small.height - 8);
  assert.ok(reduced.scale < 1);
  assert.equal(bubbleDimensions(130, area, 1.5).scale, 1.5);
});

// 区分可见主体和透明边距，翻到下方时椭圆也要按画布镜像，负坐标不改变判定。
test('判断重叠时使用实际椭圆，紧凑屏幕仍能点到下层', () => {
  const first = { side: 'above', bounds: { x: -500, y: -100 } };
  const second = { side: 'above', bounds: { x: -170, y: 90 } };
  assert.equal(bubbleBodiesOverlap(first, second, 1.5), false);
  second.bounds = { x: -500, y: 120 };
  assert.equal(bubbleBodiesOverlap(first, second, 1.5), true);
  second.side = 'below';
  assert.equal(bubbleBodiesOverlap(first, second, 1.5), false);
  const area = { x: 0, y: 0, width: 1200, height: 600 };
  const pet = { x: 1000, y: 242, width: 130, height: 116 };
  const size = bubbleDimensions(pet.width, area, 1.5);
  const system = placeBubble(pet, area, size);
  const plugin = placePluginBubble(pet, area, size);
  assert.ok(Math.abs(plugin.bounds.y - system.bounds.y) >= 30);
  assert.ok(plugin.bounds.y >= 4 && plugin.bounds.y + size.height <= area.height - 4);
  assert.equal(bubbleBodiesOverlap(system, plugin, size.scale), true);
});

// 贴顶时翻转到角色下方，水平贴边仍然沿角色中线对齐。
test('插件气泡和系统气泡始终同尺寸，在负坐标屏幕上对准头顶', () => {
  const area = { x: -1440, y: -100, width: 1440, height: 900 };
  const character = { x: -240, y: 570, width: 160, height: 142 };
  const dimensions = bubbleDimensions(character.width, area);
  const layout = placePluginBubble(character, area);
  assert.equal(layout.side, 'above');
  assert.equal(layout.horizontal, 'center');
  assert.deepEqual([layout.bounds.width, layout.bounds.height], [dimensions.width, dimensions.height]);
  assert.ok(layout.bounds.y + layout.bounds.height < character.y);
  assert.ok(Math.abs(layout.bounds.x + layout.tailX - (character.x + character.width / 2)) <= 1);
  const edge = placePluginBubble({ ...character, x: -160, y: area.y }, area);
  assert.equal(edge.side, 'below');
  assert.equal(edge.horizontal, 'center');
  assert.ok(Math.abs(edge.bounds.x + edge.tailX - (-80)) <= .5);
  assert.ok(edge.clipRight > 0 && edge.clipLeft === 0);
  for (const width of [130, 160, 260, 325, 390]) {
    const pet = { ...character, width, height: Math.round(width * .89) };
    const system = placeBubble(pet, area).bounds;
    const plugin = placePluginBubble(pet, area).bounds;
    assert.deepEqual([plugin.width, plugin.height], [system.width, system.height]);
  }
});

// 用反馈图的二倍像素坐标复现半大小角色：用量椭圆中心约在 (208, 359)，头像左上角在 (370, 468)。
test('半大小用量气泡回到标出的头侧位置，贴左时镜像，泡尾与角色之间留空', () => {
  const workArea = { x: -400, y: -400, width: 1750, height: 1500 };
  const character = { x: 185, y: 234, width: 130, height: 116 };
  const dims = bubbleDimensions(character.width, workArea);
  const layout = placeBubble(character, workArea);
  assert.equal(layout.side, 'above');
  assert.equal(layout.horizontal, 'left');
  const center = bubbleOutline({ width: dims.width / dims.scale, height: dims.height / dims.scale }, layout.tailX / dims.scale);
  assert.ok(Math.abs((layout.bounds.x + center.centerX * dims.scale) * 2 - 208) <= 4, '气泡中心未落回红框横向位置');
  assert.ok(Math.abs((layout.bounds.y + center.centerY * dims.scale) * 2 - 359) <= 4, '气泡中心未落回红框纵向位置');
  const reach = (BUBBLE_FRAME.thoughtWidth - BUBBLE_FRAME.thoughtRoot) * dims.scale;
  const leftGap = character.x - (layout.bounds.x + layout.tailX + reach);
  assert.ok(leftGap >= 4 && leftGap <= 8, '左侧最小圆泡应靠近头部且避开龙角');

  const leftEdge = { ...character, x: workArea.x };
  const mirror = placeBubble(leftEdge, workArea);
  assert.equal(mirror.horizontal, 'right');
  assert.equal(mirror.side, layout.side);
  assert.equal(mirror.bounds.y, layout.bounds.y);
  const rightGap = mirror.bounds.x + mirror.tailX - reach - (leftEdge.x + leftEdge.width);
  assert.ok(Math.abs(rightGap - leftGap) <= 1, '左右位置的泡尾净距不一致');
});

// 狭窄的工作区会把椭圆推回头像上方或下方。沿实际描边采样，包含负坐标和两种翻转。
test('侧面空间不足时，椭圆靠角色的一段仍保持间距', () => {
  const area = { x: -520, y: -180, width: 290, height: 540 };
  for (const x of [area.x + 74, area.x + 86]) for (const y of [area.y + 4, area.y + 260]) {
    const character = { x, y, width: 130, height: 116 };
    const dims = bubbleDimensions(character.width, area);
    const { bounds, side, tailX } = placeBubble(character, area);
    const shape = bubbleOutline({ width: bounds.width / dims.scale, height: bounds.height / dims.scale }, tailX / dims.scale);
    for (let degree = 0; degree < 360; degree++) {
      const angle = degree * Math.PI / 180;
      const arcX = bounds.x + (shape.centerX + shape.radiusX * Math.cos(angle)) * dims.scale;
      const localY = (shape.centerY + shape.radiusY * Math.sin(angle)) * dims.scale;
      const arcY = bounds.y + (side === 'above' ? localY : bounds.height - localY);
      const dx = Math.max(0, x - arcX, arcX - x - character.width);
      const dy = Math.max(0, y - arcY, arcY - y - character.height);
      assert.ok(Math.hypot(dx, dy) - BUBBLE_FRAME.stroke * dims.scale / 2 >= 4, '空间夹紧后描边压到了角色');
    }
  }
});

// 低矮副屏上方和下方都放不下时，两种镜像方向都能把气泡放到角色旁边。
test('上下空间不足时选能容纳气泡的一侧，窗口夹紧后也不碰角色', () => {
  const area = { x: -1180, y: -310, width: 1000, height: 320 };
  for (const offset of [80, 640]) {
    const character = { ...size, x: area.x + offset, y: area.y + 45 };
    const { bounds, horizontal } = placeBubble(character, area);
    assert.equal(horizontal, offset === 80 ? 'right' : 'left');
    const gap = horizontal === 'right' ? bounds.x - (character.x + character.width) : character.x - (bounds.x + bounds.width);
    assert.ok(gap >= 6 && gap <= 7);
    assert.ok(bounds.y >= area.y + 4 && bounds.y + bounds.height <= area.y + area.height - 4);
  }
});

// 角色在各个大小下使用统一比例缩放气泡；小屏幕按短边限制，不挤扁轮廓或裁掉尾巴。
test('气泡随角色缩放，最小档文字可读，四角和负坐标屏幕内保留完整边界', () => {
  for (const area of [display.workArea, { x: -320, y: -160, width: 220, height: 175 }]) {
    let previous = 0;
    for (const factor of [.5, .6, .75, 1, 1.25, 1.5]) {
      const size = characterSize(factor, area);
      const dims = bubbleDimensions(size.width, area);
      assert.ok(dims.width >= previous);
      if (area === display.workArea) {
        assert.ok(dims.width > previous);
        assert.ok(dims.scale * 16 >= 12);
      }
      previous = dims.width;
      for (const x of [area.x, area.x + area.width - size.width])
        for (const y of [area.y, area.y + area.height - size.height]) {
          const { bounds, horizontal, tailX } = placeBubble({ ...size, x, y }, area);
          assert.deepEqual([bounds.width, bounds.height], [dims.width, dims.height]);
          assert.ok(bounds.x >= area.x && bounds.x + bounds.width <= area.x + area.width);
          assert.ok(bounds.y >= area.y && bounds.y + bounds.height <= area.y + area.height);
          const left = tailX - dims.scale * (horizontal === 'left' ? BUBBLE_FRAME.thoughtRoot : BUBBLE_FRAME.thoughtWidth - BUBBLE_FRAME.thoughtRoot);
          assert.ok(left >= 0 && left + dims.scale * BUBBLE_FRAME.thoughtWidth <= bounds.width);
        }
    }
  }
});

// 主体左移后，短句的泡链可能接近窄窗口边缘，左右两种方向都必须完整保留小圆泡。
test('短句泡链在偏左和镜像布局中都不会超出窗口', () => {
  for (const x of [600, 0]) {
    const layout = placeBubble({ ...size, x, y: 400 }, display.workArea, { width: 109, height: 89 });
    const start = layout.horizontal === 'left'
      ? layout.tailX - BUBBLE_FRAME.thoughtRoot
      : layout.tailX + BUBBLE_FRAME.thoughtRoot - BUBBLE_FRAME.thoughtWidth;
    assert.ok(start >= 0 && start + BUBBLE_FRAME.thoughtWidth <= layout.bounds.width);
  }
});

// 定位计算遵守传入的窗口边界，小工作区与负坐标显示器也不能越界。
test('气泡矩形自动避让，并约束到负坐标的小工作区', () => {
  const character = { ...size, x: 1180, y: 155 };
  assert.equal(placeBubble(character, display.workArea, { width: 150, height: 100 }).side, 'above');
  assert.equal(placeBubble(character, display.workArea, { width: 320, height: 240 }).side, 'below');
  const area = { x: -200, y: -100, width: 190, height: 180 };
  const layout = placeBubble({ x: -150, y: -90, width: 80, height: 60 }, area, { width: 320, height: 420 });
  assert.ok(layout.bounds.x >= area.x + 4 && layout.bounds.y >= area.y + 4);
  assert.ok(layout.bounds.x + layout.bounds.width <= area.x + area.width - 4);
  assert.ok(layout.bounds.y + layout.bounds.height <= area.y + area.height - 4);
});

// 小显示器临时缩放，与用户保存的 scale 分开。
test('角色可适应小工作区且保留回弹边距', () => {
  const small = characterSize(1.5, { x: 0, y: 0, width: 240, height: 200 });
  assert.ok(small.width <= 240 && small.height <= 200);
  const rect = { ...small, x: EDGE_MARGIN, y: EDGE_MARGIN };
  assert.equal(stageBounds(rect).width - small.width, 64);
});

// 附属角色可以继承开关，不能因此覆盖自己已保存的偏好或复制主角色的位置与缩放。
test('吸附与点击气泡默认开启，附属角色优先沿用已有开关', () => {
  const primary = normalizeState({ version: 1, scale: 1.25, snapEnabled: false, speechEnabled: false,
    placement: { displayId: '1', horizontal: { edge: 'start', ratio: 0 }, vertical: { edge: 'end', ratio: 1 } } });
  assert.deepEqual(normalizeState(), { version: 1, scale: 1, snapEnabled: true, speechEnabled: true, placement: null });
  assert.deepEqual(normalizeState(undefined, primary), {
    version: 1, scale: 1, snapEnabled: false, speechEnabled: false, placement: null,
  });
  const existing = normalizeState({ version: 1, snapEnabled: true }, primary);
  assert.equal(existing.snapEnabled, true);
  assert.equal(existing.speechEnabled, false);
});

// 损坏的首选项不能让角色变成无限大或移动到 NaN 坐标。
test('异常配置回退到有限、安全的位置与比例', () => {
  const state = normalizeState({ version: 1, scale: Infinity, snapEnabled: 'false',
    placement: { displayId: '1', horizontal: { edge: null, ratio: NaN }, vertical: { edge: 'end', ratio: 1 } } });
  assert.equal(state.scale, 1);
  assert.equal(state.snapEnabled, true);
  assert.equal(state.placement, null);
});
