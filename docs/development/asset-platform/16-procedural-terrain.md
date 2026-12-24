# 16. 程序化地形引擎

状态为已实施，范围见验收记录。执行前核对[总表](README.md)第 15 项的验收结果。遵守仓库 AGENTS.md，先在隔离数据目录复现基线。

## 代码入口

src/server/generation/engines/map、pixelbolt/agent-autotile.ts 和第 5 项质检。

## 交付目标

由 Agent 提供风格化地形参数和几何约束，按种子合成地形变体。生成相邻边界和转角掩码，记录过渡地块的输入依赖。

## 验收边界

验证相邻边、四角、旋转规则和种子重现。使用仙田草地、泥路、耕地拼装 3×3 与 10×10 实机预览。禁止用固定模板替代创作。

从 `src/server/generation/engines/map/farm-map.test.ts` 开始补充针对性测试，完成后执行 `bun run check`。界面改动另运行 `bun run --cwd web test:e2e`，记录桌面和移动截图。总表中区分已验证、跳过和待办项。

## 回退

保留原有自动地块路由及已发布地图。

## 实施和验收

bun scripts/terrain.ts PROJECT parameters.json 生成带角点掩码和来源修订的候选拼图。size 为 8～64，seed 为无符号 32 位整数，roughness 为 0～0.24，rotation 为顺时针四分之一圈次数 0～3，textures 为 2～8 个 {id,x,y} 已批准 PNG 修订与裁剪起点，corners 为矩形纹理索引阵列，宽高比地块数各多一。四角顺序 NW NE SE SW。用仙田 map.png 的 (368,218)、(309,149)、(172,215) 取样 16px，核对 3×3 和 10×10 渲染图。未替换游戏地图。调整采样后 bun run check 246 项通过。

## 第 16 项首页与队列验收

首页输入「地形拼装 3×3 种子 55」或选地形拼装。在已批准的 PNG 上点击取样或输入坐标，可添加至 8 个笔刷、画角点、调旋转与边缘起伏。后台重验裁剪、纹理摘要和风格。真实 Worker 使用仙田地图合成，测试无效索引和越界裁剪。bun run check 249 项、双端浏览器 108 项通过，已核对鼠标与触控取样、键盘与触控绘制截图。
