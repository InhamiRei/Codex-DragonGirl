# 官方插件构建与分发

## 目录结构

`plugins/<名称>/package/manifest.json` 中的 `id` 使用 `official.<名称>`，版本由插件单独维护。规则包提供 `rules.json`。格式 3 的角色包只需要清单和图片。签名的功能插件可以另带 `view/index.html` 和 `view/main.js`，通过 [隔离接口](../../src/main/plugin-preload.cjs)访问自己的设置和存档。社区 ZIP 始终走声明式解析，不能注册页面。

## 本地验证

运行 `npm run build:plugins` 后，`.artifacts/plugin-dist/public/` 存放目录和按 SHA-256 命名的 ZIP。`npm start` 使用签名镜像。没有配置线上地址的本地成品可以在应用旁边或用户数据目录读取 `official-plugins/`，把同一次构建的 `public/` 放在这里即可。验证公钥始终由应用提供。

开发密钥 `local-only.pem` 仅用于当前机器或临时 CI 作业。它不能进入 Git、安装包、Actions 产物或下载站。不同临时密钥的产物互不信任。

## 独立发布

1. 修改插件并提高它的版本号。运行 `npm run check`、`npm run test:official-plugins` 和 `npm run test:plugin-update`。使用单独的签名环境制作线上目录。
2. 在签名机设置 `DG_PLUGIN_SIGNING_KEY_FILE` 指向受保护的 Ed25519 私钥文件，设置 `DG_PLUGIN_BASE_URL` 为以斜杠结尾的 HTTPS 目录。运行 `npm run build:plugins`。同一通道复用同一密钥，保留上次的公开配置以核对同版本内容。
3. 只向独立的静态下载目录同步本次目录引用的 ZIP。按签名描述核对大小和 SHA-256，最后替换 `catalog.json`。保留旧目录引用的 ZIP 供仍在使用旧目录的客户端重试。插件包和目录均不放入应用 Release。
4. 应用构建机只接收 `plugin-channel.json` 和同级 `public/`。用 `DG_PLUGIN_CHANNEL_FILE` 指向经过审核的这份公开配置，再运行平台打包命令。构建时逐包复核签名，无需私钥。首次部署后同一地址和公钥下的兼容更新不需要重发应用。

客户端仅接受更新的签名目录和兼容的插件版本。下载中可取消。正在使用的页面关闭后才更新，候选版本先在隔离环境迁移存档副本，成功后原子替换状态文件。校验或试运行失败会继续使用旧版本。如需撤回已发布且正常通过校验的版本，使用更高的插件版本号重新签发修复版。

## 升级行为

旧版选择的麻吕、可可萝或康娜会留下单次恢复记录。离线时临时显示龙娘，恢复网络后重试。主动换角色或使用自定义图片会撤销旧选择。其他角色维持未安装，用户已安装的官方插件包括已停用的插件都会检查兼容更新。
