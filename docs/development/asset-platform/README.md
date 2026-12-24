# 资产生产平台重构总表

执行前读 AGENTS.md。按顺序实施，每批通过后在下方记录命令与结果。保留历史合同、用户数据和三个 Demo 的现有修改。各文档后续扩展单独跟踪。最终运行 `bun run check`。

1. [统一资产描述协议](01-asset-ir.md)
2. [引擎插件 SDK](02-engine-sdk.md)
3. [项目美术一致性](03-style.md)
4. [资产版本及依赖](04-revisions.md)
5. [自动化质量评测](05-quality.md)
6. [工作流编排内核](06-workflow.md)
7. [角色与动画生产](07-motion.md)
8. [游戏实机预览](08-preview.md)
9. [本地插件安装与隔离执行](09-plugins.md)
10. [项目美术规则锁定](10-style-locks.md)
11. [资产版本可视化管理](11-revision-inspector.md)
12. [视觉评审和受控修复](12-visual-repair.md)
13. [可视化工作流](13-workflow-editor.md)
14. [工作台接入角色测试场](14-workspace-preview.md)
15. [像素化引擎](15-pixel-converter.md)
16. [程序化地形引擎](16-procedural-terrain.md)
17. [矢量图标与面板引擎](17-vector-engine.md)

第 12、15、16、17 项可从本地首页自动识别或手动选择，经后台队列处理，保留命令行入口。首页支持核对、批准候选和下载。第 13、14 项使用本地项目工作台。浏览器测试数据与开发数据库隔离。

## 本地复现

从仓库根运行。先执行 `bun run check`，再用 `bun run test:motion` 生成独立 HTML 并验证角色移动。预览文件位于 `artifacts/qa/motion-preview.html`，双击可以离线打开。自定义图集清单见[第 8 项](08-preview.md)。

本轮覆盖生成产物的光栅协议、可信引擎注册、样式统计、依赖查询、质量评测、修复计划与动作测试场。离线测试场读取本地文件，第 14 项另提供工作台入口，读取当前项目批准的方向动画。测试不依赖外部付费模型，不表示已验收新生成素材的视觉质量。

## 第 1 项验收

bun test src/contracts/asset-ir.test.ts pixelbolt-production revision-chain farm-map.test agent-advanced 通过 15 项。主图与独立图层 PNG 分开校验，历史报告不迁移。

## 第 2 项验收

bun test engine-sdk.test sprite-routing aseprite.test pixelbolt-production 通过 31 项。bun run typecheck 通过，修复原有 export-starter.ts 模块声明。SDK 仅注册可信代码，历史实现仅回放。

## 第 3 项验收

bun test style-references.test observability.test pixelbolt-production 通过 18 项。补充真实 PNG 的调色板覆盖率、透明像素和可见颜色数，并修正引导模式下半透明错误归因。

## 第 4 项验收

bun test foundation.test revision-chain observability.test 通过 13 项。GET /api/v1/projects/:projectId/revisions/:revisionId/dependencies 返回去重的传递依赖及 active 状态，跨项目返回 404。

## 第 5 项验收

bun test raster-audit.test 通过。bun scripts/audit-sprites.ts demos/yimu-xiantian/assets/down.png demos/gangtie-yujin/assets/B001.png demos/demo-03/assets/atlas.png 实测三个 PNG，尺寸分别为 128×32、64×64、4096×2816。--colors 1 触发 palette_limit 和退出码 1。--binary 检查半透明，--seamless 检查相对边像素完全一致，仅按需求启用。

## 第 6 项验收

bun test workflow.test parallel-production reference-replay character-animation pixelfx.test farm-map.test 通过 31 项。重跑只包含可达且可执行的节点，环或重复节点拒绝提交。

## 第 7 项验收

bun test motion-set.test character-animation agent-advanced 通过 7 项，bun run typecheck 通过。5 张真实图集组成四方向各走停两段，侧面和背面待机复用原游戏第 2 帧。

## 第 8 项验收

