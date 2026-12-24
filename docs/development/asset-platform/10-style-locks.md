# 10. 项目美术规则锁定

依赖第 3 批风格检查和第 9 批项目级路由。旧版 guide.sources 只记录规则来源，不能把用户已导入的旧参考图自动变成强制锁。

## 实施顺序

1. 扩展风格合同。允许选择调色板、相机、比例、描边、光照、透明度、细节密度和参考图。默认没有锁，旧数据不迁移。
2. 提供按项目修改锁定字段的接口，必须提交预期活动修订。变更锁与变更内容分开，统一发布函数阻止绕过。关联的例外随字段保护。
3. 编译时把锁定的非空色板作为严格约束。显式指定超出项目调色板的颜色时，标记风格冲突，不执行昂贵生成。保留旧计划快照。
4. 通过真实 SQLite 与 Fastify 验证跨项目、并发、显式解锁、参考图更新和历史读取，回归现有风格和插件代码。

## 边界

锁定保护的是项目配置与可算法验证的色板。视觉方向和审美匹配仍需独立视觉评估。取消锁定仅影响后续计划。

## 操作和接口

本地进入项目的「风格」页面，在色板下面勾选需要保护的字段，点击「保存锁定规则」。取消勾选并保存即可解锁。历史版本、正在编辑的合约和不支持本地服务的 Pages 模式不能修改锁定项。

PUT /api/v1/projects/:projectId/style/locks 以整组替换的方式提交。expectedActiveStyleRevisionId 取当前项目活动风格版本。locks 取值允许 camera、scale、palette、lighting、outline、transparency、detailDensity、references。空数组解除全部锁定。

```json
{"expectedActiveStyleRevisionId":"sty_example","locks":["palette","lighting"]}
```

相同集合重发不新增版本。过期版本或尝试通过普通合约写入修改锁定字段返回 409，其他项目的修订返回 404，重复字段返回 422。新增色板例外跟随 palette，透明例外跟随 transparency，描边例外跟随 outline，样例修订跟随 references。锁定值写入风格修订，旧任务保持既有版本。

## 验收命令

```sh
bun test style-locks.test style-references.test shader.test
bun run check
bun run --cwd web test:e2e
```
