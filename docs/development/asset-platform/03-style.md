# 3. 项目美术一致性

## Agent 执行条件

先核对[总表](README.md)和上一批验收记录。从contracts/style.ts、发布路径开始，复用已有合同与测试工具。

## 交付

读取冻结的样式，统计真实 PNG 配色与透明度偏差，区分引导和严格规则。

## 实施顺序与约束

1. 只读取计划已冻结的 styleGuide。项目更新后重跑旧计划，不得引用最新样式。
2. 在 `src/lib/media/pixel-metrics.ts` 计算可见像素、透明像素、半透明像素、不同可见颜色和调色板覆盖率。无可见像素或无调色板时覆盖率为 null。
3. 在 `style-inspection.ts` 区分严格拒绝与引导提示，保留 partial_alpha 例外。技术报告保存统计，日志只保留允许的计数。

## 验收

```sh
bun test style-references.test observability.test pixelbolt-production
```

验证透明背景、半透明、越界色及匹配配色，禁止修改原图。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

视觉模型光影评估。
