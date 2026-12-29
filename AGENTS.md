# PixelForge 工程协作指南

## 项目目标

PixelForge 面向独立游戏开发者、非专业素材作者和外部 Agent。以资产为中心，采用 Agent 原生、无界面优先、MCP 优先和开源复用优先的架构。项目决策和验收背景见 [PixelForge 项目定稿](https://pixelforge-blueprint.linyi4281.chatgpt.site/)。

引流版优先让新用户独立完成 AI 驱动的 Text-to-Pixel。用户输入文本需求，经真实模型规划并确认资产规格与变体，调用已验证的分类引擎生成并质检，预览结果后下载 PNG、WebP、JPEG 或 SVG。首发支持简体中文与英文。按[验证指南](docs/development/testing.md)开展验收。

执行分批研发计划时，一次只实施当前批。先核对总表、前序验收记录和交付物。当前批的实现、真实验收、回归和记录全部完成并通过后，才可开始下一批。受阻时留在当前批排查，不跳批。此顺序仅约束该研发计划，不改变用户提交后的自动生产流程。

## 生产主流程

1. 用真实 AI 模型把自然语言转换为可确认的资产规格。结构化入口复用同一份规格合同，关联资产类别、Profile、Style Contract 与交付要求。
2. 编译变体及依赖，由 Agent 创作具体的几何、图层、状态和关键帧。引擎负责确定性渲染、组装和质检。允许复用同一份 Agent 创作的几何和已验证产物。禁止用预设轮廓、图库条目或固定动画代替模型创作，当前无法原创交付的规格须标记为不可生成。
3. 后台 Worker 按任务计划运行引擎。引擎直接产出精灵、动画帧等素材以及锚点、帧事件等元数据。
4. 质检通过后登记不可变修订。预览和图片下载引用同一修订，校验文件格式、内容、尺寸与透明度。

图片可以作为项目参考或交付文件。上传、像素处理和模型适配用于辅助工作流，PixelForge 的正式生产入口从资产规格调用专用引擎。模拟供应商只用于验证队列、恢复和导出，素材质量验收使用真实引擎产物。人工编辑放在最后。

## 当前基座

项目采用 MIT 许可证。

| 位置 | 保留职责 |
| --- | --- |
| `src/server/catalog/` | 按项目与样式、资产与修订、Blob、上传与媒体职责拆分的目录服务。 |
| `src/server/api/routes/` | 按项目、资产、任务、导出职责拆分的 Fastify 路由。 |
| `src/server/db/`、`src/server/jobs/`、`src/worker/` | SQLite、任务队列、租约与 Worker 入口。 |
| `src/server/generation/planning/` | 资产规划、输入规范化与批次提交。 |
| `src/server/generation/execution/` | 变体调度、依赖解锁、质检与产物发布。 |
| `src/server/generation/engines/` | 引擎注册及按类别组织的适配器。 |
| `src/server/project-workspace/`、`src/server/release/` | 项目工作区状态、风格与修订，及整项目发布清单。 |
| `src/contracts/`、`src/domain/`、`schemas/v1/` | 现有资产合同、样式合同、清单校验和前述模块依赖的纯规则。 |
| `src/server/main.ts`、`src/server/api.ts` | Fastify 启动入口与路由装配，具体路由位于 `src/server/api/routes/`。 |
| `scripts/migrate.ts` | 初始化及升级 SQLite。 |

Web、CLI、SDK 和 MCP 统一通过资产计划入口生成。Agent 提交经过校验的绘图结构，Worker 按已锁定的引擎和版本渲染。普通像素素材支持选择 Pixelbolt，或在通过原生运行探测的本地环境选择 Aseprite。已发布的历史修订仍可检索和下载。切换引擎通过下一份计划生效，历史任务按冻结路由续跑。详见 [工程说明](docs/architecture/overview.md)。

## 工程约定

- 优先复用适合的开源模块与 SDK。新增依赖前核对许可证、维护状态和实际集成需求。
- 后端使用 Bun 1.4.5+、Fastify 5 和 Bun 内置 SQLite 3.51.3+。依赖通过 `bun.lock` 锁定，TypeScript 由 Bun 直接运行。
- Web、MCP、CLI 和 SDK 共用服务层。机器可读 ID、错误码、状态与显示语言独立。语言包按键维护。
- Web 路由入口放在 `web/app/`。跨路由的业务组件和样式按功能放在 `web/features/`，单一路由专用代码可与路由同放。跨功能复用的布局、基础组件和请求客户端放在 `web/shared/`。目录全图见[工程说明](docs/architecture/overview.md)。
- Web 沿用 [DESIGN.md](DESIGN.md) 的视觉规范，所有导航、操作、类别及状态图标通过独立 SVG 文件引用。
- API 与 Worker 共用 `PIXELFORGE_DATA_DIR`。保留租约、检查点和幂等语义，记录输入和产物散列。
- 保持 SQLite 事务短小。网络调用、文件处理和引擎运行放在事务外。新增顺序迁移，保留已应用迁移历史。
- 开发和测试默认使用本机地址及隔离数据目录。测试样例用于回归验证，正式产物由真实引擎生成。

## 性能开发与回归

- 修改首屏、导航、媒体、交互组件、API、数据库查询、缓存或 Worker 读写前，先查[性能开发与回归清单](docs/development/performance.md)中对应的路径。记录可复现的用户操作和改动前表现，避免只测缓存命中或单条数据。
- 交付时在[功能交付清单](docs/development/feature-delivery.md)记录受影响场景、前后结果、回退与未测范围。新增可复现的性能问题时，把触发条件和回归用例补回性能清单。

## 工作流与运行日志

- 开发或修改 API、Agent、Worker、生成引擎、外部调用、队列、质检、发布和下载时，同时补齐有诊断价值的结构化日志，并按 [工程说明](docs/architecture/overview.md) 验证成功与失败路径。
- 复用可观测模块和现有 trace。跨进程沿用持久化的关联 ID。记录稳定事件名、阶段、结果、异常编号和可以准确测量的耗时或用量。
- API 和 Worker 通过 `PIXELFORGE_LOG_DIR` 配置日志根目录，默认按本地日期写入 `./logs/yyyy-mm-dd/` 下的 `api.jsonl` 和 `worker.jsonl`。
- 记录允许列表中的字段。日志中不写入提示词、响应正文、密钥、令牌、原始附件、命令参数和绝对路径。日志写入故障不得中断业务流程。
- 回归检查项目隔离、关联字段、重要失败和重试行为。涉及已有流程时同时保留业务事件和队列恢复语义。

## 前端开发必用技能

- 任何涉及 `web/` 前端的开发任务都必须先读取并使用 `gemini-frontend-design`，包括页面、组件、样式、交互和布局的新增、修改及修复。优先按技能名定位 `SKILL.md`，常见安装目录为 `~/.codex/skills` 或 `~/.agents/skills`。
- React / Next.js 页面、组件或取数逻辑改动必须应用 [`vercel-react-best-practices`](https://skills.sh/vercel-labs/agent-skills/vercel-react-best-practices)。
- 界面改动必须用 [`web-design-guidelines`](https://skills.sh/vercel-labs/agent-skills/web-design-guidelines) 检查布局、可访问性、键盘操作和组件状态。
- 改动动效、悬停、按压、拖拽、弹窗等交互时，必须应用 [`emil-design-eng`](https://github.com/emilkowalski/skills/tree/main/skills/emil-design-eng)。
- 浏览器验证使用 Microsoft 官方 [`playwright-cli`](https://playwright.dev/agent-cli/skills) 技能和仓库的 Playwright Test 套件。优先读取环境中的 `SKILL.md`，也可读取上述上游来源。

## 前端组件选型

- 页面布局、卡片、像素素材预览和品牌视觉由项目实现。简单按钮、链接和表单控件优先采用原生语义元素，复用现有样式和 SVG 图标。
- 需要自定义展开态的选择器，以及菜单、弹窗、组合框等交互控件，优先复用项目已接入的 Radix UI Primitives。由库处理键盘导航、焦点管理、触控和弹层定位，项目提供视觉样式与业务状态。
- 同类组件复用已有实现。只引入当前需要的模块，新增依赖前核对许可证、维护状态、React / Next.js 兼容性和包体积。现有控件按实际改动逐步统一。
- 交互组件在桌面和移动端检查关闭、展开、选中、聚焦及禁用状态，并验证键盘操作、触控、长文本和视口边缘。

## 前端验收

- 每次前端改动交付前，必须运行 `bun run --cwd web test:e2e`，通过桌面 Chromium 和 390 × 844 移动 WebKit 两组测试。首次安装浏览器运行 `bun run --cwd web playwright install chromium webkit`。
- 在两种视口检查受影响页面。检查横向溢出、文字截断、导航、表单和触控行为。涉及可见变化时检查实际截图，覆盖桌面首屏、滚动状态及移动端。对本次改动涉及的关键交互验证正常路径和相关边界状态。
- 自动化用例位于 `web/e2e/`，覆盖首页到资产工厂的导航和项目流程，包括规划、提交生成、质检、预览和下载。用例使用隔离的 API 样例数据，无需模型密钥。修改相关流程时同步更新对应断言。模型和素材质量按项目生产流程独立验收。
- 前端交付前须报告两个视口和受影响交互的本地验证结果。

## 启动与验收

新环境使用 `node scripts/pixelforge.mjs setup` 完成探测、依赖安装、迁移及 Web、API、Worker 启动。日常使用同一入口的 `start`、`status`、`stop` 和 `restart`。具体用法见 [README](README.zh-CN.md#本地启动)。

手动调试和检查时在仓库根目录运行以下命令。

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run check
```

三个终端分别运行 `bun start`、`bun run worker` 和 `bun run web:dev`。前端默认在 `http://127.0.0.1:3001/`，后端健康检查默认在 `http://127.0.0.1:3000/api/v1/health`。首批以真实 AI 规划、生成、预览和打开实际下载的图片为验收，记录模型与引擎版本、种子、任务及产物摘要。

在本地 Web 的「模型与 Agent」设置中配置 Chat / Coding、Image 或 ACP Agent。`.env` 中的 `OPENAI_BASE_URL`、`OPENAI_MODEL` 和 `OPENAI_API_KEY` 提供内置 Agent 的默认配置。页面提交待确认方案后，Worker 用创建方案时冻结的配置开展生成和质检。详见 [工程说明](docs/architecture/overview.md)。

## 本地测试数据与发布

- 本地测试数据库、导出包、生成素材、预览和录屏默认只留在本机。只有用户明确指定需要纳入的内容时，才可提交或分发。更新 README、部署 Pages 或发布新版的授权不包含更新示例库。
- 发布沿用已批准的仓库初始包。按路径暂存，提交前检查暂存清单和差异，防止测试数据混入已跟踪文件。
- 同一版本合并推送，避免重复触发 Pages。复用有效测试结果和构建产物，按交付清单复测失败项与受影响范围。

## 功能完成后的交付检查

每个功能或修复通过验收后、宣布完成前，执行[功能交付清单](docs/development/feature-delivery.md)。分批开发在最后一批汇总检查，中途独立交付的批次也要检查。

- 逐项判断中英文 README、GitHub Pages、GitHub Releases、Windows 启动程序和安装包是否需要更新。按用户实际获取功能的渠道判断，不能只看修改了哪些目录。
- 在执行记录或交付回复中写明每项的结论。不适用时说明理由，需要更新时给出验证结果或待办原因。已获授权的操作直接执行，未发布或未验证的渠道明确标为待处理。
- 推送 `main` 会触发 Pages 工作流。提交、部署、发布和客户端更新分别核验，不以其中一项替代其他项。
