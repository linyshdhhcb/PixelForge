# 批次 02｜复用 Pebbly 接入 Aseprite

已接入 Pebbly 0.8.5 的无界面运行器。Worker 在独立会话中生成和重新打开原生文件。新版 `aseprite/2` 采用分层几何、材质色阶和带轴心的关键姿势。旧计划按锁定版本执行 `aseprite/1` 字符网格配方。原生静态和动画已在 Windows 验证，见 [实际运行记录](04-acceptance-and-rollout.md#2026-12-10-实测)。

## 上游复用决策

本机源码都位于 PixelForge 仓库的同级目录。仓库文档使用固定上游提交链接，使其他开发者无需依赖机器上的绝对路径复核。

| 本机目录 | 固定版本与许可证 | 复用内容及适配边界 |
| --- | --- | --- |
| `../aseprite-ai-artist` | `0.8.5`，`cd1bd2f`，MIT | **执行基座。** 复用 TypeScript 工具的批量网格绘制、局部绘制、帧和图层操作、预览与导出，复用 Lua 命令处理器和无界面 JSON Lines 运行器。本批使用独立无界面会话，PixelForge 负责任务隔离、检查点和发布。 [批量绘制](https://github.com/with-pebbly/aseprite-ai-artist/blob/cd1bd2f/src/tools/draw.ts) · [无界面运行器](https://github.com/with-pebbly/aseprite-ai-artist/blob/cd1bd2f/headless/runner.lua) · [许可证](https://github.com/with-pebbly/aseprite-ai-artist/blob/cd1bd2f/LICENSE) |
| `../aseprite-automation` | `615768c`，MIT | **可靠性参考。** 使用其「临时保存 → 重新打开 → 检查 → 发布」思路，借鉴逐层比对和重开后确认帧的测试。SPA 的 `paint apply` 每步最多 256 像素，批计划最多 64 步，作为单独工具对照时由适配程序分块。首版生产只接入一套 Aseprite 执行基座。 [批计划实现](https://github.com/aigengame/aseprite-automation/blob/615768c/src/spa/application/plan.py) · [失败测试](https://github.com/aigengame/aseprite-automation/blob/615768c/tests/plan/test_e2e_plan.py) · [许可证](https://github.com/aigengame/aseprite-automation/blob/615768c/LICENSE) |
| `../aseprite-mcp` | `3c8b692`，MIT | **绘图和质检参考。** 核对 `draw_rows/read_rows` 的颜色表、透明擦除、局部读取，以及洋葱皮和帧差分。Pebbly 等价功能优先，发现实际缺口时按需复用对应算法。diivi 按工具调用启动进程并保存，适合作为有明确输入的对照。 [绘图](https://github.com/diivi/aseprite-mcp/blob/3c8b692/aseprite_mcp/tools/drawing.py#L1202) · [分析](https://github.com/diivi/aseprite-mcp/blob/3c8b692/aseprite_mcp/tools/analysis.py) · [许可证](https://github.com/diivi/aseprite-mcp/blob/3c8b692/LICENSE) |

接入时先验证锁定的 Pebbly 发布包是否包含所需的无界面运行器及脚本，并确认项目可通过稳定入口启动。若发布包缺少所需接口，则采用固定提交的必要模块与测试，按条目记录复用文件和许可证。所有进仓库的上游代码保留必要许可声明。Aseprite 程序由部署者在 Worker 主机提供，分别记录 Aseprite 本体和桥接层的版本与授权来源。公开样例用于研究和验收参考，原创任务从空画布开始。 [Aseprite 本体许可](https://github.com/aseprite/aseprite#license)

## 当前支持的规格

普通精灵按交付形态和尺寸选择引擎。物体名写入 `name` 和 `description`，可选的 `archetype` 用于标识题材。只有确实适用某种交付约定时才填写 `production`。例如新的「潮汐星针」可以用 UI 图标加循环动画表达，无需添加同名枚举。

| 范围 | 能力合同 |
| --- | --- |
| 通用静态图与动画 | 道具、界面、独立环境、角色和未细分的独立素材共用[精灵能力表](../../../src/domain/production/sprite-contract.ts)。Aseprite 支持 32 × 32、64 × 64，并交付可编辑源文件。Pixelbolt 支持 16 × 16、32 × 32、64 × 64。 |
| 角色和动画 | 角色动作保留方向、动作、帧时长、锚点和循环方式。立绘支持静态和动画。方向、动作与外观并存时列出所需组合。连续过程用一条时间线表达。 |
| 专用交付 | 共用底稿的多状态静态图、分层背景、位图字形、自动瓦片、地图对象、布局、骨骼及分阶段特效保留专用管线。选择 Aseprite 不会把它们压成普通图片。这些专用输出不附带 Aseprite 源文件。 |
| 边界 | Image 模式只接收独立单图。未规划占位、无有效渲染器的换装层、已退役的 SpriteKiln 规格及超出选定引擎的画布尺寸均不能作为合格产物交付。 |

能力回归及实际样本记录见[通用素材路由检查](../../qa/sprite-routing.md)。

## 受阻项目恢复

本机探测可用仅表示 Aseprite 能运行。确认能否生成时还要匹配素材分类、产物形态、具体类型及画布尺寸。若规划成功但 `batch.preview` 记录 `ready=0`，检查 `reason`、`preference`、`size` 与计划内的 `blockedBy`。规划任务成功只表示已登记计划，完整交付还需要生产批次和通过质检的修订。

用户用相同需求重试时，若上次所有必需项均被引擎能力或依赖阻塞，且风格与语言一致，优先用原始意图重新编译。新路由通过全部必需项检查后，保留历史计划，自动进入新批次。更改描述、局部修改和清单分组仍走相应规划流程。不会在打开历史链接时重新生成，也不会把手动指定的 Aseprite 静默改成 Pixelbolt。

## 实施步骤

1. **先做 Windows 探测。** Worker 读取受信任的 Aseprite 路径，检查 Pebbly 所需 Node 运行时、程序版本与无界面启用能力。用固定小样本创建透明画布、画两个图层与多个帧、保存、重新打开并导出。Worker 报告可用、缺失、版本不兼容或探测失败。能力判断以真正运行 Worker 的主机为准。PNG 提取、GIF 时长与 Web 下载由 PixelForge 验证。
2. **注册适配器。** 在 [引擎注册表](../../../src/server/generation/engines/registry.ts) 注册独立的 `aseprite` ID 和适配器版本，冻结解锁的 Aseprite 及 Pebbly 版本。复用 `prepare / generate / inspect`。引擎估算计入源文件、预览、动画图集和元数据。
3. **让 Agent 提交可重放绘图计划。** 新合同包括画布、命名图层顺序、索引配色、分层像素块、帧时长、动画标签和局部补丁。PixelForge 将通过校验的计划映射到 Pebbly 的网格、帧和图层操作。工具参数以受限文件 ID、坐标和颜色值表达。Aseprite 可执行路径、Lua 文件和落盘位置由 Worker 管理。保留 PixelForge 的 Style Contract、预算和变体规划入口。
4. **接入真实看图修订。** 首稿在独立会话渲染。静态回传放大的像素预览，动态回传关键帧条带以及帧时长。复用 [现有提交与评审接口](../../../src/agent/pi-session.ts) 的图像回传、文本反馈和修订选择，把需要等待 Aseprite 的评审接到可等待的回调。核查内置 Pi 与本地 ACP 的反馈传递。模型支持图像输入时发实际预览，文本模型收到布局和像素诊断。首轮允许一次有预算的局部修订并记录采用哪稿。无需修订时可保留原稿。
5. **隔离并持久化。** 每个活跃变体尝试有独立目录、无界面会话和 Aseprite 用户目录。会话内批量绘制，继续服从现有全局并发许可。保存并验证通过的可重放配方先进入检查点。Worker 从同一配方恢复本地生成，租约失效、取消和超时时清理子进程及未发布暂存文件。任何未确定是否计费的模型调用继续使用现有暂停与确认流程。
6. **技术质检。** 对检查过的原生工程重新打开并导出，核对画布、透明、边界、非空绘制、图层、实际帧数、帧时长和标签。动态核对帧顺序与循环/单次语义。源文件与 PNG、帧图集、标准化元数据以暂存产物返回，第 03 批将其发布为一致的修订。

## 失败路径与验收

| 失败或边界 | 处理与证据 |
| --- | --- |
| 无可用 Aseprite、Pebbly 不可启动、版本不匹配 | 将可识别原因反映到能力或任务。实测错误能区分依赖缺失与模型故障。 |
| 绘图超出范围、图层或帧目标错误 | 在调用前校验与拒绝，保留明确诊断。覆盖字符网格透明保留、擦除和按帧局部覆盖。 |
| 持久会话崩溃或超时 | 已有检查点时从固定配方重放本地生成。没有有效检查点时按原有请求状态处理。旧尝试的文件禁止进入发布事务。 |
| 至少两个 Aseprite 变体同时生成 | 核对两套目录、PID 或等效进程标识、会话状态与产物哈希。取消一项后另一项可继续。 |
| 真实模型得出差稿 | 保存反馈、失败项和可复现上下文，沿用复审及重试预算。可靠性测试使用夹具，正式素材走真实模型指令。 |

- [ ] 用真实模型完成一项静态和一项逐帧动画。两个工程均能用 Aseprite 打开，图层像素可单独编辑，动画有多个有效帧和可读时间轴。
- [ ] 用受控失败验证超时、进程退出、取消、恢复和配方复用，检查未发生重复模型请求、跨任务串稿或旧尝试发布。
- [ ] 记录引擎、模型、适配器、实际工具版本、耗时和测试结果，运行 `bun run check`。日志按 [运行日志执行计划](../traffic-mvp/v0.3/12-logging-and-observability.md) 的字段允许列表记录。
