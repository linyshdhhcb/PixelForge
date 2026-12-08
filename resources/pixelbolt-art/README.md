# DeepSeek 绘图参考

PixelForge 在提交生成任务时确定是否启用这套参考。项目根目录的 `.env` 中设置 `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` 或 `false`，保存后运行 `node scripts/pixelforge.mjs restart`，再提交新任务。变量缺省时关闭。旧任务重试沿用提交时的设置，开关两组分别缓存成品和可共享的绘图配方。

在「模型与 Agent」中选择内置 Agent 的 Chat 模型。官方 DeepSeek API 和模型 ID 含独立标识 deepseek 的兼容服务都可使用。图像模型和外部 ACP Agent 继续使用各自的生成流程。

## 参考来源

[Pixelbolt](https://github.com/skulitom/Pixelbolt) npm 发行版 0.23.0。上游原件位于 [upstream](upstream)，包含 [MIT 许可证](upstream/LICENSE)、[官方 Skill](upstream/skills/pixelbolt-pixel-art/SKILL.md)、[绘画指南](upstream/docs/agent-craft.md) 和 [11 份示例源文件](upstream/examples)。完整原件用于查阅和核对；部分场景引用其他上游资源，独立运行完整场景可以使用项目锁定的 Pixelbolt 包。

[cards.json](cards.json) 保存官方参考摘录。r4 新任务从可复用作品索引里检索素材，提供原配方或预览的摘要，并可补充已有画法。[素材库检索与更新方法](library/README.md)金币、石龛的静态指令按官方画布等比换算，颜色经当前调色板解析，再运行生产绘图合同和渲染校验。当前规格需要特殊锚点或调色板无法表现例图时，只提交画法说明。其他源格式也只提供适用技巧。

[动作参考](motion-studies.json) 按动作匹配拍翅、眨眼、挥手、步态、挥击、待机，以及水循环和特效；拍翅使用本项目上次实测可读的山雀配方作为本地动作研究。未知动作可以用 `action_<部件名>` 指定主动作。逐帧绘图和可编辑骨骼动画在提交时检查主动作部件；单像素眼睑变化可以构成眨眼。拍翅另检查翅膀最充分展开时超出主体的距离，当前经验值为主体最大尺寸的六分之一。该阈值仅用于拍翅动作，后续可用更多样本评估。

绘图错误使用从零开始的工具字段路径，例如 `ops.1.h` 是第 2 条指令的高度。新版本可在首个草稿因几何错误被退回后，基于已解析的指令用 `replacements` 局部修正。开关关闭时保留原有生成与验收路径，逐笔错误定位共用。在途任务继续使用提交时固定的参考版本与缓存。

## r1 与 r2 的成品对照

用浏览器打开仓库里的[匿名对照页](comparison/2026-12-08-blind-r2/review/index.html)，可以并排看三只按原速拍翅的山雀和两张石龛。看完再打开[编号和盲评记录](comparison/2026-12-08-blind-r2/feedback.md)。查看成品和重放配方都无需模型余额。

| 轮次 | 做法 | 结果 |
| --- | --- | --- |
| [首轮与补跑](comparison/2026-12-08/README.md) | 四项需求各跑一次开关对照，再对三个缺项各补一次 | 首轮关闭组成功 2/4，旧版参考组成功 3/4。关闭组石龛补跑后仍缺成品。 |
| [新版盲评](comparison/2026-12-08-blind-r2/feedback.md) | 沿用 `deepseek-flash` 和相同的 32×32 规格，开新版参考生成山雀和石龛各一次，复用上轮成品作对照 | 两次均交出成品。评审对山雀的排序为新版、旧版、关闭参考。新版与旧版石龛都未获认可。 |

山雀的翼展检查能发现翅膀贴身的问题，评审仍把旧版山雀排在翼展更大的关闭组之前。判断动作是否清楚、造型是否好看，需要结合实际播放效果。石龛这次成功生成一张，稳定性仍需更多独立样本验证。

## 离线复验

对照实验失败时，先打开该组的 `result.json`。`stage` 标明失败发生在准备配方、最终渲染还是保存文件。正式任务通过同一 trace 下的 `model.session` 和 `model.submission_rejected` 事件查看。

| 记录 | 怎样判断 |
| --- | --- |
| `failureKind: no_submission` | 会话正常结束，模型没有调用指定的结果提交工具。`submissionAttempts` 为 0。 |
| `failureKind: invalid_submission` | 提交工具收到了调用，但参数或绘图校验失败。查看 `issues` 中的字段路径和原因，例如 `frames.1.changes.0.ops.1.h` 与 `outside_canvas` 表示第 2 帧的第 1 个改动里，第 2 笔的高度越界。下标从 0 开始。 |
| `failureKind: provider_error` | 供应商或连接返回错误，有 HTTP 状态时保留 `providerStatus`。如果之前有无效草稿，其校验位置也会保留。 |

等待时间或轮数用尽单独记为 `run_limit`。每次校验失败最多保留四项问题，对照结果保存最近一次的问题。模型原文、整份提交参数和供应商响应正文不进入这些诊断字段。旧实验保留当时的记录。

在项目根目录运行下面的测试即可重放保存的静态图、山雀和水波，验证画布适配、错误位置和动作检查。测试从实验目录读取配方与 PNG，无需模型连接。

```sh
bun test src/agent/pixelbolt-references.test.ts src/server/generation/engines/pixelbolt/reference-replay.test.ts
```

## 重新调用模型做对照

[对照输入和生成脚本](comparison/run.ts) 使用与 Worker 相同的 prepare 和 generate 方法。每次运行使用一个固定规格、一个开关值，直接调用已配置的 DeepSeek API，会消耗账户余额。在项目根目录先建立一个新的实验输出目录，然后运行以下命令。两个命令使用同一模型、同一规格，分别保存产物、绘图指令、耗时或失败结果。已存在的实验目录会触发错误，便于保留原始样本。

```powershell
New-Item -ItemType Directory resources/pixelbolt-art/comparison/my-run
bun resources/pixelbolt-art/comparison/run.ts lantern false resources/pixelbolt-art/comparison/my-run
bun resources/pixelbolt-art/comparison/run.ts lantern true  resources/pixelbolt-art/comparison/my-run
```

可选规格为 `lantern`、`shrine`、`bird`、`ripple`。实验读取项目环境变量中的 Chat 连接配置。Web 中保存的模型配置仍由正式任务正常读取。
