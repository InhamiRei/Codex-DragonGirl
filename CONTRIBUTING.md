# 参与 Codex 龙娘开发

开发需要 Node.js 24 或更高版本。先阅读[项目架构](docs/architecture/README.md)和[构建说明](README_CN.md#开发与构建)。社区插件作者可以直接使用[插件开发指南](docs/plugins/README.md)，离线导出的模板不需要安装开发依赖。

## 开发与检查

1. 在独立分支修改，保留已有的 npm 入口。方法和重要逻辑写中文注释。界面文案同步维护 [locales](locales) 下的六个语言文件。
2. 安装依赖后运行 `npm run check`，检查语法、版本、官方注册表与示例。单个插件可用 `npm run check:plugin -- examples/plugins/focus` 或传入 ZIP 路径。
3. 从 [tests](tests) 选择对应业务目录增加 `*.test.js`。共用夹具放到 `tests/fixtures`。运行 `npm test`，该命令与全量验收共用递归测试清单。
4. 交互改动增加 [桌面验收](scripts/smoke)。使用独立的临时账号与数据目录，清理测试窗口和临时文件。执行 `npm run verify:project`。输入栏功能还须单独运行 `npm run test:composer`。
5. 原生构建脚本在 [scripts/build](scripts/build)，打包和成品核对在 [scripts/release](scripts/release)，开发工具在 [scripts/tools](scripts/tools)。macOS 和 Windows 需要先运行 `npm run build:native`。保持脚本入口与工作流、启动器、文档一致。

## 验证旧版兼容

三端工作流会检出固定的 v1.10.5 基准源码。若要在本机复现，在具备该标签的仓库根目录执行以下命令。使用空的基准目录。

```sh
mkdir -p .artifacts/refactor/v1.10.5
git archive v1.10.5 src assets/plugins package.json locales examples/plugins | tar -x -C .artifacts/refactor/v1.10.5
npm run test:upgrade
```

旧版先生成隔离的设置、账本、打卡、棋局和保留数据的社区包，新版再连续两次启动核对。这个检查与安装器覆盖升级、桌面交互各自独立。

## 提交与验收

说明影响范围、复现步骤、兼容策略和实际测试结果。不要提交用户资料、日志、数据库、验收报告或构建目录。正式发布前逐个核对安装包的 SHA-256，GitHub Release 附件只保留安装包（含便携版）。报告保存在本地或 Actions 产物中。