bun test motion-pack.test 通过 1 项。bun run test:motion 通过桌面 Chromium 与 390×844 WebKit 两项离线测试，已检查截图和移动、锚点、暂停、逐帧、复位。bun run test:xiantian --workers=1 通过 4 项。python demos/test_combat_motion.py 使用工作区已有的本地测试脚本，钢铁余烬与深渊魔剑方向检查通过。未修改三款游戏的源码。

## 2026-12-23 综合验收

- bun run check 通过。README、后端及预览器类型检查通过，54 个文件共 236 项测试通过。
- bun run --cwd web test:e2e 默认通过 92 项。默认跳过的两项 rig-import-live.e2e.ts 另用 makeTestStudio、独立 Fastify 端口、真实 JobRunner 和仓库 Fox.glb 样例补跑，桌面与移动端各通过一项。
- 本地服务已重启，首页返回 HTTP 200。新接口对不存在的修订返回 not_found。未发布至 GitHub Pages。

## 第 9 项验收

bun run check 通过 239 项。用独立临时数据库验证安装、列举、启用、查询、停用。真实 PixelBolt 渲染器在恢复已保存的绘图配方时执行锁定的反色模块，验证 PNG 像素及技术报告。未在用户项目中启用插件。

## 第 10 项验收

bun run check 单独运行通过 240 项，含项目锁定、冲突、调色板越界和历史读取。主站 94 项默认通过，另外两个真实骨骼导入用例在临时 API 与 Worker 中通过。风格锁定桌面与 390×844 WebKit 复测通过，含触控、键盘、保存、刷新、解锁和禁用。已核对截图。未修改已有项目风格。

## 第 11 项验收

bun run check 通过 240 项。首次全量浏览器回归发现风格锁定与参考图组件的键冲突，修复后检查每次保存仅保留一个面板。使用隔离 API、JobRunner 和 Fox.glb 运行 bun run --cwd web test:e2e --workers=4，98 项全部通过。桌面 Chromium 与移动 WebKit 均验证上游查询、失败重试、对比和回退。已核对测试数据截图及图标在深浅背景的显示。

## 第 12 项验收

bun scripts/repair.ts PROJECT REVISION preview.png --allow-one-review 仅接受当前批准、无后继、无外部参考的 PixelBolt 静态道具。需配置视觉评审。一次模型调用，提交前核对预览并输入候选摘要。事务内复查后写入候选，原批准版不变。真实渲染与模拟评审专项 7 项通过，bun run check 240 项通过。未评估在线模型审美质量。

## 第 13 项验收

本地项目 → 风格与依赖 → 单计划 → 编辑工作流。必需依赖保留，可添加和撤销额外输入。确认前在内存编译，确认时按项目重新校验并派生计划，执行范围包含所需上游。相同提交复用任务。bun run check 242 项通过，浏览器全量 100 项通过。修正标签换行后双端专项 2 项通过，已核对 workflow 截图。

## 第 14 项验收

项目 → 预览与验收 → 角色测试场。按身份、服装和动作分组，只读取本项目当前批准的 raster/1 角色 PNG。焦点在画布时支持方向键与 WASD，触摸按钮切换方向，缺方向不镜像。脚底偏移只影响当前预览。bun run check 243 项通过，浏览器 102 项通过。用仙田真实行走图及模拟接口核对两端截图。

## 第 15 项验收

bun scripts/convert.ts PROJECT REVISION WIDTH HEIGHT [--dither] 使用本地 SDK 显式路由 grid/1，指定 2～512 的整数宽高，只缩小当前批准 PNG。配方锁定文件摘要、透明策略、色板、抖动。独立候选保存为普通素材，整张图转换不拆动画。默认八色会损失服饰色阶。已检查仙田 I001 和 down 缩小图。专项 3 项及 bun run check 245 项通过。

## 第 16 项验收

