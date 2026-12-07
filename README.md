# PixelForge

PixelForge 把文字需求转成可下载的像素游戏素材。Agent 规划资产与变体，后台 Worker 生成并质检，Web 工作区提供预览、验收和下载。

## 本地启动

准备 Git、Bun 1.4.5 或更高版本，以及 Node.js 20.9 或更高版本。以下命令在仓库根目录执行。

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
```

首次启动时，从示例建立本地配置。

- Windows PowerShell 使用 `Copy-Item .env.example .env`。
- macOS 或 Linux 使用 `cp .env.example .env`。

```sh
bun install --frozen-lockfile
bun run db:migrate
```

打开三个终端，分别在仓库根目录运行以下命令。

| 服务 | 命令 | 用途 |
| --- | --- | --- |
| API | `bun start` | 项目、模型设置和任务接口 |
| Worker | `bun run worker` | 后台规划、生产和质检 |
| Web | `bun run web:dev` | 首页与项目工作区 |

打开 [PixelForge 首页](http://127.0.0.1:3001/) 和 [API 健康检查](http://127.0.0.1:3000/api/v1/health)。API 和 Worker 使用同一个 `PIXELFORGE_DATA_DIR`，默认数据保存在 `data/`，运行日志写入 `logs/`。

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
- 首次运行浏览器回归前，使用 `bun run --cwd web playwright install chromium webkit` 安装浏览器，再运行 `bun run --cwd web test:e2e`。
- 模型配置、更多素材样例和贡献约定见 [模型与 Agent 设置](docs/specs/traffic-mvp/v0.3/11-model-and-agent-settings.md)、[验收案例](docs/qa/case.md) 和 [工程协作指南](AGENTS.md)。
