# 1. 统一资产描述协议

## Agent 执行条件

先核对[总表](README.md)和工作区基线。从pixelbolt.ts、publish-artifact.ts开始，复用已有合同与测试工具。

## 交付

抽离引擎无关的渲染类型，定义版本化光栅交付协议，技术报告保存带摘要的快照。

## 实施顺序与约束

1. 在 `src/contracts/asset-ir.ts` 维护 Graphic 与 RasterOutput。PNG 留在 Blob 存储中，raster/1 只引用 SHA-256，不复制二进制。
2. 通过 `recordGeneratedProp` 向 technicalReport.raster 写入宽高、锚点和帧列表。锚点可以是有限小数，矩形按左上角和宽高解释。
3. 地图 layers 可能比主图宽数倍。优先对分层图集校验矩形，缺少图层时使用主图。读取旧修订时允许没有 raster 字段。

## 验收

```sh
bun test src/contracts/asset-ir.test.ts pixelbolt-production revision-chain farm-map.test agent-advanced
```

真实渲染、越界帧、非法尺寸、旧报告兼容。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

矢量和分层源协议。
