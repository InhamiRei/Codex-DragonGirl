# 角色回应、情绪与任务暂停

面向小屋源码维护者。以下模块均在 `view/` 内，接入者为 `main.js` 和 `life/residents.js`。无需改动主进程、原有生活存档或角色模型。此文档和测试不随视图分发。

## 最小接入

```js
import { createController, interactionContext } from './interaction/controller.js';
import { createEmotionState } from './interaction/emotion-state.js';
import { createInteractionSound } from './interaction/sound.js';

const controller = createController({
  emotion: createEmotionState(),
  sound: createInteractionSound(),
});
controller.configure(prefs);
controller.setVolume(visible ? volume : 0);
const life = simulation(layout, saved, { excursions, notify, shouldHold: controller.shouldHold });

function respond(intent, person) {
  const ctx = interactionContext(person);
  controller.accept(intent, ctx);
  scene.request();
}
```

- 输入层在用户按下时调用 `controller.prime()`，归属确定后才调用 `respond`。意图含 `id, kind, part, at, count`，其中 `kind` 为 `tap`、`hold` 或 `stroke`。触屏可长按，鼠标上滚进入近景只调整镜头，不派发回应。按下后移动的 `dx, dy` 是相对手势起点的屏幕位移除以投影头宽，右和下为正。抚摸开始后只调用 `controller.stroke(dx, dy, now)`，松手调用 `endStroke(now)`。
- `person` 是当前可见角色的临时查询结果，含 `id, p, site, place, staff, state, shifts, generation, rig, camera`。柜台角色传 `p: null, staff: true`。只有 `ctx.closeup` 允许进入近景。镜头和闲置定位由外层独立负责。
- 用 `controller.activeId` 查目标。每帧先用最新情境执行 `controller.tick(now, ctx)`，再执行原生活推进。绘制时取 `controller.sample(id, now, ctx) ?? feeling(state, p, site)` 给 `poseActor`。柜台用 `counter.pose(rig, id, clock, time, sample)`。所有互动时间为单调毫秒，模拟日期仍为绝对毫秒，姿态和动作时间为秒。
- 目标失效、换层、换场、失焦、弹窗、手势异常和关闭功能时调用 `controller.cancel()`。隐藏或不可操作时另设音量为零。销毁时调用 `controller.close()`。取消不重新派任务，也不清除同一会话的情绪。
- 四项开关默认开启。总开关关闭时外层旁路角色输入，控制器撤掉回应、暂停、声音和记忆。情绪和声音各有独立开关。近景开关及其退出由外层处理。

## 各模块与独立停用

### 回应控制与暂停

[controller.js](view/interaction/controller.js) 的 `resolveReaction(intent, ctx, mood, index)` 只返回选择结果。控制器同一时刻持有一轮主要回应。住宅和独立地点默认 4 秒，当班、交通、繁忙操作和城市大地图约 1.1 秒。除大地图外的独立场景均可申请近景，门槛、换班和通行等受限过程除外。连点改变剩余动作，截止时刻固定。持续抚摸到期仅留下方向，既不续停也不重播音效。

[simulation.js](view/life/simulation.js) 的可选 `shouldHold(p, {state, shifts, at})` 在实时子步中点查询。时间源 `monotonic` 默认采用 `performance.now()`。控制器先退掉画面回应，模拟随后仍能判断跨过截止时间的那一帧哪些子步属于暂停。命令和离线补算通过查询函数的可选 `release(p)` 解除本人占用，省略人物则全部解除。省略 `shouldHold` 即停用暂停。

住宅在 [household.js](view/life/household.js) 内跳过目标的活动计时，别墅由 [excursions.js](view/life/excursions.js) 转给 [stores.js](view/life/stores.js)。空闲、普通平地步行、稳定使用中的弹琴、喝茶或咖啡、看书、空手坐着休息和参观可暂停。杯沿靠近嘴、使用器械、上下楼、通行、进出、迎客、离店、通勤、当班、搬运和改道时继续当前任务。每步重新检查所属人物、任务引用、地点、站位和模式。命令即使重选同一件家具也先释放。同行人员、设备和全队计时继续。

