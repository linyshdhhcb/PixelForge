# 工作原理 / Architecture

## 需求到交付 / Production

[Web](../../web/app/)、[SDK](../../src/client/index.ts)、CLI 和 MCP 调用同一套[项目服务](../../src/server/api/)。[规划器](../../src/agent/asset-director.ts)使用用户选择的模型或本地 ACP，把描述转成结构化的 AssetIntent。编译器按风格、约束、素材关系和引擎能力展开变体。执行配置随计划冻结，修改首选引擎影响后续计划。

The [compiler](../../src/domain/production/compile-plan.ts) produces a dependency graph. Workers run independent jobs concurrently and wait for approved dependencies. The [engine registry](../../src/server/generation/engines/registry.ts) selects a compatible renderer. Validation precedes publication. Inspect the revision and its files before adopting a conversational edit.

## 配置 / Configuration

在「模型与 Agent」选择内置模型或已登录的本机 ACP。内置配置可以使用 OPENAI_BASE_URL、OPENAI_MODEL、OPENAI_API_KEY。本地设置只保存在当前工作区。Aseprite 原生绘制由 Worker 探测路径，未安装时可选择 Pixelbolt。具体开关见[能力矩阵](capabilities.md)。

Use the Models and Agent page or the [environment template](../../.env.example). Keep credentials on the local machine. Enable only the optional routes you need, then restart services. Generated native sources, runtime-ready downloads and pixel replay recipes have distinct formats.

## 数据和诊断 / Data and diagnostics

SQLite 记录项目、计划、任务、修订与引用关系。文件通过 SHA-256 寻址，API 与 Worker 必须共用数据目录。默认启动只在新库导入 [starter](../../starter/manifest.json)。升级前按[恢复说明](../guides/operations.md)备份完整工作区。

Follow the trace ID through API and Worker JSONL logs in the dated directory under PIXELFORGE_LOG_DIR. Keep structured error codes, timing, attempt and revision IDs. Never log prompts, credentials or raw attachments. Check queue and provider status before retrying an uncertain submission to avoid duplicate charges.
