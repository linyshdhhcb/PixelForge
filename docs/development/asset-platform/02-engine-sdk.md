# 2. 引擎插件 SDK

## Agent 执行条件

先核对[总表](README.md)和上一批验收记录。从engines/registry.ts开始，复用已有合同与测试工具。

## 交付

抽离接口和有序注册表，统一能力发现、普通路由和版本查找。

## 实施顺序与约束

1. 在 `src/server/generation/engines/engine-sdk.ts` 实现 AssetEngine。capabilities 声明范围，supports 判定具体规格，estimate 提供预算，prepare、generate、inspect 分离模型调用、渲染和检测。
2. 在 `registry.ts` 的组合入口注册可信实例。当前引擎按优先顺序查找，历史版本放到 replay 参数。禁止重复注册相同 ID 与版本。
3. 计划创建时用 select，执行历史任务时用 lookup。保持图像模型、原生 Aseprite 探测和视觉审核的专用路径。不要从用户提供的任意路径加载脚本。

## 验收

```sh
bun test engine-sdk.test sprite-routing aseprite.test pixelbolt-production
```

测试独立引擎、重复冲突、固定版本和显式选择不降级。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

第三方插件进程隔离。
