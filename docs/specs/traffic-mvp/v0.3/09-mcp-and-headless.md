# 09｜MCP、CLI 与 SDK 调用同一生成流程

> PixelForge 引流版 v0.3 · 依赖 [批次 02](02-agent-and-variant-compiler.md) 和 [批次 08](08-library-and-repair.md)

## 用户完成什么

Codex、Claude Code 等外部 Agent 可以查询项目能力、提交文字需求、确认计划并跟踪任务、质检与下载。无需打开 Web 完成一次交付。Web 用户可以查阅同一项目的资产和任务记录。

## Coding 合同

| 工具组 | 能力与约定 |
| --- | --- |
| `project.describe` / `capabilities.list` | 返回项目有效策略、授权和通过验证的能力。 |
| `asset.plan` | 接收 projectId、需求、选择器和预算。返回计划修订、覆盖矩阵、待决项、预计资源开销。该调用只规划并可保存草案。 |
| `asset.generate` / `asset.repair` | 接收确认的计划版本、目标范围和幂等键，立即返回任务标识。写操作校验项目权限、预算和任务阶段。 |
| `job.get` / `job.events` / `job.cancel` / `job.resume` | 使用任务 ID 和事件游标，返回阶段、错误、修订与允许的后续动作。使用现有租约和恢复语义。 |
| `asset.search` / `asset.get` / `asset.coverage` / `asset.validate` | 按项目查询资产、修订、缺口与 QA 报告。较重校验按任务执行。 |
| `export.create` / `export.get` | 选择具体修订和格式。按授权返回下载引用、素材清单与摘要。 |

首个 transport 为本地 stdio。CLI 与 TypeScript SDK 提供同一服务的最小调用方式，复用 HTTP／MCP 的项目、授权、DTO、错误码与任务协议。工具使用授权的项目 ID 及资源引用；根目录、符号链接、Windows junction、可写路径和资源预算由服务端校验。MCP 接入中心沿用原型入口，展示实际状态、复制配置及任务跳转；网页主流程无需 MCP 配置。

## 验收与留档

| 编号 | 可复验条件 |
| --- | --- |
| PF-09-A | 通过实际 Codex 或 Claude Code MCP 客户端用一个中文或英文需求完成计划、批准、生成、质检和下载。记录客户端与工具版本。 |
| PF-09-B | 同一项目分别通过 Web、MCP、CLI、SDK 查询相同任务和修订 ID，并核对产物摘要与结构化状态一致。 |
| PF-09-C | 重复发送幂等请求只产生一项任务。取消、重连和断点恢复可读，长任务在无浏览器时继续。 |
| PF-09-D | 跨项目、路径越界和越权调用被工具端拒绝。验证配置复制出的示例启动方式与接入中心显示一致。 |

归档客户端实际记录、可复制的无密钥示例和产物文件。远程 MCP 按届时部署权限与互操作需求单独评估。
