# 4. 资产版本及依赖

## Agent 执行条件

先核对[总表](README.md)和上一批验收记录。从catalog/assets.ts、资产路由开始，复用已有合同与测试工具。

## 交付

利用现有修订边查询传递依赖，限定项目并去重。

## 实施顺序与约束

1. 在 `src/server/catalog/assets.ts` 复用 getRevision 校验项目权限，用 SQLite 递归查询 revision_edges，按修订 ID 去重。遍历同时覆盖运行时和编辑依赖，不推断没有登记的依赖。
2. 在 `src/server/api/routes/assets.ts` 注册只读的 GET /api/v1/projects/:projectId/revisions/:revisionId/dependencies。
3. 结果只返回 revisionId、assetId、number、active。active 表示查询时是否为当前批准版，不代表可删除。404 不区分资源不存在和归属其他项目。

## 验收

```sh
bun test foundation.test revision-chain observability.test
```

隔离 SQLite 验证多级和共享依赖，跨项目拒绝，旧版可查。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

版本可视化对比。
