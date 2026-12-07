# PixelForge 目录整理执行计划

## 目标

保留 `web/` 和 `src/` 两个入口。Web 路由继续由 Next.js App Router 管理，页面实现和样式集中在各自功能目录。后端将资产规划、任务执行、引擎、发布清单和项目工作区分开，保持现有 Fastify、Worker、CLI 和 MCP 的入口。

本轮调整文件位置、命名和引用。路由地址、API 合同、数据库迁移、任务恢复语义和用户数据沿用现有实现。旧工作台视图收拢到 `legacy/`，共享的执行记录选择器、类型和图标包装各有独立文件。迁移表以当前 Git 跟踪文件为准，目录树以同一清单生成。

## 执行顺序

| 批次 | 内容 | 验收 |
| --- | --- | --- |
| 1 | Web 首页、项目列表、项目详情和公共组件归位。兼容视图与现用控件分开。 | Next.js 类型和生产构建通过。桌面 Chromium 与移动 WebKit 验证首页创建项目、旧链接转入六页工作区、动画预览和下载。 |
| 2 | 后端资产计划、执行、引擎适配器和回归测试按职责归位。 | TypeScript 校验通过。验证计划编译、并行与依赖、旧任务保护、动画输出和引擎回归。 |
| 3 | 发布清单与项目工作区服务独立成目录，同步 API、Worker 和原有文档引用。 | `bun run check` 通过。验证首页完整清单、发布续跑、项目详情与修订交付。核对实际目录与计划一致。 |

## 批次 1 逐文件迁移

| 原位置 | 新位置 |
| --- | --- |
| `web/app/home-dashboard.tsx` | `web/features/home/home-dashboard.tsx` |
| `web/app/home-copy.ts` | `web/features/home/home-copy.ts` |
| `web/app/home.css` | `web/features/home/home.css` |
| `web/app/project-card.tsx` | `web/features/projects/project-card.tsx` |
| `web/app/project-card.css` | `web/features/projects/project-card.css` |
| `web/app/project-management.tsx` | `web/features/projects/project-management.tsx` |
| `web/app/project-planning.ts` | `web/features/projects/project-planning.ts` |
| `web/app/project-workspace-links.ts` | `web/features/projects/project-workspace-links.ts` |
| `web/app/studio-projects.tsx` | `web/features/projects/project-list.tsx` |
| `web/app/studio-session.ts` | `web/features/projects/project-session.ts` |
| `web/app/document-scrollbars.tsx` | `web/shared/layout/document-scrollbars.tsx` |
| `web/app/workspace-shell.tsx` | `web/shared/layout/app-shell.tsx` |
| `web/app/styles.css` | `web/shared/layout/globals.css` |
| `web/app/workspace.css` | `web/shared/layout/workspace.css` |
| `web/app/studio/studio.css` | `web/shared/layout/studio.css` |
| `web/app/workspace-api.ts` | `web/shared/api-client.ts` |
| `web/app/asset-preview.tsx` | `web/shared/assets/asset-preview.tsx` |
| `web/app/studio-downloads.tsx` | `web/shared/assets/image-downloads.tsx` |
| `web/app/prop-copy.ts` | `web/shared/copy/prop-copy.ts` |
| `web/app/studio-copy.ts` | `web/shared/copy/studio-copy.ts` |
| `web/app/workspace-icon.tsx` | `web/shared/ui/workspace-icon.tsx` |
| `web/app/studio-detail.tsx` | `web/features/project-workspace/asset-detail.tsx` |
| `web/app/project-workspace/delivery.tsx` | `web/features/project-workspace/delivery.tsx` |
| `web/app/project-workspace/overview.tsx` | `web/features/project-workspace/overview.tsx` |
| `web/app/project-workspace/shell.tsx` | `web/features/project-workspace/project-shell.tsx` |
| `web/app/project-workspace/style.tsx` | `web/features/project-workspace/style.tsx` |
| `web/app/project-workspace/types.ts` | `web/features/project-workspace/types.ts` |
| `web/app/project-workspace/ui.tsx` | `web/features/project-workspace/workspace-ui.tsx` |
| `web/app/project-workspace/scope.tsx` | `web/features/project-workspace/scope/scope.tsx` |
| `web/app/project-workspace/release-inventory.tsx` | `web/features/project-workspace/scope/release-inventory.tsx` |
| `web/app/asset-plan-panel.tsx` | `web/features/project-workspace/scope/asset-plan-panel.tsx` |
| `web/app/project-workspace/production.tsx` | `web/features/project-workspace/production/production.tsx` |
| `web/app/project-workspace/run-events.ts` | `web/features/project-workspace/production/run-events.ts` |
| `web/app/project-workspace/review.tsx` | `web/features/project-workspace/review/review.tsx` |
| `web/app/project-workspace/preview-selection.ts` | `web/features/project-workspace/review/preview-selection.ts` |
| `web/app/project-workspace/release-art-review.tsx` | `web/features/project-workspace/review/release-art-review.tsx` |
| `web/app/run-quality-panel.tsx` | `web/features/project-workspace/review/run-quality-panel.tsx` |
| `web/app/project-workspace/agent-workbench.tsx` | `web/features/project-workspace/agent/agent-workbench.tsx` |
| `web/app/project-workspace/workbench-replies.tsx` | `web/features/project-workspace/agent/workbench-replies.tsx` |
| `web/app/studio/agent-workbench.css` | `web/features/project-workspace/agent/agent-workbench.css` |
| `web/app/studio/project-detail.css` | `web/features/project-workspace/styles/project-detail.css` |
| `web/app/studio/project-workspace.css` | `web/features/project-workspace/styles/project-workspace.css` |
| `web/app/character-motion-picker.tsx` | `web/features/project-workspace/legacy/character-motion-picker.tsx` |
| `web/app/workbench.tsx` | `web/features/project-workspace/legacy/prop-workbench.tsx` |
| `web/app/studio-delivery.tsx` | `web/features/project-workspace/legacy/legacy-delivery.tsx` |
| `web/app/studio-runs.tsx` | `web/features/project-workspace/legacy/legacy-run-panel.tsx` |
| `web/app/studio-shell.tsx` | `web/features/project-workspace/legacy/stage-navigation.tsx` |

