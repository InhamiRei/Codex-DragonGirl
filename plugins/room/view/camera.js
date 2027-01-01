import * as T from './vendor/three.module.min.js';
import { arc, transition, reducedMotion } from './motion.js';
import { levels, RISE, LEFT, RIGHT, REAR, views, entrance } from './layout.js';

const clamp = T.MathUtils.clamp;

// 住宅的实际外轮廓用于计算取景，露台前方只计入栏杆而非三米高的虚拟墙。
function outline(level) {
  const corners = [];
  for (const row of level ? [levels[level - 1]] : levels) {
    const base = (row.id - 1) * RISE;
    if (row.id === 1)
      for (const z of [REAR, entrance.front]) {
        corners.push([entrance.right + 0.09, -0.42, z], [entrance.right + 0.09, 3.12, z]);
      }
    for (const x of [LEFT - 0.081, RIGHT + 0.081]) {
      for (const z of [REAR - 0.081, row.edge + 0.081]) corners.push([x, base - 0.408, z]);
      for (const z of [REAR - 0.081, row.glass]) corners.push([x, base + 3.042, z]);
      if (row.glass < row.edge) corners.push([x, base + 1.16, row.edge + 0.081]);
    }
  }
  return corners;
}

// 建立可连续环绕、俯视及在指针附近缩放的同一架透视相机。
export function orbitCamera(canvas, redraw, area = null) {
  // 城市使用窄视角镜头，减少俯视时画面边缘的倾斜，让楼与路的间距直接可见。
  const camera = new T.PerspectiveCamera(area?.fov ?? 30, 1, area?.near ?? 0.169, area?.far ?? 570);
  const normalZoom = area?.fov === 11 ? 2.27 : 2.32;
  const target = new T.Vector3(),
    origin = new T.Vector3();
  const ray = new T.Raycaster(),
    floorPlane = new T.Plane(new T.Vector3(0, 1, 0)),
    gripPlane = floorPlane.clone();
  const corners = area ? [] : [0, 1, 2, 3].map(outline);
  const custom = [];
  if (area) {
    const [left, right, back, front] = area.bounds;
    for (const x of [left, right])
      for (const z of [back, front])
        for (const y of [-0.17, z === front ? area.frontHeight : area.height]) custom.push([x, y, z]);
    if (area.extra) custom.push(...area.extra);
  }
  let tween = null,
    goal = null;
  let portraitLimit = 0, rolling = null;
  let level = 1,
    yaw = 0.29,
    pitch = 0.676,
    zoom = 1,
    distance = 29,
    editing = false,
    editHeight = 0;
  let cache;
  // 将住宅的空间端点投到相机朝向下，二分找到整个轮廓恰好落入可用画面的距离。
  function framing() {
    // 平移和跟随只移动取景中心。角度、包围盒和视口不变时沿用精确构图，无需重新二分。
    const width = Math.max(1, canvas.clientWidth),
      full = Math.max(1, canvas.clientHeight),
      height = editing && editHeight ? Math.min(full, editHeight) : full,
      aspect = height === full ? camera.aspect : width / height;
    if (
      cache &&
      cache.width === width &&
      cache.height === height &&
      cache.full === full &&
      cache.aspect === aspect &&
      cache.fov === camera.fov &&
      cache.yaw === yaw &&
      cache.pitch === pitch &&
      cache.zoom === zoom &&
      cache.level === level &&
      cache.editing === editing &&
      cache.origin.equals(origin) &&
      cache.h === area?.height &&
      cache.front === area?.frontHeight
    )
      return cache;
    // 两层住宅切换剖面与屋顶时同步取景上沿。
    if (area && area.focusY !== undefined)
      for (let i = 1; i < 8; i += 2) custom[i][1] = i % 4 === 3 ? area.frontHeight : area.height;
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw),
      up = Math.cos(pitch),
      down = Math.sin(pitch);
    const projected = (area ? custom : corners[level]).map(([x, y, z]) => {
      x -= origin.x;
      y -= origin.y;
      z -= origin.z;
      const front = x * sin + z * cos;
      return [(x * cos - z * sin) / (tan * aspect), (y * up - front * down) / tan, front * up + y * down];
    });
    const safeX = Math.min(0.165, 57 / width),
      safeY = editing ? 0.052 : 0.043;
    let low = 2,
      high = Math.max(area?.framingSpan ?? 90, (area?.framingSpan ?? 96) / aspect) * (0.268 / tan),
      x0,
      x1,
      y0,
      y1;
    for (let count = 0; count < 14; count++) {
      const dist = (low + high) * 0.5;
      x0 = y0 = Infinity;
      x1 = y1 = -Infinity;
      for (const [a, b, c] of projected) {
        const d = Math.max(0.01, dist - c);
        x0 = Math.min(x0, a / d);
        x1 = Math.max(x1, a / d);
        y0 = Math.min(y0, b / d);
        y1 = Math.max(y1, b / d);
      }
      if (x1 - x0 > 1.928 - safeX * 2 || y1 - y0 > 1.912 - safeY * 2) low = dist;
      else high = dist;
    }
    // 靠近房间时取消自动居中修正，让自由环绕的目标点保持静止。
    const fade = clamp((1.55 - zoom) / 0.55, 0, 1);
    cache = {
      width,
      height,
      full,
      aspect,
      fov: camera.fov,
      yaw,
      pitch,
      zoom,
      level,
      editing,
      origin: origin.clone(),
      h: area?.height,
      front: area?.frontHeight,
      distance: high,
      offsetX: ((x0 + x1) / 2 + safeX * 0.48) * fade,
      offsetY: ((y0 + y1) / 2) * fade,
    };
    return cache;
  }
  // 依据镜头朝向和画布宽高更新投影，拾取与实景反射共用相同的逆矩阵。
  function update() {
    const frame = framing();
    distance = frame.distance / zoom;
    const h = Math.cos(pitch) * distance;
    camera.position.set(
      target.x + h * Math.sin(yaw),
      target.y + distance * Math.sin(pitch),
      target.z + h * Math.cos(yaw),
    );
    camera.lookAt(target);
    camera.updateProjectionMatrix();
    // 编辑画布延伸到底栏后面。上方可见区沿用原取景，额外像素只从下方补出。
    const portion = frame.height / frame.full;
    const m = camera.projectionMatrix.elements;
    m[0] *= portion;
    m[5] *= portion;
    m[8] = frame.offsetX;
    m[9] = frame.offsetY * portion - (1 - portion);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
  }
  // 由客户端坐标建立三维射线，画布顶部工具栏高度由浏览器测量。
  function cast(x, y) {
    const b = canvas.getBoundingClientRect();
    ray.setFromCamera({ x: (2 * (x - b.left)) / b.width - 1, y: 1 - (2 * (y - b.top)) / b.height }, camera);
    return ray;
  }
  // 拖动时保持初次抓取的世界高度，其他拾取仍沿用当前楼板。
  function point(x, y, worldY) {
    const plane = Number.isFinite(worldY) ? gripPlane : floorPlane;
    if (plane === gripPlane) plane.constant = -worldY;
    return cast(x, y).ray.intersectPlane(plane, new T.Vector3());
  }
  // 地图、商铺和小屋各有独立的视野范围，保留用户上一次的观察角度。
  function bounds() {
    return (
      area?.bounds ?? [
        LEFT,
        level === 1 || !level ? entrance.right : RIGHT,
        REAR,
        levels[level - 1]?.edge ?? 7.65,
      ]
    );
  }
  // 限制平移目标，避免缩放后飞离场景。
  function constrain() {
    const [left, right, back, front] = area?.panBounds ?? bounds();
    target.x = clamp(target.x, left - 0.9, right + 0.9);
    target.z = clamp(target.z, back - 0.9, front + 0.9);
  }
  // 手动接管时保留屏幕上最后一帧的姿态，不强行完成旧动画。
  function interrupt() {
    tween = goal = null;
    cancelWheel();
  }
  // 逐帧插值目标点、仰角、最短方向和对数焦距，复用场景现有的按需绘制循环。
  function fly(to, duration) {
    const start = { yaw, pitch, zoom, target: target.clone() };
    const angle = arc(yaw, to.yaw);
    interrupt();
    if (
      !duration ||
      reducedMotion() ||
      (Math.abs(angle) < 1e-6 &&
        Math.abs(to.pitch - pitch) < 1e-6 &&
        Math.abs(to.zoom - zoom) < 1e-6 &&
        target.distanceTo(to.target) < 1e-6)
    ) {
      yaw = to.yaw;
      pitch = to.pitch;
      zoom = to.zoom;
      target.copy(to.target);
      update();
      redraw();
      return;
    }
    goal = to;
    tween = transition(duration, (t) => {
      yaw = start.yaw + t * angle;
      pitch = T.MathUtils.lerp(start.pitch, to.pitch, t);
      zoom = start.zoom * Math.pow(to.zoom / start.zoom, t);
      target.lerpVectors(start.target, to.target, t);
    });
    redraw();
  }
  // 返回是否还需要下一帧，完成时不留后台定时器。
  function advance(now) {
    if (tween && !tween(now)) interrupt();
    if (rolling) {
      const { log, x, y, at } = rolling;
      const dt = clamp(now - at, 0, 64);
      rolling.at = Math.max(now, at);
      const remaining = log - Math.log(zoom);
      const done = reducedMotion() || Math.abs(remaining) < 0.0006;
      const next = done ? log : log - remaining * Math.exp(-dt / 44);
      if (done) cancelWheel();
      else if (dt > 0) rolling.drawn = true;
      if (done || dt > 0) applyZoom(Math.exp(next), x, y);
    }
    return !!(tween || rolling);
  }
  // 每个场景在同一个范围内处理按键和滚轮缩放。
  function limitZoom(z) {
    return clamp(z, area?.minZoom ?? 0.668, portraitLimit || (area?.maxZoom ?? (level ? 5.41 : 2.14)));
  }
  // 以头胸的实际取景距离拉近，保留不同场所的视角与整栋剖面原有的普通缩放上限。
  function portrait(point, angle, tilt, reach) {
    if (!point) {
      portraitLimit = 0;
      interrupt();
      return;
    }
    const previousYaw = yaw, previousPitch = pitch;
    yaw = angle;
    pitch = tilt;
    const scale = framing().distance / reach;
    yaw = previousYaw;
    pitch = previousPitch;
    portraitLimit = Math.max(limitZoom(Infinity), scale * 1.5);
    fly({ target: point.clone(), yaw: angle, pitch: tilt, zoom: scale }, 485);
  }
  // 沿当前视线退到常规距离。入镜途中取消时，镜头只向后走。
  function pullBack() {
    fly({ target: target.clone(), yaw, pitch, zoom: Math.min(zoom, limitZoom(normalZoom)) }, 485);
  }
  // 退镜途中倍率可能暂时高于常规上限。接管时允许逐步缩小，禁止因上限突然跳远或继续放大。
  function manualZoom(scale) {
    return Math.max(limitZoom(scale), Math.min(zoom, scale));
  }
  // 连续按加减时沿用上次缩放目标，超出常规范围时从眼前画面接管。
  function zoomBy(factor) {
    const base = goal && zoom <= limitZoom(Infinity) ? goal : { yaw, pitch, zoom, target };
    fly({ ...base, target: base.target.clone(), zoom: manualZoom(base.zoom * factor) }, 265);
  }
  // 在同一帧的下一次取点之前，同步倍率和锚点补偿后的最终矩阵。
  function applyZoom(scale, x, y) {
    const at = level && Number.isFinite(x) ? point(x, y) : null;
    zoom = manualZoom(scale);
    update();
    if (at) {
      const to = point(x, y);
      if (to && at.distanceTo(to) < (area?.panRange ?? 11)) {
        target.add(at.sub(to));
        constrain();
        update();
      }
    }
  }
  // 双指保持直接缩放。
  function magnify(factor, x, y) {
    interrupt();
    applyZoom(zoom * factor, x, y);
    redraw();
  }
  // 中断当前平滑缩放，避免切换镜头后继续累积滚动。
  function cancelWheel() {
    rolling = null;
  }
  // 一个待绘制的目标倍率，沿用原帧循环。连续输入只修改终点，反向不必等旧目标完成。
  function wheelBy(pixels, x, y, now) {
    if (portraitLimit && tween) return true;
    const here = Math.log(zoom);
    const step = -pixels * 0.0022;
    const targetLog = rolling?.log ?? here;
    let log = targetLog + step;
    if (rolling?.drawn && (log - here) * step < -1e-10) log = here + step;
    // 入镜倍率是临时上限的 2/3，向外滚过入镜倍率的 66% 才开始退镜。
    if (portraitLimit) {
      if (pixels > 0 && Math.exp(log) < portraitLimit * (0.66 / 1.5)) return false;
      x = y = undefined;
    }
    log = Math.log(manualZoom(Math.exp(log)));
    const at = rolling?.at ?? now;
    interrupt();
    if (reducedMotion()) applyZoom(Math.exp(log), x, y);
    else if (Math.abs(log - here) > 1e-10) rolling = { log, x, y, at };
    redraw();
    return true;
  }
  // 鼠标或方向键环绕，偏航没有角度上限。
  function orbit(dx, dy) {
    interrupt();
    yaw -= dx * 0.00754;
    pitch = clamp(pitch + dy * 0.00543, area?.minPitch ?? 0.102, Math.PI / 2 - 0.0001);
    redraw();
  }
  // 平移速率匹配透视相机，拉近后也能细调取景。
  function pan(dx, dy) {
    interrupt();
    const rate = (2 * Math.tan((camera.fov * Math.PI) / 360) * distance) / framing().height;
    target.x -= rate * (dx * Math.cos(yaw) + (dy * Math.sin(yaw)) / Math.max(0.25, Math.sin(pitch)));
    target.z += rate * (dx * Math.sin(yaw) - (dy * Math.cos(yaw)) / Math.max(0.25, Math.sin(pitch)));
    constrain();
    redraw();
  }
  // 水平向前取视线在地面的方向，俯视也不改变手感。靠近家具时自动减慢移动。
  function move(right, ahead, seconds) {
    interrupt();
    const step = 2 * Math.tan((camera.fov * Math.PI) / 360) * distance * 0.62 * seconds;
    const sx = Math.sin(yaw),
      cx = Math.cos(yaw);
    const x = target.x,
      z = target.z;
    target.x += step * (right * cx - ahead * sx);
    target.z -= step * (right * sx + ahead * cx);
    constrain();
    if (x !== target.x || z !== target.z) redraw();
  }
  // 初次布景直接取景，用户主动回到全景才播放回正动画。
  function home(animate = false) {
    const [x, z] = levels[level - 1]?.center ?? [1.62, 1];
    origin.set(...(area?.center ?? [x, level ? (level - 1) * RISE + 0.761 : 4.552, z]));
    floorPlane.constant = area ? -(area.focusY ?? 0) : -Math.max(0, level - 1) * RISE;
    fly(
      {
        target: origin.clone(),
        zoom: area?.zoom ?? 1,
        yaw: area?.yaw ?? (level === 0 ? 0.294 : level === 3 ? 0.232 : level === 2 ? -0.426 : 0.269),
        pitch: area?.pitch ?? (level === 0 ? 0.186 : level === 3 ? 0.641 : level === 2 ? 0.767 : 0.666),
      },
      animate ? 540 : 0,
    );
  }
  // 正上方俯视用于家具落点和城市街区总览。
  function top(animate = false) {
    fly({ target: origin.clone(), zoom: 1, yaw: 0, pitch: Math.PI / 2 - 0.0001 }, animate ? 525 : 0);
  }
  // 双击优先聚焦最近分区，已拉近时以双击位置为中心。
  function focus(x, y, door = false) {
    const pos = point(x, y);
    if (
      !area &&
      level === 1 &&
      (door ||
        (pos &&
          pos.x >= RIGHT &&
          pos.x < entrance.right + 0.18 &&
          pos.z >= REAR - 0.25 &&
          pos.z <= entrance.front))
    ) {
      // 电梯与入户门彼此相对。双击走廊深处从侧前方看轿厢，楼号留在画面中。
      if (door === 'lift' || (!door && pos?.z < -3)) {
        fly({ target: new T.Vector3(10.548, 1.36, -4.754), zoom: 4.312, yaw: 0.724, pitch: 0.401 }, 510);
        return;
      }
      const [a, b, q, r, t] = views.entrance;
      fly({ target: new T.Vector3(a, 1.102, b), zoom: q, yaw: r, pitch: t }, 510);
      return;
    }
    const [left, right, back, front] = bounds();
    if (
      !level ||
      !pos ||
      pos.x < left - 0.3 ||
      pos.x > right + 0.3 ||
      pos.z < back - 0.3 ||
      pos.z > front + 0.3
    )
      return;
    const candidates = area ? area.focus : levels[level - 1].rooms.map((id) => views[id]);
    if (zoom < 1.48 && candidates?.length) {
      // 由距离最小的观察点决定当前视角的切换方向。
      const score = ([u, v]) => (pos.x - u) ** 2 + (pos.z - v) ** 2;
      const [a, b, q, r, t] = candidates.slice().sort((i, j) => score(i) - score(j))[0];
      fly({ target: new T.Vector3(a, (level - 1) * RISE + 0.913, b), zoom: q, yaw: r, pitch: t }, 510);
    } else {
      fly({ target: new T.Vector3(pos.x, target.y, pos.z), zoom: limitZoom(zoom * 1.49), yaw, pitch }, 384);
    }
  }
  // 定位时平滑拉近。跟随保留手动缩放，镜头只在人物离开安全区时才移动。
  function track(x, y, z, delta, focus = false, framing = null) {
    if (focus) {
      if (focus === 'travel' && zoom >= 1.61) return;
      fly(
        {
          target: new T.Vector3(x, y, z),
          // 自动避开障碍时不改变玩家选择的远近。
          zoom:
            focus === 'uncover'
              ? zoom
              : limitZoom(focus === 'returnHero' ? normalZoom : Math.max(zoom, focus === 'travel' ? 1.673 : normalZoom)),
          yaw: framing?.[0] ?? yaw,
          pitch: framing?.[1] ?? clamp(pitch, 0.46, 1.13),
        },
        521,
      );
      return;
    }
    if (tween) return;
    // 近景内沿头部连续跟随，避免套用普通跟随的宽阈值，人物走到画面边缘才跳转。
    // 留出小幅摆头的空间，拖动镜头与抚摸的归属由输入层判断。
    if (portraitLimit && zoom >= 1.45) {
      const dx = x - target.x, dy = y - target.y, dz = z - target.z;
      const span = Math.hypot(dx, dy, dz);
      if (span <= 0.046) return;
      const ease = reducedMotion() ? 1 : 1 - Math.exp(-Math.min(0.125, delta) * 12);
      const n = ease * (1 - 0.04 / span);
      target.x += dx * n;
      target.y += dy * n;
      target.z += dz * n;
      redraw();
      return;
    }
    // 减弱动态不播放缓动，但人物已经走到画面边缘时仍要有完整取景。
    if (reducedMotion()) {
      const screen = new T.Vector3(x, y, z).project(camera);
      if (Math.abs(screen.x) > 0.716 || Math.abs(screen.y) > 0.673 || Math.abs(target.y - y) > 2.14) {
        target.set(x, y, z);
        redraw();
      }
      return;
    }
    const radius = area?.fov === 11 ? 1.53 : 1.16;
    const leash = zoom < 1.45 ? (area?.fov === 11 ? 10.6 : 8.44) : radius / Math.max(1, zoom / 2.24);
    const dx = x - target.x,
      dz = z - target.z,
      len = Math.hypot(dx, dz);
    const dy = zoom < 1.45 ? 0 : y - target.y;
    if (len < leash + 0.012 && Math.abs(dy) < 0.046) return;
    const ease = 1 - Math.exp(-Math.min(0.125, delta) * 6.22);
    const n = ease * Math.max(0, 1 - leash / Math.max(len, 0.001));
    target.x += dx * n;
    target.z += dz * n;
    target.y += dy * ease;
    redraw();
  }
  return {
    camera,
    target,
    track,
    portrait,
    pullBack,
    // 调度器可据此判断何时停止绘制。
    get moving() {
      return !!(tween || rolling);
    },
    cast,
    point,
    // 别墅切层的目标高度与地面拾取高度同步。
    setView(y, zoom, pitch, animate = true) {
      floorPlane.constant = -y;
      origin.set(...area.center);
      fly({ target: origin.clone(), zoom, pitch, yaw }, animate ? 485 : 0);
    },
    // 家具只移动观察目标。主动定位挂件时从对应的室内一侧看正面，避免俯视下只剩一条边。
    reveal(p, face) {
      if (!p) return;
      if (face === undefined) return fly({ target: new T.Vector3(p.x, target.y, p.z), yaw, pitch, zoom }, 275);
      fly({ target: new T.Vector3(p.x, (p.level - 1) * RISE + p.y, p.z),
        yaw: face, pitch: 0.34, zoom: clamp(zoom, 1.6, 3.2) }, 365);
    },
    // 缓存只保存小型数值快照，重新建模后还原镜头。
    snapshot() {
      return { yaw, pitch, zoom, target: target.clone() };
    },
    // 先对准当前场地的基准高度，再覆盖离开该地点时记录的位置。
    restore(view) {
      home();
      fly(view, 0);
    },
    update,
    orbit,
    move,
    pan,
    magnify,
    wheelBy,
    cancelWheel,
    zoomBy,
    advance,
    interrupt,
    focus,
    home,
    top,
    // 切层时重建取景基线。
    floor(next, preserve = false) {
      const before = preserve ? { yaw, pitch, zoom, target: target.clone() } : null;
      level = next;
      home();
      if (before) {
        yaw = before.yaw;
        pitch = before.pitch;
        zoom = before.zoom;
        target.copy(before.target);
        if (zoom < 1.45) fly({ target: origin.clone(), yaw, pitch, zoom }, 496);
        else update();
      }
    },
    // 网格和效果预览共用底栏上方的取景高度。
    previewHeight(height) {
      editHeight = Math.max(0, height);
    },
    edit(value) {
      interrupt();
      editing = value;
      if (!editing) editHeight = 0;
      update();
      redraw();
    },
    // 全景只保留低隔墙以便同时看见房间内部。
    wide() {
      return zoom < 1.53;
    },
  };
}