步行中的 `pause: 'walk'` 先让原先的 `advanceWalk` 继续走到最近一次双脚支撑，再把活动与位置的推进停住。动作样本的 `planted` 控制短暂落脚、站稳和恢复，保留原始步态相位与落脚位置。因改道或邻居靠近而让行时立刻释放，不在同一轮重新申请。

住宅家具旁的站姿单独用 `pause: 'stand'` 处理，人物的生活状态仍为 `use`。看画、看钟、照镜子或闻花时可以回身。开关灯、拉窗帘和操作唱机时，[控制器](view/interaction/controller.js) 根据[手部动作时序](view/life/action-timing.js)判断是否已收手。转身时淡出原先看向家具的动作，回应后接着做，灯和窗帘不会重复切换。整理衣柜等家务保持原流程。

[facing.js](view/interaction/facing.js) 为获得暂停的空闲、步行或家具旁站立的角色生成转身。用双脚落地时相机到人物的水平向量和原路线偏航计算最短转角，家具旁按实际站位 `p.pose` 计算，俯视时保留稳定方向。头和肩先动，约 120 毫秒后再按转角分一至三组左右换步。每半步只有一只脚抬起，另一只脚的落点和鞋尖方向抵消身体转角。镜头继续绕行时头胸在舒适角内补偿，脚下不追着镜头反复换向。结束前逆序回到原落脚位置，最后 130 毫秒衔接原步态。角度只交给模型根节点和关节，不写入人物。主动改道和强制让行时直接放开，不等动画播完。想单独停用转身，可在姿势层省略 `turnFeet` 和根节点偏航，在动作层忽略 `facing` 的头胸修正，保留控制器的停步时序供尾巴使用。

电梯门打开时，已进厢等候同伴的人和等待出厢的乘客仍保留 `hidden` 标志。通过 [inOpenCabin](view/life/lift.js) 确认可见后，点击可在原地转向镜头，沿用约 1.1 秒的简短回应。这个转角只作用于显示，电梯照常放行。轮到本人出厢时，步态立即接管双脚，剩余转角在 220 毫秒内收回。门关闭后按原有可见性规则清除回应。

城市大地图的 `canPause` 与 `closeup` 始终为 `false`。街区模拟只按原有路线、交通和日程推进，点击与连点都不会请求暂停。人物行走时，用本帧相机与人物位置确定回望方向，只给 `Head` 叠加水平偏航，最大约 39°。保留原步态、眨眼、尾巴和发饰动画及气泡，跳过附加表情和部件动作。静止时可以做普通短回应，闲逛等待时间照常推进。

独立公共地点按现有入口位置和桥面高差处理，在独立公园过桥和已到固定观景位的权限不同。要单独撤回普通停步，令 `pauseKind` 对 idle 和 walk 返回空即可。

[行走与姿态计时](view/life/movement.js) 用弱引用在人物对象之外按任务记录跳过的秒数。[poses.js](view/life/poses.js) 中站姿 Idle 采样扣除这段时间，眼睑仍取场景时钟。琴键、指腹、桌杯、手腕和饮料余量沿用原来的活动时间。保存只有实际进度，重新加载不恢复互动持有。

### 情绪计算

[emotion-state.js](view/interaction/emotion-state.js) 无渲染、音频和模拟依赖。可单独调用。

```js
const mood = createEmotionState({ halfLife: 60000, memory: 30000 });
mood.apply(id, 'drink', 1000);
mood.apply(id, 'tap', 1700, { count: 2, focused: true });
mood.remember(id, 'tilt', 1700);
const result = mood.read(id, 2300);
mood.clear();
```

每个 ID 的愉悦、活跃、烦躁都在 0–1 内，向 0.5、0.5、0 衰减。`apply` 和 `read` 返回副本。输入事件只记开始，`remember` 只标注这次回应。生活事件为 `drink`、`welcome`、`rest`、`exercise`，由 `notify('emotion', {id, event})` 转交 `controller.event(value, now)` 后立即返回。迎客取实际进屋时刻，喝茶取第一口完成且扣量时刻，活动完成取自然退出前。离线补算沿用原静默过滤。原同伴交谈和生活随机数保持独立。省略 `emotion` 或关闭情绪模拟时，部位、情境、连点和安全限制仍有效。

### 通用动作及部件层

