# PixelForge 工程协作指南

## 项目目标

PixelForge 面向独立游戏开发者、非专业素材作者和外部 Agent。以资产为中心，采用 Agent 原生、无界面优先、MCP 优先和开源复用优先的架构。项目决策和验收背景见 [PixelForge 项目定稿](https://pixelforge-blueprint.linyi4281.chatgpt.site/)。

首版是能让新用户从需求走到引擎导入的完整 MVP。优先交付一个静态道具和一只四方向动画角色。用户可以提交需求、确认规格、跟踪任务、预览素材、从失败恢复，并下载 PNG、精灵图、动画数据和 Godot 资源包。用一个现成示例降低首次试用门槛。首发支持简体中文与英文，语言包可扩展，切换语言不丢失当前输入或任务。

## 生产主流程

1. 把自然语言或结构化请求转换为资产规格，关联资产类别、Profile、Style Contract、视角、方向、动作和交付要求。
2. 编译满足约束的变体及依赖，选用程序化或专用引擎。首批用种子和版本固定、可离线复现的真实引擎。
3. 后台 Worker 按任务计划运行引擎。引擎直接产出精灵、动画帧等素材以及锚点、帧事件等元数据。
4. 质检通过后登记不可变修订，按选中的修订组装通用包和 Godot 资源，并验证下载与导入。

图片可以作为项目参考或交付文件。上传、像素处理和模型适配用于辅助工作流，PixelForge 的正式生产入口从资产规格调用专用引擎。模拟供应商只用于验证队列、恢复和导出，素材质量验收使用真实引擎产物。人工编辑放在最后。

## 当前基座

项目采用 MIT 许可证。

| 位置 | 保留职责 |
| --- | --- |
| `src/server/catalog/` | 按项目与样式、资产与修订、Blob、上传与媒体职责拆分的目录服务。 |
| `src/server/api/routes/` | 按项目、资产、任务、导出职责拆分的 Fastify 路由。 |
| `src/server/`、`src/worker/` | SQLite、内容寻址存储、任务队列、租约、审核、通用 ZIP 和 Godot 导出。 |
| `src/contracts/`、`src/domain/`、`schemas/v1/` | 现有资产合同、样式合同、清单校验和前述模块依赖的纯规则。 |
| `src/server/main.ts`、`src/server/api.ts` | Fastify 启动入口与路由装配，具体路由位于 `src/server/api/routes/`。 |
| `scripts/migrate.ts` | 初始化及升级 SQLite。 |

当前后端提供资产持久化和导出。PixelForge 的生产入口、程序化引擎、MCP 和双语工作台按首版需求建设。结构化错误和语言协商以项目自身的 API 合同维护，简体中文是首版工作的一部分。当前道具和角色精灵的导出路径由 TypeScript 执行，接入确实需要 Python 的引擎后再安装其依赖。

## 工程约定

- 优先复用适合的开源模块与 SDK。新增依赖前核对许可证、维护状态和实际集成需求。
- 后端使用 Bun 1.4.5+、Fastify 5 和 Bun 内置 SQLite 3.51.3+。依赖通过 `bun.lock` 锁定，TypeScript 由 Bun 直接运行。
- Web、MCP、CLI 和 SDK 共用服务层。机器可读 ID、错误码、状态与显示语言独立。语言包按键维护。
- API 与 Worker 共用 `PIXELFORGE_DATA_DIR`。保留租约、检查点和幂等语义，记录输入和产物散列。
- 保持 SQLite 事务短小。网络调用、文件处理和引擎运行放在事务外。新增顺序迁移，保留已应用迁移历史。
- 开发和测试默认使用本机地址及隔离数据目录。测试样例用于回归验证，正式产物由真实引擎生成。

## 启动与验收

在仓库根目录运行以下命令。

```sh
bun install --frozen-lockfile
bun run db:migrate
bun run check
```

两个终端分别运行 `bun start` 和 `bun run worker`，然后检查 `http://127.0.0.1:3000/api/v1/health`。基座回归覆盖 SQLite、队列去重与租约恢复，以及静态道具和动画片段的打包。首版以真实引擎从需求生成素材、下载并在 Godot 导入或播放为验收，记录版本、种子和结果。
