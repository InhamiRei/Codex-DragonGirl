# GPT龙娘（DragonGirl Desktop Companion）

[English](README.md) · 简体中文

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

- **桌面陪伴**支持透明背景、鼠标穿透、拖动吸附、缩放、翻转、自定义角色图片与轻点互动。「系统设置 → 外观」可调整「贴边吸附」。「系统设置 → 气泡」可调整「点击时显示气泡」，关闭后也会隐藏任务和额度提醒气泡。修改其中任一开关后，所有实例都会使用该项新设置，包括之后启动的实例。
- **角色切换**支持龙娘、麻吕、可可萝和康娜。首次安装默认龙娘，升级会保留已选角色。可以从「陪伴配置」、右键或托盘的「切换角色」、系统设置的「内置角色」切换，也可以点龙娘的发饰打开角色菜单。
- **陪伴配置**通过头像切换角色，部件卡使用各自的主题色。龙娘的六种发型都能搭配 GPT白衣、万圣节、圣诞节、羊年套装和「大肥鱼」。衣柜可左右翻页，选好的发型、服饰和瞳色会独立保存并同步到桌宠。大肥鱼头套和两顶绵羊帽都露出双角，鲸尾从外套左侧斜向伸展。「松绿格纹」和「暮蓝木扣」把双角收进帽里。可可萝可展开查看原版部件。
- 在「陪伴配置」中选择角色，点击左侧中间的**画风**，即可在立绘下方切换。龙娘的 10 套服饰都能搭配 6 种发型。麻吕的 3 套服饰、可可萝的原版服饰和康娜的 4 套服饰也支持全部画风。四个角色分别记住自己的画风，换衣、换发型或重启后都会保留。下图以 GPT白衣为例，从左到右、先上后下依次为原版（默认）、粗彩铅、硬卡纸、蓬松羊毛毡、细针织布贴和掐丝珐琅。

  ![龙娘穿 GPT 白衣时的六种画风](assets/readme/white-outfit-art-styles.webp)

- 在「系统设置 → 外观」可以开启**待机动作循环**，默认关闭。每自然眨眼三次，龙娘会在完全睁眼后停顿 0.9 秒，再播放下一个动作，按哭泣、祈祷、爱心、呆住、晕晕、蛋包饭的顺序循环。随时轻点角色都会立即触发原来的动耳、眼睛发光和回弹。循环仅适用于穿着「GPT白衣」的龙娘，需同时开启「动画反馈」「自然眨眼」和「动态表情」。隐藏或拖动时暂停。

  [查看六个动作修复前后的眼部对比](assets/readme/white-action-eyes-comparison.webp)。每对画面取自动作的同一时刻，分别展示过渡和停留状态。

