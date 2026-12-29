# PixelForge 文档 / Documentation

## 使用与部署 / Getting started

| 任务 / Task | 入口 / Guide |
| --- | --- |
| 本地运行 / Local setup | [首次启动、端口冲突与旧库恢复 / Operations](guides/operations.md) |
| 浏览器版 / Browser edition | [模型配置与 Pages 部署 / Deployment](pages.md) |
| 了解支持范围 / Supported features | [平台、开关与实测限制 / Capabilities](architecture/capabilities.md) · [离线示例 / Gallery](media/index.html) |
| 查看更新 / Updates | [版本记录 / Changelog](../CHANGELOG.md) · [Windows 安装与更新机制 / Desktop](development/windows-desktop/README.md) |

## 工程与验收 / Engineering and verification

| 任务 / Task | 入口 / Guide |
| --- | --- |
| 追踪模型、引擎、工作区与日志 / Architecture | [工程说明 / Overview](architecture/overview.md) |
| 开发、回归与测试数据 / Development | [Testing](development/testing.md) · [Cases](development/case.md) · [功能交付清单 / Delivery](development/feature-delivery.md) |
| 性能开发与回归 / Performance | [开发清单 / Checklist](development/performance.md) · [性能实测 / Measurements](audit/performance.md) · [路由覆盖 / Routes](audit/http-routes.md) |
| 首次创作与交付 / First use | [创作流程 / Creation](development/creation/README.md) · [游客走查 / Visitor journeys](development/creation/visitor-journeys.md) · [体验评审 / UX audit](audit/README.md) |
| Agent 工作台 / Workspace | [默认入口与兼容性 / Navigation](development/agent-studio/default.md) · [工作台接入 / Studio](development/agent-studio/README.md) · [画布接入 / Canvas](development/agent-canvas/README.md) |
| 资产平台 / Asset platform | [实施记录 / Implementation](development/asset-platform/README.md) · [实现核查 / Audit](development/asset-platform/implementation-audit.md) |
| 素材质量 / Asset quality | [2D 精灵 / Sprites](development/sprite-quality/README.md) · [3D 体素 / Voxels](development/voxel/README.md) · [候选策略与验收限制 / Experiments](development/quality-ux/README.md) |

## 工程整理计划 / Maintenance plan

按执行顺序查看每批的范围、验收和回退办法。

1. [构建缓存与重复安装包 / Build cache](plans/maintenance/01-cache.md)
2. [历史资料本地归档 / Local archives](plans/maintenance/02-archive.md)
3. [退役代码 / Legacy modules](plans/maintenance/03-legacy.md)
4. [研发工具与桌面打包 / Tooling and packaging](plans/maintenance/04-tools.md)
5. [文档入口与历史分区 / Documentation](plans/maintenance/05-docs.md)
6. [例行维护与交付回归 / Routine checks](plans/maintenance/06-maintenance.md)

更新文档时，请从本页或对应目录的索引链接到新增内容。先用 `git add` 暂存新增或迁移的文档，再在仓库根目录运行 `bun run docs:links`。命令离线校验相对文件链接，并检查能否从本页访问 `docs/` 下的每份 Markdown 文档。外部网址及第三方上游文档不在检查范围内。

## 历史记录 / Archive

以下记录保留各阶段当时的方案和结果。当前支持范围见[平台与限制](architecture/capabilities.md)。

- [原始仓库整理 / Earlier repository cleanup](archive/repository-cleanup.md)
- [九阶段体验改进 / UX refactor](archive/ux-refactor/README.md)
- [自由画布独立原型 / Canvas prototype](archive/canvas-lab/README.md) · [正式接入记录 / Integration](archive/canvas-lab/integration.md)

[English](../README.md) · [简体中文](../README.zh-CN.md) · [Design](../DESIGN.md) · [Licenses](../THIRD_PARTY_NOTICES.md)