同批从旧文件提取下列共享内容，原有函数行为与组件样式沿用。

| 原文件和内容 | 新位置 |
| --- | --- |
| `web/app/studio-shell.tsx` 中的 `StudioIcon` | `web/shared/ui/studio-icon.tsx` |
| `web/app/studio-runs.tsx` 中的 `RunPicker` | `web/features/project-workspace/production/run-picker.tsx` |
| `web/app/studio-runs.tsx` 的运行类型和 `web/app/character-motion-picker.tsx` 的动作选择类型 | `web/features/project-workspace/production/run-types.ts` |

## 批次 2 逐文件迁移

| 原位置 | 新位置 |
| --- | --- |
| `src/server/generation/asset-harness.ts` | `src/server/generation/planning/asset-harness.ts` |
| `src/server/generation/asset-harness.test.ts` | `src/server/generation/planning/asset-harness.test.ts` |
| `src/server/generation/project-inventory.test.ts` | `src/server/generation/planning/project-inventory.test.ts` |
| `src/server/generation/execute-asset-plan.ts` | `src/server/generation/execution/execute-asset-plan.ts` |
| `src/server/generation/production-dependencies.ts` | `src/server/generation/execution/production-dependencies.ts` |
| `src/server/generation/production-permits.ts` | `src/server/generation/execution/production-permits.ts` |
| `src/server/generation/production-scheduler.ts` | `src/server/generation/execution/production-scheduler.ts` |
| `src/server/generation/parallel-production.test.ts` | `src/server/generation/execution/parallel-production.test.ts` |
| `src/server/generation/publish-prop.ts` | `src/server/generation/execution/publish-artifact.ts` |
| `src/server/generation/publish-rigged-motion.ts` | `src/server/generation/execution/publish-rigged-motion.ts` |
| `src/server/generation/run-quality.ts` | `src/server/generation/execution/run-quality.ts` |
| `src/server/generation/static-props.ts` | `src/server/generation/execution/generation-job-handler.ts` |
| `src/server/generation/workspace-batches.ts` | `src/server/generation/execution/workspace-batches.ts` |
| `src/server/generation/engines.ts` | `src/server/generation/engines/registry.ts` |
| `src/server/generation/image-engine.ts` | `src/server/generation/engines/image-engine.ts` |
| `src/server/generation/agent-only.test.ts` | `src/server/generation/engines/agent-only.test.ts` |
| `src/server/generation/agent-advanced.test.ts` | `src/server/generation/engines/agent-advanced.test.ts` |
| `src/server/generation/agent-animation.ts` | `src/server/generation/engines/animation/agent-animation.ts` |
| `src/server/generation/agent-animation.test.ts` | `src/server/generation/engines/animation/agent-animation.test.ts` |
| `src/server/generation/agent-rig.ts` | `src/server/generation/engines/animation/agent-rig.ts` |
| `src/server/generation/character-animation.ts` | `src/server/generation/engines/animation/character-animation.ts` |
| `src/server/generation/character-animation.test.ts` | `src/server/generation/engines/animation/character-animation.test.ts` |
| `src/server/generation/openbone.ts` | `src/server/generation/engines/animation/openbone.ts` |
| `src/server/generation/agent-autotile.ts` | `src/server/generation/engines/pixelbolt/agent-autotile.ts` |
| `src/server/generation/agent-states.ts` | `src/server/generation/engines/pixelbolt/agent-states.ts` |
| `src/server/generation/pixel-art-review.ts` | `src/server/generation/engines/pixelbolt/pixel-art-review.ts` |
| `src/server/generation/pixelbolt.ts` | `src/server/generation/engines/pixelbolt/pixelbolt.ts` |
| `src/server/generation/pixelbolt-art.ts` | `src/server/generation/engines/pixelbolt/pixelbolt-art.ts` |
| `src/server/generation/pixelbolt-collections.ts` | `src/server/generation/engines/pixelbolt/pixelbolt-collections.ts` |
| `src/server/generation/pixelbolt-production.test.ts` | `src/server/generation/engines/pixelbolt/pixelbolt-production.test.ts` |
| `src/server/generation/creature-frames.ts` | `src/server/generation/engines/ppae/creature-frames.ts` |
| `src/server/generation/ppae.ts` | `src/server/generation/engines/ppae/ppae.ts` |
| `src/server/generation/ppae-raster.ts` | `src/server/generation/engines/ppae/ppae-raster.ts` |
| `src/server/generation/ppae.test.ts` | `src/server/generation/engines/ppae/ppae.test.ts` |
| `src/server/generation/pixelfx.ts` | `src/server/generation/engines/pixelfx/pixelfx.ts` |
| `src/server/generation/pixelfx-raster.ts` | `src/server/generation/engines/pixelfx/pixelfx-raster.ts` |
| `src/server/generation/pixelfx.test.ts` | `src/server/generation/engines/pixelfx/pixelfx.test.ts` |
| `src/server/generation/agent-map.ts` | `src/server/generation/engines/map/agent-map.ts` |
| `src/server/generation/farm-map.ts` | `src/server/generation/engines/map/farm-map.ts` |
| `src/server/generation/farm-map.test.ts` | `src/server/generation/engines/map/farm-map.test.ts` |
| `src/server/generation/agent-props.ts` | `src/server/generation/engines/legacy/agent-props.ts` |
| `src/server/generation/legacy-engines.fixture.ts` | `src/server/generation/engines/legacy/legacy-engines.fixture.ts` |
| `src/server/generation/pi-planner.ts` | `src/server/generation/engines/legacy/pi-planner.ts` |
| `src/server/generation/prop-brief.ts` | `src/server/generation/engines/legacy/prop-brief.ts` |
| `src/server/generation/prop-renderer.ts` | `src/server/generation/engines/legacy/prop-renderer.ts` |