- **麻吕互动**：待机睁眼、无口，双颊带红晕，会自然眨眼并小幅看向鼠标；轻点和任务完成时闭眼，失败时显示创可贴表情。待机偶尔播放约五秒的慢速捋发，低头、单眼偷瞄后缓缓恢复；30 帧使用 1254×1254 透明原图，配色、尺寸和身体位置统一。工作时可通过「动作 → 捋头发」手动播放。「陪伴配置 → 服饰」可选原版服饰、焦糖开衫和红豆包卫衣，服饰会保存并随表情和捋发动作显示。
- **可可萝互动**使用透明半身立绘，待机时缓慢轻摆，眼睛先看向鼠标，头身再稍稍倾过去。主任务完成时闭口浅笑并轻轻点头，失败时瞪圆眼睛露出震惊脸。两个表情都可从「动作」菜单预览。
- **康娜互动**使用微侧歪头的透明半身立绘，待机、眨眼、完成和失败都采用无口表情。她会先看向鼠标，头和身体再轻轻倾过去。轻点或主任务完成时，她会睁着亮亮的蓝眼睛。失败时眼角含泪。可以在「动作」菜单预览表情，也可以在「陪伴配置」查看龙角、瞳孔和发珠，或在「服饰」切换原版、校园装、运动会体操服和夏祭绣球花浴衣。服饰自动保存，所有款式共用原画线条和表情。[完成表情参考的官方剧照](https://maidragon.jp/movie/counter/assets/image/cut/5.jpg)
- **自动朝向**默认在拖到左半边松手后用约 0.3 秒平滑镜像，右半边松手后恢复。跟随模式按宿主窗口左右判断，独立桌面按所在屏幕判断。可在「系统设置 → 外观 → 自动朝向」关闭，并保留手动翻转。关闭「动画反馈」后直接切换朝向。
- **视线与眨眼**支持四位内置角色。眼睛跟随全屏鼠标，静止时也会不定时轻眨双眼，快速闭合、稍慢睁开。龙娘会轻轻呼吸，轻戳时耳尖和发梢会回弹。隐藏或拖动时暂停眨眼。自定义图片保持原样。
- **桌宠动画**由应用内「系统设置 → 外观」控制。即使 Windows 关闭了「动画效果」或系统开启了「减少动态效果」，「眼睛跟随」和「自然眨眼」仍可分别开关。关闭「动画反馈」可停止身体配合、呼吸和回弹。管理界面和气泡的过渡动画继续跟随系统。
- **龙娘动画帧率**可在「系统设置 → 外观」中调整。默认自动档下，视线与发梢跟随最高 60 帧，单独呼吸时最高 30 帧。选「跟随屏幕刷新率」可保留原来的高刷表现，选「节能」可把跟随限制在 30 帧。点击、拖动、眨眼和表情仍按原来的节奏响应。
- **开心星光**：轻点默认角色或主任务完成时，紫色虹膜内的星芒和柔光会缓慢漂移、明暗变化，配合一次轻弹，约两秒后恢复。保留原来的无口造型；拖动、取消和错误任务不会触发，静音时仍可显示，可在「系统设置 → 外观 → 动态表情」关闭。
- **伤心含泪**：主任务失败时，眼皮轻垂、泪光流动，一小滴泪珠缓缓滑落，约六秒后恢复。继续保持无口造型；取消任务、子任务失败及额度查询异常不会触发伤心。
- **动作预览**可从角色右键或托盘的「动作」菜单打开。选择「爱心」时，龙娘会脸红，瞳孔里的心形轻轻跳动。开启「动画反馈」时，她还会害羞地收一下耳尖。选择「晕晕」时，蚊香眼会旋转。蛋包饭出现在龙娘底部，她眯起眼睛笑，悬在上方的番茄酱瓶沿蛋皮挤出一个爱心。「发光」「哭泣」「祈祷」和「呆住」也可从这里预览。麻吕可选完成、失败和捋头发。预览需开启「动态表情」，捋发还需开启「动画反馈」。
- **祈祷式编程**：使用龙娘时，可从右键或托盘菜单发起。龙娘合掌，紫光向手心汇聚，气泡逐字播放祷文。祷文播完后，气泡随震荡波放出收起，波纹继续扫过当前 Codex 窗口并淡出。祷文播放中可以点击龙娘或气泡结束。
- **窗口跟随** 会跟随当前 Codex 窗口的位置与前后层级，多开时可设置每个运行实例一只。被其他窗口遮住时，露出的部分仍然可见，最小化后自动隐藏。macOS 文件选择或保存面板、Windows 锁住主窗口的模态对话框打开时，角色和气泡暂时收起，关闭后回到宿主。跟随位置按账户保存，在跟随模式选择「回到右下角」会重置当前账户的位置。独立桌面保留自己的停靠位置并保持置顶。
- **启动联动**：首次开启「随 Codex 启动」后，照常打开 Codex，龙娘就会自动出现；自动启动不弹管理窗口。
- **额度气泡**：用横向十格电量条查看实际剩余额度，每个窗口同时显示重置时间，跨日使用 `11.12` 形式的月日与时分；底部今日 Tokens 以同字号细字整行居中，数字用稍深的紫色区分，普通双额度无需滚动。周额度耗尽时，同一额度桶的 5 小时可用量也显示 0%，电量条清空；周额度恢复后恢复真实 5 小时读数，气泡和总览保持一致。Pro 仅返回周额度时，气泡默认只显示周额度。在「系统设置 → 外观」打开「显示 Pro 的 5 小时额度」后，气泡会增加一条「无限制」的 5 小时进度，电量和百分比与周额度一致。时间沿用统计时区，缺失时间显示为未知。后台更新原位显示，不重复播放淡入；长内容保留阅读位置。
- **气泡语录** 轻点头像查看用量，第二次轻点听一句日常语录，第三次收起。气泡打开后也可以点气泡完成后两步。气泡和文字随角色大小调整。龙娘有 50 条日常语录，麻吕、可可萝和康娜各有 24 条。每个角色另有 10 条任务提示。右键菜单「说句话」可直接互动。
- **多实例总览**：自动发现默认目录、Cockpit 多开目录，也可手动添加；同一账户的共享额度会作提示。
- **本机账本**：按日期、实例、项目、模型、来源和速度筛选，查看模型分布、年度活动热力图和会话明细，支持 CSV / JSON 导出。
- **账号测智**：从账户总览选择实例，用鹈鹕动画或自定义提示词对比回答；支持共同模型与思考强度、并发、取消、动画预览和本地测试记录。
- **重置检测**展示 Codex 的公开重置统计、日历和公告。可手动刷新，也可在「系统设置 → 声音」开启 Tibo 公告提醒。数据来自 [Codex Resets](https://codex-resets.com/zh-CN)。
- **提醒与声音**：任务提醒独立检查会话日志，默认每 2 秒检查一次，可在「系统设置 → 声音」调到 2–60 秒。子代理完成提醒默认关闭，开启后逐个提示，主任务优先。支持任务异常、低额度和预算提醒，以及原声音效、事件音量、免打扰时段及自定义气泡。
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

安装包未作商业代码签名；macOS 包采用 ad-hoc 签名，尚未进行 Apple Developer ID 公证。请从本仓库 Release 下载，并核对 GitHub 为该安装包显示的 SHA-256 摘要。macOS 若拦截，可在「系统设置 → 隐私与安全性」中允许本应用。

### Linux 命令行安装

在安装包所在目录执行以下任一方式，并将示例中的版本号替换为你下载的版本。

```sh
# Ubuntu / Debian 系
sudo apt install ./Codex-DragonGirl-1.9.10-Linux-x64.deb

# AppImage 便携版
chmod +x ./Codex-DragonGirl-1.9.10-Linux-x64.AppImage
./Codex-DragonGirl-1.9.10-Linux-x64.AppImage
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
3. **选择摆放方式。** 在「系统设置 → 外观」选择跟随窗口或独立桌面；右键角色可恢复位置、调整大小或进入管理界面。
4. **选择或导入音效。** 在「系统设置 → 声音」为按下、松开和各类提醒分别选音，调整音量后保存。「音效库 → 导入音效」会默认选中整段录音，也可以拖动波形或输入起止时间，试听后保存选区。九段内置原声可离线播放。
5. **查看用量与互动。** 连续轻点头像即可查看用量、听一句语录、收起气泡。点击托盘 / 菜单栏图标打开账户总览、用量账本和系统设置。

在「系统设置 → 外观 → 界面主题」选择浅色、深色或跟随系统。管理窗口会立即预览，保存后下次打开时沿用这个选择。

显示 / 隐藏主龙娘的快捷键：macOS 为 `⌘⌥⇧D`，Windows 为 `Ctrl+Alt+Shift+D`。也可使用右键菜单操作。

### 随 Codex 自动启动

打开「系统设置 → 外观 → 启动方式」，选择 **随 Codex 启动** 并保存一次。之后继续使用原来的 Codex 图标即可，无需另开龙娘。首次默认保持手动启动，升级保留原来的选择。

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

### 账号测智

测试会实际消耗账号额度；每次建立新会话，限制工具并使用空工作目录。动画和自定义题供人工比较，不自动判定“降智”。HTML 预览限制外部资源与网络，因此提示词需要让模型返回资源内联的完整页面。

新建测试默认选择 GPT-6 Astra、中等思考强度与并发 1。测试记录每页十条，直接显示各账号的预览缩略图、状态、耗时和 Token 用量，点击「查看」进入详情。

部分 CLI 版本仍会加载账号目录中的全局指令。测试采用统一的高优先级规则约束回答，额外指令数量保存在本地记录元数据中；这些上下文差异仍可能影响比较，不能视为严格的模型基准测试。

### API 用量查询

通过 ChatGPT 登录 Codex 后，龙娘自动读取套餐额度。使用 API Key 或由中转站自行认证时，Codex 可能不提供订阅额度。只想查看本机消耗的 Tokens，无需额外配置。要查余额或账单，请在「账户总览」点击对应卡片的「API 用量设置」，也可到「系统设置 → 实例」选择实例。

- **New API · 调用 Key** 只需填写站点 API 地址和调用 Key。站点开放 [`/api/usage/token/`](https://docs.newapi.pro/zh/docs/api/management/token-management/usage-token-get) 时可查看该 Key 的已用、剩余和上限。只在站点授权时另外显示账户余额。Key 显示「无限制」时，账户仍可能有余额限制。换算比例和单位都留空时显示点数，填写两项后按站点比例换算。
- **New API · 账户余额** 使用站点后台的访问令牌与用户 ID 查询 `/api/user/self`。默认按 500,000 点折算 1 USD，请根据站点设置调整比例和单位。
- **Sub2API** 用站点 API 地址和调用 Key 查询 `/v1/usage`。New API 与 Sub2API 的站点地址都可带或不带末尾的 `/v1`。
- **自定义中转站** 支持 GET、POST JSON、Bearer、自定义请求头、查询参数和免认证。按站点文档配置查询地址，用 `data.balance` 或 `data.0.balance` 这样的路径读取数值字段。只需填写站点实际提供的字段。
- **OpenAI 官方 API** 使用带用量读取权限的组织 Admin API Key 查询 UTC 当月支出、Tokens 和请求数，可按项目过滤。报表涵盖整个组织或所选项目的活动。普通调用 Key 用户可在 [OpenAI 用量页](https://platform.openai.com/usage) 检查用量，在[组织账单页](https://platform.openai.com/settings/organization/billing/overview) 查看预付余额。

点击「保存并查询」后，结果显示在实例卡片和默认用量气泡中。来源与实例目录绑定，切换服务商后请更新或移除原来源。若站点不提供查询接口，仍可查看本地账本。支持 `usage_url` 的 Codex 网关也能直接提供月消费额与上限。

只向可信的服务商地址发送对应凭据。远程地址必须使用 HTTPS，本机回环地址也可使用 HTTP。请将密钥填在凭据栏，避免直接写入网址或 JSON。配置在本机通过系统密钥库加密，常规设置导出不包含这些凭据。Linux 需要可用的系统密钥库。

<details>
<summary>详细说明：统计口径与数据保存</summary>

### 统计口径

在「系统设置 → 统计 → 账本时区」中选择「跟随系统」，或输入城市英文名、时区名（如 `Asia/Singapore`）搜索。新安装默认跟随系统，升级保留已选时区。账本、今日用量、额度重置时间和免打扰使用同一时区。「今天」等快捷范围会在跨日后自动更新，手选日期则保持不变。导出的 JSON 记录查询使用的时区，CSV 中的时间戳继续使用 UTC。

- **账户额度**来自各实例的官方账户接口，保留实际返回的计量桶、窗口长度、重置时间和重置卡。未知、断网、过期与真实零值分别显示。
- **本机用量**来自 `sessions/`、`archived_sessions/` 的本地日志及 Zstandard 归档；支持请求记录和旧格式累计差分，缓存与推理分项不重复计入总量。
- **API 参考费用**按用量发生日期匹配费率，实际扣费以官方账单为准。用量账本底部列出未估算的模型、原因、日期和 Tokens。有适用价格时，可在系统设置中补充。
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
npm run test:art-styles  # 比对四个角色所有穿搭的配置页和桌宠画面，检查动作与重启恢复
npm run test:accounts
npm run package:mac
npm run verify:package
```

声音测试使用隔离目录中的原声音效，首次运行测试前需准备上述音效缓存。本机构建输出位于 `output/`，测试报告位于 `.artifacts/`。

发版用 `npm version <版本号> --no-git-tag-version` 同步应用与锁文件。在 GitHub Actions 运行「三端发布包」，或推送 `codex/release-v*` 打包分支。工作流从同一个提交并行构建 Windows x64、Linux x64 和 Apple 芯片版 macOS。macOS CI 校验 DMG、ZIP、签名、架构和内容，完整桌面交互可在本机用 `npm run verify:package` 验收。

GitHub Release 附件只放安装包。从 Actions 的 `Release` 产物中取出已校验版本、大小和 SHA-256 的 6 个安装包（含便携版），上传到草稿 Release。逐个确认 GitHub 显示的 SHA-256 与本地一致后，由维护者以 `v<版本号>` 标签发布。校验清单（如 `SHA256SUMS.txt`）、构建清单、构建报告和验收报告仅保存在本地或 Actions 的平台产物中。

`verify:project` 串行检查语法、单元测试和当前系统的桌面功能，覆盖窗口跟随、启动、位置恢复、声音、气泡、视线、眨眼、开心、伤心、菜单和账号测智。性能回归检查重复推送不重建未变化的卡片、图表和托盘菜单，以及常驻气泡和账号运行状态的及时更新。汇总报告与各项日志位于 `.artifacts/project-audit/`，任意检查失败会返回非零退出码。

## 素材与致谢

感谢 [zozoshine](https://github.com/InhamiRei/Codex-DragonGirl/issues/37) 提出时区需求，[Furinasd](https://github.com/InhamiRei/Codex-DragonGirl/issues/34) 提供性能测量。Hust-wzw 在 [PR #35](https://github.com/InhamiRei/Codex-DragonGirl/pull/35) 中修复窗口、多实例和账本问题，在 [PR #36](https://github.com/InhamiRei/Codex-DragonGirl/pull/36) 中优化了眼睛跟随。

感谢 [Hust-wzw](https://github.com/Hust-wzw) 在 [PR #33](https://github.com/InhamiRei/Codex-DragonGirl/pull/33) 中为龙娘带来五种新画风，加入待机动作循环，并修复眼部动画和切换窗口时的动作停顿。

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

## 界面语言

界面语言默认「跟随系统」。应用启动时按系统语言选择，自动匹配简体中文、繁体中文、日语或韩语，其他系统语言默认显示英文。打开「系统设置」，在「外观」可以手动选择简体中文、English、繁體中文（中國香港）、繁體中文（中國台灣）、日本語和 한국어。保存后会优先使用所选语言，更新日志、桌宠菜单和气泡也会一起切换。

根目录的 `locales/` 每个 JSON 文件对应一种语言。新增语言时复制现有文件，使用标准语言标签命名（例如 `ja-JP.json`），填写本地语言名 `name` 并翻译 `messages`、`releases` 和 `dialogues`。保留键名及文案中的 `{name}` 等占位符。重新启动后会自动出现新语言，缺少的词条会沿用简体中文。
