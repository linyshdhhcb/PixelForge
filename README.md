# PixelForge

PixelForge 把文字需求转成可下载的像素游戏素材。Agent 规划资产与变体，后台 Worker 生成并质检，Web 工作区提供预览、验收和下载。

## 本地启动

准备 Git、Node.js 20.9+ 和 Bun 1.4.5+。已有 npm 时，可用 `npm install -g bun@1.4.5` 安装 Bun，然后重新打开终端。以下命令在 Windows PowerShell、macOS 或 Linux 终端的仓库根目录执行。

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
```

| 场景 | 命令 | 行为 |
| --- | --- | --- |
| 环境检查 | `node scripts/pixelforge.mjs doctor` | 检查 Node.js、npm、Git、Bun、SQLite、端口配置和可用磁盘空间 |
| 克隆后首次启动 | `node scripts/pixelforge.mjs setup` | 建立缺少的 `.env`，按锁文件安装依赖，导入示例项目并启动三个服务 |
| 日常启动 | `node scripts/pixelforge.mjs start` | 根据锁文件和已安装依赖决定是否安装，自动补齐迁移，验证服务就绪 |
| 查看状态 | `node scripts/pixelforge.mjs status` | 检查 API、Web 转发与本次启动的 Worker 心跳 |
| 停止 | `node scripts/pixelforge.mjs stop` | 停止本仓库由脚本启动的服务，等待 Worker 结束正在执行的任务 |
| 重启 | `node scripts/pixelforge.mjs restart` | 先检查新配置，再停止并启动服务，保留项目与队列数据 |

启动成功后打开 [PixelForge 首页](http://127.0.0.1:3001/) 或 [API 健康检查](http://127.0.0.1:3000/api/v1/health)。端口冲突时，可在 `.env` 中修改 `PORT` 和 `PIXELFORGE_WEB_PORT`。保留已有 `PIXELFORGE_API_ORIGIN` 时，将其端口与 `PORT` 对齐。API 和 Worker 共用 `PIXELFORGE_DATA_DIR`，默认数据保存在 `data/`。

首次创建数据库时会从 `starter/initialize.sql` 和 `starter/media.zip` 导入示例项目。打开资产库即可预览和下载示例素材。需要空白工作区时，在首次启动前设置 `PIXELFORGE_STARTER_DATA=0`。已有数据库启动时只执行迁移，不重复导入。

- 启动器会保留已有 `.env`。终端找不到 Bun 时，可以在终端将 `PIXELFORGE_BUN` 设为 Bun 可执行文件的绝对路径。
- API、Worker、Web 和依赖安装的终端输出按启动日期写入 `logs/yyyy-mm-dd/local-*.log`，日志根目录可用 `PIXELFORGE_LOG_DIR` 调整。启动器自身输出位于 `.pixelforge/launcher.log`。
- `stop` 等待 30 秒后仍可能显示正在停止。等待中的 Worker 会继续收尾。必须中断时使用 `stop --force` 或 `restart --force`，在途任务按现有租约与恢复流程处理。
- 调试时可使用三个终端分别运行 `bun start`、`bun run worker` 和 `bun run web:dev`。这些手动进程由各自的终端管理。

## 完成第一次素材交付

1. 打开「模型与 Agent」。使用「内置 Agent」时填写 Chat / Coding 模型的 Base URL、Model ID 和 API Key，测试连接后保存。使用「本地 Agent」时选择已安装并登录的 ACP Agent。首次试跑使用 Agent 绘制。
2. 回到首页，输入下面的需求并点击「创建项目」。

   ```text
   制作为俯视角奇幻游戏使用的 32×32 像素铜灯道具。透明背景，旧铜灯罩，内芯是暖琥珀光，缩小后仍能辨认提手和灯体。
   ```

3. 在项目的「范围」页查看规格和变体，预检并确认生成。「生产」页会显示后台进度。
4. 生成完成后打开「验收」，预览素材并下载 PNG。用图片查看器打开下载文件，检查尺寸和透明背景。

批量生产时，可以在首页粘贴完整清单，每行填写 `名称｜规格`。提交一次后，后台自动拆批、排队和质检，「范围 → 发布清单」显示整份清单的进度。

## 验证与开发

- 后端检查使用 `bun run check`。
- 维护示例工作区时，可从当前已完成的素材生成项目重新生成初始化包，运行 `bun scripts/export-starter.ts`。
- 首次运行浏览器回归前，使用 `bun run --cwd web playwright install chromium webkit` 安装浏览器，再运行 `bun run --cwd web test:e2e`。
- 模型配置、更多素材样例和贡献约定见 [模型与 Agent 设置](docs/specs/traffic-mvp/v0.3/11-model-and-agent-settings.md)、[验收案例](docs/qa/case.md) 和 [工程协作指南](AGENTS.md)。
