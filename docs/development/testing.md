# 验证指南 / Verification

从仓库根目录运行。使用独立的数据目录、日志目录和测试端口，避免影响本机任务。Run from the repository root with isolated data, logs and ports.

| 验证 / Check | 操作 / Command |
| --- | --- |
| 后端与类型 / Server and types | `bun run check` |
| [性能开发与回归 / Performance checklist](performance.md) | `bun --no-env-file tests/benchmarks/http.ts`。浏览器跟踪、缓存验证和路由覆盖按清单分开执行。 |
| 浏览器 / Browsers | `bun run --cwd web playwright install chromium webkit` |
| 桌面和移动 / Desktop and mobile | `bun run --cwd web test:e2e` |
| 界面语言 / Interface languages | `bun test ./tests/integration/interface-languages.test.ts` · `bun run --cwd web test:e2e languages.e2e.ts` |
| [本地体素实验 / Static voxels](voxel/README.md) | `bun run --cwd web test:e2e voxel- --workers=2` |
| 热更新 / Hot reload | `bun run --cwd web test:hmr` |
| 初始化和配方 / Starter and recipes | `bun test tests/integration/starter/starter.test.ts` |

修改界面文案时，保留组件中的中英文，并同步更新 [五份语言包](../../web/shared/i18n/)。英文原文是查询键，变量用 `{0}`、`{1}` 等占位，翻译后再用 `formatMessage` 填入数据。检查切换、刷新、草稿和浏览器禁用存储的情形。传给本地生成服务的语言使用 `planLocale`，重试时沿用原请求。

The default browser tests use isolated fixtures. For the two live rig tests start a separate API and Worker with an empty database. Set PIXELFORGE_API_ORIGIN to that API. Copy [Fox.glb](../../tests/fixtures/rig-import/Fox.glb) into a writable temporary directory and set PIXELFORGE_RIG_PROOF to its absolute filename. Run `bun run --cwd web test:e2e rig-import-live.e2e.ts`. The test writes evidence alongside that copy.

- [tests/benchmarks](../../tests/benchmarks/) 保存画质基线、静物、运动、角色和评审工具。真实模型评测消耗额度。不要把历史 QA 输出当成新结果。
- [tests/integration](../../tests/integration/) 存放跨模块验证。部分离线重放工具需要维护者私有的历史输入，普通启动和自动化测试不依赖这些输入。
- [tests/fixtures](../../tests/fixtures/) 只存可复跑的样本，保留[署名](../../tests/fixtures/rig-import/SOURCES.md)。[tools/design](../../tools/design/) 是图标与字体构建源。
- [验收案例](case.md) 可用于人工复查。独立新用户首次试用仍待完成，开发者回归不计为用户试用。

The historical export script recreates the earlier benchmark pack only. For a new starter candidate use approved assets, strip session data, verify every dependency and file, update the pinned digest, and test first and second startup in a disposable workspace.

Use `bun run test` for the offline server suite. Its preload replaces the chat endpoint with a loopback fixture and removes the model key in the test process. It clears optional structured still, directed motion, character identity, and local visual reviewer settings in the test process. Tests that need these features enable them explicitly with offline fixtures. Set `PIXELFORGE_ASEPRITE_PATH` for native tests. Without Aseprite those tests skip.

七种语言的 README 共用[模板](../../tools/readme/template.md.in)。修改中英文文案时，以英文原文为键同步更新[其余五种译文](../../tools/readme/translations.json)，保留计数占位符、命令和路径。运行 `bun run docs:write` 生成文档，再用 `bun run docs:check` 校验。
