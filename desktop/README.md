# PixelForge Desktop

Windows x64 当前用户安装包。推荐 Windows 11，需要系统 tar.exe 和 Edge WebView2。安装程序在缺少 WebView2 时会尝试联网安装。使用云模型、下载工具和检查更新需联网。生成所需的模型账号、API Key、Aseprite 和 ACP 适配器由用户自行配置。

## [Windows x64 v0.3.6 安装包](https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe)

升级前请等待生成任务结束，备份工作区并从托盘退出。安装后从首页打开「自由创作」即可绘图，无需密钥。自由创作草稿保存在浏览器中，建议退出桌面程序前导出 PNG、动画 PNG 或精灵图集。要跨启动保留可编辑图层，请在项目素材的「精修」里选择「保存工程」。

## 工作台语言

在顶部工具栏选择简体中文、英语、日语、韩语、西班牙语、巴西葡萄牙语或俄语。切换语言会保留输入的原文。新增的五种界面语言使用英文规划设置。安装向导仍提供简体中文和英语。

## 3D 体素

从 v0.3.3 起，首次初始化时会在资产库加入「3D 体素 · 造物工坊」，包含红色跑车、战斗机和青瓦小屋。升级保留已有工作区，不会重新导入示例。已有用户可从 [README](../README.zh-CN.md#3d-体素作品) 下载三份 ZIP。

从 v0.3.1 起，双击启动程序或快捷方式即可使用「3D 体素」，无需启动参数。桌面版已内置 Python 3.14.4 x64 和受限切片解释器。

在「模型与 Agent」配置 Chat/Coding 或 ACP 后，选择「3D 体素」。安装包将启动程序和 runtime 一并部署。单独复制 PixelForge.exe 无法启动。构建时 prepare.mjs 从 Python 官方站点获取嵌入包并检查 SHA-256，离线构建可提前把对应压缩包放到 desktop/bundle。

## 使用

- 桌面程序独立启动 Node、Bun API 和 Worker。关闭窗口会隐藏到托盘，彻底停止需在菜单选择「退出 PixelForge」。退出或更新前请等待生成任务结束。
- 导出目录是系统下载文件夹下的 PixelForge。文件同名会自动编号。任务与日志、工具诊断、检查更新均在 PixelForge 菜单。
- 用户数据位于 %LOCALAPPDATA%\com.linyshdhhcb.pixelforge 。选择「打开数据目录」查看 data 和 logs。请勿把项目放入安装目录的 runtime，升级或卸载时程序会清理该目录。
- 「备份并退出」在服务停止后创建 snapshots 快照，内含私密配置和本机密钥，切勿公开。「恢复最近备份」会校验快照，旧数据保留在 rollback 目录。
- 迁移时先完全停止原实例，把可信的原 data 完整复制到桌面数据目录的 import\data，确保其中有 studio.sqlite，再选择「导入本地数据」。有未写回的 WAL、版本过新或迁移历史不一致时拒绝导入。
- 启动后后台检查 GitHub 最新稳定版。确认下载后校验 Tauri 签名与版本，再次确认才退出安装。Windows Authenticode 与此更新签名独立。

## 本地构建缓存

在仓库根目录运行 `bun run clean:preview` 查看上次构建和过期临时包。确认没有桌面构建或调试进程后，运行 `bun run clean:cache` 重试清理。命令不接受路径参数。运行 `bun run check:maintenance` 校验打包输入及隔离的保留、拒绝用例。

- 只有新版 `prepare.mjs` 成功登记在 `desktop/bundle/builds.json` 的临时包参与轮换。每次成功后保留本次和上一次登记的目录。旧版、失败或手动复制的目录一律保留。
- 当前指针越界、目录身份改变、清单不符、遇到意外链接、Windows 进程占用或无法确认占用时停止清理。文件清单使用路径、大小及修改时间核对，四个会刷新时间的运行文件只核对路径及大小。请把个人文件放在构建目录之外。
- 准备运行时、压缩和手动清理共用 `desktop/bundle/.build.lock`。异常中断后，先确认 prepare、pack 和调试进程已全部退出，再把遗留锁目录改名保存。如果构建记录与 current 不一致，先备份这两份元数据，保留所有应用目录。核对 current 只指向同级普通应用目录后，将冲突记录移出 bundle 重新 prepare，旧包留待人工核对。不要猜测最新目录或覆盖已有应用。
- 不处理 `desktop/out`、Rust 工具链、调试目标、项目数据、Web 缓存、日志或历史验收记录。更多细节见[项目维护计划](../docs/plans/maintenance/06-maintenance.md)。

## 构建

运行 `node desktop/tests/inputs.mjs` 检查打包清单。桌面运行时仅复制迁移、初始数据和关停所需的三个 scripts 文件。新增启动依赖时同步更新 [清单](inputs.mjs) 和 [正反例](tests/inputs.mjs)，不要把研发工具带入安装包。

在 Windows x64 安装 MSVC C++ Build Tools、Rust MSVC、Node 24、Bun 和 WebView2。从仓库根目录执行以下 PowerShell 命令。

```powershell
Push-Location desktop
bun install --frozen-lockfile
Pop-Location
node desktop/prepare.mjs
node desktop/pack.mjs
Push-Location desktop
cargo test --locked
bun run tauri build --bundles nsis --ci
Pop-Location
```

安装程序位于 desktop/target/release/bundle/nsis。发布者通过外部环境注入 TAURI_SIGNING_PRIVATE_KEY_PATH 和 TAURI_SIGNING_PRIVATE_KEY_PASSWORD，运行 node desktop/release.mjs 导出已验签的安装程序、签名、清单与 SHA256SUMS.txt。分叉项目需换用自己的更新地址、标识和公钥。私钥不得放入仓库。

开发时先准备运行环境和压缩包，再在 desktop 运行 cargo run。网页或后端变更需要重新 prepare 和 pack。测试脚本从仓库根目录执行，WebView2 调试端口仅用于本机隔离验收。
