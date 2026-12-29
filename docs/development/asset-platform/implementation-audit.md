# 资产平台实现核查 · 2026-12-24

检查范围为本地 PixelForge。基线 4fab238。验收以服务端生成的修订为准。第七阶段外部生成的预览不计入项目生成验收。

|项|实际实现与核对入口|路径或缺口|
|---|---|---|
|01 资产 IR|contracts/asset-ir、asset-ir.test|发布时记录 raster，旧数据可能缺字段|
|02 引擎 SDK|engines/registry、engine-sdk.test|内核按规格路由，无须单独页面|
|03 美术风格|style-references.test、style-inspection|项目风格和颜色检查，不能保证人物语义一致|
|04 版本依赖|revision-chain.test、catalog|修订关系可查，旧图不补造依赖|
|05 质量|raster-audit.test、delivery-integrity|生成前校验，离线审计与生产验收分开|
|06 工作流|domain/production/workflow、workflow-history.test|执行依赖和历史记录|
|07 动画|motion-set.test、identity/engine|多方向身份受环境配置限制，需实测|
|08 预览|scripts/preview-motion、test:motion|离线测试场，无生成任务|
|09 插件|engines/plugins/shader.test|本地受限插件，非任意外部程序|
|10 风格锁|style-locks.e2e|工作台设置后约束生成|
|11 修订比较|library.e2e、revision-set|查看已有产物，不创建任务|
|12 视觉修复|home/asset-tools、execution/tool-plan.test|首页→处理计划→队列→候选，适用素材受限|
|13 流程编辑|project-workspace/workflow-editor|工作台派生计划并执行|
|14 角色测试场|review/motion-lab、GET motion-sets|只读已批准动画，缺方向不补造|
|15 像素化|home/asset-tools、tool-plan.test|首页→队列，确定性转换|
|16 地形|home/terrain-tool、engines/map/terrain|首页→队列，共享边校验|
|17 矢量|home/vector-tool、tool-plan.test|首页→队列，支持模型和手绘|

以上为代码路径核查。既有测试记录见 README。未将每一项都认定为已完成真实模型验收。当前优先缺口是本地默认配置无法触发 06、07，且界面无法区分普通动画和联合生成。

## 本轮验证

先按 01–17 核对代码，再运行 11 个相关文件的 27 项检查。发现首页默认可能优先选 Aseprite，身份开关与视觉复核未启用，普通计划的 1 MiB 上限也不足以一次提交四个 384 KiB 的预估输出。新增本地首页「四向待机」，显式选择时生成一份固定规格，模型负责所有几何与动作，锁定 PixelBolt、6 次模型预算及 4 MiB。仅在本地配置了可用的 Codex 复核程序时开放，使用现有视觉复核路径或本地 Aseprite 复核路径，公共代理拒绝。普通生成路径保持原配置。工作台测试场按内部身份分组，显示角色名称。

真实验收使用本地 Codex ACP、PixelBolt identity.3、视觉复核、JobRunner 和媒体下载。首个机甲东向炮口反转，复核拒绝并阻断三个下游。补充枪管与炮口关系后重新生成，四向均发布。仙田通过实际首页提交，魔剑士及机甲通过隔离数据库的同一 launch 接口执行。使用浏览器在现有游戏场景注入下载的 PNG，按修订元数据逐帧渲染并检查方向，未写入 Demo。仙田 44 帧、机甲 16 帧、魔剑士 16 帧。仅覆盖四向待机。仙田青衣偏绿、机甲目镜偏蓝，颜色与原设定仍有差异。

复测使用 bun tests/acceptance/verify-character-pipeline.ts farm（或 mech、knight，消耗真实模型额度，依赖本地 Codex ACP、Codex CLI 和基准环境），随后 python tests/acceptance/verify-character-scenes.py 对应的输出子目录名。现场记录位于 artifacts/pipeline 下的 farm-home、mech-1798102490483、knight-1798102391634。普通 CI 不发起模型请求。

bun run check 265 项通过。最后调整角色显示名称后，前后端类型检查与身份、朝向、队列等 9 项专项测试通过，浏览器复核角色测试场四个按钮。验收不包含所有 17 项的重新付费实测。