[motion.js](view/interaction/motion.js) 中 `sampleReaction(round, now, stroke, limits)` 计算动作和表情权重。原 [express](view/life/emotion.js) 分流至 `applyMotion(rig, sample)`，同一帧只进入一条路径。空手可动胸肩、手和头，持物和工作保留手部接触，只动头眼和少量附属部件，杯沿接近嘴时进一步限幅，睡眠保持闭眼及寝具接触。抚摸按相机与头骨父节点换算，水平约 8°、垂直约 5°，释放约 320 毫秒。直接不传互动样本即可恢复生活表现。

龙娘的特殊眼神由 `controller.accept` 在同一轮内记录。350 毫秒内同一人第二下有效点击亮星，最多 2 秒，后续连点不续时。近景从头部起拖的 `stroke` 会将星光平滑换成爱心。两种眼神通常在 180 毫秒内亮起，自然结束前 500 毫秒淡出。轻轻划过时，头部从松手起回正，爱心会先完整亮起，从抚摸开始后 300 毫秒或松手时刻中较晚的一刻起淡出 320 毫秒。临近本轮截止时缩短爱心动画，始终按原时刻结束回应。睡眠、简短回应和地图不传 `sample.specialEyes`，取消即清除。角色互动开关控制触发，情绪模拟开关不影响手势。

[specialEyes](view/life/special-eyes.js) 初始化时在白裙龙娘的原网格上标出虹膜、上下反光和面颊。眼睛和脸共用一份局部材质，保留原有反光和遮挡，不增加网格。每帧用 `sample.specialEyes` 的 `star`、`heart` 分别控制两种效果，`age` 以秒计，切换时延续闪动节奏。[表情层](view/life/emotion.js) 让星星眼略微睁圆，爱心眼略弯。眨眼优先，闭眼、无信号或已取消时两种权重同时归零。若网格分区不匹配则保留自然眼神。[专项测试](../../tests/plugins/room-special-eyes.test.js) 检查手势、切换、截止和模型还原，符号的清晰度仍需用同机位正侧视图复核。

爱心用独立的 `heartAge` 计时。星光切到爱心时从第一拍开始，爱心还在淡出时再次抚摸会接着跳。每轮 1.28 秒，第一拍约在 210 毫秒到达峰值，随后收回，约在 440 毫秒轻轻回弹。心形上弧的反光滑过，面颊稍晚泛红。

[parts.js](view/interaction/parts.js) 的 `applyParts(rig, sample)` 只在回应期间执行。除大地图行走外，普通点击直接触发，近景的 `ear`、`tail`、`wing`、`ornament` 等命中可强化对应部件。不支持的骨骼由 `rig.bend` 跳过。要独立停用，移除 [motion.js](view/interaction/motion.js) 中部件调用及其导入即可，原模型剪辑保持不变。

| 角色 | 使用的现有骨骼与边界 |
| --- | --- |
| 龙娘 | 分段龙尾、耳、呆毛、流苏。白裙模型没有独立翼骨，角跟随头部 |
| 大肥鱼 | 鳍耳与鳍尖、鲸尾分段、双尾鳍 |
| 极其猫 | 猫耳左右错拍，尾部后段加快回卷 |
| GLM 娘 | 垂耳、蓬尾和流苏，蓬尾网格名为 `Plume` |
| Grok 娘 | 尖耳和发结上的翼形发饰，翼饰只在发结上转动 |
| Claude 娘 | 卷发、呆毛和吊坠流苏 |
| 豆包娘 | 两侧短发及发梢，耳廓跟随头部 |
| Kimi 娘 | 发结、坠链和音符挂件 |
| 千问娘 | 侧辫、辫梢、帽坠和耳坠 |

[daily-eyes.js](view/life/daily-eyes.js) 与 [blink.js](view/life/blink.js) 为图鉴和生活场景共用。实例加载时分别测量两侧眼线的原始落差，只移动 `Face.skinMap` 标为眉笔的局部眉片，保留皮肤与腮红。自然眨眼和睡眠先占用闭眼权重，随后 [emotion.js](view/life/emotion.js) 在剩余权重中分配日常眼型、问候时展开的眼内高光、舒适时的弯眼及惊讶时的睁圆。每帧从当前时钟计算，收势回到日常眼型。城市地图行进时保持原有眨眼和日常眼神。

