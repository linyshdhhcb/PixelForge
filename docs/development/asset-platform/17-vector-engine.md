# 17. 矢量图标与面板引擎

状态为已实施，范围见验收记录。执行前核对[总表](README.md)第 16 项的验收结果。遵守仓库 AGENTS.md，先在隔离数据目录复现基线。

## 代码入口

src/server/generation/engines/engine-sdk.ts 和 src/server/export/image.ts。

## 交付目标

从受限几何数据生成可编辑矢量源和匹配的 PNG 预览。定义路径、填色、描边、九宫格边距和导出映射。拒绝脚本、外链和任意原始 SVG 注入。

## 验收边界

检查图标小尺寸、面板放大缩小、透明背景、严格色板、重复导出和恶意输入拒绝。对比 SVG 与 PNG 轮廓。

从 `src/server/foundation.test.ts` 开始补充针对性测试，完成后执行 `bun run check`。界面改动另运行 `bun run --cwd web test:e2e`，记录桌面和移动截图。总表中区分已验证、跳过和待办项。

## 回退

禁用新规划并保留源文件读取与下载。

## 本地 Agent 使用示例

在仓库根目录执行 `bun scripts/vector.ts PROJECT geometry.json`。面板可在末尾追加整数宽高，例如 `128 48`。坐标按九宫格边距映射，图标省略 nineSlice。路径使用整数点，支持 fill、stroke、weight 和 closed。下例需项目色板允许示例颜色。

```json
{
  "width": 48, "height": 28,
  "nineSlice": {"left": 6, "top": 6, "right": 6, "bottom": 6},
  "paths": [
    {"points": [[1,5],[5,1],[43,1],[47,5],[47,23],[43,27],[5,27],[1,23]], "fill": "#183448", "stroke": "#5bb1b7"},
    {"points": [[5,4],[43,4]], "closed": false, "stroke": "#f7d777"}
  ]
}
```

批准候选后用主图的文件 ID 请求 `GET /api/v1/projects/PROJECT/media/FILE/download?format=svg`。服务端重建受限路径并核对源文件摘要。普通位图仍使用原有像素导出流程。

## 实施和验收

本地 SDK paths/1 接收受限点列与九宫格参数。PNG 与可编辑 SVG 同源，项目批准后从原下载接口按格式导出。验证 16px 图标透明度、原始路径重绘一致、重复导出及恶意输入拒绝。检查 24、128 和 240 像素宽面板。bun run check 247 项通过。

## 第 17 项首页与队列验收

首页识别「矢量图标 32×32」「九宫格面板」等中英文请求，也可从处理方式手选。手绘模式点选路径或输入坐标，支持撤销、分层、色板、描边和九宫格。Agent 模式读取已配置的模型，明确授权一次会话，可能包含多次模型请求。模型配置冻结，完成路径保存为检查点。审核通过后下载 PNG 或可编辑 SVG。真实队列、模拟模型服务、既有审核与下载接口验证通过。最终 bun run check 251 项通过，桌面 Chromium 与 390×844 WebKit 112 项通过，已核对两端截图。未调用商业模型。
