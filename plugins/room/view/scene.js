import { newLots } from './city/places.js';
import { sceneCache } from './city/cache.js';
import * as T from './vendor/three.module.min.js';
import { lampCircuit, setCircuits } from './life/switches.js';
import { elevatorPanels } from './life/lift-view.js';
import { bathroomEffects } from './life/water.js';
import { movingFurniture } from './life/mechanisms.js';
import { workshop, interiorLight, batchDetails } from './materials.js';
import { architecture, buildMount } from './apartment.js';
import { finishes } from './shell.js';
import { staircase } from './stairs.js';
import { skyline, storeyWindows } from './city.js';
import { furnish } from './furniture.js';
import { optics, studioLight } from './optics.js';
import { orbitCamera } from './camera.js';
import { softwareRenderer } from './motion.js';
import { editBoard } from './decoration/board.js';
import { placementGhost } from './decoration/ghost.js';
import { availableFaces, defaultMounts, mountById, mountLevel, mountWorld, mountWalls } from './decoration/mounts.js';
import { facing, projectWall, wallGuides, wallHint } from './decoration/wall-view.js';
import { RISE, levels, flights, pieces, itemById, footprint } from './layout.js';

// 方向光产生连续的建筑投影；局部光源根据所选楼层跟随真实灯具及家具移动。
function lighting(scene, renderer, kit, skyline, interior, software) {
  const sky = new T.HemisphereLight('#fff8ef', '#c9ab98', 1.21);
  const key = new T.DirectionalLight('#ffe7cf', 2.211);
  key.castShadow = true;
  // 纯软件模式压低阴影贴图开销，保留楼层、时段和场景切换时的投影。
  const side = Math.min(software ? 1024 : 2560, renderer.capabilities.maxTextureSize);
  key.shadow.mapSize.set(side, side);
  Object.assign(key.shadow.camera, { left: -12, right: 12, bottom: -12, top: 12, near: 0.8, far: 64 });
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -0.000118;
  key.shadow.normalBias = 0.012;
  const fill = new T.DirectionalLight('#cee4ff', 0.591);
  fill.position.set(-6, 5, -8);
  scene.add(sky, key, key.target, fill);
  const direction = new T.Vector3();
  const local = [];
  // 常规住宅保留原光源数。集中搬入多盏灯时按批扩容，切回普通楼层后复用原着色器。
  function reserve(count) {
    const capacity = 14 + 4 * Math.max(0, Math.ceil((count - 14) / 4));
    while (local.length < capacity) {
      const light = new T.PointLight('#ffcc92', 0, 5.6, 2);
      scene.add(light);
      local.push(light);
    }
    local.forEach((light, i) => { light.visible = i < capacity; });
  }
  const fixed = [
    [
      [-4.37, 1.943, 1.18, 1.06],
      [-0.819, 2.178, -4.107, 0.947],
      [3.722, 2.197, -3.564, 0.978],
      [6.857, 2.383, -1.696, 0.829],
      [3.041, 2.276, 0.936, 0.612],
      [10.371, 2.23, -3.684, 0.754],
      [10.58, 2.322, 0.599, 0.847],
    ],
    [
      [-3.639, 2.466, -3.468, 1.063],
      [-4.906, 2.453, 1.248, 0.926],
      [1.548, 2.086, 1.389, 1.415],
      [6.58, 1.912, 2.418, 1.047],
      [2.681, 2.019, -4.113, 0.763],
      [7.491, 2.42, -2.29, 0.835],
    ],
    [
      [-4.344, 2.247, -4.38, 0.988],
      [2.519, 2.271, -2.611, 1.278],
      [6.842, 2.314, -1.579, 0.87],
    ],
  ];
  const sceneLights = [
    [-4.602, 1.938, 1.011],
    [3.719, 1.94, 0.418],
    [-4.481, 5.588, -1.527],
    [1.604, 5.402, 1.254],
    [1.317, 5.18, -4.04],
    [-4.336, 8.776, -2.268],
    [2.497, 8.95, -2.65],
  ];
  // 单层使用实际摆出的灯具，整栋使用分层的照明网格。
  function configure(floor, time, groups, switches) {
    const night = time === 'night',
      golden = time === 'golden';
    if (night) direction.set(-5.94, 8.34, 10);
    else if (golden) direction.set(-6.58, 4.167, 10);
    else direction.set(6.121, 8.269, 10);
    const offset = floor ? (floor - 1) * RISE : 3.36;
    key.target.position.set(0.65, offset + 0.461, floor === 1 ? 1 : -0.835);
    key.position.copy(direction).normalize().multiplyScalar(27).add(key.target.position);
    key.color.set(night ? '#adc8ff' : golden ? '#ffcc88' : '#ffead2');
    key.intensity = night ? 0.586 : golden ? 2.713 : 2.453;
    fill.color.set(night ? '#a5b9ff' : golden ? '#c7d2fa' : '#cbe1ff');
    fill.intensity = night ? 0.476 : golden ? 0.542 : 0.62;
    sky.color.set(night ? '#aec5ff' : golden ? '#ffe5cf' : '#fff9f1');
    sky.groundColor.set(night ? '#ae8c9d' : golden ? '#e69d79' : '#e1bda2');
    sky.intensity = (floor ? 1 : 1.26) * (night ? 0.716 : golden ? 0.973 : 1.008);
    scene.environmentIntensity = night ? 0.163 : golden ? 0.211 : 0.285;
    kit.bulb.color.set(night ? '#ffe0a1' : '#fff0c9').multiplyScalar(night ? 3.66 : golden ? 2.631 : 1.582);
    kit.halo.opacity = night ? 0.306 : golden ? 0.183 : 0.091;
    const slots = [
      ['diningLight', null, null, null, null, 'corridorLightL', 'corridorLightR'],
      [null, 'billiardLights'],
      ['libraryLight'],
    ];
    const lights = floor
      ? fixed[floor - 1].map(([x, y, z, amount], i) => [
          x,
          y + offset,
          z,
          switches[slots[floor - 1][i]] === false ? 0 : amount,
        ])
      : sceneLights;
    if (floor)
      for (const [id, g] of groups) {
        if (!g.userData.lamp || g.userData.placementGhost || g.parent.userData.level !== floor || switches[id] === false) continue;
        const piece = itemById.get(id);
        const spot = g.localToWorld(new T.Vector3(...g.userData.lamp));
        lights.push([spot.x, spot.y, spot.z, piece.kind === 'lantern' ? 0.558 : 0.721]);
      }
    reserve(lights.length);
    local.forEach((lamp, i) => {
      const [x, y, z, amount = 1] = lights[i] ?? [0, 0, 0, 0];
      lamp.position.set(x, y, z);
      lamp.color.set(night ? '#ffc993' : golden ? '#ffd29d' : '#ffe0bc');
      lamp.intensity = (night ? 7.15 : golden ? 3.34 : 0.981) * amount * (floor ? 1 : 1.53);
    });
    setCircuits(kit, switches);
    interior.set(time, direction);
    skyline.set(time, direction);
  }
  // 网格不更新阴影，避免搬走的家具在原位留下投影。退出时重绘一次。
  return { configure, shadows: (on) => { key.shadow.intensity = on ? 1 : 0; }, dispose: () => key.shadow.dispose() };
}