`generateStaticProp` 调整为 `handleGenerationJob`。该入口处理资产计划和项目修订，任务类型的识别及旧任务拦截沿用原实现。测试资源使用相对于迁移后测试文件的路径。

## 批次 3 逐文件迁移

| 原位置 | 新位置 |
| --- | --- |
| `src/server/generation/release.ts` | `src/server/release/release-service.ts` |
| `src/server/generation/release-intake.ts` | `src/server/release/release-intake.ts` |
| `src/server/generation/release.test.ts` | `src/server/release/release.test.ts` |
| `src/server/generation/workspace-summary.ts` | `src/server/project-workspace/workspace-summary.ts` |
| `src/server/generation/workspace-style.ts` | `src/server/project-workspace/workspace-style.ts` |
| `src/server/generation/workspace-revisions.ts` | `src/server/project-workspace/workspace-revisions.ts` |
| `src/server/generation/project-workspace.test.ts` | `src/server/project-workspace/project-workspace.test.ts` |

## 调整后的完整目录树

以下包含 `web/` 和 `src/` 的全部 Git 跟踪文件，以及迁移新增的共享模块。构建结果、本地配置、依赖安装目录和运行数据由各自的工具管理。

### Web

```text
web/
├── app/
│   ├── api/
│   │   └── v1/
│   │       └── [...path]/
│   │           ├── route.ts
│   │           └── workspace-activity.ts
│   ├── integrations/
│   │   ├── integrations.css
│   │   └── page.tsx
│   ├── library/
│   │   ├── import/
│   │   │   ├── page.tsx
│   │   │   ├── rig-import.css
│   │   │   └── rig-import.tsx
│   │   ├── asset-inspector.tsx
│   │   ├── asset-library.tsx
│   │   ├── library-data.ts
│   │   ├── library.css
│   │   └── page.tsx
│   ├── settings/
│   │   ├── agent-settings.tsx
│   │   ├── page.tsx
│   │   ├── provider-settings.tsx
│   │   ├── settings-copy.ts
│   │   └── settings.css
│   ├── studio/
│   │   ├── logs/
│   │   │   ├── logs-copy.ts
│   │   │   ├── logs-workspace.tsx
│   │   │   ├── logs.css
│   │   │   └── page.tsx
│   │   ├── projects/
│   │   │   └── [projectId]/
│   │   │       ├── agent/
│   │   │       │   └── page.tsx
│   │   │       ├── delivery/
│   │   │       │   └── page.tsx
│   │   │       ├── overview/
│   │   │       │   └── page.tsx
│   │   │       ├── production/
│   │   │       │   └── page.tsx
│   │   │       ├── review/
│   │   │       │   └── page.tsx
│   │   │       ├── scope/
│   │   │       │   └── page.tsx
│   │   │       ├── style/
│   │   │       │   └── page.tsx
│   │   │       ├── layout.tsx
│   │   │       └── page.tsx
│   │   └── page.tsx
│   ├── layout.tsx
│   └── page.tsx
├── e2e/
│   ├── agent-replies.e2e.ts
│   ├── agent-workbench.e2e.ts
│   ├── library.e2e.ts
│   ├── project-workspace.e2e.ts
│   ├── rig-import-live.e2e.ts
│   ├── rig-import.e2e.ts
│   ├── run-picker.e2e.ts
│   ├── settings.e2e.ts
│   ├── studio-fixture.ts
│   └── workspace.e2e.ts
├── features/
│   ├── home/
│   │   ├── home-copy.ts
│   │   ├── home-dashboard.tsx
│   │   └── home.css
│   ├── project-workspace/
│   │   ├── agent/
│   │   │   ├── agent-workbench.css
│   │   │   ├── agent-workbench.tsx
│   │   │   └── workbench-replies.tsx
│   │   ├── legacy/
│   │   │   ├── character-motion-picker.tsx
│   │   │   ├── legacy-delivery.tsx
│   │   │   ├── legacy-run-panel.tsx
│   │   │   ├── prop-workbench.tsx
│   │   │   └── stage-navigation.tsx
│   │   ├── production/
│   │   │   ├── production.tsx
│   │   │   ├── run-events.ts
│   │   │   ├── run-picker.tsx
│   │   │   └── run-types.ts
│   │   ├── review/
│   │   │   ├── preview-selection.ts
│   │   │   ├── release-art-review.tsx
│   │   │   ├── review.tsx
│   │   │   └── run-quality-panel.tsx
│   │   ├── scope/
│   │   │   ├── asset-plan-panel.tsx
│   │   │   ├── release-inventory.tsx
│   │   │   └── scope.tsx
│   │   ├── styles/
│   │   │   ├── project-detail.css
│   │   │   └── project-workspace.css
│   │   ├── asset-detail.tsx
│   │   ├── delivery.tsx
│   │   ├── overview.tsx
│   │   ├── project-shell.tsx
│   │   ├── style.tsx
│   │   ├── types.ts
│   │   └── workspace-ui.tsx
│   └── projects/
│       ├── project-card.css
│       ├── project-card.tsx
│       ├── project-list.tsx
│       ├── project-management.tsx
│       ├── project-planning.ts
│       ├── project-session.ts
│       └── project-workspace-links.ts
├── public/
│   ├── home/
│   │   ├── agent.png
│   │   ├── cta.png
│   │   ├── gallery.png
│   │   ├── mark.png
│   │   ├── mark.svg
│   │   └── sidebar.png
│   ├── icons/
│   │   ├── agents/
│   │   │   ├── claude-code.svg
│   │   │   └── codex.svg
│   │   ├── home-ui.svg
│   │   ├── pixelforge.svg
│   │   ├── preview-guide.svg
│   │   ├── select-chevron.svg
│   │   └── studio-checker.svg
│   └── studio/
│       ├── project-workspace/
│       │   ├── agent-workspace.webp
│       │   ├── delivery-empty.webp
│       │   ├── overview-cover.webp
│       │   ├── production-empty.webp
│       │   ├── river-workshop.webp
│       │   ├── scope-empty.webp
│       │   └── style-reference.webp
│       ├── agent-settings-banner.webp
│       ├── asset-library-banner.webp
│       ├── mcp-integration-banner.webp
│       ├── project-banner.webp
│       └── projects-list-banner.webp
├── shared/
│   ├── assets/
│   │   ├── asset-preview.tsx
│   │   └── image-downloads.tsx
│   ├── copy/
│   │   ├── prop-copy.ts
│   │   └── studio-copy.ts
│   ├── layout/
│   │   ├── app-shell.tsx
│   │   ├── document-scrollbars.tsx
│   │   ├── globals.css
│   │   ├── studio.css
│   │   └── workspace.css
│   ├── ui/
│   │   ├── studio-icon.tsx
│   │   └── workspace-icon.tsx
│   └── api-client.ts
├── AGENTS.md
├── next.config.ts
├── package.json
├── playwright.config.ts
└── tsconfig.json
```

