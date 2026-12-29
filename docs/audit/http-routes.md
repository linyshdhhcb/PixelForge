# HTTP 路由覆盖明细

[返回性能复查](performance.md)

按 Fastify 实际注册的方法和模板列出 123 条路由，不含自动 HEAD、Next.js 代理与测试专用路由。每一行均另做一次隔离环境下的非法 Host 请求，全部在业务逻辑之前被拒绝，HTTP 状态为 403。

- **功能测试**　通过测试预加载脚本采集进程内 API 的响应状态和次数。共记录 534 次请求，涉及 79 条实际路由，其中 68 条返回过 2xx。错误分支也有对应断言，状态码本身不代表测试失败。
- **正常请求计时**　对 30 条路由的 25 个读取场景和 7 个写入场景各预热 3 次、计时 25 次，均返回 200 或 201。场景名称对应[性能报告](performance.md)中的计时表。
- **覆盖边界**　两类记录合计有 78 条路由返回过 2xx。其余 45 条未观察到成功响应，包括依赖特定模型、工作区状态、交付产物及已停用的入口。表中空白用「—」表示。前端模拟响应、其他进程和直接服务层调用不计入这里。

复测使用项目根目录下的以下命令，首条生成本地 `artifacts/qa/performance/suite-coverage.json`。第二条在临时工作区内加载仓库样例并执行独立计时。

```sh
bun test --preload ./tests/benchmarks/http-coverage.ts --path-ignore-patterns='**/demos/yimu-xiantian/tests/game.spec.cjs'
bun --no-env-file tests/benchmarks/http.ts
```

## GET（61 条）

| 路由模板 | 功能测试状态码 × 次数 | 正常请求计时 |
| --- | --- | --- |
| `/api/v1/assets/search` | 200 × 13 | 资产库首页、资产库第十页、已批准动画筛选 |
| `/api/v1/diagnostics` | 200 × 1、403 × 1 | 本地诊断 |
| `/api/v1/diagnostics/logs` | 403 × 1 | 诊断日志 |
| `/api/v1/export-profiles` | — | 导出预设 |
| `/api/v1/generation/capabilities` | 200 × 3 | 生成能力 |
| `/api/v1/generation/pixel-engines` | — | — |
| `/api/v1/health` | 200 × 2 | 健康检查 |
| `/api/v1/projects` | 200 × 5、401 × 2、403 × 2 | 项目列表 |
| `/api/v1/projects/:projectId` | 200 × 2、404 × 1 | 项目详情 |
| `/api/v1/projects/:projectId/assets` | — | 项目资产清单 |
| `/api/v1/projects/:projectId/assets/:assetId` | 200 × 4、404 × 1 | 资产详情 |
| `/api/v1/projects/:projectId/assets/:assetId/edit-history` | 200 × 3、404 × 1 | — |
| `/api/v1/projects/:projectId/assets/:assetId/revision-imports` | 200 × 1 | — |
| `/api/v1/projects/:projectId/assets/:assetId/revision-plans` | 200 × 1 | — |
| `/api/v1/projects/:projectId/assets/:assetId/revisions` | 200 × 1 | 修订历史 |
| `/api/v1/projects/:projectId/assets/search` | 200 × 8、400 × 1 | 项目内资产检索 |
| `/api/v1/projects/:projectId/exports` | — | 导出列表 |
| `/api/v1/projects/:projectId/exports/:exportId` | 200 × 2 | — |
| `/api/v1/projects/:projectId/exports/:exportId/download` | 200 × 5、404 × 2 | — |
| `/api/v1/projects/:projectId/generation/asset-plans/:planId` | 404 × 1 | — |
| `/api/v1/projects/:projectId/generation/asset-runs/:jobId` | 200 × 7、404 × 1 | — |
| `/api/v1/projects/:projectId/generation/asset-runs/:jobId/qa` | 200 × 5 | — |
| `/api/v1/projects/:projectId/generation/batches` | — | 批次列表 |
| `/api/v1/projects/:projectId/generation/batches/:batchId` | 404 × 1 | — |
| `/api/v1/projects/:projectId/generation/batches/:batchId/preview` | — | — |
| `/api/v1/projects/:projectId/generation/capabilities` | 200 × 3 | — |
| `/api/v1/projects/:projectId/generation/motion-sets` | 200 × 4 | 动作集 |
| `/api/v1/projects/:projectId/generation/motion-sets/:revisionId/layers` | 422 × 1 | — |
| `/api/v1/projects/:projectId/generation/plans` | — | 计划列表 |
| `/api/v1/projects/:projectId/generation/previews/:token` | 200 × 1、404 × 6 | — |
| `/api/v1/projects/:projectId/generation/reviews/:revisionId/comparison.png` | 200 × 1、404 × 3 | — |
| `/api/v1/projects/:projectId/generation/tool-sources` | 200 × 5、422 × 2 | 工具素材来源 |
| `/api/v1/projects/:projectId/generation/workspace` | 200 × 3 | 项目工作区 |
| `/api/v1/projects/:projectId/generation/workspace-replies` | 200 × 6 | 工作台回复 |
| `/api/v1/projects/:projectId/generation/workspace-summary` | 200 × 19、404 × 2 | 工作台摘要 |
| `/api/v1/projects/:projectId/jobs/:jobId` | 200 × 6 | — |
| `/api/v1/projects/:projectId/logs` | 200 × 5、400 × 1、403 × 1 | 项目日志 |
| `/api/v1/projects/:projectId/media/:fileId` | 200 × 9、304 × 2、404 × 6、415 × 3、422 × 5 | — |
| `/api/v1/projects/:projectId/media/:fileId/download` | 200 × 63、400 × 1、404 × 14、415 × 5、422 × 39 | — |
| `/api/v1/projects/:projectId/recipes/download/:id` | — | — |
| `/api/v1/projects/:projectId/recipes/draft/:id` | — | — |
| `/api/v1/projects/:projectId/recipes/godot` | — | — |
| `/api/v1/projects/:projectId/recipes/scene` | — | — |
| `/api/v1/projects/:projectId/recipes/view/:id` | — | — |
| `/api/v1/projects/:projectId/release` | — | — |
| `/api/v1/projects/:projectId/release/manifest` | — | — |
| `/api/v1/projects/:projectId/release/reviews/:revisionId` | — | — |
| `/api/v1/projects/:projectId/revision-sets` | — | — |
| `/api/v1/projects/:projectId/revision-sets/:id` | — | — |
| `/api/v1/projects/:projectId/revision-sets/:id/download` | — | — |
| `/api/v1/projects/:projectId/revision-sets/:id/preview` | — | — |
| `/api/v1/projects/:projectId/revisions/:revisionId/dependencies` | 200 × 3、404 × 1 | — |
| `/api/v1/projects/:projectId/rig-sources` | — | 骨骼模型来源 |
| `/api/v1/projects/:projectId/rig-sources/:sourceId` | 404 × 1 | — |
| `/api/v1/projects/:projectId/scene` | — | — |
| `/api/v1/projects/:projectId/style-revisions` | — | 风格修订 |
| `/api/v1/projects/:projectId/style/:revisionId` | — | — |
| `/api/v1/projects/prj_local/starter` | — | — |
| `/api/v1/settings` | 422 × 1 | — |
| `/api/v1/settings/agents/installed` | — | — |
| `/api/v1/settings/agents/registry` | — | — |

