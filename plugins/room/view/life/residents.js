import * as T from '../vendor/three.module.min.js';
import { friendName, hero } from './roster.js';
import { followTargets } from './follow-target.js';
import { makeActor } from './models.js';
import { liftReading, inOpenCabin } from './lift.js';
import { simulation } from './simulation.js';
import { excursions } from './excursions.js';
import { experienceAngle } from './outings.js';
import { feeling } from './gathering.js';
import { moodBubbles } from './bubbles.js';
import { nameplates } from './nameplates.js';
import { characterRig } from './rig.js';
import { poseActor } from './poses.js';
import { propLibrary } from './props.js';
import { altitude } from './home.js';
import { doorbell } from './doorbell.js';
import { furnitureHit, clearPortrait } from './hit.js';
import { pickActor } from '../interaction/input.js';
import { preparePicking } from '../interaction/pick-skin.js';
import { interactionContext } from '../interaction/controller.js';

// Three.js 只跳过显式 false。单层按人物实际踩着的楼层筛选，不能让空的 step 变成可渲染的 null。
export function residentVisible(p, same, floor, section, ride = null) {
  return (
    !!same && (!p.hidden || inOpenCabin(p, ride)) && section !== '2' && (floor === 0 || floor === p.level)
  );
}

// 行程与画面分开管理。地图姓名、角色和脚底接触影只有一套，跨场景只换父节点。
export function residents(scene, layout, initial, ui) {
  const { canvas, $, save, go, show, status, controller } = ui;
  const cast = furnitureHit(scene),
    names = nameplates(),
    moods = moodBubbles($('residents')),
    bell = doorbell();
  const ensemble = new T.Group(),
    use = new Map(),
    actors = new Map(),
    targets = new Map(),
    loading = new Map();
  const props = propLibrary(scene.kit);
  let lastPick = null,
    on = false,
    editing = false,
    started = false,
    disposed = false,
    follow = false,
    destination = null,
    dirty = false,
    zoomTo = false,
    vol = 0,
    lastSave = 0,
    generation = 0;
  const life = simulation(layout, initial.save?.life, {
    excursions, notify, floors: ui.floors, mounts: ui.mounts, shouldHold: controller.shouldHold,
  });
  const { state, find, town } = life;
  const selected = followTargets(state, life.shifts, () => {
    follow = zoomTo = false;
    ui.onFollowLost?.();
  });
  if (state.leaving?.manual) destination = 'map';
  scene.circuits(state.lights);
  // 门铃只有在可见、实时、非试运行的页面中才会触发。事件和存档写入解耦。
  function notify(kind, value) {
    if (kind === 'emotion') {
      if (on && !ui.busy()) controller.event(value, performance.now());
      return;
    }
    if (kind === 'door') scene.toggleDoor(value);
    if (kind === 'bell' && on && !ui.busy()) {
      status('bell');
      bell.ring();
    }
    if (kind === 'visitor' || kind === 'shift') void prepare();
    if (kind === 'farewell' && on && !ui.busy() && scene.current === state.place)
      status(ui.farewell.replace('{}', friendName(value, initial.locale)));
    // 跟随近景中首次坐下或用到器械时检查一次视线。手动观察和房屋全景保持不变。
    if (
      kind === 'using' &&
      follow &&
      value.id === selected.id &&
      scene.current === 'home' &&
      !scene.active.lens.wide() &&
      !zoomTo
    )
      zoomTo = 'uncover';
    if (kind === 'switch') scene.circuits(state.lights);
    dirty = true;
  }
  // 根据模型自身骨架创建角色。缓存只保留当前参与者，移出队伍后释放显存。
  async function add(id) {
    // 角色完成前可能已经进店或离队，队列和挂载时都要确认身份。
    const wanted = () =>
      !disposed && !actors.has(id) && (attendant() === id || people().some((p) => p.id === id));
    const actor = await makeActor(id, id === hero ? 0.54 : 0.445, wanted, { picking: true });
    if (!actor || !wanted()) {
      actor?.dispose();
      return;
    }
    const rig = characterRig(actor);
    preparePicking(actor.model);
    const shadow = scene.kit.shade(ensemble, 0, 0.011, 0, 1.179, 0.746, 0.751);
    const label = document.createElement('span');
    label.className = 'person-pin';
    label.dataset.person = id;
    label.textContent = friendName(id, initial.locale);
    label.hidden = true;
    if (id !== hero) label.dataset.friend = '';
    $('residents').append(label);
    ensemble.add(rig.root);
    actors.set(id, { rig, shadow, label, night: false, tools: props.attach(rig) });
  }
  // 画面上同一身份只能有一个实例。
  function people() {
    return state.place === 'map' ? state.party.concat(state.walkers) : state.party;
  }
  // 姓名、预加载队列和模拟位置都不能单独证明一个人当前可以点到。
  function context(id) {
    const rig = targets.get(id);
    if (!rig || !on || !started || disposed || ui.busy()) return null;
    const place = scene.current,
      home = place === 'home',
      staff = id === life.shifts.attendant(place),
      p = staff ? null : people().find((q) => q.id === id);
    if (!staff) {
      const floor = home ? scene.level : 0, ride = home ? liftReading(state) : null;
      if (!p || !residentVisible(p, place === state.place, floor, scene.villaLevel(), ride)) return null;
    }
    const site = !p ? null : home ? (p.site ? find(p.site, p.job) : null) : town.site(p);
    return interactionContext({
      id, p, site, place, staff, state, shifts: life.shifts, generation, rig,
      camera: scene.active.lens.camera,
    });
  }
  // 清除上一场景的人物与拾取缓存。
  function invalidate() {
    generation++;
    lastPick = null;
    targets.clear();
    moods.clear();
    for (const { label } of actors.values()) {
      label.hidden = true;
      label.lastEdge = label.lastPosition = null;
    }
  }
  // 只为将要打开或正在观察的店预备角色，交班时可以直接复用已到店的身体。
  function attendant() {
    return life.shifts.expected(ui.viewing());
  }
  // 同批请求一次入队，复用尚未完成的任务，访客到达时主线程仍可操作镜头。
  async function prepare() {
    const tasks = [];
    const ids = people().map((p) => p.id);
    const staff = attendant();
    if (staff && !ids.includes(staff)) ids.push(staff);
    for (const id of ids) {
      if (disposed) return;
      if (actors.has(id)) continue;
      if (!loading.has(id))
        loading.set(
          id,
          add(id).finally(() => loading.delete(id)),
        );
      tasks.push(loading.get(id));
    }
    await Promise.all(tasks);
    if (!disposed) scene.request();
  }
  // 切换店铺或邻居离开时清理专属资源；阴影几何和纹理由场景共享。
  function release(id) {
    targets.delete(id);
    if (controller.activeId === id) controller.cancel();
    const { rig, shadow, label } = actors.get(id);
    rig.dispose();
    shadow.removeFromParent();
    shadow.material.dispose();
    label.remove();
    actors.delete(id);
  }
  // 只发布变化过的生活状态，避免每一帧重复引发样式计算和可访问性树更新。
  function publish(key, value) {
    if (canvas.dataset[key] === value) return;
    if (value == null) delete canvas.dataset[key];
    else canvas.dataset[key] = value;
  }
  // 房间与地图单位不同，角色在街区按统一比例缩小，名字保留屏幕字号。
  function pose(current, floor, light, active) {
    if (editing) return;
    const map = current === 'map',
      home = current === 'home',
      same = state.place === current;
    const camera = active.lens.camera;
    const staff = life.shifts.attendant(current);
    const staffed = !!staff && actors.has(staff);
    active.counter?.open(staffed);
    publish('owner', staffed ? staff : undefined);
    publish('service', active.counter ? (staffed ? 'counter' : 'self') : undefined);
    if (ensemble.parent !== active.life.world) active.life.world.add(ensemble);
    const players = people(),
      scale = map ? town.scale : 1;
    const goal = map && same ? state.journey?.goal : null;
    if (map) ui.journey(same ? (state.journey?.entry ?? null) : null);
    const lead = state.party[0];
    const ride = home ? liftReading(state) : null;
    publish('liftFloor', ride ? String(ride.floor) : undefined);
    publish('liftDoors', ride?.gap === 1 ? 'open' : undefined);
    publish('actorPlace', state.place);
    publish('actorFloor', String(lead.level));
    publish('activity', lead.site ?? lead.mode);
    publish('members', String(state.party.length));
    publish('residents', String(actors.size));
    publish('time', light);
    publish('destination', lead.job?.site);
    // 画到正在行走的路点，返回、到达或换场景时不把旧路线带到下一页。
    const walking = map && active.trail(goal ? lead : null, ui.labelSpace());
    publish('route', walking ? 'walking' : undefined);
    const pins = [],
      emotions = [];
    let seen = 0;
    use.clear();
    lastPick = null;
    targets.clear();
    const now = performance.now();
    for (const [id, member] of actors) {
      const { rig, label, shadow } = member;
      const p = players.find((q) => q.id === id);
      // 店员和来客使用同一个 ID 和渲染实例，站台不占用餐位、跟随队伍或地图名牌。
      if (!p && id !== staff) {
        if (id !== attendant()) release(id);
        else {
          rig.root.visible = shadow.visible = false;
          label.hidden = true;
        }
        continue;
      }
      label.toggleAttribute('data-party', !!p && state.party.includes(p));
      const night = light === 'night';
      if (night !== member.night) {
        rig.actor.setNight(night);
        member.night = night;
      }
      if (id === staff) {
        rig.root.visible = shadow.visible = true;
        targets.set(id, rig);
        label.hidden = true;
        member.tools({ phase: 0 }, null);
        const sample = controller.activeId === id ? controller.sample(id, now, context(id)) : null;
        const at = active.counter.pose(rig, id, state.clock, same ? state.store.time : state.clock, sample);
        if (sample) emotions.push({ emotion: sample, rig, id });
        shadow.position.set(at.x, at.y + 0.009, at.z);
        shadow.scale.set(0.791, 0.683, 1);
        continue;
      }
      const visible = residentVisible(p, same, home ? floor : 0, active.section?.get(), ride);
      rig.root.visible = shadow.visible = visible;
      if (!visible) {
        if (!label.hidden) label.hidden = true;
        continue;
      }
      const site = home && p.site ? find(p.site, p.job) : town.site(p);
      if (site) {
        use.set(site.slot, p);
        use.set(site.id, p);
        if (site.slot === 'officeSeat') use.set('desk', p);
        if (site.slot === 'studyChair') use.set('studyTable', p);
        if (site.slot === 'stoolGrand') use.set('grand', p);
      }
      if (active.section?.get() !== 'outside') targets.set(id, rig);
      const sample = controller.activeId === id ? controller.sample(id, now, context(id)) : null;
      const emotion = sample ?? feeling(state, p, site);
      const pos = poseActor(rig, p, site, state.clock, scale, emotion);
      if (emotion && !emotion.listen) emotions.push({ emotion, rig, id });
      seen++;
      member.tools(p, site);
      const raised = site?.height && p.phase > 0.5;
      const y = raised ? site.height - pos.y : 0;
      shadow.position.set(pos.x, altitude(pos) + y + 0.014 * scale, pos.z);
      const size = raised ? 0.754 : 1;
      shadow.scale.set(1.173 * size * scale, 0.849 * size * scale, 1);
      shadow.visible = !p.step && (!site || site.clip !== 'Bike');
      // 城市中每个可见模型都使用自己的身份，散步邻居不必先加入队伍。
      if (map) pins.push({ id, label, pos, base: altitude(pos), rig,
        mood: !!emotion && !emotion.listen && emotion.strength > 0.01 });
      else if (!label.hidden) label.hidden = true;
    }
    const space = map ? ui.labelSpace() : null;
    if (pins.length) names(pins, camera, space, scale, controller.activeId);
    // 只投影实际可见的人，隐藏楼层不能遗留影子、姓名或气泡。
    moods.show(emotions, camera, scale, pins, space, controller.activeId);
    publish('reaction', controller.activeId ?? undefined);
    publish('visibleActors', String(seen));
  }
  // 指令和关键状态立即保存，其余定期设恢复点。被隐藏时额外留一份当下的精确位置。
  function flush() {
    if (!started || disposed) return;
    dirty = false;
    lastSave = state.clock;
    save();
  }
  // 定位器对常被遮住的互动选取斜侧近景，普通拖动始终保留玩家自己选择的角度。
  function framing(p, place) {
    if (!p.site) return null;
    if (place !== 'home') return experienceAngle(place);
    const site = find(p.site, p.job),
      yaw = site.yaw;
    // 靠墙的柜门、球仪和书梯从侧面看才同时看得到手和操作面，优先角度跟着家具转动。
    const sides = {
      locker: 1.97,
      nightBooks: 1.674,
      arcLamp: 1.671,
      vessel: -2.654,
      ladder: -1.866,
      globe: -1.803,
      lantern: -1.025,
    };
    if (Object.hasOwn(sides, site.kind)) return [yaw + sides[site.kind], 0.552];
    switch (site.action) {
      case 'laundry':
        return [yaw - 2.352, 0.731];
      case 'airClothes':
        // 从玻璃护栏外斜看晾衣杆正面，同时保留人物的双手和衣摆。
        return [yaw - 0.255, 0.269];
      case 'fold':
        return [yaw - 1.495, 0.408];
      case 'read':
        return [yaw + 1.273, 0.372];
      case 'pack':
      case 'polish':
        return [yaw - 2.23, 0.576];
      case 'sway':
        return [yaw + 0.381, 0.432];
      case 'stars':
        return [yaw - 1.44, 0.459];
      case 'sleep':
        return [yaw - 0.454, 0.982];
      case 'type':
        return [yaw + 1.61, 0.271];
      case 'play':
        return [yaw - 1.205, 0.259];
      case 'write':
        return [yaw - 1.148, 0.37];
      case 'paint':
        return [yaw - 1.467, 0.346];
      case 'reach':
      case 'spin':
        return [yaw + 2.223, 0.518];
      case 'coffee':
        return [yaw - 1.429, 0.433];
      case 'drink':
      case 'mix':
      case 'barDrink':
        return [yaw + 0.749, 0.389];
      case 'run':
        return [yaw + 1.711, 0.498];
      case 'cycle':
        return [yaw + 1.282, 0.348];
      case 'billiards':
        return [yaw - 1.316, 0.572];
      case 'dine':
        return [yaw + 0.968, 0.436];
      case 'sip':
        return [yaw - 1.031, 0.403];
      case 'water':
      case 'smell':
      case 'leaves':
        return [yaw + 1.253, 0.448];
      default:
        return null;
    }
  }
  // 只有跟随状态才改变页面或楼层。手动离开后，即使异步加载完成也不抢回镜头。
  function followLead(dt) {
    if (!started || !on || !follow || ui.busy() || ui.dragging()) return;
    const target = selected.current();
    if (!target) return;
    const { place, p } = target;
    if (scene.current !== place) {
      // 沿用场景自身的加载锁，下一帧重新取人，异步完成后不使用旧坐标。
      if (!zoomTo && selected.id !== hero) zoomTo = 'returnHero';
      void go(place, true);
      return;
    }
    if (!p) {
      const booth = scene.active.counter?.position;
      if (!booth) return;
      scene.active.lens.track(booth.x, booth.y + 0.649, booth.z, dt, zoomTo, [booth.yaw, 0.56]);
      zoomTo = false;
      return;
    }
    const home = place === 'home';
    if (p.hidden && !(home && inOpenCabin(p, liftReading(state)))) return;
    const spot = p.pose ?? p;
    if (home && scene.level !== p.level) show(p.level, false, true);
    const detail = home && p.site ? find(p.site, p.job) : null;
    const seated = detail && ['play', 'type', 'write'].includes(detail.action);
    const raised =
      detail?.action === 'paint' || detail?.action === 'coffee' || detail?.action === 'billiards';
    const focusHeight = seated ? 0.96 : detail?.kind === 'barSeat' ? 1.238 : raised ? 0.947 : 0.649;
    const y = altitude(spot) + (place === 'map' ? 0.35 : focusHeight);
    let frame = zoomTo ? framing(p, place) : null;
    if (zoomTo && p.site && home) {
      const automatic = zoomTo === 'uncover';
      const underQuilt = find(p.site, p.job)?.action === 'sleep';
      // 工作和弹奏时沿手臂侧面取景，采用实测座高，避免头发、椅背或身后的楼梯挡住双手。
      if (!seated && detail?.action !== 'airClothes')
        frame = clearPortrait(
          scene,
          actors.get(p.id)?.rig,
          automatic && !underQuilt ? null : frame,
          automatic,
          underQuilt,
        );
      if (automatic && !frame) zoomTo = false;
    }
    const reach =
      detail?.action === 'type'
        ? 0.31
        : detail?.action === 'play'
          ? 0.24
          : detail?.action === 'write'
            ? 0.166
            : 0;
    // 同时框住角色与手头的操作面，不让椅背挤掉屏幕和琴键。
    const x = spot.x + (reach ? Math.sin(detail.yaw) * reach : 0),
      z = spot.z + (reach ? Math.cos(detail.yaw) * reach : 0);
    scene.active.lens.track(x, y, z, dt, zoomTo, frame);
    zoomTo = false;
  }
  // 切窗或锁屏后只推算状态，不能为丢失的帧再播放声音。
  function update(now, dt) {
    if (!on || !started || disposed) return;
    const at = Date.now(),
      previous = state.updated,
      wasOpen = state.door;
    if (controller.activeId) {
      const ctx = context(controller.activeId);
      if (!ctx || at - previous > 2000) controller.cancel();
      else controller.tick(performance.now(), ctx);
    }
    life.advance(at, !ui.busy());
    // 即便正在手动拖镜或看近景，也要先清理离场者，避免恢复旧的镜头跟随。
    if (selected.id !== hero) selected.current();
    if (controller.activeId && !context(controller.activeId)) controller.cancel();
    if (state.door !== wasOpen) scene.toggleDoor(state.door);
    if (at - previous > 2000) {
      scene.circuits(state.lights);
      dirty = true;
    }
    const staff = attendant();
    if (
      (staff && !actors.has(staff) && !loading.has(staff)) ||
      people().some((p) => !actors.has(p.id) && !loading.has(p.id))
    )
      void prepare();
    // 点地标表示希望步行后进入该场所。行程和镜头锁定相互独立，返回离开地图才撤销观察请求。
    if (destination === 'map' && state.place === 'map' && !ui.busy()) {
      destination = null;
      if (scene.current === 'home') void go('map', true);
    } else if (destination && destination !== 'map' && state.place !== 'map' && !ui.busy()) {
      const arrive = destination === state.place && scene.current === 'map';
      destination = null;
      if (arrive) void go(state.place, true);
    }
    ui.camera(now, dt);
    followLead(dt);
    if (dirty || state.clock - lastSave > 7.55) flush();
  }
  // 开放地图时队伍从所在建筑的入口出发，普通返回动作只改变正在看的画面。
  function openMap() {
    town.outside();
    dirty = true;
    flush();
  }
  // 地图上点击任意可见点都可以重新寻路，点店铺则以门口作为最终目标。
  function travel(via, x, y) {
    controller.cancel();
    // 队伍已经进门、画面曾被返回键取消时，再点同一场所只恢复观察，不让她们走第二次。
    if (via && via === state.place) {
      destination = null;
      void go(via, true);
      return;
    }
    const pos = Number.isFinite(x) ? scene.active.lens.point(x, y) : null;
    if (!town.travel(via, pos)) {
      status('noPath');
      return;
    }
    ui.journey(state.journey?.entry ?? null);
    destination = state.journey?.entry ?? null;
    if (follow && !zoomTo && scene.active.lens.camera.fov === 11) zoomTo = 'travel';
    flush();
    scene.request();
  }
  // 指令覆盖默认日程；普通点击不影响桌面上的其它角色。
  function interact(id) {
    if (controller.activeId === hero) controller.cancel();
    if (!life.interact(id)) {
      status('noPath');
      return;
    }
    // 玩家点电梯时先看队伍进厢，抵达大堂再切到地图。自主生活仍遵从自由镜头。
    destination = id === 'lift' && state.place === 'home' ? 'map' : null;
    if (state.party[0].mode === 'queue') status('inUse');
    flush();
    scene.request();
  }
  // 首帧之后才启动时钟和定时保存，重复 ready 只请求画面。
  function start() {
    if (disposed) return;
    if (!started) {
      started = true;
      state.updated = Date.now();
      flush();
    }
    scene.request();
  }
  // 角色站位只在新住宅和生活快照共同写入后切换。
  function prepareHome(plan) {
    const prepared = life.prepareHome(plan);
    return {
      snapshot: { ...prepared.snapshot, updated: Date.now() },
      commit() {
        prepared.commit();
        invalidate();
        use.clear();
        scene.circuits(state.lights);
        scene.toggleDoor(state.door);
      },
    };
  }
  // 装修只操作住宅副本。保留人物任务和姿势，暂停期间器械按无人使用绘制。
  function setEditing(value) {
    if (value === editing) return;
    editing = value;
    ensemble.visible = !editing;
    bell.set(on && !editing ? vol : 0);
    if (editing) {
      use.clear();
      publish('visibleActors', '0');
      publish('reaction', undefined);
    } else {
      // 装修会话已统一保存精确快照。重置墙钟和定时保存基准，避免首帧重复写入。
      state.updated = Date.now();
      lastSave = state.clock;
      dirty = false;
    }
  }
  // 关闭人物预览或重新挂载时按真实离开时间推进。隐藏时没有渲染和补铃。
  function visible(value, volume) {
    vol = volume;
    bell.set(value && !editing ? vol : 0);
    if (value === on) return;
    on = value;
    if (started) {
      if (editing) {
        // 失焦或隐藏也不能推进试摆前的任务。只保存原布局和冻结的生活快照。
        state.updated = Date.now();
        if (!on) flush();
        return;
      }
      life.advance(Date.now(), false);
      if (selected.id !== hero) selected.current();
      scene.toggleDoor(state.door);
      scene.circuits(state.lights);
      if (on) {
        void prepare();
        followLead(0);
      }
      flush();
    }
  }
  // 结束当前会话。按需导入的模块晚到也不会再创建角色。
  function dispose() {
    disposed = true;
    on = false;
    bell.close();
    for (const id of actors.keys()) release(id);
    moods.dispose();
    props.dispose();
    ensemble.removeFromParent();
  }
  return {
    context,
    followCandidates: selected.candidates,
    selectFollow: selected.select,
    get followTarget() { return selected.id; },
    invalidate,
    // 只在当前可见角色中拾取指针指向的部位。
    actorAt(x, y, closeId) {
      // 同一已绘制帧中的同点按下和松开可以复用。跨帧或切景必须重新确认遮挡。
      if (lastPick && lastPick.x === x && lastPick.y === y && lastPick.closeId === closeId)
        return lastPick.hit;
      const hit = pickActor(x, y, scene.active, targets, closeId);
      if (hit && !context(hit.id)) return null;
      if (hit) hit.width = Math.max(12, hit.width * canvas.clientHeight);
      lastPick = { x, y, closeId, hit };
      return hit;
    },
    prepare,
    start,
    visible,
    setEditing,
    prepareHome,
    get homePlan() { return life.homePlan; },
    dispose,
    update,
    pose,
    openMap,
    travel,
    // 单击右键直接撤销玩家指令。只在玩家正在看的场景生效，不能从别处把她拉回来。
    cancelActivity() {
      if (scene.current !== state.place) return;
      if (controller.activeId === hero) controller.cancel();
      const stopped = state.place === 'map' ? town.cancelTravel() : life.home.cancelActivity();
      if (!stopped) return;
      destination = state.leaving?.stopAfter && state.leaving.manual ? 'map' : null;
      ui.journey(null);
      flush();
      scene.request();
    },
    // 返回只撤销自动切到目的地的意图，保留模拟中的路线。
    dismissDestination() {
      destination = null;
    },
    interact,
    uses: use,
    // 读数取自真实队伍的行程，浏览其他楼层不会迫使轿厢回到大堂。
    get lift() {
      return liftReading(state);
    },
    get drinks() { return state.drinks; },
    get laundry() { return state.laundry; },
    // 洗衣机开始之后不再依赖角色站在洗衣机旁。
    get clock() {
      return state.clock;
    },
    snapshot() {
      const value = life.snapshot();
      if (editing) value.updated = Date.now();
      return value;
    },
    hit: cast,
    prime: bell.prime,
    // 迎客及通行期间用户不能把门合在客人身上。
    doorBusy: () =>
      !!state.door ||
      !!state.homecoming ||
      !!state.leaving ||
      state.party.some((p) => p.job?.kind === 'liftOut' || p.job?.kind === 'return') ||
      ['lift', 'ring', 'inside'].includes(state.visit?.stage),
    // 只向正在绘制的街道发送本帧过街意图。
    crossings: (active) => town.crossings(active),
    // 取消跟随后丢弃未完成的定位意图。
    following: (value) => {
      follow = value;
      if (!follow) zoomTo = false;
    },
    // 按人物实际所在的场景和楼层重新取景。
    locate: (returnHero = false) => {
      zoomTo = returnHero ? 'returnHero' : true;
      followLead(0.03);
      scene.request();
    },
    // 隐藏、卸载或仍在准备时暂停绘制。
    enabled: () => started && on && !disposed && !ui.busy(),
    // 居民位置独立于用户的返回操作。
    get place() {
      return state.place;
    },
    // 根据主角的真实踏面切换观察层。
    get level() {
      return state.party[0].level;
    },
    // 地图保留最近一次离开的建筑。
    get origin() {
      return state.origin;
    },
    // 上下文恢复时同步正在执行的开门状态。
    get door() {
      return state.door;
    },
  };
}
