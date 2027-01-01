# 角色互动维护说明

[玩家操作](README.md#和角色互动) · [回应、暂停、情绪、动作、气泡和声音](INTERACTION-BEHAVIOR.md)

`official.room` 1.5.8 沿用 1.5.7 的跟随选择、平滑退镜和互动表情，补充主屋装修、室内隔墙设置以及家具旁和电梯内的站立转身。住宅布局升至版本 3，生活存档版本、主进程和信任配置保持不变。下面的毫秒数和距离是当前实现参数。

## 接入顺序

| 接入处 | 职责和边界 |
| --- | --- |
| [main.js](view/main.js) 的 `start` | 试运行在装配前返回。正式页面创建一个控制器、一组手势和一个镜头管理器。偏好取自 `initial.settings`。向居民层注入控制器和 `cameraStep`。 |
| [residents.js](view/life/residents.js) 的 `pose`、`context` | 每帧重建可见目标，包含散步邻居与柜台当班者。按当前场所、楼层、角色对象与班次复查。角色切换和离开后不得复用旧样本。 |
| [input.js](view/interaction/input.js) | `pickActor(x,y,view,targets,closeId)` 接收视口坐标。返回空或命中的 `id, part, distance, width`。居民层把宽度乘画布 CSS 高度，作为拖动归一化分母。 |
| [main.js](view/main.js) 的 `respond` 与 `wheel` | 点击、抚摸和触屏长按经 `controller.accept(intent, ctx)`。滚轮单独调用 `enterCloseup(ctx)`，只调镜头，不发起回应、音效、情绪事件或暂停。 |
| [residents.js](view/life/residents.js) 的 `update`、`pose` | 先校验与计时，再推进生活、更新镜头并绘制。控制器仅向模拟提供 `shouldHold`。生活事件经 `notify('emotion', value)` 独立转发，不触发存档。互动样本结束后恢复 `feeling`。 |
| [main.js](view/main.js) 的 `cancel`、`changeView` | 取消手势、释放捕获、停止回应和局部暂停。换场、切层或图形丢失还会撤销近景并调用 `life.invalidate()`。页面销毁时忽略迟到的偏好写入结果，释放音频、模型和场景。 |

## 输入与遮挡

- 画布持有指针捕获。地图地名牌沿用原地标操作。主键直接按中可见模型才进入 `actorGestures.begin`，否则保留原门、楼梯、家具和路线处理。松手、长按确认都复核身份，候选移出后不会改点身后的物件。角色双击绕过原聚焦和开关门逻辑。
- `move` 累计 5 CSS 像素后交给原镜头。近景目标的头部例外，首帧送 `stroke` 意图，之后传相对起点的位移。第二根手指切回原缩放路径。只有触屏静止 450 毫秒由 `hold` 结算一次。鼠标按住不会入镜，无拖动松手按单击处理。连点按同一 ID 与 350 毫秒间隔计数。
- 悬停不额外拾取人物，每帧只检查最后一处鼠标位置。按下、松开和长按确认仍立即检查。同一帧、坐标和近景 ID 复用上次结果，跨帧不沿用上一姿态的命中。
- [人物拾取](view/interaction/pick-skin.js) 按连续的 96 个三角形分段，记录各段受各骨骼影响的顶点范围，包含相对形变通道的位移。生活模型在工作线程内准备并移交缓冲，眼睛和脸在装配表情后补齐。没有工作线程时由主线程在挂载阶段准备。图鉴不建立分区。
- 粗筛按当前骨骼矩阵变换各段包围盒。精测使用当前姿势的真实顶点，同一网格单次求交只计算一次共享顶点。非常规材质和超出区间的形变回退到原生拾取。[静态遮挡](view/interaction/pick-static.js)将窗外街景按每 32 个实例分组，大型普通网格按每 128 个三角形分段。只检查可能挡在镜头和角色之间的候选。动态车船继续走原路径。
- 角色回应使用场景已有的动态层，不单独要求背景重绘。镜头移动、开门和光照变化仍按原逻辑更新。小屋失焦但仍可见时，普通动态帧按约 30 Hz 更新，完整重绘和前台操作不受限。隐藏时停止绘制。
- 仅找到人物交点后，才检查更近的静态与动态遮挡。城市实例按批次包围球过滤。透明材料允许点穿，其他角色按最近交点竞争。新增模型请核对 `actorPart` 中的真实网格名称、头骨局部脸颊范围和人物粗筛半径。远处的细小部位没有额外放大的命中区。

## 滚轮、近景与跟随

1. [wheelPixels 与 wheelGestures](view/interaction/input.js) 把行、页换算成 16 CSS 像素与一屏高度。单次限幅 160 像素，停顿 150 毫秒分段。向上滚只在起点精测一次，累计到 36 像素后复核 ID、人物对象、场景代次和准入。触控板未到门槛就反向会放弃入镜。入镜成功吃掉本串惯性。关闭开关、遮挡、受限、地图和取景失败走普通缩放。
2. [orbitCamera.wheelBy](view/camera.js) 把增量合并到对数倍率目标，使用原 `advance` 按帧收敛，时间常数 44 毫秒。先后输入的反向增量可取消未绘制的同帧增量，已在运动时立即改向。开启减弱动态效果时直接应用。手动接管、切场、失焦和禁用时清空待绘制倍率和滚动候选。
3. 普通视角用滚动起点作地面锚点。每次修正目标并约束范围后立即同步最终相机矩阵，避免下一次 `point` 仍取到补偿前的投影。整栋剖面、射线没有地面交点或超过场地平移范围时仍沿用原限制。近景按人物中心缩放，不再用地面补偿。向外越过入镜倍率的 66% 开始退镜。双指直接调用 `magnify`。
4. 如需单独停用滚轮入镜，让 `wheelTarget` 返回空。需要撤销平滑缩放时，保留 `wheelGestures` 分流，使用 `wheelBy` 的即时应用分支。原偏好键 `interactionCloseup` 不变，旧版的关闭选择继续有效。

[closeupCamera](view/interaction/closeup.js) 依据 `interactionContext.closeup` 进入，允许城市大地图以外独立地点的非受限角色。是否可以暂停由模拟子步单独决定。用头骨定位，按视口比例和投影求距离，依次试探正面、侧面和原观察角度。若都被遮挡就放弃推镜。[orbitCamera](view/camera.js) 在 `portrait` 期间临时放宽缩放范围，以较小的移动阈值跟踪人物。人物失效、上下楼和换场时安全退出。回应计时结束不会退出镜头。

`cameraStep` 对任何按住状态暂停闲置计时。将 `drag.owner` 或 `gestures.mode` 传给 `closeup.track`，仅 `camera`（拖镜头）和 `pinch`（多指缩放）暂停跟踪。`candidate`、`held`、`stroke` 分别表示候选、长按已成立和抚摸，均继续跟随。右键不产生角色候选，移动累计达到 5 CSS 像素后归镜头，未达门槛松手才视为右键单击。

| 事件 | 处理 |
| --- | --- |
| 近景向外滚过下界、右键单击或 Esc | `exit('manual')` 保持当前取景中心、偏航角和俯仰角，用约 485 毫秒退到常规距离，随后保持自由观察。入镜未完成时只往后退，启用减弱动态效果时直接到位。子页面优先返回。普通视角 Esc 有手势时取消，无手势则沿用 `back()`，在住宅根页面会关闭小屋。 |
| 定位、选人或前台闲置 30 秒 | `exit('locate')` 放弃近景快照。选人用常规构图，定位与闲置则选回龙娘。目标变化、目标离场或退出近景时调用 `residents.locate(true)`，保留一次 `returnHero` 到目标所在场景和楼层，由 `followLead` 消费。常规倍率室内 2.32、街区 2.27。原本就在普通视角观察龙娘时保留原定位距离。 |
| 失焦、隐藏、设置等子页面 | 取消输入及回应，静音。保留有效近景，恢复后复查目标并重新开始闲置计时。 |
| 切层、切换场景 | 清除近景及旧交互对象，不向新场景写入旧快照。保留仍在场的跟随对象。 |

沿用 [cameraInput.frame](view/life/camera-input.js) 的单调时钟。方向键操作、按住角色、抚摸、加载或错误恢复时不触发闲置定位。画布 `data-reaction` 与 `data-closeup` 分别标示当前回应者和近景目标，只用于观测，不持久化。

## 跟随选择器

- [followMenu](view/life/follow-menu.js) 展开后用 `life.followCandidates()` 更新名单。原生对话框阻止点击透传，打开期间镜头和闲置计时让位，生活仍然推进。按钮的 `data-target` 是所选身份，`data-tracking` 是是否跟随。定位键的 `aria-pressed` 仅在跟随龙娘时为真。
- [followTargets](view/life/follow-target.js) 按角色顺序取队伍、当前地图行人和实际当班店员。预加载、是否在屏幕上、是否有模型缓存均不能决定在场身份。选人先由 `life.selectFollow(id)` 复核，再调用 `life.following(true)` 和 `life.locate(true)`。跨地点复用 `go(place, true)`，不下达出行或互动指令，选择不入存档。
- 手动调镜头只解除跟随。原输入计时器只在跟随龙娘时免于闲置回归，镜头追踪和自动换层不算玩家输入。居民层确认离场后先回到龙娘身份并暂停跟随，`onFollowLost` 放弃旧快照恢复权，等手势结束及前台可用再定位。调用时重新同步居民层的跟随开关，避免页面已选回龙娘而镜头停在原地。

## 大地图回应与气泡

城市大地图（`place === 'map'`）不请求互动暂停或近景。行走中的单击和连点只在原动画上叠加头部水平转向，保留气泡。静止时可短暂回应。队伍和独自闲逛的邻居都沿用原路线及计时。

[residents.pose](view/life/residents.js) 使用同帧相机计算 [姓名](view/life/nameplates.js) 与 [气泡](view/life/bubbles.js)，复用当前地标和工具栏边界。两个节点按人物 ID 与头部投影关联，优先展示当前回应者。切换场景时清理历史。关于避让、回位与真实角色行进验证，见[行为说明](INTERACTION-BEHAVIOR.md)。

## 设置与独立停用

[清单](package/manifest.json)、[按钮](view/index.html)、[六语标签](view/labels.js) 和 [settings.js](view/interaction/settings.js) 的键名必须一致。四项均为布尔值，旧版本缺键时开启。`bindPrefs` 等待 `api.preference(key, value)` 成功才应用，写入失败保留旧值并显示提示。没有新增 IPC。

- 关闭 `interactionEnabled` 后旁路人物拾取，取消回应、声音和近景，保留三个子开关的已存值。
- 关闭 `interactionCloseup` 后退出当前近景，点击继续可用。关闭 `interactionEmotion` 清空会话情绪，关闭 `interactionSound` 只静音互动。控制器也可省略情绪或音效依赖。
- 调整设置页时在原滚动区保留场景时间、环境动画和装修锁定。新增语言同时补清单名称、按钮文字、说明及保存失败提示。

## 验收与发布

从仓库根目录执行，使用本地测试环境和临时数据。

```powershell
npm.cmd run check
node --test --test-concurrency=1 tests/plugins/room-follow.test.js tests/plugins/room-special-eyes.test.js tests/plugins/room-picking.test.js
node --test --test-concurrency=1 tests/plugins/room-camera.test.js tests/plugins/room-interaction.test.js tests/plugins/room-emotion.test.js tests/plugins/room-reactions.test.js tests/plugins/room-moving.test.js tests/plugins/room-bubbles.test.js
npm.cmd run test:room:headless -- follow
npm.cmd run test:room:headless -- interaction
npm.cmd run test:room:headless -- camera
```

在软件渲染较慢的设备上，可分别运行 `npm run test:room:headless -- interaction-input` 和 `npm run test:room:headless -- interaction-locales`。前者检查手势、近景、闲置、设置写入和静音，后者用相同的存档与偏好检查六语窄窗及地图回眸。完整的 `interaction` 仍会连续执行这两组。

[跟随专项](../../scripts/smoke/room-follow.mjs) 在关闭互动的测试页检查六语 320 像素窄窗、访客跨层、市场交班、失焦与闲置回归、地图行人和同行者切换。跨过下班时间时按住右键，放手后须实际回到住宅。眼神的几何与时序见[行为说明](INTERACTION-BEHAVIOR.md)。

[镜头测试](../../tests/plugins/room-camera.test.js) 在 1200×800 画布的 (810,430) 点输入同帧连续和往返滚动，检查重投影、反向接管、减弱动态效果和近景退镜边界。[互动测试](../../tests/plugins/room-interaction.test.js) 覆盖九套真实模型、遮挡、各地点准入、移动中抚摸、退镜方向与快照、偏好回退及地图双人交叉。地点准入测试使用统一透视场景。

[独立无头专项](../../scripts/smoke/room-interaction.mjs) 通过[入口](../../scripts/smoke/room-headless.mjs) 的临时签名包运行，使用浏览器鼠标、触屏模拟、键盘和临时存档。检查滚轮进退、触屏长按、城市地图不入镜、原按键分流、静音、离线解码及六语窄窗设置。用单调时钟偏移验证闲置，另跑 `camera` 实际等待 30 秒。锚点稳定性测试不能判定真实显示器的水平撕裂。各场景实际遮挡、桌面焦点、扬声器音量、手感和硬件帧率仍需独立验收。

[打包器](../../scripts/release/plugin-dist.mjs) 递归收录 `view/interaction/` 下的 9 个模块和 `audio/` 中的 3 个 WAV。开发说明与测试放在视图外。按[官方包校验](../../src/core/plugin-package.js) 检查 384 项上限、单项解压 5 MiB、ZIP 与解压总量各 64 MiB 及路径限制，并验签回读资源。宿主兼容声明仍为 1.11.0 至 1.999.999，发布前验证最低版本和旧档升级。

**首次安装和正式更新都需要作者提高插件版本，重新签发插件与目录。** 临时密钥只供开发验收。勿直接修改正式签名目录、历史 ZIP、安装版文件或玩家存档。已发布版本需要回退时，由作者将回退后的源码以更高版本重新签发。
