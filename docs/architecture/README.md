# Codex 龙娘项目架构

桌宠和管理窗口共享同一个主进程。插件的源码、安装包和用户数据各有自己的目录，升级时继续打开原来的设置与存档。

## 从启动到展示

| 目录 | 职责 |
| --- | --- |
| [src/main](../../src/main) | 启动、原生窗口、IPC、协议、应用生命周期与通知 |
| [src/main/commands](../../src/main/commands) | 按插件、设置、数据、服务和音效处理管理窗口的固定命令 |
| [src/main/companion](../../src/main/companion) | 窗口与层级、气泡、鼠标交互、菜单。每个角色只有一个窗口集合和一份偏好 |
| [src/core](../../src/core) | 账本、账号、配置、插件校验与存储，避免依赖界面对象 |
| [src/workers](../../src/workers) | 会话索引、任务事件和输入栏统计 |
| [src/renderer](../../src/renderer) | 管理页、角色和浮窗。管理页的账户、账本、设置和公共样式归入 dashboard |
| [src/shared](../../src/shared) | 主进程、界面和测试共用的规则与数据转换 |
| [native](../../native) | 各系统的窗口桥、启动助手和 Windows 激活处理 |

主进程通过预加载脚本提供有限命令。管理页请求插件操作时，宿主根据安装实例、启用状态和控件声明核对请求。渲染层不能用清单指定可执行文件或系统路径。

## 一个目录维护一个官方插件

- [喝水提醒](../../plugins/water/package)只需清单、规则和本地素材，使用通用提醒与记录功能。
- [消消乐](../../plugins/match3)的 `package/` 放清单、配置和封面。主进程入口和存档模块放在 `main/`，棋盘界面、样式和特效放在 `renderer/`，规则与资源清单放在 `shared/`，专属图音放在 `assets/`。应用还会复用公共角色素材和语言目录。
- 在 [官方注册表](../../src/core/official-plugins.js)登记新的 ID 和目录。需要交互代码时，分别登记[主进程入口](../../src/main/official-hosts.js)、[页面入口](../../src/renderer/plugins.js)和资源清单。命名音效通道在 [official-audio.js](../../src/shared/official-audio.js) 中注册。
- [资源协议](../../src/main/resources.js)只公开注册的界面资源。打包和验收复用[发包清单](../../scripts/release/release-payload.mjs)，另外加入主进程代码与素材来源。安装到用户目录时只复制通过校验的 `package/` 内容。

## 社区插件和本机数据

[插件开发指南](../plugins/README.md)说明两种 ZIP 格式。旧规则继续由 PluginClock 和 PluginManager 调度。新版面板由 PluginPanel 绘制，PluginPanels 与预览共用控件状态转换。预览只使用内存。正式命令由主进程排队，写入成功后再显示反馈。

例子：番茄钟运行时切换页面，页面停止绘制，主进程仍等待最近的截止时间。休眠和退出默认保存剩余时长，持续模式保存截止时间。手动暂停、停用和保留卸载都冻结计时。每轮只结算一次，完成轮数与手动打卡分开。

| 用户目录下的路径 | 内容 |
| --- | --- |
| `settings.json`、`preferences.json` | 系统设置和桌宠偏好 |
| `usage.sqlite` | 账本统计数据 |
| `plugins/<UUID>/state.json` | 当前版本指针、开关、设置、频次和按控件标识保存的面板数据 |
| `plugins/<UUID>/<版本 UUID>/` | 已校验的包副本。替换旧版本时可回收 |
| `plugins/<UUID>/YYYY-MM.json`、`match3.json` | 打卡记录和棋局，独立于版本目录 |

升级保留安装实例和插件标识。保留数据卸载后目录带 `.retained` 后缀，同一标识的相同或更高版本可以恢复。永久删除先移入 `.deleting`，下次启动可以完成中断的清理。不要把源码根目录的 `plugins/` 覆盖到用户目录。