实际停稳后用剩余回应时长安排尾根、中段和尾尖的起落。龙尾顺原来的弧度扫出，猫尾回卷更快，鲸尾加扇动，蓬尾减小前段偏航。住宅和独立地点安全停步前只带动中后段，坐姿与持物保留尾根。没有逐顶点的环境碰撞解算，墙角、衣摆和其他角色短暂相交仍需以实景检查为准。

九人共用身体动作和情绪参数。空手时按当前视角选近侧手，轮换招手、歪头、小鞠躬和缩肩探头。连点保留开头的挥手，再收手侧目或偷看。龙娘回头幅度更大，愉快时双手向下颊收拢。真实站姿骨架上，双腕在胸口上方、头骨关节下方，收拢到胸前。保持原臂长，未验证掌心贴脸。

### 气泡与声音

[bubbles.js](view/life/bubbles.js) 复用两个节点。给 `moods.show(items, camera, scale, pins, space, priorityId)` 末位传当前目标 ID。地图先用 [nameplates.js](view/life/nameplates.js) 投影本帧已摆好姿势的 `Head`，把中心与半径保留在当帧的 `pin.anchor`。两层共用这一投影，点击目标先预留头顶，姓名可移到脚下。省略优先 ID 时主人优先。气泡按人物记住相对头顶的偏移，地标或操作栏让开两帧后按约 225 CSS 像素每秒回位，回位路径受阻则直接使用空出的头顶。两点由 [panels.css](view/panels.css) 的位置变量朝向头部。完全遮挡时隐藏，离场、出屏或清场会丢弃旧位置。单独停用气泡时同时取消传入 `pin.mood`，避免姓名继续让位。

[sound.js](view/interaction/sound.js) 的 `createInteractionSound({ assets, create, load, now })` 可独立使用。均为可选参数。默认素材由 Sound 制作，固定为 [招呼](view/interaction/audio/greet.wav)、[抚摸](view/interaction/audio/pet.wav)、[惊讶](view/interaction/audio/surprise.wav)。只随包读取本地资源。用 `set(volume)` 设宿主有效音量，`prime()` 预备设备与解码，`play(roundId, key)` 仅接受递增轮号，`stop()` 中断，`close()` 释放设备。增益为宿主有效音量的 0.42，最短间隔 380 毫秒，同时最多一个声源。未就绪、失败、迟到和静音事件均丢弃。省略声音依赖、传空素材表或关闭互动音效均不影响动作、气泡和门铃。

## 校验与变更

从项目根目录用 Node.js 24 或以上运行。单测不需要真实窗口、网络或音响。

```powershell
node --test --test-concurrency=1 tests/plugins/room-emotion.test.js tests/plugins/room-reactions.test.js tests/plugins/room-moving.test.js tests/plugins/room-bubbles.test.js
node --test tests/plugins/room-contacts.test.js tests/plugins/room-routines.test.js tests/plugins/room-shifts.test.js
npm.cmd run test:room:headless -- interaction
```

情绪测试覆盖事件时机、衰减、记忆隔离、静默补算和逐步快照。回应测试覆盖真实九骨架的手腕抬高、标志性部件与收势、支撑及接触、单人暂停、跨截止时刻、连续输入、手势收尾、任务替换、换班、重开和声音调度。另查住宅待机临界、平地收步、店内行走、地图连续行进与主动改道、桥面、路口、门前和同行者让行。无头检查不证明真实扬声器响度、实际鼠标手感或桌面硬件帧率。

`room-moving.test.js` 在真实前往市场的路线逐帧对照点击、连点和未点击时的人员位置、朝向、步态及行程状态。对九位行走角色的骨架检查见 `room-reactions.test.js`，除头部外的关节保留原剪辑的局部旋转。住宅中从前、左、右、背面点击白裙龙娘，比较换脚落点、恢复后路线及同角度同尾根高度的尾尖投影。另覆盖俯视、让路、空闲和沙发坐姿。

`room-bubbles.test.js` 在真实前往市场的路线中，用两具真实骨架、跟随与环绕中的 `orbitCamera` 连续采样 320 帧。地标用矩形模拟。该样例中障碍移走后，气泡在 240 毫秒内回到头顶，横向误差不超过半像素。测试逐帧检查点击回应、自然表情、姓名连接线落点和提示点方向。Node 使用模拟 DOM，不能验证实际合成画面是否撕裂或遮挡。
