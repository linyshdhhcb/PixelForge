[English](README.md#quick-start) · **简体中文** · [验收与限制](docs/release/capabilities.md) · [升级和回滚](docs/release/operations.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge 像素猫标志" />
</p>

<h1 align="center">PixelForge</h1>

<p align="center"><strong>把游戏素材需求编译成可并行、可恢复的生产计划</strong></p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

<p align="center">
  <a href="#技术亮点">技术亮点</a> ·
  <a href="#本地启动">快速开始</a> ·
  <a href="#核心页面">界面截图</a> ·
  <a href="#资产库实录">动态素材</a> ·
  <a href="#技术栈">技术栈</a> ·
  <a href="#素材生成引擎">生成引擎</a> ·
  <a href="#参与贡献">参与贡献</a>
</p>

PixelForge 是面向游戏开发者和外部 Agent 的开源像素素材工作台。提交一句需求或整套素材清单，系统会规划变体、调度引擎、执行质检并登记可下载的修订。通过 Web、MCP、CLI 或 TypeScript SDK 都能使用这条生产链路，界面支持简体中文和英文。

**开箱即有 9 个示例项目、275 项可下载素材，其中 203 项动态、72 项静态。** 示例覆盖角色、种田、炼丹、法术特效和灵植生长。资产库将同一技能的完整动画和各阶段归到一张卡片，默认显示 **183 张卡片**，详情仍可单独查看和下载各阶段。[查看资产库实录](#资产库实录)

[![藏潮坊风铃，原速循环](docs/release/media/desktop-chime.gif)](docs/release/media/desktop-chime.gif) **无需模型密钥** · 仓库根目录运行 `node scripts/pixelforge.mjs setup`，然后进入[藏潮坊试玩](http://127.0.0.1:3001/starter)。[风铃配方](docs/release/media/desktop-recipe.zip) · [Godot 工程](starter/godot.zip)

## 技术亮点

**自然语言 → `AssetIntent` → `PlanIR` → 变体依赖调度 → 引擎生成 → 质检与修订交付**

| 技术亮点 | 实际实现 | 源码 |
| --- | --- | --- |
| **Asset Harness 统一 Agent 执行** | 内置会话复用 Pi Coding Agent SDK，本地 Agent 通过 ACP 接入。两条路径都使用 `AssetIntent` 合同。用户明确要求动画时，静态规划会被拒绝，错误反馈给 Agent 自动重新规划。 | [Agent 规划](src/agent/asset-director.ts) · [会话入口](src/agent/pi-session.ts) |
| **变体编译与引擎路由** | 编译器将资产类型、风格、所需变体和依赖编成 `PlanIR`，按规格选择可用引擎。Agent 可提交绘图几何、图层和关键帧，渲染器据此输出像素帧、图集或骨骼产物。 | [变体编译](src/domain/production/compile-plan.ts) · [引擎注册](src/server/generation/engines/registry.ts) |
| **依赖感知的并行与恢复** | 整套清单一次提交，后台按预算拆批。独立变体可并行，下游等待上游通过质检并登记修订。SQLite 租约和变体检查点支持断点恢复及局部重跑，按计划和输入摘要复用产物。 | [并行调度](docs/specs/project-workspace/07-parallel-production.md) · [变体执行](src/server/generation/execution/execute-asset-plan.ts) |
| **按修订验收与交付** | 质检核对文件散列、尺寸和动画帧时序。通过后登记修订，素材文件使用 SHA-256 内容寻址存储。用户可审核 Agent 生成的候选修订，预览和下载引用对应版本。 | [产物质检](src/server/generation/execution/run-quality.ts) · [素材存储](src/server/storage/blob-store.ts) |
| **共用 API 与执行记录** | Web、MCP、CLI 和 SDK 使用同一套项目、任务与素材合同。提交后可按任务 ID 查询进度，Agent 工作台可查看模型回复和产物。API 和 Worker 的结构化日志可用 Trace ID 串起。 | [客户端合同](src/client/index.ts) · [运行日志](docs/specs/traffic-mvp/v0.3/12-logging-and-observability.md) |

**可复验示例** · 初始化包中的「青岚谷·十方异种（动画验收）」由一份提示词生成 **10 段 64×64、25–40 帧的灵植生长动画**。每段在一条时间轴上覆盖播种到枯萎的七个阶段，可在资产库预览，并下载 GIF、PNG 图集和帧时序 JSON。[看实机录屏](#资产库实录)

## 本地启动

需要 Git、Node.js 20.9+ 和 Bun 1.4.5+。安装 Bun 后重新打开终端，在仓库根目录运行以下命令。

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

打开 [PixelForge 首页](http://127.0.0.1:3001/) 或直接进入 [资产库](http://127.0.0.1:3001/library)。首次启动会导入示例项目，浏览和下载示例素材无需配置模型。需要空白工作区时，在首次启动前设置 `PIXELFORGE_STARTER_DATA=0`。

**不接模型也能试玩。** 在首页点「试玩藏潮坊」，沿小路上行到药铺门口摇铃，或按空格施法。手机可用方向键和动作按钮。点场景素材即可查看动图、下载单件，或下载已验证的 Godot 4.3 工程，解压后在 Godot 打开 `project.godot`，按 F5。

在资产详情展开「查看创作配方」，可以下载带像素、调色板、帧时长、依赖和预览的 ZIP，在另一台机器从首页「导入配方包」创建独立项目。导入不会执行脚本，重复导入会复用同一副本。当前格式以可重放的像素图层交付，不包含原引擎的私有绘图指令。选择「基于此素材创作」先生成文字草稿，提交时才使用本机配置的模型。已使用过的工作区不会自动追加示例。

| 操作 | 命令 |
| --- | --- |
| 检查运行环境和端口 | `node scripts/pixelforge.mjs doctor` |
| 日常启动 | `node scripts/pixelforge.mjs start` |
| 查看 Web、API 和 Worker 状态 | `node scripts/pixelforge.mjs status` |
| 停止并等待当前任务收尾 | `node scripts/pixelforge.mjs stop` |
| 重启服务 | `node scripts/pixelforge.mjs restart` |

本地开发保留 Fast Refresh，关闭 Turbopack 开发编译结果的跨进程复用，以免旧缓存引发连续刷新。重启后首次编译可能稍慢。运行 `bun run --cwd web test:hmr` 可单独验证桌面和手机端热更新连接及草稿保留，详见[开发服务器回归记录](docs/qa/next-dev-hmr.md)。

### 生成第一项素材

1. 在「模型与 Agent」配置支持 OpenAI 兼容接口的 Chat / Coding 模型，或选择已安装并登录的本地 ACP Agent。Image 模型可独立配置。
2. 用下面的需求在首页创建项目。

   > 为俯视角奇幻游戏制作一盏 32×32 像素铜灯。透明背景，左上受光，保留清晰的提手和灯体轮廓，光芯为暖琥珀色。

3. 提交后由 Agent 自动规划、生产、质检。可在工作台查看进度，或进入「范围」查看规格。批量需求可以按 `名称｜规格` 每行一项提交，由系统后台拆批、排队并处理依赖。
4. 在「验收」检查素材，在「交付」下载单文件或资源包。

### 用 Aseprite 生成可编辑素材

在 Worker 所在主机安装可用的 Aseprite，将可执行文件放入 PATH，或在 `.env` 中设置 `PIXELFORGE_ASEPRITE_PATH`。重启后，在首页为新项目选择 Aseprite，或在已有项目的「范围」保存下一份计划的引擎偏好。PixelForge 会先探测无界面保存能力。首版支持经过规格检查的 32 × 32、64 × 64 静态道具、图标和普通道具逐帧动画。

本地工作区可给 Aseprite 新计划启用看图评审。在 `.env` 设置 `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH` 为 Worker 上已登录的 Codex CLI 路径，或使用 PATH 中的 `codex`。系统先保存通过原生检查的首稿，再把关键帧交给模型评审。局部修订通过原生检查后才采用。遇到评审失败或 Worker 中断时，任务可继续从首稿交付 GIF 和可编辑源文件。预算按每个素材一次创作、一次图像评审计入，评审配置随计划冻结。

选择 Aseprite 的任务成功后，可以从资产库详情或项目交付下载同一修订的 `.aseprite` 源文件。图片、动画和游戏资源包继续从现有入口交付。自动选择保留现有优先级。项目的模型设置仍决定负责绘制的 Agent。 [分批计划与验收](docs/specs/multi-engine-aseprite/README.md)

### 用 DeepSeek 生成像素素材

内置 Agent 使用 DeepSeek 编写绘图指令，Pixelbolt 把指令渲染成像素图。开启绘图参考后，PixelForge 会从本地可复用素材索引中按需求挑选配方或预览，DeepSeek 也可用更具体的关键词再查一次。用于静态道具和环境物件的示例指令会先在当前画布上试画。角色动画会按动作选参考，并检查对应部件在成品里是否真的动了，例如拍翅看翅膀，眨眼看眼睛。

在项目根目录的 `.env` 中设置 `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` 开启，设为 `false` 关闭。运行 `node scripts/pixelforge.mjs restart` 后提交新任务。示例配置填的是 `true`，省略变量时功能关闭。[参考来源与离线复验](resources/pixelbolt-art/README.md) · [浏览项目内的 Pixelbolt 素材库](resources/pixelbolt-art/library/README.md)

上次盲评中，评审把新版山雀排在三只山雀的第一位，两张石龛都未获认可。两类素材各只生成了一件新版成品，其他类别的画质还需要更多样本验证。下载仓库后可在浏览器打开对照页，按原速看动画。[匿名对照页](resources/pixelbolt-art/comparison/2026-12-08-blind-r2/review/index.html) · [盲评记录](resources/pixelbolt-art/comparison/2026-12-08-blind-r2/feedback.md)

## 核心能力

| 能力 | 用途 |
| --- | --- |
| Agent 规划 | 把自然语言转成结构化资产规格，确定视角、方向、动作、状态、动画阶段及依赖 |
| 多类型生产 | 生成静态道具、图标、角色动画、灵植、游戏特效、瓦片图集、地图及可编辑骨骼等素材 |
| 后台生产与恢复 | 无依赖的素材可并行生成，下游等待上游通过质检。分批执行并支持局部重跑 |
| 项目工作区 | 「概览、范围、风格、生产、验收、交付」集中管理计划和交付，可切换到 Agent 工作台查看流式回复、执行进度和产物 |
| 跨项目资产库 | 按项目、类型和状态检索，动态卡片自动循环预览，详情支持逐帧查看、修订对比与下载 |
| 交付与自动化 | 输出 PNG、WebP、JPEG、SVG、GIF、精灵图集和时序 JSON 等适用格式，支持资源包和 MCP、CLI、TypeScript SDK 入口 |

## 核心页面

[![藏潮坊试玩入口](docs/release/media/desktop-entry.png)](docs/release/media/desktop-entry.png)

| 场景试放 | 资产配方 |
| --- | --- |
| ![可交互场景](docs/release/media/desktop-scene.png) | ![配方](docs/release/media/desktop-recipe.png) |

## 资产库实录

![风铃原速动图](docs/release/media/desktop-chime.gif) 藏潮坊萤火风铃，64 × 64，48 帧，循环 2.4 秒。[打开离线对照页](docs/release/index.html)请在本地打开 HTML。183 张卡片包含归并展示的技能，另外有 92 项阶段素材，552 个不同的媒体对象。203 是动态素材数，包含阶段。

首次生成需要配置模型或本地 Agent。对话局改、角色一致性、场景和新建 Godot 工程等为可选功能，参见[开关及实测范围](docs/release/capabilities.md)。示例试玩和下载不依赖这些开关。

## MCP、CLI 与 SDK

Web、MCP、CLI 和 TypeScript SDK 共用项目服务与素材生产流程。打开 Web 的「MCP 接入」，可以复制面向 Codex 或 Claude Code 的项目配置。MCP 使用本地 stdio，TypeScript SDK 的入口为 [src/client/index.ts](src/client/index.ts)。

```sh
bun run cli prj_PROJECT project.describe
```

将 `prj_PROJECT` 替换为实际项目 ID。工具、权限及下载示例见 [MCP、CLI 与 SDK 指南](docs/specs/traffic-mvp/v0.3/09-mcp-and-headless.md)。

## 技术栈

| 层级 | 技术与组件 | 职责 |
| --- | --- | --- |
| Web | Next.js 16、React 19、TypeScript 6、Radix UI | 工作区、资产库、设置和交互组件 |
| 后端 | Bun 1.4.5+、Fastify 5、Zod 4 | HTTP API、数据合同和输入校验 |
| Agent | Pi Coding Agent SDK、ACP、PixelForge Asset Harness | 切换内置与本地 Agent、结构化产出、规划校验和修复 |
| 生产 | [Pixelbolt、OpenBone、PixelFX、Tilemap、Image Provider](#素材生成引擎) | 按资产类型、产物形态与可用能力路由生产 |
| 数据与队列 | Bun SQLite、SHA-256 CAS、Worker | 项目与修订元数据、按内容存储文件、任务租约、检查点与并行调度 |
| 媒体处理 | Sharp、fast-png | 图片编码、精灵图集处理与 GIF 动画导出 |
| 测试 | Bun Test、Playwright | 后端测试及桌面 Chromium、移动 WebKit 回归 |
| 外部接入 | MCP TypeScript SDK、CLI、TypeScript 客户端 | 以自动化方式规划、查询、验收和下载素材 |

### 素材生成引擎

Agent 绘制模式按资产类型和产物形态分派任务。Agent 提交几何、图层、关键帧或布局，适配器负责渲染和组装。用户也可以在「模型与 Agent」配置独立的 Image 模型生成静态素材。

| 引擎或组件 | 当前用途 | 代表产物 | 实现 |
| --- | --- | --- | --- |
| **Pixelbolt** | 栅格化 Agent 绘制的像素几何和关键帧，生成静态素材、逐帧动画和自动瓦片 | 道具、图标、角色动作、灵植生长动画、地形过渡图集 | [引擎注册](src/server/generation/engines/registry.ts) · [逐帧渲染](src/server/generation/engines/animation/agent-animation.ts) |
| **OpenBone** | 验证 Agent 提交的骨骼层级、图层和动画时间轴，采样生成预览帧 | 可编辑的 2D 角色骨骼及动画图集 | [骨骼适配器](src/server/generation/engines/animation/agent-rig.ts) |
| **PixelFX 适配器** | 校验和打包特效阶段，将已发布的阶段组装为完整动画。Agent 创作的阶段帧由 Pixelbolt 渲染 | 蓄力、释放、命中、消散及技能完整序列 | [特效打包与组装](src/server/generation/engines/pixelfx/pixelfx.ts) |
| **PixelForge Tilemap** | 校验 Agent 给出的格网、道路和构件摆放，用上游自动瓦片与地图构件合成地图 | 俯视地图、瓦片数据、分层渲染图 | [地图适配器](src/server/generation/engines/map/agent-map.ts) |
| **Image Provider** | 调用配置的生图供应商并归一化图片 | 静态道具、界面素材、环境素材 | [生图适配器](src/server/generation/engines/image-engine.ts) |

通用逐帧动画复用 [PPAE 适配层的图集打包工具](src/server/generation/engines/ppae/ppae-raster.ts)。早期的 [PPAE 角色引擎](src/server/generation/engines/ppae/ppae.ts) 和 [WFC 农场布局](src/server/generation/engines/map/farm-map.ts) 可在[历史验收代码](src/server/generation/engines/legacy/legacy-engines.fixture.ts)中查阅。

## 项目目录

```text
PixelForge/
├─ web/
│  ├─ app/                    # Next.js 路由、页面和 API 转发
│  ├─ features/               # 首页、项目列表与项目工作区
│  ├─ shared/                 # 应用外壳、公共组件与请求逻辑
│  ├─ public/                 # Logo、SVG 图标和界面图像
│  └─ e2e/                    # 桌面与移动端 Playwright 回归
├─ src/
│  ├─ agent/                  # Pi / ACP 会话与资产规划
│  ├─ client/                 # MCP Server、CLI 与 TypeScript SDK
│  ├─ contracts/              # 资产、作业、修订等数据合同
│  ├─ domain/                 # 变体编译与领域规则
│  ├─ server/
│  │  ├─ api/routes/          # Fastify API 路由
│  │  ├─ catalog/             # 项目、资产和修订目录
│  │  ├─ db/migrations/       # SQLite 数据库迁移
│  │  ├─ generation/          # 规划、执行和引擎适配器
│  │  ├─ jobs/                # 队列、租约和重试
│  │  ├─ release/             # 整项目清单与自动拆批
│  │  └─ storage/             # 内容寻址文件存储
│  └─ worker/                 # 后台任务入口
├─ schemas/v1/                # 对外 JSON Schema
├─ starter/                   # 首次启动的示例 SQL 与媒体包
├─ scripts/                   # 启停、迁移和示例数据导出
├─ docs/                      # 执行计划、验收案例与 README 实录
├─ ui/                        # 项目工作区设计参考
└─ vendor/                    # 随仓库管理的第三方组件
```

## 配置与排查

| 配置 | 用途 |
| --- | --- |
| `PORT` / `PIXELFORGE_WEB_PORT` | API 和 Web 端口，默认为 3000 和 3001 |
| `PIXELFORGE_DATA_DIR` | API 与 Worker 共用的数据目录，默认为 `data/` |
| `PIXELFORGE_STARTER_DATA` | 设为 `0` 可跳过首次启动的示例数据 |
| `PIXELFORGE_GENERATION_CONCURRENCY` | 同时生产的变体数 |
| `PIXELFORGE_LOG_DIR` | 运行日志目录，默认按日期写入 `logs/yyyy-mm-dd/` |
| `PIXELFORGE_BUN` | Bun 未加入 PATH 时可设置其可执行文件的绝对路径 |

完整配置见 [.env.example](.env.example)。端口调整后，可以用 [API 健康检查](http://127.0.0.1:3000/api/v1/health) 验证服务。若已设置 `PIXELFORGE_API_ORIGIN`，请与 API 端口对齐。服务日志位于 `logs/yyyy-mm-dd/local-*.log`，启动器日志位于 `.pixelforge/launcher.log`。

## 参与贡献

欢迎通过 [GitHub Issues](https://github.com/linyshdhhcb/PixelForge/issues) 提交问题和提案。反馈生成问题时，请附上可复现提示词、任务状态和脱敏后的错误信息。提交代码前可参考 [工程协作指南](AGENTS.md) 和 [验收案例](docs/qa/case.md)。

```sh
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
```

维护示例数据时，按[离线验收记录](docs/qa/asset-quality/11.md)准备已授权的输入，再运行 `bun scripts/export-starter.ts` 生成隔离候选。核验后成套更新[初始化清单与素材包](starter/manifest.json)及代码中的清单摘要。更多细节见 [模型与 Agent 配置](docs/specs/traffic-mvp/v0.3/11-model-and-agent-settings.md) 和 [项目工作区执行计划](docs/specs/project-workspace/)。

## 许可证

PixelForge 采用 [MIT 许可证](LICENSE)。[第三方清单与示例授权](THIRD_PARTY_NOTICES.md) · [贡献指南](CONTRIBUTING.md) · [安全反馈](SECURITY.md)。
