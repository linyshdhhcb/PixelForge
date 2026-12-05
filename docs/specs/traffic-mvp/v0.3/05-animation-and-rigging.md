# 05｜SpriteKiln、OpenBone 与角色动画

> PixelForge 引流版 v0.3 · 依赖 [批次 02](02-agent-and-variant-compiler.md) 与 [批次 04](04-ppae-characters-environment.md)

## 用户完成什么

用户能让 Agent 规划同一角色的方向、待机、行走和扩展动作，在浏览器按方向和动作播放，下载精灵图和动画数据文件。复杂角色能通过合适的骨骼或程序化模型表达动作，材质和视觉身份延续同一个资产。

## Coding 合同

1. 将 SpriteKiln 作为程序化模型到 2D 及复杂多角度、光照一致性路径的候选。将 OpenBone 作为 2D 骨骼、IK、蒙皮和烘焙路径的候选。两个适配器分别通过 P0 运行与许可闸门，并在真实样例中记录具体分工。
2. 使用现有 `character/clip`、骨骼与动作合同，记录 `action`、`direction`、画布、脚底锚点、帧序、帧时长、挂点、事件、回环方式和派生关系。至少四方向的待机与行走共八槽，避免用同一朝向图伪造不同方向。首个复杂角色增加八方向或明确的额外动作样例。
3. SpriteKiln 运行在受约束的 Python Worker，OpenBone 仅启用验证过的执行与导出能力；命令参数、输入目录、文件访问、时限、资源上限由适配器控制。逐调用固定注入的软件版本及项目资源引用。
4. 动作绑定统一角色基础和 Style Contract。帧序与时长由素材合同驱动，Web 播放、下载图集与动画 JSON 使用同一组修订。角色页显示覆盖表、播放开关、方向／动作选择和可读时间。
5. 静态或动画派生都能回溯父资产。单方向失效只重跑受影响的帧、clip 与图集引用。多方向光照、像素密度、接地、挂点、回环和显著翻转偏差进入质量规则。

## 样例与验收

| 编号 | 可复验条件 |
| --- | --- |
| PF-05-A | 小猫或 NPC 的四方向待机和行走由真实生成流程产出 8/8，网页逐个播放。对照轮廓、动作、足底锚点和帧时长。 |
| PF-05-B | 一个多角度复杂角色通过 SpriteKiln 路径得到可验证的方向、帧与光照信息，下载图集可独立打开。 |
| PF-05-C | 一个 2D 骨骼角色通过 OpenBone 路径烘焙出可播放的动作，验证挂点／事件与精灵图引用。 |
| PF-05-D | 修改一项动作或方向，已合格的其他槽位摘要保持一致。图集、动画 JSON 与 Web 预览引用批准后的修订。 |

归档两条引擎各自的固定环境、原始输出与规范化结果。记录输出质量与性能，按真实验证公开对应的级别、方向数和动作类型。

## 本地启用

OpenBone 随 `bun install --frozen-lockfile` 安装。SpriteKiln 使用独立 Python 3.12 环境。在 Windows 运行以下命令，再启动或重启 API 和 Worker。

```powershell
py -3.12 -m venv data/engines/spritekiln
./data/engines/spritekiln/Scripts/python.exe -m pip install -r requirements/spritekiln.txt
```

Linux 和 macOS 可用 `python3.12 -m venv data/engines/spritekiln` 和 `./data/engines/spritekiln/bin/python -m pip install -r requirements/spritekiln.txt` 创建同结构环境。可在 API 与 Worker 共同配置的环境中设置 `PIXELFORGE_SPRITEKILN_PYTHON` 指向其他绝对解释器路径。API 的 capabilities 在 Python 环境和 SpriteKiln 版本探测通过后列出该引擎。