// 单层查看时只保留下部的玻璃外皮和承接踏步的地板，楼梯井内没有假封顶。
function lowerFacade(scene, kit, level, sky) {
  const { block, group, brass, ink } = kit;
  const g = group(scene, 0, (level - 1) * RISE, 0);
  storeyWindows(g, sky);
  for (const z of [-5.597, 3.515]) {
    for (let j = 0; j <= 12; j++) block(g, 0.65 + (j - 6) * 1.409, 1.48, z, 0.089, 2.967, 0.125, ink);
    block(g, 0.65, 0.388, z, 17.126, 0.078, 0.11, brass);
  }
  for (const x of [-7.795, 9.131]) {
    for (let j = 0; j <= 7; j++) block(g, x, 1.476, -5.571 + j * 1.298, 0.093, 2.976, 0.077, ink);
  }
  block(g, 0.65, -0.169, -1.011, 17.114, 0.324, 9.325, ink);
  block(g, 0.65, 0.003, -1.011, 17.041, 0.015, 9.231, kit.wood);
  batchDetails(g);
  return g;
}

// 选中时只显示落点四角和方向提示，取消选择后整个轮廓从场景移除。
function marker(scene, kit) {
  const material = new T.MeshBasicMaterial({
    color: 0x72f9cf,
    depthTest: false,
    depthWrite: false,
    transparent: true,
  });
  const root = kit.group(scene);
  root.visible = false;
  const ends = [];
  for (const x of [-1, 1])
    for (const z of [-1, 1]) {
      const p = kit.group(root);
      p.scale.set(-x, 1, -z);
      kit.block(p, 0.091, 0, 0, 0.207, 0.011, 0.03, material);
      kit.block(p, 0, 0, 0.091, 0.03, 0.011, 0.207, material);
      ends.push({ p, x, z });
    }
  const arrow = kit.group(root);
  for (const s of [-1, 1]) kit.rod(arrow, [0, 0, 0.067], [s * 0.088, 0, 0], 0.017, material);
  root.traverse((m) => {
    m.renderOrder = 99;
  });
  // 物件的正面有朝向标识，即使是方形家具也能看清按 R 后的朝向。
  function show(piece, pose, valid = true, warning = false) {
    root.visible = !!piece;
    if (!piece) return;
    const [x, z, w, d] = footprint(piece, pose);
    root.position.set(x, (piece.level - 1) * RISE + 0.062, z);
    for (const corner of ends)
      corner.p.position.set(corner.x * (w / 2 + 0.019), 0, corner.z * (d / 2 + 0.019));
    arrow.rotation.y = (pose[2] * Math.PI) / 2;
    arrow.position.set(
      Math.sin(arrow.rotation.y) * (piece.d * 0.5 + 0.041),
      0,
      Math.cos(arrow.rotation.y) * (piece.d * 0.5 + 0.041),
    );
    material.color.set(!valid ? '#ff594e' : warning ? '#ffae43' : '#60f8ce');
  }
  return { show };
}