## POST（55 条）

| 路由模板 | 功能测试状态码 × 次数 | 正常请求计时 |
| --- | --- | --- |
| `/api/v1/projects` | 201 × 10、403 × 1、413 × 1、422 × 1 | 创建项目 |
| `/api/v1/projects/:projectId/assets` | — | 创建资产 |
| `/api/v1/projects/:projectId/assets/:assetId/reviews` | 200 × 8、409 × 3 | — |
| `/api/v1/projects/:projectId/assets/:assetId/revision-imports` | 201 × 1、404 × 1、409 × 1、422 × 5 | — |
| `/api/v1/projects/:projectId/assets/:assetId/revision-plans` | 201 × 1、202 × 6、409 × 1、422 × 3 | — |
| `/api/v1/projects/:projectId/assets/:assetId/revision-plans/:revisionPlanId/confirm` | 202 × 2 | — |
| `/api/v1/projects/:projectId/assets/:assetId/studio-edits` | — | — |
| `/api/v1/projects/:projectId/assets/:assetId/tags` | — | 添加标签 |
| `/api/v1/projects/:projectId/assets/:assetId/voxel-edits` | — | — |
| `/api/v1/projects/:projectId/exports` | 202 × 4 | — |
| `/api/v1/projects/:projectId/exports/confirm` | 202 × 1 | — |
| `/api/v1/projects/:projectId/exports/preview` | 200 × 2 | — |
| `/api/v1/projects/:projectId/exports/scene` | — | — |
| `/api/v1/projects/:projectId/exports/scene-preview` | — | — |
| `/api/v1/projects/:projectId/generation/asset-plans` | 201 × 11、404 × 1、422 × 5 | — |
| `/api/v1/projects/:projectId/generation/asset-runs` | 202 × 7、404 × 1、409 × 1、422 × 6 | — |
| `/api/v1/projects/:projectId/generation/asset-runs/:jobId/repair-plan` | 200 × 1 | — |
| `/api/v1/projects/:projectId/generation/asset-runs/:jobId/repairs` | 202 × 3 | — |
| `/api/v1/projects/:projectId/generation/batches` | 201 × 2、422 × 1 | — |
| `/api/v1/projects/:projectId/generation/batches/:batchId/cancel` | 200 × 1 | — |
| `/api/v1/projects/:projectId/generation/batches/:batchId/confirm` | 202 × 3、409 × 1 | — |
| `/api/v1/projects/:projectId/generation/batches/:batchId/retry` | 200 × 1 | — |
| `/api/v1/projects/:projectId/generation/jobs` | 422 × 1 | — |
| `/api/v1/projects/:projectId/generation/plan-jobs` | 422 × 1 | — |
| `/api/v1/projects/:projectId/generation/plans` | 422 × 1 | — |
| `/api/v1/projects/:projectId/generation/specs` | 422 × 1 | — |
| `/api/v1/projects/:projectId/generation/tool-plans` | 200 × 6、422 × 4 | — |
| `/api/v1/projects/:projectId/generation/tool-runs` | 200 × 12、422 × 1 | — |
| `/api/v1/projects/:projectId/generation/tool-save` | 200 × 1、422 × 1 | — |
| `/api/v1/projects/:projectId/generation/workflow-runs` | 200 × 2、404 × 1 | — |
| `/api/v1/projects/:projectId/jobs/:jobId/cancel` | 422 × 1 | — |
| `/api/v1/projects/:projectId/jobs/:jobId/retry` | 200 × 1、404 × 1、409 × 1、422 × 1 | — |
| `/api/v1/projects/:projectId/recipes/draft` | — | — |
| `/api/v1/projects/:projectId/release/groups/:group/export` | 202 × 3、422 × 2 | — |
| `/api/v1/projects/:projectId/release/groups/:group/retry-planning` | — | — |
| `/api/v1/projects/:projectId/release/intake` | 202 × 3、400 × 4、422 × 2 | — |
| `/api/v1/projects/:projectId/release/inventory` | 201 × 2 | — |
| `/api/v1/projects/:projectId/release/outline` | 200 × 1 | — |
| `/api/v1/projects/:projectId/release/reviews/:revisionId` | 200 × 6、422 × 2 | — |
| `/api/v1/projects/:projectId/release/start` | — | — |
| `/api/v1/projects/:projectId/revision-sets` | — | — |
| `/api/v1/projects/:projectId/revision-sets/:id/resume` | — | — |
| `/api/v1/projects/:projectId/revision-sets/apply` | — | — |
| `/api/v1/projects/:projectId/rig-bakes` | 202 × 2、404 × 1 | — |
| `/api/v1/projects/:projectId/rig-sources` | 200 × 1、201 × 2、422 × 1 | — |
| `/api/v1/projects/:projectId/style-impact` | — | — |
| `/api/v1/projects/:projectId/style/references` | 200 × 7、409 × 3、422 × 1 | — |
| `/api/v1/projects/launch` | 200 × 4、201 × 12、400 × 2、409 × 3、422 × 7 | — |
| `/api/v1/projects/prj_local/recipe-import` | — | — |
| `/api/v1/settings/agents/registry` | — | — |
| `/api/v1/settings/agents/test` | 200 × 2 | — |
| `/api/v1/settings/chat/models` | — | — |
| `/api/v1/settings/chat/test` | — | — |
| `/api/v1/settings/image/models` | 200 × 1 | — |
| `/api/v1/settings/image/test` | 200 × 1 | — |

## PUT（3 条）

| 路由模板 | 功能测试状态码 × 次数 | 正常请求计时 |
| --- | --- | --- |
| `/api/v1/projects/:projectId/style` | 200 × 2、409 × 3 | — |
| `/api/v1/projects/:projectId/style/locks` | 200 × 3、404 × 1、409 × 1、422 × 1 | 锁定风格 |
| `/api/v1/settings` | 200 × 6 | — |

## PATCH（2 条）

| 路由模板 | 功能测试状态码 × 次数 | 正常请求计时 |
| --- | --- | --- |
| `/api/v1/projects/:projectId` | 200 × 1 | 项目改名 |
| `/api/v1/projects/:projectId/pixel-engine` | 200 × 2、409 × 1 | 切换像素引擎 |

## DELETE（2 条）

| 路由模板 | 功能测试状态码 × 次数 | 正常请求计时 |
| --- | --- | --- |
| `/api/v1/projects/:projectId` | 200 × 1、409 × 2、422 × 1 | 移除临时项目 |
| `/api/v1/projects/:projectId/recipes/draft/:id` | — | — |
