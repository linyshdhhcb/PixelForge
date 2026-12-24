# 11. 资产版本可视化管理

状态为已实施并通过验收。执行前核对[总表](README.md)第 10 项的验收结果。遵守仓库 AGENTS.md，先在隔离数据目录复现基线。

## 代码入口

web/app/library/asset-inspector.tsx 和 src/server/catalog/assets.ts。

## 交付目标

在现有修订对比旁按需读取第 4 项传递依赖接口。区分当前批准版与历史版，按修订 ID 深链接，允许返回原始对比位置。

## 验收边界

切换修订立即丢弃旧响应。空依赖、请求失败、共享依赖、回退和无障碍导航均需覆盖。测试对比前后的批准指针一致。

从 `web/e2e/library.e2e.ts` 开始补充针对性测试，完成后执行 `bun run check`。界面改动另运行 `bun run --cwd web test:e2e`，记录桌面和移动截图。总表中区分已验证、跳过和待办项。

## 回退

仅移除附加查询与面板，保留历史修订及既有批准流程。

## 数据和交互约定

使用 GET /api/v1/projects/:projectId/revisions/:revisionId/dependencies。每一行以 revisionId 为唯一键，direct 表示是否由根修订直接引用。同一上游即使也出现在间接路径中，仍只显示一次。activeRevisionId 和 activeNumber 读取该资产当前批准指针，未批准时均为空。

本地资产详情的「全部上游修订」展开时查询。关闭或切换修订取消旧请求。原有的「关联资产与依赖」保留其直接引用和特效阶段语义。比较链接仅在存在不同的当前批准版时显示，带上项目、资产、引用版本和当前版本。使用浏览器后退返回原对比。所有查询均只读，Pages 版不请求本地接口。

## 测试重点

- src/server/foundation.test.ts 验证共享上游、空集、项目隔离、版本指针与多次读取一致性。
- web/e2e/library.e2e.ts 验证折叠时不取数、503 重试、键盘和触控展开、比较、返回及切换修订。