// 独立插件持有自己的 WebGL 上下文，首次进入某一层才构建对应几何。
export function createScene(canvas, initial, project, editPanel = null) {
  const renderer = new T.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'low-power',
    alpha: false,
  });
  const software = softwareRenderer(renderer.getContext());
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  const scene = new T.Scene();
  const kit = workshop(),
    interior = interiorLight(),
    environment = studioLight(scene);
  const post = optics(renderer, scene, kit),
    exterior = kit.group(scene),
    city = skyline(exterior);
  const decor = furnish(kit),
    surfaces = finishes(kit),
    lights = lighting(scene, renderer, kit, city, interior, software);
  const sets = new Map(),
    groups = new Map(),
    stairs = flights.map((route) => staircase(scene, kit, route));
  for (const s of stairs) interior.extend(s.root);
  const below = [1, 2].map((id) => lowerFacade(scene, kit, id, city.sky));
  const markers = kit.group(scene), selection = marker(markers, kit), companion = marker(markers, kit);
  const spare = kit.group(scene), meshes = new Map();
  spare.visible = false;
  const board = editBoard(surfaces), paper = new T.Color('#ebeaf4');
  const guides = wallGuides(markers, canvas, board, candidates);
  const mounts = defaultMounts();
  let faces;
  function candidates(id) {
    if (faces?.id !== id || faces.level !== floor)
      faces = { id, level: floor, set: availableFaces(id, floor, mounts, layout, floors) };
    return faces.set;
  }
  let floors = null, realView = false, wallMode = 'auto';
  let floor = 1,
    editing = false,
    time = 'day',
    layout = initial;
  let visible = true,
    disposed = false,
    frame = 0,
    shadow = true,
    reposition = true;
  const lens = orbitCamera(canvas, request);
  // 住宅与其它地点共用一个帧循环。静态场景保留深度，机件和角色只重画动态部分。
  const actors = new T.Scene(),
    ambient = new T.HemisphereLight('#fff8f5', '#d9c2a7', 1.77);
  const lightKey = new T.DirectionalLight('#fff0dc', 1.87);
  lightKey.position.set(6, 9, 10);
  actors.add(ambient, lightKey);
  actors.environment = environment;
  const devices = kit.group(actors);
  const machines = movingFurniture(devices),
    elevator = elevatorPanels(kit, actors),
    water = bathroomEffects(actors, kit);
  const ghost = placementGhost((id) => [groups.get(id), machines.root(id)]);
  let ghostId = null;
  const places = new Map([['home', { world: scene, lens, life: { world: actors } }]]);
  let residents = null,
    switches = {};
  const cache = sceneCache(places, 2, [kit.mirror, environment]);
  let running = false,
    advancing = false,
    fullFrame = false,
    lastTick = 0;
  // 仅在屏幕上可见的城市里调度日常交通，回住宅、最小化、切走和主动暂停均停止。
  function canPlay() {
    return (
      !editing &&
      (running || residents?.enabled()) &&
      !!active.life &&
      visible &&
      !disposed &&
      !document.hidden &&
      !renderer.getContext().isContextLost()
    );
  }
  // 关闭或切走后清掉上一轮时间基准，不追赶后台时间。
  function pauseLife() {
    if (frame && !fullFrame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    lastTick = 0;
  }
  // 按实际流逝的时间前进，长任务阻塞后也不能让汽车瞬移过路口。
  function stepLife(now) {
    const dt = lastTick ? Math.max(0, (now - lastTick) / 1000) : 0;
    // 离开地图或减弱动态效果时不再拿上一帧的车辆拦住行人。
    const crossings = residents?.crossings(running && dt > 0 && current === 'map');
    if (running && dt > 0) active.life.advance?.(Math.min(0.125, dt), crossings);
    lastTick = now;
    residents?.update(now, dt);
  }
  // 只有一个待执行的屏幕刷新回调。生活推进和跟随产生的取景变化在本帧合并，避免隔帧或重复更新。
  function schedule() {
    if (!frame && !advancing && visible && !disposed && !document.hidden) frame = requestAnimationFrame(tick);
  }
  // 静止镜头直接合成动态层，运动时再更新静态深度、取景和遮挡，画质与拖动状态无关。
  function tick(now) {
    frame = 0;
    if (disposed || !visible || document.hidden || renderer.getContext().isContextLost()) return;
    // 切到别的窗口但小屋仍在屏幕上时，动态层约每秒更新 30 次。保留上次实际绘制时间，
    // 下一次按真实时间差推进生活。前台操作、切景、缩放和显式重绘不等这一拍。
    if (!fullFrame && lastTick && now - lastTick < 1000 / 30 - 0.5 && !document.hasFocus()) {
      if (canPlay()) schedule();
      return;
    }
    if (canPlay()) {
      advancing = true;
      try {
        stepLife(now);
      } finally {
        advancing = false;
      }
    }
    if (fullFrame) {
      fullFrame = false;
      renderScene(now);
    } else if (canPlay()) {
      pose();
      post.animate(active.lens.camera, active.life.world);
    }
    if (canPlay()) schedule();
  }
  // 调用角色和器械的同一份姿态，先更新位置再投影姓名，避免延迟一帧。
  function pose() {
    // 相机和车船移动都结束后再计算可见的动态实例，暂停动画时转动视角也能正确显示。
    active.life?.frame?.(active.lens.camera);
    residents?.pose(current, floor, time, active);
    if (current === 'home') {
      const uses = residents?.uses ?? new Map();
      const wall = sets.get(1)?.house.liftWall;
      elevator((!floor || floor === 1) && wall?.visible, residents?.lift);
      machines.update(floor, uses, residents?.drinks);
      water.update(floor, uses, residents?.laundry, residents?.clock);
    }
  }
  // 浏览器后台切回时重新绘制一次完整场景。
  function visibility() {
    pauseLife();
    if (!document.hidden && visible) request();
  }
  // 是否播放只影响地图动态物件，不保存到用户的家具数据。
  function playback(value, park = false) {
    if (park && visible && current === 'map') active.life.park?.();
    running = value;
    pauseLife();
    // 刚进入场所时已有完整首帧。直接接续动态层，不让横条退场时重复绘制整座城市。
    if (canPlay()) schedule();
  }
  let current = 'home',
    active = places.get('home');
  // 城市与各家店铺分别记录尚未完成的建模任务。
  const pendingPlaces = new Map();
  // 在店铺模块仍未就绪时返回再进入，只构建一次模型。失败后清除请求，下一次仍可重新准备。
  async function prepare(id) {
    if (places.has(id) || disposed) return;
    const running = pendingPlaces.get(id);
    if (running) {
      running.wanted = true;
      return running.promise;
    }
    const task = { wanted: true };
    task.promise = buildPlace(id, task);
    pendingPlaces.set(id, task);
    try {
      await task.promise;
    } finally {
      pendingPlaces.delete(id);
    }
  }
  // 只取消昂贵的建模步骤。同一份模块正在读盘时立即重进仍复用原请求。
  function abandon(id) {
    const task = pendingPlaces.get(id);
    if (task) task.wanted = false;
  }
  // 楼层与家具状态留在小屋内，城市和店铺只在第一次进入时准备自己的场景与镜头。
  async function buildPlace(id, task) {
    const factory =
      id === 'map'
        ? (await import('./district.js')).district
        : Object.hasOwn(newLots, id)
          ? (await import('./city/experience.js')).destinationScene
          : (await import('./shops.js')).storefront;
    if (disposed || !task.wanted || places.has(id)) return;
    const location = await factory(id, kit, decor, environment, () => task.wanted && !disposed);
    if (disposed || !task.wanted || !location) return;
    // 场地内保持相同的锐度和环境遮蔽，只有各自的外侧街景需要轻微离焦。
    location.world.userData.focusBounds = location.area.bounds;
    location.world.userData.district = id === 'map';
    location.lens = orbitCamera(canvas, request, location.area);
    places.set(id, location);
    cache.trim(current, id);
  }
  // 共用单个 WebGL 上下文，同一场所再次进入时保留视野。
  function visit(id, overview = false) {
    if (!places.has(id) || disposed) return;
    stopMotion();
    current = id;
    active = places.get(id);
    active.lens.camera.aspect = lens.camera.aspect;
    cache.touch(id);
    if ((!active.visited || overview) && id !== 'home') active.lens.home();
    active.visited = true;
    shadow = reposition = true;
    draw();
  }
  // 切换画面或隐藏时取消过渡，不把副场景的动画延续到家里。
  function stopMotion() {
    pauseLife();
    active.lens.interrupt();
    const door = sets.get(1)?.house.door;
    if (door?.moving) {
      door.settle();
      shadow = true;
    }
    delete canvas.dataset.moving;
    delete canvas.dataset.swing;
  }
  // 用户直接拖动时仅打断镜头；门的动作可以独立完成。
  function interrupt() {
    active.lens.interrupt();
    delete canvas.dataset.moving;
  }
  // 同步门的开合状态，不触碰家具和版本化存档。
  function toggleDoor(desired) {
    if (desired === undefined && (current !== 'home' || floor !== 1 || editing)) return;
    const door = sets.get(1).house.door;
    if (desired === door.open) return;
    canvas.dataset.doorOpen = String(door.toggle());
    if (current !== 'home' || floor !== 1 || !visible) {
      door.settle();
      return;
    }
    if (door.moving) canvas.dataset.swing = 'true';
    shadow = true;
    request();
  }
  // 模型和可动件始终按实例编号复用，进入试摆不提前构建别层家具。
  function ensure(piece) {
    if (groups.has(piece.id)) return groups.get(piece.id);
    const g = kit.group(spare), pickable = [];
    g.name = piece.id;
    groups.set(piece.id, g);
    if (piece.mount) buildMount(g, kit, decor, piece);
    else decor.makers[piece.kind](g);
    if (g.userData.lamp) lampCircuit(kit, g, piece.id);
    machines.collect(g, { ...piece, level: 0 }, pickable);
    batchDetails(g);
    g.traverse((obj) => {
      if (obj.isMesh && !obj.material.transparent) pickable.push(obj);
    });
    meshes.set(piece.id, pickable);
    if (!piece.mount && !['rug', 'musicRug', 'guestMat', 'patioMat'].includes(piece.kind))
      kit.shade(g, 0, 0.037, 0, piece.w * 1.58, piece.d * 1.63, 0.88);
    interior.extend(g);
    return g;
  }
  // 切换所属楼层时，同时迁移可动部件、灯和拾取对象。尚未打开的楼层按需挂载。
  function attach(piece) {
    const dest = sets.get(piece.level);
    const g = dest ? ensure(piece) : groups.get(piece.id);
    if (!g) return;
    const parent = dest?.furniture ?? spare;
    if (g.parent !== parent) {
      const source = sets.get(g.parent.userData.level);
      if (source) source.pickable = source.pickable.filter((m) => m.userData.piece.id !== piece.id);
      parent.add(g);
      if (dest) {
        for (const obj of meshes.get(piece.id)) {
          obj.userData.piece = piece;
          dest.pickable.push(obj);
        }
      }
      return { g, changed: true };
    }
    return { g, changed: false };
  }
  function position(piece, pose, preview = true) {
    const { g, changed } = attach(piece) ?? {};
    if (!g) return;
    const [x, z, r] = pose, angle = r * Math.PI / 2;
    if (!changed && g.position.x === x && g.position.z === z && g.rotation.y === angle) return;
    g.position.set(x, 0, z);
    g.rotation.y = angle;
    g.updateWorldMatrix(true, true);
    machines.position(sets.has(piece.level) ? piece : { ...piece, level: 0 }, g);
    if (g.userData.lamp) reposition = true;
    shadow = true;
    if (preview) request();
  }
  // 编辑拖动只改显示层的单个位置。正式布局和生活站点等应用时一起发布。
  function mount(id, pose, preview = true) {
    mounts[id] = pose;
    const level = mountLevel(pose);
    const { g } = attach({ ...mountById.get(id), level }) ?? {};
    if (!g) return;
    const center = mountWorld(pose);
    if (center) {
      g.position.set(center.x, center.y, center.z);
      g.rotation.y = center.yaw;
      g.updateWorldMatrix(true, true);
    }
    shadow = true;
    if (preview) request();
  }
  function cutMounts() {
    for (const [id, pose] of Object.entries(mounts)) {
      const g = groups.get(id), set = sets.get(mountLevel(pose));
      if (!g || !set?.root.visible) continue;
      const section = set.house.sections.find(w => w.id === pose.wall);
      g.visible = section.full.visible && facing(mountWalls.get(pose.wall), lens.camera.position) === pose.side;
    }
  }
  function located(piece) {
    const level = floors?.[piece.id] ?? piece.level;
    return level === piece.level ? piece : { ...piece, level };
  }
  function build(level) {
    if (sets.has(level)) return;
    const root = kit.group(scene, 0, (level - 1) * RISE, 0);
    const house = architecture(root, kit, decor, level, surfaces);
    const furniture = kit.group(root);
    furniture.userData.level = level;
    sets.set(level, { root, house, furniture, pickable: [] });
    for (const original of pieces) {
      const piece = located(original);
      if (piece.level === level) position(piece, layout[piece.id], false);
    }
    for (const [id, pose] of Object.entries(mounts)) if (mountLevel(pose) === level) mount(id, pose, false);
    interior.extend(root);
    root.updateWorldMatrix(true, true);
  }
  // 切层或展开整栋时，保留能通向当前层的上下两跑。
  function show(next, preserve = false) {
    stopMotion();
    floor = next;
    if (floor) build(floor);
    else for (const row of levels) build(row.id);
    for (const [id, set] of sets) set.root.visible = !floor || floor === id;
    for (const { root, route, landing } of stairs) {
      root.visible = !floor || floor === route.from || floor === route.to;
      landing.visible = floor === route.from;
    }
    editSurface();
    shadow = true;
    reposition = true;
    lens.floor(floor, preserve);
    canvas.dataset.doorOpen = String(sets.get(1)?.house.door?.open ?? false);
  }
  // 更新全部已有模型时跳过未变的位置。新楼层在第一次显示时直接读取最新布局。
  function place(next, locations = null, hanging = defaultMounts()) {
    faces = null;
    layout = next;
    floors = locations;
    for (const piece of pieces) position(located(piece), next[piece.id], false);
    for (const id of mountById.keys()) mount(id, hanging[id] ?? null, false);
    request();
  }
  // 一次射线同时取得实例和手抓高度。半透明待放件即使与已有家具重叠，也可从原处抓起。
  function grab(x, y, preferredIds) {
    if (!floor) return null;
    const hits = lens.cast(x, y).intersectObjects(sets.get(floor).pickable, false)
      .filter(({ object }) => !object.userData.piece.mount || groups.get(object.userData.piece.id).visible);
    const preferred = preferredIds?.length && hits.find((h) => preferredIds.includes(h.object.userData.piece.id));
    const hit = preferred || hits[0];
    return hit ? { piece: hit.object.userData.piece, point: hit.point } : null;
  }
  function pick(x, y) {
    return grab(x, y)?.piece ?? null;
  }
  // 楼梯的上行使用踏板和扶手几何，下行只在真实洞口范围内触发。
  function destination(x, y) {
    const ray = active.lens.cast(x, y);
    if (current !== 'home') return active.pick?.(ray) ?? null;
    if (floor === 1 && sets.get(1).house.door.hit(ray)) return 'door';
    if (floor) {
      const ground = lens.point(x, y);
      for (const flight of stairs) {
        const level = flight.hit(ray, floor, ground);
        if (level) return level;
      }
      return null;
    }
    let nearest = Infinity,
      level = null;
    for (const [id, set] of sets) {
      const visibleMeshes = [];
      set.root.traverseVisible((obj) => {
        if (obj.isMesh && !obj.material.transparent) visibleMeshes.push(obj);
      });
      const hit = ray.intersectObjects(visibleMeshes, false)[0];
      if (hit && hit.distance < nearest) {
        nearest = hit.distance;
        level = id;
      }
    }
    return level;
  }
  // 镜头、门和场所共用一次帧调度。画质由设备与画布决定，不因拖动或停止而改变。
  function draw(now = performance.now()) {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    fullFrame = true;
    tick(now);
  }
  // 绘制已合并的相机、折叠墙和门扇，再用同一份相机矩阵合成人物。
  function renderScene(now) {
    const { world, lens: currentLens } = active;
    const { camera, target } = currentLens;
    const moving = currentLens.advance(now);
    currentLens.update();
    const grid = editing && !realView;
    const sweeping = grid && board.advance(now, camera.aspect);
    let swinging = false;
    if (current === 'home') {
      const door = sets.get(1)?.house.door;
      if (door?.moving) {
        swinging = door.advance(now);
        shadow = true;
      }
      for (const set of sets.values())
        if (set.root.visible) {
          set.house.cutaway(camera.position, target, {
            editing: grid,
            wallMode,
            wide: lens.wide(),
            stack: !floor,
            below: false,
          });
          set.house.casters.visible = shadow && !grid;
        }
      cutMounts();
      guides.update(lens, grid && floor);
      if (reposition) {
        ambient.intensity = time === 'night' ? 0.945 : 1.77;
        lightKey.color.set(time === 'night' ? '#bcb9ff' : time === 'golden' ? '#fdc884' : '#fff0dc');
        for (const { house } of sets.values())
          for (const [id, set] of house.drapes) set(switches[id] === false);
        lights.configure(floor, time, groups, switches);
      }
    } else {
      if (reposition) active.light(time);
      active.update?.(camera, target, project);
      if (active.casters) active.casters.visible = shadow;
    }
    if (shadow && !grid) renderer.shadowMap.needsUpdate = true;
    pose();
    post.render(camera, current === 'home' ? floor : 1, time, world, active.life?.world, grid);
    if (shadow) {
      if (current === 'home') for (const set of sets.values()) set.house.casters.visible = false;
      if (active.casters) active.casters.visible = false;
    }
    shadow = reposition = false;
    if (!moving) delete canvas.dataset.moving;
    if (!swinging) delete canvas.dataset.swing;
    if (moving || swinging || sweeping) request();
  }
  // 静止时不运行计时器，连续操作合并到下一帧。
  function request() {
    if (!visible || disposed) return;
    if (active.lens.moving) canvas.dataset.moving = 'true';
    fullFrame = true;
    schedule();
  }
  // 配合高分屏，在超大画布上限制离屏纹理总像素数量。
  function resize() {
    // 切到问答或设置时画布没有布局尺寸，保留原缓冲，返回时再核对大小。
    if (disposed || !visible) return;
    const w = Math.max(2, canvas.clientWidth),
      h = Math.max(2, canvas.clientHeight);
    // 软件渲染只缩小内部帧缓冲，布局、相机比例和点击坐标仍按 CSS 像素计算。
    const budget = software ? 360000 : 3250000;
    const ratio = Math.min(devicePixelRatio, 2, Math.sqrt(budget / (w * h)), 4096 / Math.max(w, h));
    const width = Math.max(2, Math.round(w * ratio)),
      height = Math.max(2, Math.round(h * ratio));
    lens.camera.aspect = active.lens.camera.aspect = w / h;
    // 底栏展开时画布本身尺寸不变，仅调整取景区；拾取前同步逆矩阵。
    if (editing && editPanel) {
      lens.previewHeight(Math.max(1, h - editPanel.offsetHeight));
      lens.update();
      request();
    }
    if (canvas.width !== width || canvas.height !== height) {
      renderer.setSize(width, height, false);
      post.resize(width, height);
      request();
    }
  }
  // 移出当前页面时立即暂停绘制，恢复时重新核对可用尺寸。
  function setVisible(value) {
    visible = value !== false;
    if (visible) {
      resize();
      // 首次挂载和同尺寸重显也需要提交住宅画面。
      request();
    } else {
      stopMotion();
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }
  // 用户偏好与存档独立，切灯不会产生布局写入。
  function light(mode) {
    if (!['day', 'golden', 'night'].includes(mode)) return;
    shadow = true;
    reposition = true;
    time = mode;
    request();
  }
  // 试摆、真实预览和普通模式共享原主屋，统一恢复外景和面层。切层不重播入场动画。
  function editSurface(animate = false) {
    const grid = editing && !realView && !!floor;
    exterior.visible = !grid;
    lights.shadows(!grid);
    scene.background = grid ? paper : null;
    for (let j = 0; j < below.length; j++) below[j].visible = !grid && floor > j + 1;
    board.show(grid ? sets.get(floor).house : null, animate);
  }
  // 结束编辑后立即恢复吊灯和正常的墙体剖切。
  function setEditing(value) {
    if (editing === value) return;
    editing = value;
    realView = false;
    if (!editing) {
      showGhost(null);
      guides.select(null);
    }
    pauseLife();
    residents?.setEditing(value);
    editSurface(value);
    resize();
    shadow = true;
    lens.edit(value);
  }
  function showGhost(piece, paired) {
    const id = piece?.id ?? null;
    if (id === ghostId) return;
    ghostId = id;
    ghost.show(id ? (paired ? [id, paired.piece.id] : [id]) : []);
    reposition = shadow = true;
  }
  // 选中角标不参与阴影计算。
  function highlight(piece, pose, valid, paired, warning) {
    showGhost(piece && valid === false ? piece : null, paired);
    guides.select(piece, pose, valid, warning);
    selection.show(piece?.mount ? null : piece, pose, valid, warning);
    companion.show(paired?.piece, paired?.pose, valid, warning);
    request();
  }
  // 上下文恢复后重新编译遮挡与光照，无需重新写入存档。
  function recover() {
    shadow = true;
    reposition = true;
    resize();
    request();
  }
  // 销毁页面时逐项释放共用材质、纹理、几何和实例缓冲。
  function dispose() {
    if (disposed) return;
    disposed = true;
    observer.disconnect();
    stopMotion();
    cancelAnimationFrame(frame);
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', visibility);
    board.dispose();
    ghost.dispose();
    const assets = new Set([environment]);
    const worlds = Array.from(places.values()).flatMap((place) =>
      place.life ? [place.world, place.life.world] : [place.world],
    );
    for (const world of worlds)
      world.traverse((item) => {
        if (item.shadow?.map) assets.add(item.shadow.map);
        if (item.geometry) assets.add(item.geometry);
        if (item.isInstancedMesh) assets.add(item);
        if (!item.material) return;
        assets.add(item.material);
        for (const value of Object.values(item.material)) if (value?.isTexture) assets.add(value);
      });
    for (const asset of assets) asset.dispose();
    post.dispose();
    lights.dispose();
    renderer.dispose();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  if (editPanel) observer.observe(editPanel);
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', visibility);
  resize();
  return {
    floor: show,
    // 设置只改变主屋剖切，保留当前楼层、观察方向和跟随目标。
    walls(mode) {
      wallMode = mode;
      request();
    },
    // 视图与模拟相互独立。共享场所对象只用于绘制、遮挡拾取和镜头定位。
    connect(life) {
      residents = life;
      request();
    },
    // 单独改变灯与帘的状态，不重置当前楼层或相机。
    circuits(values) {
      switches = values;
      reposition = shadow = true;
      request();
    },
    request,
    kit,
    groups,
    sets,
    stairs,
    // 显示场景可能与居民位置不同。
    get current() {
      return current;
    },
    // 零表示整栋剖面。
    get level() {
      return floor;
    },
    // 控制器只操作当前镜头与画面。
    get active() {
      return active;
    },
    // 沿用玄关聚焦标记，方便双击手势切换。
    get atDoor() {
      return sets.get(1)?.house.door?.open;
    },
    place,
    position,
    mount,
    wallAt: (x, y, id, lock) => projectWall(lens, floor, x, y, id, lock),
    wallHint: id => wallHint(lens, floor, candidates(id)),
    hoverWall(x, y) {
      if (guides.point(lens, floor, x, y)) request();
    },
    highlight,
    setEditing,
    editView(real) {
      interrupt();
      realView = real;
      if (real) showGhost(null);
      editSurface();
      resize();
      shadow = reposition = true;
      request();
    },
    draw,
    // 外层加载页等待的是真实尺寸下的已绘制场景。
    present() {
      resize();
      draw();
    },
    setVisible,
    dispose,
    recover,
    prepare,
    abandon,
    visit,
    // 参观中的别墅楼层只属于该栋住宅，主屋的楼层和撤销历史保持原样。
    villaLevel() {
      return active.section?.get();
    },
    // 切换别墅外观时同步更新固定阴影和可见构件。
    villaDisplay(view) {
      if (!active.section) return;
      active.section.set(view, active.lens);
      shadow = reposition = true;
      request();
    },
    // 键盘焦点可唤回屏外入口。
    reveal(id) {
      active.lens.reveal(active.destinations?.[id]);
    },
    interrupt,
    toggleDoor,
    playback,
    point: lens.point,
    grab,
    pick,
    destination,
    // 输入只交给正在显示的镜头。
    orbit: (x, y) => active.lens.orbit(x, y),
    // 平移在当前相机的投影平面上计算。
    pan: (x, y) => active.lens.pan(x, y),
    // 滚轮缩放保持光标下的场景锚点。
    magnify: (factor, x, y) => active.lens.magnify(factor, x, y),
    // 工具栏缩放应用短过渡。
    zoomBy: (factor) => active.lens.zoomBy(factor),
    light,
    // 右侧按钮使用缓动；初次加载和重新布景不播放空镜头。
    home: () => active.lens.home(true),
    // 俯视保留当前场景的边界。
    top: () => active.lens.top(true),
    // 聚焦时允许使用整段玄关的包围框。
    focus: (x, y, door) => active.lens.focus(x, y, door),
  };
}
