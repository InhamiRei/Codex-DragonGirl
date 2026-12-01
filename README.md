# GPT龙娘（DragonGirl Desktop Companion）

![龙娘、麻吕、可可萝和康娜的四人合影](assets/readme/banner.png?v=bae21e661c73)

<p align="center">
  <a href="https://github.com/InhamiRei/Codex-DragonGirl/releases/latest"><img alt="下载最新版" src="https://img.shields.io/github/v/release/InhamiRei/Codex-DragonGirl?label=Release&color=8b72d9" /></a>
  <img alt="Windows 10 / 11 x64" src="https://img.shields.io/badge/Windows-10%20%2F%2011%20x64-587bd8" />
  <img alt="macOS 15+ Apple Silicon" src="https://img.shields.io/badge/macOS-15%2B%20Apple%20Silicon-8272b8" />
  <img alt="Linux x86-64" src="https://img.shields.io/badge/Linux-x86--64-617d71" />
  <img alt="作者 Hey、小怪兽" src="https://img.shields.io/badge/作者-Hey、小怪兽-b994e3" />
</p>

一只可以拖动、贴边、轻轻戳一戳的桌面龙娘，也是你的 **Codex 额度与本机用量面板**。让她安静地待在桌面，或者跟随正在使用的窗口；想看额度时点一下，想看账本时打开托盘菜单。

**作者：Hey、小怪兽**

