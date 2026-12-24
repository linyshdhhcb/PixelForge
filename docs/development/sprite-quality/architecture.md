# 生成引擎架构审查 · 2026-12-24

基线 918e5bd，Bun 全套 252 项通过。范围为当前仓库实现、已登记引擎与三个游戏消费端。审查是代码走查和自动化验证，未为每个模型供应商重复发起收费调用。

## 从需求到游戏

| 层 | 已核对的入口 | 保留能力 | 风险及决定 |
| --- | --- | --- | --- |
| 计划 | src/contracts/asset-plan.ts、asset-ir.ts、domain/production/compile-plan.ts | 规格、依赖和画布表达独立于渲染器 | 规格合法不代表画面有效。统一扫描解码后的帧，保留配方协议 |
| 选路 | generation/engines/registry.ts、engine-sdk.ts | standard、local、images 分组，锁定实现与版本，角色身份走专用路径 | engineCandidates 只包装一次选择。禁止把空帧失败自动改派另一付费模型 |
| 创作与渲染 | pixelbolt、aseprite、identity、animation、motion、openbone 相关适配器 | Agent 作者配方与确定性渲染分工，身份依赖、帧时序和源文件各有合同 | 单引擎检查不等于跨引擎保障。角色必须有内容；粒子消散或过渡允许空帧 |
| 派生与插件 | execution/tool-plan.ts、converter、map/terrain、vector、plugins | 独立工具预算、输入修订、候选结果、插件宿主 | 派生静态图和程序材质没有统一角色语义，不参与步态评分。后续为地图单设接缝验收 |
| 质量 | delivery-integrity.ts、style-inspection.ts、engines/review、execution/run-quality.ts | 检查结构、尺寸、时序、色板、透明度、可修复原因 | 整图前景统计无法定位某个透明动作帧。分层输出硬错误与提示，禁止凭颜色差自动改画 |
| 执行与缓存 | execution/execute-asset-plan.ts、production-cache.ts | 依赖复核、租约隔离、预算、缓存和发布事务 | 命中旧缓存会跳过新渲染检查。为检查策略分版本，避免复用失效结果；像素扫描置于事务外 |
| 资产与交付 | execution/publish-artifact.ts、catalog/assets.ts、api/routes/exports.ts | 不可变修订、源文件、哈希与导出 | 检测结果进入修订质检记录，不向 ZIP 重复写入逐像素数据。历史文件保持不动 |
| 游戏消费 | motion-set.ts、三个 demos 的更新循环与渲染 | 四向、八向、横向镜像加上下方向分别有独立语义 | 帧偏移、斜向抖动、位移技能被输入打断应在播放层修复。脚底变化和色板相似度只能作为复查线索 |
| 运行环境 | web/features/home、web/app/library、Pages 构建 | 本地服务带队列，静态版使用浏览器路径 | 服务端扫描不自动覆盖静态版和独立导入。离线命令用于复测已有游戏图集 |

## 风险顺序与边界

1. 优先拒绝空角色帧和非法裁切。按实际矩形扫描，不按整图列数猜测。限制总读取像素，透明区域的隐藏 RGB 不参与比较。
2. 手工复核整段静止、相邻帧跳动、跨方向配色差异。固定朝向、蓄力、攻击特效、跳跃和有意镜像都可能产生误报。需能定位具体动作和帧。
3. 通过同一游戏素材的离线报告和受控浏览器输入定位播放层问题。记录时序、方向和异常。免密离线回归与模型生成质量分开报告。
4. 后续独立立项的范围包括跨引擎自动重绘、插件资源配额、地图接缝、编辑器和各引擎工程导出。现有证据不足以统一所有类别的美术阈值。