| 引擎 | 首批运行范围 | 上游与授权 |
| --- | --- | --- |
| PPAE | 农夫 NPC 的四向静态待机和四帧行走，已有角色能力沿用批次 04 | [批次 04](04-ppae-characters-environment.md) |
| SpriteKiln 0.4.0 | 64 px 背包探索者。八个角度用各自的相机偏航渲染。适配器报告相机空间光照、每帧法线摘要和挂点。 | [SpriteKiln](https://github.com/LucasJRamos/spritekiln) 的代码为 MIT。此路线使用上游 CC0 模板及其配套部件，背包和配色为本项目定义。 |
| OpenBone 0.4.17 | 64 px 发条侦察兵。正向烘焙，西向明确镜像。支持待机和挥手，产物保留手部挂点与事件。 | [OpenBone](https://github.com/UXCentury/open-bone) 的核心与运行时为 MIT。此路线使用本项目定义的骨骼、像素部件和动作。 |

下载同名 PNG 和 JSON，并按 JSON 的帧矩形、帧时长、播放模式及锚点组装动画。通用标记位于 `markers`，可供游戏代码绑定事件。要验证指定方向的时序修改，可在原计划的该方向动作变体上设置 `frameDurationMs`，保留其他变体字段。

源角色以版本化预设和身份摘要追溯。已实现槽位级重跑和缓存复用。通用骨骼蒙皮、目录中的独立骨骼与动作修订、单帧增量修复和跨方向自动视觉评分仍待实现。

## 2026-12-04 验收记录

在 Windows 本地使用 DeepSeek `deepseek-flash` 规划，经过 Fastify、任务 Worker 和 Chrome 完成实际下载。核对了 PNG、JSON、已批准修订与网页播放帧。320 px 宽度下无横向溢出，并验证中英文切换。耗时是从确认提交到任务成功的当次观测，包含队列等待和状态轮询。

| 编号 | 本次结果 |
| --- | --- |
| PF-05-A | 农夫 8/8。四向待机和行走图集均下载，四方向像素不同。每向行走 4 帧。观测 0.56 秒。 |
| PF-05-B | 探索者八方向行走 8/8，网页端实际下载。灯光参数一致，八个偏航与图集摘要各异。东南原始 RGBA 与下载 PNG 解码逐字节一致。另直接运行八方向的 6 帧待机。行走浏览器任务观测 21.52 秒。 |
| PF-05-C | 发条侦察兵东西两个方向的待机和挥手共 4/4。浏览器验证挥手播放一次后停在末帧。归档手部挂点、原始烘焙轨道与 200 ms 的挥手标记。观测 0.55 秒。 |
| PF-05-D | 回归测试将东向挥手从每帧 100 ms 改为 140 ms。只有这一槽发布新修订，11 槽复用原修订。保留像素摘要，事件时间随帧时长更新。 |

验收样例存放在项目根目录的 `artifacts/qa/batch-05/PixelForge-Batch-05-Animation-QA.zip`。包含 20 组 PNG 与 JSON、浏览器记录、SpriteKiln 原始帧样例和运行环境版本。

## 2026-12-05 更新

OpenBone 发条侦察兵使用两骨权重驱动手肘覆盖层。角色基础视图、装备 Rig、关节姿态 Motion 分别发布目录修订，Clip 引用实际的 Rig 和 Motion。单帧可调整时长，并在受控范围内微调挥手位置。回归比较修订前后的每帧像素和时长，仅目标帧发生变化。

质检按同一角色、动作和服装比较多方向的前景面积与接地位置。异常是带数值的提示。SpriteKiln 的临时渲染目录兼容 Windows 长路径。

## 导入第三方骨骼模型

在资产库选择「导入骨骼模型」，选定项目后上传 GLB 或资源内嵌的 glTF 2.0 文件。确认素材许可，再选择源动画、朝向、尺寸、采样帧率和循环方式。原始文件按 SHA-256 保存在项目存储，处理通过同一任务队列运行。刷新任务页面可以恢复预览。交付提供 PNG、WebP、JPEG、SVG 和动画 JSON。JSON 含图集文件名、每帧矩形与时长、来源信用信息和规范化关节姿态。

导入器使用 MIT 许可的 glTF Transform 4.5.1 解析源文件，gl-matrix 3.4.4 计算骨骼矩阵。渲染在 Worker 的 CPU 中运行。支持三角网格、4 或 8 路蒙皮权重、位置形变、关节或节点的平移／旋转／缩放、线性／阶跃／三次样条采样、基础色、PNG／JPEG 纹理和顶点颜色。透明材质按覆盖阈值进行像素化。导入范围覆盖核心 glTF 所需数据和嵌入资源。需要外部资源或压缩扩展的模型需重新导出。

每个源文件上限 16 MB，最多 255 个源关节。可选择 32、64、128 像素及 8、12、16 FPS，每段最多采样 64 帧，超过时自动降低有效采样帧率并保留原始播放时长。源骨骼和姿态导出为 Clip 的关联 Base、Rig、Motion 修订，素材库显示来源与完整修订链。

HTTP 客户端向 `POST /api/v1/projects/:projectId/rig-sources` 发送 `application/octet-stream` 原始字节。查询参数包含带扩展名的 `name`、`license` 和可选 `credit`。TypeScript 客户端可调用 `uploadRig()`。MCP、CLI 和 SDK 使用 `rig.sources`、`rig.inspect` 和 `rig.bake` 查询源、确认设置并创建任务。

真实验收样例来自 Khronos glTF Sample Assets。Fox 的模型由 PixelMannen 提供，骨骼与动画为 tomkranis，glTF 转换为 AsoboStudio 和 scurest。Rigged Figure 由 Cesium 提供。原素材和归档结果保留作者与许可。[Fox 来源与许可](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) · [Rigged Figure 来源与许可](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/RiggedFigure)

| 真实源文件 | 验收路径 | 实测结果 |
| --- | --- | --- |
| Fox.glb | 桌面 Chromium 上传、播放 Walk、下载 PNG 与 JSON、打开资产修订 | 24 个源关节，8 帧有不同像素，图集 512 × 64 |
| Fox.glb | 移动 WebKit 上传、播放 Run、下载 PNG 与 JSON、打开资产修订 | 14 帧有不同像素，图集 896 × 64 |
| RiggedFigure.glb | TypeScript SDK 上传、Worker 烘焙、下载并独立解码 | 19 个源关节，15 帧有不同像素，图集 960 × 64 |

Walk 图集的 PNG、WebP、JPEG、SVG 均通过独立解码并核对尺寸，PNG 摘要与任务结果一致。验收截图、原文件、下载图集与元数据保存在 `artifacts/qa/rig-import/`。在隔离的 API 与 Worker 启动后，将 `PIXELFORGE_RIG_PROOF` 指向本地 `Fox.glb`，并把 `PIXELFORGE_API_ORIGIN` 指向该测试 API。执行 `bun run --cwd web test:e2e` 即可复跑浏览器真实样本。