[下载最新版](https://github.com/InhamiRei/Codex-DragonGirl/releases/latest) · [更新记录](https://github.com/InhamiRei/Codex-DragonGirl/releases) · [反馈问题](https://github.com/InhamiRei/Codex-DragonGirl/issues)

## 她能做什么

- **桌面陪伴**：透明背景、鼠标穿透、拖动吸附、缩放、翻转、自定义角色图片与轻点互动。
- **角色切换**支持龙娘、麻吕、可可萝和康娜。首次安装默认龙娘，升级会保留已选角色。可以从「陪伴配置」、右键或托盘的「切换角色」、偏好设置的「内置角色」切换，也可以点龙娘的发饰打开角色菜单。
- **陪伴配置**通过头像切换角色，部件卡使用各自的主题色。龙娘的六种发型都能搭配 GPT白衣、万圣节、圣诞节、羊年套装和「大肥鱼」。衣柜可左右翻页，选好的发型、服饰和瞳色会独立保存并同步到桌宠。大肥鱼头套和两顶绵羊帽都露出双角，鲸尾从外套左侧斜向伸展。「松绿格纹」和「暮蓝木扣」把双角收进帽里。可可萝可展开查看原版部件。
- **麻吕互动**：待机睁眼、无口，双颊带红晕，会自然眨眼并小幅看向鼠标；轻点和任务完成时闭眼，失败时显示创可贴表情。待机偶尔播放约五秒的慢速捋发，低头、单眼偷瞄后缓缓恢复；30 帧使用 1254×1254 透明原图，配色、尺寸和身体位置统一。工作时可通过「动作 → 捋头发」手动播放。「陪伴配置 → 服饰」可选原版服饰、焦糖开衫和红豆包卫衣，服饰会保存并随表情和捋发动作显示。
- **可可萝互动**使用透明半身立绘，待机时缓慢轻摆，眼睛先看向鼠标，头身再稍稍倾过去。主任务完成时闭口浅笑并轻轻点头，失败时瞪圆眼睛露出震惊脸。两个表情都可从「动作」菜单预览。
- **康娜互动**使用微侧歪头的透明半身立绘，待机、眨眼、完成和失败都采用无口表情。她会先看向鼠标，头和身体再轻轻倾过去。轻点或主任务完成时，她会睁着亮亮的蓝眼睛。失败时眼角含泪。可以在「动作」菜单预览表情，也可以在「陪伴配置」查看龙角、瞳孔和发珠，或在「服饰」切换原版、校园装、运动会体操服和夏祭绣球花浴衣。服饰自动保存，所有款式共用原画线条和表情。[完成表情参考的官方剧照](https://maidragon.jp/movie/counter/assets/image/cut/5.jpg)
- **自动朝向**：拖到左半边松手后默认用约 0.3 秒平滑镜像，右半边松手后恢复。跟随模式按宿主窗口左右判断，独立桌面按所在屏幕判断；可在「偏好设置 → 外观 → 自动朝向」关闭，并保留手动翻转。关闭动画反馈或系统减少动态效果时直接切换。
- **视线与眨眼**支持四位内置角色。眼睛跟随全屏鼠标，静止时也会不定时轻眨双眼，快速闭合、稍慢睁开。龙娘会轻轻呼吸，轻戳时耳尖和发梢会回弹。「偏好设置 → 外观」中的「眼睛跟随」与「自然眨眼」可分别开关，「动画反馈」可关闭身体配合、呼吸和回弹。隐藏、拖动时暂停眨眼，系统减少动态效果时暂停联动。自定义图片保持原样。
- **开心星光**：轻点默认角色或主任务完成时，紫色虹膜内的星芒和柔光会缓慢漂移、明暗变化，配合一次轻弹，约两秒后恢复。保留原来的无口造型；拖动、取消和错误任务不会触发，静音时仍可显示，可在「偏好设置 → 外观 → 动态表情」关闭。
- **伤心含泪**：主任务失败时，眼皮轻垂、泪光流动，一小滴泪珠缓缓滑落，约六秒后恢复。继续保持无口造型；取消任务、子任务失败及额度查询异常不会触发伤心。
- **动作预览**可从角色右键或托盘的「动作」菜单打开。选择「爱心」时，龙娘会脸红，瞳孔里的心形轻轻跳动。开启「动画反馈」时，她还会害羞地收一下耳尖。选择「晕晕」时，蚊香眼会旋转。蛋包饭出现在龙娘底部，她眯起眼睛笑，悬在上方的番茄酱瓶沿蛋皮挤出一个爱心。「发光」「哭泣」「祈祷」和「呆住」也可从这里预览。麻吕可选完成、失败和捋头发。预览需开启「动态表情」，捋发还需开启「动画反馈」。
- **祈祷式编程**：使用龙娘时，可从右键或托盘菜单发起。龙娘合掌，紫光向手心汇聚，气泡逐字播放祷文。祷文播完后，气泡随震荡波放出收起，波纹继续扫过当前 Codex 窗口并淡出。祷文播放中可以点击龙娘或气泡结束。
- **窗口跟随** 会跟随当前 Codex 窗口的位置与前后层级，多开时可设置每个运行实例一只。被其他窗口遮住时，露出的部分仍然可见，最小化后自动隐藏。macOS 文件选择或保存面板、Windows 锁住主窗口的模态对话框打开时，角色和气泡暂时收起，关闭后回到宿主。跟随位置按账户保存，在跟随模式选择「回到右下角」会重置当前账户的位置。独立桌面保留自己的停靠位置并保持置顶。
- **启动联动**：首次开启「随 Codex 启动」后，照常打开 Codex，龙娘就会自动出现；自动启动不弹管理窗口。
- **额度气泡**：用横向十格电量条查看实际剩余额度，每个窗口同时显示重置时间，跨日使用 `11.12` 形式的月日与时分；底部今日 Tokens 以同字号细字整行居中，数字用稍深的紫色区分，普通双额度无需滚动。周额度耗尽时，同一额度桶的 5 小时可用量也显示 0%，电量条清空；周额度恢复后恢复真实 5 小时读数，气泡和总览保持一致。Pro 仅返回周额度时，气泡默认只显示周额度。在「偏好设置 → 外观」打开「显示 Pro 的 5 小时额度」后，气泡会增加一条「无限制」的 5 小时进度，电量和百分比与周额度一致。时间沿用统计时区，缺失时间显示为未知。后台更新原位显示，不重复播放淡入；长内容保留阅读位置。
- **气泡语录** 轻点头像查看用量，第二次轻点听一句日常语录，第三次收起。气泡打开后也可以点气泡完成后两步。气泡和文字随角色大小调整。龙娘有 50 条日常语录，麻吕、可可萝和康娜各有 24 条。每个角色另有 10 条任务提示。右键菜单「说句话」可直接互动。
- **多实例总览**：自动发现默认目录、Cockpit 多开目录，也可手动添加；同一账户的共享额度会作提示。
- **本机账本**：按日期、实例、模型、来源筛选，查看模型分布、年度活动热力图和会话明细，支持 CSV / JSON 导出。
- **账号测智**：从账户总览选择实例，用鹈鹕动画或自定义提示词对比回答；支持共同模型与思考强度、并发、取消、动画预览和本地测试记录。
- **提醒与声音**：任务提醒独立检查会话日志，默认每 2 秒检查一次，可在「偏好设置 → 声音」调到 2–60 秒。子代理完成提醒默认关闭，开启后逐个提示，主任务优先。支持任务异常、低额度和预算提醒，以及原声音效、事件音量、免打扰时段及自定义气泡。
- **本地保存**：设置与统计保存在本机，支持设置导入导出、账本备份和重建。

## 下载与安装

前往 [Releases](https://github.com/InhamiRei/Codex-DragonGirl/releases/latest)，展开 **Assets**，按电脑系统选择文件。运行发行包不需要 Node.js、npm 或工程源码。

| 电脑 | 下载文件 | 打开方法 |
| --- | --- | --- |
| Windows 10 / 11，Intel / AMD 64 位 | `Codex-DragonGirl-<版本>-Windows-x64-Setup.exe` | 双击安装到当前用户的应用目录，后续可在龙娘内重启更新 |
| 同上，偏好便携版 | `Codex-DragonGirl-<版本>-Windows-x64.zip` | 完整解压后双击文件夹内的 `DragonGirl.exe` |
| macOS 15+，Apple Silicon | `Codex-DragonGirl-<版本>-macOS-arm64.dmg` | 把「Codex 龙娘.app」拖入 Applications |
| 同上，偏好 ZIP | `Codex-DragonGirl-<版本>-macOS-arm64.zip` | 解压后打开 App，或移入 Applications |
| Linux，Intel / AMD 64 位，X11 或 XWayland | `Codex-DragonGirl-<版本>-Linux-x64.deb` | 在 Ubuntu / Debian 系用 `apt` 安装 |
| 同上，偏好便携版 | `Codex-DragonGirl-<版本>-Linux-x64.AppImage` | 添加执行权限后直接打开 |

Windows 请保留解压后的整个文件夹，程序需要旁边的运行时文件。当前暂未提供 Windows ARM 原生版和 Intel Mac 版。

安装包未作商业代码签名；macOS 包采用 ad-hoc 签名，尚未进行 Apple Developer ID 公证。首次打开可能需要系统确认，请从本仓库 Release 下载并核对附件中的 SHA-256。macOS 若拦截，可在「系统设置 → 隐私与安全性」中允许本应用。

### Linux 命令行安装

在安装包所在目录执行以下任一方式。

```sh
# Ubuntu / Debian 系
sudo apt install ./Codex-DragonGirl-1.8.9-Linux-x64.deb

# AppImage 便携版
chmod +x ./Codex-DragonGirl-1.8.9-Linux-x64.AppImage
./Codex-DragonGirl-1.8.9-Linux-x64.AppImage
```

Linux 支持独立桌面、角色互动、额度气泡、本机用量和任务提醒。额度查询使用已安装并登录的 Codex CLI。Wayland 会话使用 XWayland 运行龙娘。窗口跟随适用于 Windows 和 macOS。托盘图标取决于桌面环境，重复打开龙娘可以呼出已有实例的管理窗口。

### 更新

从 **v1.7.0** 起，龙娘支持应用内更新。龙娘在启动时和运行期间每六小时检查 GitHub 最新正式版，打开管理窗口时也会刷新超过 15 分钟的检查结果。遇到临时网络错误时，约五分钟后自动重试。当前已是最新版时，管理窗口左上角只显示版本号。发现更高的正式版本后，版本旁会出现「有更新」，点击可以看发布说明并下载。下载时可关闭管理窗口，龙娘会在后台完成下载并核对 SHA-256。

- **macOS** 下载完成后点「打开安装包」，退出龙娘，将新版拖入「应用程序」替换。
- **Windows 安装版** 下载完成后点「重启并更新」，龙娘保存数据并退出，安装器完成后自动重新打开应用。
- **Windows 便携版** 可以点「下载安装版」，下载完成后确认切换到安装版并重启。想继续使用便携版，可从窗口里的「GitHub 发布页」下载 ZIP。若该次发布只有 ZIP，更新窗口也可直接下载并打开压缩包。
- **Linux** 点「前往发布页」下载新版。退出龙娘后，用 `apt` 安装新版 Debian 包，或替换原来的 AppImage。

v1.6.7 及更早版本需要先手动安装一次 v1.7.0。设置和账本保存在独立用户目录，升级后会自动沿用。

## 第一次使用

1. **先安装并登录 Codex。** 龙娘读取本机已有实例，无需在龙娘里填写密码或 API Key。Windows 如未找到内置 CLI，可安装官方 Codex CLI 后重启龙娘。
2. **打开龙娘。** 管理窗口自动显示发现的账户与目录。首次建立历史账本可能需要几分钟，额度查询独立进行。
3. **选择摆放方式。** 在「偏好设置 → 外观」选择跟随窗口或独立桌面；右键角色可恢复位置、调整大小或进入管理界面。
4. **选择或导入音效。** 在「偏好设置 → 声音」为按下、松开和各类提醒分别选音，调整音量后保存。「音效库 → 导入音效」会默认选中整段录音，也可以拖动波形或输入起止时间，试听后保存选区。九段内置原声可离线播放。
5. **查看用量与互动。** 连续轻点头像即可查看用量、听一句语录、收起气泡。点击托盘 / 菜单栏图标打开账户总览、用量账本和偏好设置。

显示 / 隐藏主龙娘的快捷键：macOS 为 `⌘⌥⇧D`，Windows 为 `Ctrl+Alt+Shift+D`。也可使用右键菜单操作。

### 随 Codex 自动启动

打开「偏好设置 → 外观 → 启动方式」，选择 **随 Codex 启动** 并保存一次。之后继续使用原来的 Codex 图标即可，无需另开龙娘。首次默认保持手动启动，升级保留原来的选择。

| 启动方式 | 行为 |
| --- | --- |
| 手动启动 | 需要时打开龙娘，同时显示管理窗口。 |
| 登录电脑时启动 | 登录后静默打开龙娘，从托盘或菜单栏进入管理界面。 |
| 随 Codex 启动 | 登录后由小型后台助手等待 Codex，发现桌面应用后启动龙娘；在跟随模式下，全部 Codex / ChatGPT 宿主退出后，自动启动的龙娘保存并退出。 |

最小化只隐藏角色，恢复窗口后继续跟随。点击「退出龙娘」后，本批 Codex 实例全部结束前不会自动重开；手动再次打开龙娘可以立即恢复。手动启动、手动打开管理界面或使用独立桌面模式时，可以继续使用账本与桌面陪伴，退出由用户控制。

Windows 和 macOS 的助手均随安装包附带，无需安装 Node.js。关闭联动时，选择「手动启动」并保存，会移除本应用的登录项。更新或移动安装目录后，手动打开新版一次即可更新路径；macOS 请先移入 Applications，Windows 请保留完整解压目录。卸载前先切回手动启动。

Linux 使用当前用户的 XDG 登录项。选择「登录电脑时启动」后会在登录桌面时静默显示龙娘。选择「随 Codex 启动」后会等待同一用户启动 Codex CLI 或官方 ChatGPT 桌面版。龙娘留在独立桌面，主动退出后会等当前这批 Codex 进程结束，再响应下一次启动。AppImage 移动后请手动打开一次，以更新登录项的路径。

若设置提示助手未连接，可先保存为手动启动，再重新开启联动；同时检查系统的登录项 / 启动应用是否允许龙娘运行。注册失败会显示错误并保留原来的设置。

Windows 跟随针对同一系统用户运行的 Codex / ChatGPT 桌面窗口。受系统权限保护或以其他用户运行的进程可能无法识别，可切换独立桌面模式，并手动添加目录。WSL 内部的独立账户和 Linux 窗口暂不作自动映射。

### Antigravity 接入（Windows）

1. 将 [Gemini Companion 插件目录](integrations/antigravity/gemini-companion) 整个放入 `%USERPROFILE%\.gemini\config\plugins\`，然后重新启动已登录的 Antigravity。Windows 发布包中的目录位于 `resources/app/integrations/antigravity/gemini-companion`。Sidecar 使用本机可运行的 Node.js。若仍在使用 0.1.0 版，账本时区与系统时区一致时可继续导入每日用量。使用其他时区时请更新到随附版本。 [Antigravity Sidecar 文档](https://antigravity.google/docs/sidecars/)
2. 在龙娘的「偏好设置 → 实例」打开「接入 Antigravity」并保存。账户总览会出现 Antigravity 实例。要单独绑定，进入「偏好设置 → 外观 → 关联实例」选择 Antigravity，也可继续用自动跟随。

龙娘只读 `%USERPROFILE%\.gemini\antigravity\sidecar_data\gemini-companion\bridge\data\snapshot.json`。Sidecar 从本机读取额度、活跃任务状态和最近更新的最多 80 个会话用量，不写入对话内容或凭据。Antigravity 用量完整采集后才更新账本，按账本时区和模型汇总，可单独筛选、导出。停止更新时，额度与任务状态会标为待更新，最近一次确认的用量仍按设置的保留期限清理。关闭接入会从龙娘的账本移除 Antigravity 的派生汇总。

参考费用采用 Google Cloud 全球标准价。用量快照缺少单请求上下文长度，因此分档模型按标准档估算。编排器按可识别的实际执行模型估算。 [Gemini 价格](https://cloud.google.com/model-garden/pricing) · [合作模型价格](https://cloud.google.com/model-garden/partner-models/pricing)

### 账号测智

测试会实际消耗账号额度；每次建立新会话，限制工具并使用空工作目录。动画和自定义题供人工比较，不自动判定“降智”。HTML 预览限制外部资源与网络，因此提示词需要让模型返回资源内联的完整页面。

新建测试默认选择 GPT-6 Astra、中等思考强度与并发 1。测试记录每页十条，直接显示各账号的预览缩略图、状态、耗时和 Token 用量，点击「查看」进入详情。

部分 CLI 版本仍会加载账号目录中的全局指令。测试采用统一的高优先级规则约束回答，额外指令数量保存在本地记录元数据中；这些上下文差异仍可能影响比较，不能视为严格的模型基准测试。

<details>
<summary>详细说明：统计口径与数据保存</summary>

### 统计口径

- **账户额度**来自各实例的官方账户接口，保留实际返回的计量桶、窗口长度、重置时间和重置卡。未知、断网、过期与真实零值分别显示。
- **本机用量**来自 `sessions/`、`archived_sessions/` 的本地日志及 Zstandard 归档；支持请求记录和旧格式累计差分，缓存与推理分项不重复计入总量。
- **API 参考费用**按用量发生日期匹配费率，实际扣费以官方账单为准。用量账本底部列出未估算的模型、原因、日期和 Tokens。有适用价格时，可在偏好设置中补充。
- **任务提醒**依据日志中的真实事件触发，不推测未观测到的等待和授权状态。
- 手动刷新等待账户查询和增量索引结束后显示结果；共享账户的多个目录不能作为多份独立额度相加。

### 用户数据目录

| 系统 | 位置 |
| --- | --- |
| Windows | `%APPDATA%\Codex DragonGirl\` |
| macOS | `~/Library/Application Support/Codex DragonGirl/` |
| Linux | `~/.config/Codex DragonGirl/`，已设置 `XDG_CONFIG_HOME` 时使用对应目录 |

目录包含 `preferences.json`、`settings.json`、`usage.sqlite`、最近额度快照和本机角色 / 音效文件。导入片段的 WAV 与名称保存在 `sound-library/`，应用升级和原声修复都会保留。迁移到新电脑时，一并复制该文件夹和 `settings.json` 即可恢复片段及事件分配。索引只保存统计字段，不保存对话正文、回答或工具输出；发行包不包含作者的账户、会话和数据库。

龙娘不会修改原始会话日志。官方 CLI 自身可能按其正常规则刷新登录缓存。删除龙娘用户数据目录会清除龙娘的设置和账本；升级时保留此目录即可。

</details>

## 开发与构建

需要 Node.js 24+。Windows 构建使用系统内置 .NET Framework 编译器；macOS 原生桥需要 Xcode Command Line Tools。

```sh
npm ci
# 仅 Windows 和 macOS 需要编译原生窗口桥
npm run build:native
npm start
```

```sh
# 通用检查
node scripts/fetch-reference-audio.mjs
npm run check
npm test

# 完整项目验收（在真实桌面会话运行，测试应用与数据均隔离）
npm run verify:project

# Windows x64：在 Windows 或 GitHub Actions 中执行
npm run test:windows
npm run package:win
npm run verify:windows

# Linux x86-64：需要 X11 桌面，验收需要 xdotool 与 xprop
npm run test:linux
npm run package:linux
npm run verify:linux

# Apple Silicon macOS
npm run test:desktop
npm run test:app
npm run test:startup
npm run test:position
npm run test:follow
npm run test:bubble
npm run test:eyes
npm run test:blink
npm run test:expression
npm run test:menu
npm run test:performance
npm run test:sad
npm run test:characters
npm run test:kanna  # 表情与视线总览在 .artifacts/kanna/expressions.png，透明原图及描线报告在同级的 linework/ 目录
npm run test:dragon-config
npm run test:accounts
npm run package:mac
npm run verify:package
```

声音测试使用隔离目录中的原声音效；首次运行测试前需准备上述音效缓存。构建输出位于 `output/`，测试报告位于 `.artifacts/`，两者均不进入源码仓库。Windows Actions 验证原生窗口、统计和解压后的独立应用，并保留构建产物。

发版用 `npm version <版本号> --no-git-tag-version` 同步应用与锁文件。侧栏读取实际运行的版本，打包核对包内元数据，成品验收再启动应用核对侧栏。把同一版本的 Windows Setup、便携 ZIP、macOS DMG 和 ZIP、Linux Debian 包和 AppImage 上传到草稿 Release，再以 `v<版本号>` 标签发布为最新正式版。Windows 和 Linux 的 CI 各自构建并验证安装包，公开发布由维护者执行。

`verify:project` 串行检查语法、单元测试和当前系统的桌面功能，覆盖窗口跟随、启动、位置恢复、声音、气泡、视线、眨眼、开心、伤心、菜单和账号测智。性能回归检查重复推送不重建未变化的卡片、图表和托盘菜单，以及常驻气泡和账号运行状态的及时更新。汇总报告与各项日志位于 `.artifacts/project-audit/`，任意检查失败会返回非零退出码。

## 素材与致谢

原声音效来自 [DeepSeek Balance Whale Widget](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget)，固定提交为 `5247dd6813d6e4430728f39ccc63d43cda046022`。九段原声随应用附带，首次启动即可离线播放。

| 原文件 | 界面名称 | 分组 |
| --- | --- | --- |
| Ya1.mp3 | 小黄鸭·按下 | 小黄鸭 |
| Ya2.mp3 | 小黄鸭·松开 | 小黄鸭 |
| D1.mp3 | 音效一·按下 | 音效一 |
| D2.mp3 | 音效一·松开 | 音效一 |
| minecraft-exp-orb.wav | 经验球 | 提示音 |
| task-end-a.wav | 任务结束音一 | 提示音 |
| cost-default.wav | 消耗提示 | 提示音 |
| ask-default.wav | 提问提示 | 提示音 |
| approve-default.wav | 授权提示 | 提示音 |

原始地址、字节数和 SHA-256 记录在 [音效清单](src/shared/audio-library.js) 与 [内置音效来源记录](assets/audio/original-audio-sources.json)，构建前逐一核验，缺失或损坏时停止打包。

原项目的[素材说明](https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget/blob/5247dd6813d6e4430728f39ccc63d43cda046022/PROVENANCE.md)区分音频素材与代码许可：音频不适用该项目的 MIT 代码许可，且未授予再许可。龙娘保留来源说明，不将音频标为原创，也不另行授予素材许可；素材权利与适用范围仍以原项目说明和各素材原权利人为准。

播放保留原速与完整录音，只调整所选音量；优先读取本机通过校验的副本，缺失或损坏时使用内置原声。「修复原声音效」优先从内置文件恢复，只有两份副本均不可用时才从固定来源下载并校验。
