# 6. 工作流编排内核

## Agent 执行条件

先核对[总表](README.md)和上一批验收记录。从execution/run-quality.ts开始，复用已有合同与测试工具。

## 交付

抽取依赖图，修复重跑与数组顺序无关，保留预算、租约和检查点。

## 实施顺序与约束

1. 在 `src/domain/production/workflow.ts` 接收节点、根 ID 和可执行谓词。建立反向邻接关系，求可达子图后按依赖排序。
2. 在 `execution/run-quality.ts` 校验修复目标和授权条件，再调用 rerunOrder。空缺引擎、阻塞及排除节点不得传播。外部依赖沿用冻结输入。
3. 未知根、重复 ID、可达环返回失败。保留既有 maxVariants 和执行队列状态，严禁自动确认付费重试。

## 验收

```sh
bun test workflow.test parallel-production reference-replay character-animation pixelfx.test farm-map.test
```

逆序链、菱形、禁用节点、环、独立分支和并行生产。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

条件节点与人工确认。