### 后端与共享代码

```text
src/
├── agent/
│   ├── fixtures/
│   │   ├── acp-probe.ts
│   │   └── acp-progress.ts
│   ├── acp-gate.ts
│   ├── acp-session.test.ts
│   ├── acp-session.ts
│   ├── acp-tool-stdio.ts
│   ├── asset-director.ts
│   ├── asset-planning-skills.ts
│   ├── pi-session.ts
│   └── project-inventory.ts
├── client/
│   ├── cli.ts
│   ├── delivery.test.ts
│   ├── index.ts
│   └── mcp.ts
├── contracts/
│   ├── agent-replies.ts
│   ├── asset-plan.ts
│   ├── common.ts
│   ├── dialogue-audio.ts
│   ├── equipment.ts
│   ├── execution-timing.ts
│   ├── farm-layout.ts
│   ├── index.ts
│   ├── job.ts
│   ├── library-view.ts
│   ├── library.ts
│   ├── manifest.ts
│   ├── mask.ts
│   ├── motion.ts
│   ├── observability.ts
│   ├── pixelbolt-recipe.ts
│   ├── project-workspace.ts
│   ├── projection.ts
│   ├── release.ts
│   ├── rig-import.ts
│   ├── runtime-settings.ts
│   ├── scenes.ts
│   ├── sprite-plan.ts
│   ├── sprites.ts
│   ├── static-prop.ts
│   ├── style.ts
│   ├── temporal.ts
│   ├── ui.ts
│   ├── vfx-item.ts
│   └── world.ts
├── domain/
│   ├── manifest/
│   │   ├── refs.ts
│   │   ├── validate.ts
│   │   └── verify-files.ts
│   ├── production/
│   │   ├── asset-profiles.ts
│   │   ├── compile-plan.test.ts
│   │   ├── compile-plan.ts
│   │   ├── effect-profiles.ts
│   │   ├── farm-components.ts
│   │   ├── farm-solver.ts
│   │   └── wfc-model.d.ts
│   ├── scenes/
│   │   └── refs.ts
│   ├── canonical-json.ts
│   ├── style-presets.ts
│   └── ui-refs.ts
├── i18n/
│   └── locales.ts
├── lib/
│   ├── media/
│   │   ├── animation-budget.ts
│   │   ├── png.ts
│   │   └── wav.ts
│   └── zip.ts
├── server/
│   ├── api/
│   │   ├── routes/
│   │   │   ├── assets.ts
│   │   │   ├── exports.ts
│   │   │   ├── generation.ts
│   │   │   ├── jobs.ts
│   │   │   ├── observability.ts
│   │   │   ├── project-workspace.ts
│   │   │   ├── projects.ts
│   │   │   ├── release.ts
│   │   │   ├── rig-import.ts
│   │   │   ├── runtime-settings.ts
│   │   │   └── types.ts
│   │   └── observability-hooks.ts
│   ├── catalog/
│   │   ├── assets.ts
│   │   ├── blobs.ts
│   │   ├── catalog.ts
│   │   ├── library.ts
│   │   ├── project-removal.test.ts
│   │   ├── project-removal.ts
│   │   ├── projects.ts
│   │   └── uploads.ts
│   ├── db/
│   │   ├── migrations/
│   │   │   ├── 0001_init.sql
│   │   │   ├── 0002_export_details.sql
│   │   │   ├── 0003_process_results.sql
│   │   │   ├── 0004_part_results.sql
│   │   │   ├── 0005_asset_tags.sql
│   │   │   ├── 0006_run_input_uploads.sql
│   │   │   ├── 0007_sprite_plans.sql
│   │   │   ├── 0008_asset_harness.sql
│   │   │   ├── 0009_pixelbolt_recipes.sql
│   │   │   ├── 0010_workspace_recovery.sql
│   │   │   ├── 0011_trial_quota.sql
│   │   │   ├── 0012_runtime_settings.sql
│   │   │   ├── 0013_observability.sql
│   │   │   ├── 0014_project_workspace.sql
│   │   │   ├── 0015_long_asset_plan_prompts.sql
│   │   │   ├── 0016_agent_replies.sql
│   │   │   ├── 0017_parallel_production.sql
│   │   │   ├── 0018_preserve_stopped_batches.sql
│   │   │   ├── 0019_project_file_cleanup.sql
│   │   │   ├── 0020_job_execution_duration.sql
│   │   │   ├── 0021_release_readiness.sql
│   │   │   ├── 0022_release_production.sql
│   │   │   └── 0023_project_release_submissions.sql
│   │   ├── connection.ts
│   │   └── migrate.ts
│   ├── export/
│   │   ├── targets/
│   │   │   └── godot.ts
│   │   ├── exports.ts
│   │   ├── image.ts
│   │   ├── package.ts
│   │   ├── profiles.ts
│   │   ├── target.ts
│   │   └── workspace-delivery.ts
│   ├── generation/
│   │   ├── engines/
│   │   │   ├── animation/
│   │   │   │   ├── agent-animation.test.ts
│   │   │   │   ├── agent-animation.ts
│   │   │   │   ├── agent-rig.ts
│   │   │   │   ├── character-animation.test.ts
│   │   │   │   ├── character-animation.ts
│   │   │   │   └── openbone.ts
│   │   │   ├── legacy/
│   │   │   │   ├── agent-props.ts
│   │   │   │   ├── legacy-engines.fixture.ts
│   │   │   │   ├── pi-planner.ts
│   │   │   │   ├── prop-brief.ts
│   │   │   │   └── prop-renderer.ts
│   │   │   ├── map/
│   │   │   │   ├── agent-map.ts
│   │   │   │   ├── farm-map.test.ts
│   │   │   │   └── farm-map.ts
│   │   │   ├── pixelbolt/
│   │   │   │   ├── agent-autotile.ts
│   │   │   │   ├── agent-states.ts
│   │   │   │   ├── pixel-art-review.ts
│   │   │   │   ├── pixelbolt-art.ts
│   │   │   │   ├── pixelbolt-collections.ts
│   │   │   │   ├── pixelbolt-production.test.ts
│   │   │   │   └── pixelbolt.ts
│   │   │   ├── pixelfx/
│   │   │   │   ├── pixelfx-raster.ts
│   │   │   │   ├── pixelfx.test.ts
│   │   │   │   └── pixelfx.ts
│   │   │   ├── ppae/
│   │   │   │   ├── creature-frames.ts
│   │   │   │   ├── ppae-raster.ts
│   │   │   │   ├── ppae.test.ts
│   │   │   │   └── ppae.ts
│   │   │   ├── agent-advanced.test.ts
│   │   │   ├── agent-only.test.ts
│   │   │   ├── image-engine.ts
│   │   │   └── registry.ts
│   │   ├── execution/
│   │   │   ├── execute-asset-plan.ts
│   │   │   ├── generation-job-handler.ts
│   │   │   ├── parallel-production.test.ts
│   │   │   ├── production-dependencies.ts
│   │   │   ├── production-permits.ts
│   │   │   ├── production-scheduler.ts
│   │   │   ├── publish-artifact.ts
│   │   │   ├── publish-rigged-motion.ts
│   │   │   ├── run-quality.ts
│   │   │   └── workspace-batches.ts
│   │   ├── planning/
│   │   │   ├── asset-harness.test.ts
│   │   │   ├── asset-harness.ts
│   │   │   └── project-inventory.test.ts
│   │   ├── agent-replies.test.ts
│   │   └── agent-replies.ts
│   ├── jobs/
│   │   ├── context.ts
│   │   ├── execution-time.test.ts
│   │   ├── execution-time.ts
│   │   ├── queue.test.ts
│   │   ├── queue.ts
│   │   └── runner.ts
│   ├── media/
│   │   └── inspect.ts
│   ├── project-workspace/
│   │   ├── project-workspace.test.ts
│   │   ├── workspace-revisions.ts
│   │   ├── workspace-style.ts
│   │   └── workspace-summary.ts
│   ├── release/
│   │   ├── release-intake.ts
│   │   ├── release-service.ts
│   │   └── release.test.ts
│   ├── rig-import/
│   │   ├── bake.ts
│   │   ├── import.test.ts
│   │   ├── model.ts
│   │   ├── pose.ts
│   │   ├── raster.ts
│   │   └── service.ts
│   ├── storage/
│   │   └── blob-store.ts
│   ├── acp-registry.ts
│   ├── api.ts
│   ├── config.ts
│   ├── errors.ts
│   ├── foundation.test.ts
│   ├── http.ts
│   ├── main.ts
│   ├── model-providers.ts
│   ├── model-settings.test.ts
│   ├── observability.test.ts
│   ├── observability.ts
│   ├── runtime-settings.ts
│   ├── services.ts
│   ├── studio.ts
│   ├── testing.ts
│   ├── trial-quota.ts
│   └── util.ts
├── types/
│   └── pixelbolt.d.ts
└── worker/
    └── main.ts
```

## 执行结果

| 批次 | 已完成 | 验收结果 |
| --- | --- | --- |
| 1 | 移动 47 个 Web 文件，提取 3 个复用模块。 | TypeScript 与 Next.js 生产构建通过。Playwright 在桌面 Chromium 和移动 WebKit 各通过 27 项，覆盖旧链接、六页工作区、预览与下载。 |
| 2 | 移动 45 个规划、执行、引擎及配套测试文件。 | TypeScript 和 47 项专项回归通过，覆盖并行与依赖、重试恢复、质检以及动画交付。 |
| 3 | 移动 7 个发布与工作区文件，同步调用入口、文档链接和目录约定。 | `bun run check` 通过，`git diff --check` 通过。逐项核对 99 条迁移记录和 325 个目录树条目，均与工作区一致。 |

Playwright 默认跳过桌面端和移动端各一个真实骨骼导入用例，已通过的浏览器用例使用隔离的 API 样例。此次迁移沿用现有路由、API 与数据库结构。
