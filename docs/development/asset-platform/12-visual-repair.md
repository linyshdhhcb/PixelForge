# 12. 视觉评审和受控修复

状态为已实施，范围见验收记录。执行前核对[总表](README.md)第 11 项的验收结果。遵守仓库 AGENTS.md，先在隔离数据目录复现基线。

## 代码入口

src/server/generation/engines/review/service.ts、patch.ts 和 execution/run-quality.ts。

## 交付目标

复用 reviewOnce 的结构化结论，将建议关联到修订 ID 和原图摘要。先提供修复预览和预计调用成本，再按已授权预算提交一次受保护的候选修订。

## 验收边界

验证过期修订、未授权参考图、空建议、取消、超时、重复提交。对比候选与原始文件摘要，拒绝更差结果。真实画质评价必须有真实引擎交付物。

从 `src/server/generation/engines/review/review.test.ts` 开始补充针对性测试，完成后执行 `bun run check`。界面改动另运行 `bun run --cwd web test:e2e`，记录桌面和移动截图。总表中区分已验证、跳过和待办项。

## 回退

停止新评审并保留已经生成的候选和原始修订。

## 实施和验收

bun scripts/repair.ts PROJECT REVISION preview.png --allow-one-review 仅接受当前批准、无后继、无外部参考的 PixelBolt 静态道具。需配置视觉评审。一次模型调用，提交前核对预览并输入候选摘要。事务内复查后写入候选，原批准版不变。真实渲染与模拟评审专项 7 项通过，bun run check 240 项通过。未评估在线模型审美质量。

## 第 12 项首页与队列验收

首页输入「视觉评审这个道具」或手选视觉评审。仅本地启用。两项环境变量均未设置时，手动评审可识别 PATH 中的 Codex。若服务指定 PIXELFORGE_VISUAL_REVIEW_ENGINES 或 PIXELFORGE_VISUAL_REVIEW_CODEX_PATH，则按显式配置执行。普通生成不会因此自动开启评审。用户授权一次后按项目校验、创建任务。已发请求不自动再次调用。Worker 写入验证结果，用户核对后保存候选。真实 PixelBolt 渲染加模拟评审验证幂等、预算、恢复与候选保存，无付费模型调用。bun run check 247 项通过，双端浏览器 104 项通过，已核对截图。

## 本地历史素材兼容回归

首页手动评审另支持 Aseprite/2 独立静态道具。显式配置时可设置 `PIXELFORGE_VISUAL_REVIEW_ENGINES=pixelbolt,aseprite` 并指定本地 Codex 路径。仅在原图、存储摘要、原生重绘一致时提交评审。修复前后比较技术评分和主体覆盖，保留 .aseprite 源文件，批准后可下载。两种评审均需逐次授权发送图像与绘图配方。批准会设为当前修订，原版本仍可查看。

本地七个项目共 110 个道具通过初筛，抽取两个进行原生重绘校验。隔离测试使用模拟评审与真实 Aseprite 渲染。最终 bun run check 252 项通过，桌面 Chromium 与移动 WebKit 112 项通过。本地首页逐个输入四种操作，均显示对应工具，未向实际项目发起生产请求。