bun scripts/terrain.ts PROJECT parameters.json 生成带角点掩码和来源修订的候选拼图。size 为 8～64，seed 为无符号 32 位整数，roughness 为 0～0.24，rotation 为顺时针四分之一圈次数 0～3，textures 为 2～8 个 {id,x,y} 已批准 PNG 修订与裁剪起点，corners 为矩形纹理索引阵列，宽高比地块数各多一。四角顺序 NW NE SE SW。用仙田 map.png 的 (368,218)、(309,149)、(172,215) 取样 16px，核对 3×3 和 10×10 渲染图。未替换游戏地图。调整采样后 bun run check 246 项通过。

## 第 17 项验收

本地 SDK paths/1 接收受限点列与九宫格参数。PNG 与可编辑 SVG 同源，项目批准后从原下载接口按格式导出。验证 16px 图标透明度、原始路径重绘一致、重复导出及恶意输入拒绝。检查 24、128 和 240 像素宽面板。bun run check 247 项通过。

## 第 12 项首页与队列验收

首页输入「视觉评审这个道具」或手选视觉评审。仅本地启用。两项环境变量均未设置时，手动评审可识别 PATH 中的 Codex。若服务指定 PIXELFORGE_VISUAL_REVIEW_ENGINES 或 PIXELFORGE_VISUAL_REVIEW_CODEX_PATH，则按显式配置执行。普通生成不会因此自动开启评审。用户授权一次后按项目校验、创建任务。已发请求不自动再次调用。Worker 写入验证结果，用户核对后保存候选。真实 PixelBolt 渲染加模拟评审验证幂等、预算、恢复与候选保存，无付费模型调用。bun run check 247 项通过，双端浏览器 104 项通过，已核对截图。

## 第 15 项首页与队列验收

首页识别「像素化到 16×16」或手选像素化。可选择项目与源图，调整宽高比、抖动，显示色板和透明策略。任务在后台运行，发布候选与任务完成在同一个事务内。真实 Worker 验证尺寸、取消、幂等和项目输入保护。bun run check 248 项、双端浏览器 106 项通过，已检查两端截图。

## 第 16 项首页与队列验收

首页输入「地形拼装 3×3 种子 55」或选地形拼装。在已批准的 PNG 上点击取样或输入坐标，可添加至 8 个笔刷、画角点、调旋转与边缘起伏。后台重验裁剪、纹理摘要和风格。真实 Worker 使用仙田地图合成，测试无效索引和越界裁剪。bun run check 249 项、双端浏览器 108 项通过，已核对鼠标与触控取样、键盘与触控绘制截图。

## 第 17 项首页与队列验收

首页识别「矢量图标 32×32」「九宫格面板」等中英文请求，也可从处理方式手选。手绘模式点选路径或输入坐标，支持撤销、分层、色板、描边和九宫格。Agent 模式读取已配置的模型，明确授权一次会话，可能包含多次模型请求。模型配置冻结，完成路径保存为检查点。审核通过后下载 PNG 或可编辑 SVG。真实队列、模拟模型服务、既有审核与下载接口验证通过。最终 bun run check 251 项通过，桌面 Chromium 与 390×844 WebKit 112 项通过，已核对两端截图。未调用商业模型。

## 本地历史素材兼容回归

首页手动评审另支持 Aseprite/2 独立静态道具。显式配置时可设置 `PIXELFORGE_VISUAL_REVIEW_ENGINES=pixelbolt,aseprite` 并指定本地 Codex 路径。仅在原图、存储摘要、原生重绘一致时提交评审。修复前后比较技术评分和主体覆盖，保留 .aseprite 源文件，批准后可下载。两种评审均需逐次授权发送图像与绘图配方。批准会设为当前修订，原版本仍可查看。

本地七个项目共 110 个道具通过初筛，抽取两个进行原生重绘校验。隔离测试使用模拟评审与真实 Aseprite 渲染。最终 bun run check 252 项通过，桌面 Chromium 与移动 WebKit 112 项通过。本地首页逐个输入四种操作，均显示对应工具，未向实际项目发起生产请求。
