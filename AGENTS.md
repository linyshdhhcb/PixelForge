# PixelForge 工程协作指南

## 项目目标

PixelForge 面向独立游戏开发者、非专业素材作者和外部 Agent。以资产为中心，采用 Agent 原生、无界面优先、MCP 优先和开源复用优先的架构。项目决策和验收背景见 [PixelForge 项目定稿](https://pixelforge-blueprint.linyi4281.chatgpt.site/)。

引流版优先让新用户独立完成 AI 驱动的 Text-to-Pixel。用户输入文本需求，经真实模型规划并确认资产规格与变体，调用已验证的分类引擎生成并质检，预览结果后下载 PNG、WebP、JPEG 或 SVG。首发支持简体中文与英文。按 [引流版 v0.3 逐批执行计划](docs/specs/traffic-mvp/v0.3/01-ui-and-delivery.md) 开发与验收，v0.2 文件用于追溯早期范围。

## 生产主流程

1. 用真实 AI 模型把自然语言转换为可确认的资产规格。结构化入口复用同一份规格合同，关联资产类别、Profile、Style Contract 与交付要求。
2. 校验模型的像素绘制计划，编译满足约束的变体及依赖，交给程序化或专用引擎。用冻结计划、种子和版本复现像素结果。
3. 后台 Worker 按任务计划运行引擎。引擎直接产出精灵、动画帧等素材以及锚点、帧事件等元数据。
4. 质检通过后登记不可变修订。预览和图片下载引用同一修订，校验文件格式、内容、尺寸与透明度。

图片可以作为项目参考或交付文件。上传、像素处理和模型适配用于辅助工作流，PixelForge 的正式生产入口从资产规格调用专用引擎。模拟供应商只用于验证队列、恢复和导出，素材质量验收使用真实引擎产物。人工编辑放在最后。

## 当前基座

项目采用 MIT 许可证。

| 位置 | 保留职责 |
| --- | --- |
| `src/server/catalog/` | 按项目与样式、资产与修订、Blob、上传与媒体职责拆分的目录服务。 |
| `src/server/api/routes/` | 按项目、资产、任务、导出职责拆分的 Fastify 路由。 |
| `src/server/`、`src/worker/` | SQLite、内容寻址存储、任务队列、租约、审核与现有导出适配器。 |
| `src/contracts/`、`src/domain/`、`schemas/v1/` | 现有资产合同、样式合同、清单校验和前述模块依赖的纯规则。 |
| `src/server/main.ts`、`src/server/api.ts` | Fastify 启动入口与路由装配，具体路由位于 `src/server/api/routes/`。 |
| `scripts/migrate.ts` | 初始化及升级 SQLite。 |

当前 Web 道具路线已通过 Pi SDK 调用模型规划，由 Pixelbolt 绘制并交付透明 PNG。P0 只接通 16×16、32×32 的静态道具，旧模板接口保留供已有调用使用。多格式图片下载和其他素材类别按各批次规格推进。

## 工程约定

- 优先复用适合的开源模块与 SDK。新增依赖前核对许可证、维护状态和实际集成需求。
- 后端使用 Bun 1.4.5+、Fastify 5 和 Bun 内置 SQLite 3.51.3+。依赖通过 `bun.lock` 锁定，TypeScript 由 Bun 直接运行。
- Web、MCP、CLI 和 SDK 共用服务层。机器可读 ID、错误码、状态与显示语言独立。语言包按键维护。
- Web 沿用 `ui/` 的完整版视觉，所有导航、操作、类别及状态图标通过独立 SVG 文件引用。
- API 与 Worker 共用 `PIXELFORGE_DATA_DIR`。保留租约、检查点和幂等语义，记录输入和产物散列。
- 保持 SQLite 事务短小。网络调用、文件处理和引擎运行放在事务外。新增顺序迁移，保留已应用迁移历史。
- 开发和测试默认使用本机地址及隔离数据目录。测试样例用于回归验证，正式产物由真实引擎生成。

## 前端开发必用技能

- 任何涉及 `web/` 前端的开发任务都必须先读取并使用 `gemini-frontend-design`，包括页面、组件、样式、交互和布局的新增、修改及修复。本机技能文件为 `C:/Users/a1830/.agents/skills/gemini-frontend-design/SKILL.md`。其他环境按技能名定位其 `SKILL.md`。
- 按任务范围应用技能，遵循用户已确认的原型和现有设计约定。涉及可见界面的变更，交付前按技能要求在浏览器中检查桌面和移动端的实际效果。

## 启动与验收

在仓库根目录运行以下命令。

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run check
```

三个终端分别运行 `bun start`、`bun run worker` 和 `bun run web:dev`。前端默认在 `http://127.0.0.1:3001/`，后端健康检查默认在 `http://127.0.0.1:3000/api/v1/health`。首批以真实 AI 规划、生成、预览和打开实际下载的图片为验收，记录模型与引擎版本、种子、任务及产物摘要。

运行 AI 规划前，在本地 `.env` 设置 `OPENAI_BASE_URL`、`OPENAI_MODEL` 和 `OPENAI_API_KEY`。P0 已验证 DeepSeek 的 `deepseek-flash`。页面通过 `generation/plans` 获得待确认方案，通过 `generation/plan-jobs` 提交队列，Worker 用同一份方案绘制与质检。
