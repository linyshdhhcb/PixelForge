# 批次 11 · 模型与 Agent 设置

- 状态：已实现，外部 Image 供应商待实测
- 日期：2026-12-05
- 目标：本机用户可以从 Web 配置两个独立的模型，并选择内置 Pi 或 ACP Agent，从需求生成可预览、可下载的实际素材。

## 11A · 设置 API 与任务快照

- 在本地工作区保存 Chat、Image 和 Agent 设置。环境变量提供初始默认值。API 仅返回密钥状态，密钥在本机加密保存。
- 在创建计划时冻结执行配置。规划、Worker 编写可执行素材配方、缓存和重试均使用该快照。旧任务维持兼容。
- 在设置与 ACP 启动接口限制访问范围。记录设置来源和运行错误，避免将凭据写入 API 响应、日志和任务数据。
- 验收：设置持久化，改动后旧计划仍能执行，清除默认环境变量也能运行冻结任务。

## 11B · 内置模型与独立生图

- Chat 走现有 Pi SDK。支持手填模型 ID、供应商模型列表与实际连接测试。
- Image 支持独立的 OpenAI Images 兼容接口、独立连接测试与显式位图生产入口。可用资产限制在目前能交付的静态位图类型，复用格式检查、交付存储和预览下载。
- 验收：改变 Chat 和 Image 设置后，实际调用分别使用所选模型。原有 Agent 结构化生成继续覆盖地图、瓦片、动画和骨骼。

## 11C · ACP 本地执行

- Web 提供检测本机启动项、动态 ACP Registry、手动添加启动命令三条入口。命令由可执行文件和参数列表组成，继承本机 Agent 登录目录。
- 协商 ACP 协议。用受限的提交工具验证结构化产出。外部 Agent 统一进入 PixelForge 的规格校验、变体编译、任务队列和生产。拒绝 ACP 的文件、终端和权限提升请求。
- 验收：移除 OPENAI_* 后，以一个可用 ACP Agent 运行规划、生成、预览与下载。注册表之外的兼容命令由设置页添加。分别记录真机、协议测试和供应商接入的验证结果。

## 11D · Web 与交付验收

- 设置页沿用工作区外壳、自适应布局、SVG 图标和中英文。显示密钥配置状态、测试结果、Agent 发现与能力。
- 运行本地检查和 Playwright 桌面、移动端流程。记录实际执行的路径、环境依赖与未验证项。

## 使用方式与运行约束

1. 启动现有 API、Worker 和 Web。首次升级运行 `bun run db:migrate`。
2. 在 Web 侧栏打开「模型与 Agent」。内置 Agent 使用 Chat 模型。选择本地 Agent 时，可检测本机启动项、从 ACP Registry 安装，或填写自己的命令。测试通过后保存。
3. 配置 Image 模型后，在首页选择「图像模型（静态位图）」。用户仍先确认资产计划。图像模型进入同一队列、质量检查、预览和下载。

### Chat 和 ACP 共用的静态配方改稿

普通单体静态素材使用 `pixelbolt/0.23.0+agent-art.3`。首稿通过几何校验后，作者收到像素图的文本表示，以及每一笔的范围、最终可见像素数和覆盖它最多的上层笔画。32×32 画布的文本预览逐像素呈现。作者可以提交局部替换、整稿或 `{"keepOriginal":true}`。第二稿同样要通过几何校验；评审选择不再由边距、对比度等技术分数决定。保存的配方中 `originalDrawing` 与 `drawing` 可分别回放首稿和交付稿。仅保住首稿时 `draftsReviewed` 为 1。

文本反馈对所有 Chat 模型和 ACP Agent 可用。兼容图片输入的 Chat 可在设置 API 的 `chat.imageInput` 指定 `true`；使用环境变量配置的 Chat 对应 `PIXELFORGE_CHAT_IMAGE_INPUT=true`。ACP 根据初始化中声明的 `promptCapabilities.image` 接收 PNG。图片来自同一份首稿的本地渲染。多状态按钮、宝箱和动画各自使用独立流程。

跨模型对照可运行 `bun resources/pixelbolt-art/comparison/review-existing.ts 原件目录 --check`，离线校验原图哈希。将最后一个参数换成新的输出目录即使用当前配置的 Chat 或 ACP 进行真实改稿，可能消耗额度。各组输入同一份原件，脚本保存原图哈希、模型标识、有效稿数和改后成品；该对照不注入额外的参考库。
4. Base URL 填 API 前缀。Chat 接受 OpenAI Chat Completions 兼容服务，Image 接受 OpenAI Images 兼容服务。模型列表为可选能力。图像测试会产生一次实际供应商请求。
5. 注册表安装当前支持平台兼容、版本固定且无需注入环境变量的 npm 发行项。其他分发类型可在本机自行安装后使用手动命令。Windows 手动配置应使用真实可执行文件，或将脚本路径单独作为 `node` 的参数。
6. 安装和启动外部程序用于可信的本地工作区。PixelForge 通过 ACP 声明空的文件与终端能力并拒绝权限请求，ACP 程序仍以本机账户权限运行。密钥随工作区持久化加密，`PIXELFORGE_DATA_DIR/.runtime-settings-key` 是恢复设置和未完成任务所需的本机文件。保留旧配置用于既有计划的重试。

## 内置 DeepSeek 的绘图参考

在项目根目录的 `.env` 设置 `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true`，运行 `node scripts/pixelforge.mjs restart` 后提交新任务。使用官方 DeepSeek API 或模型 ID 含独立标识 `deepseek` 的兼容 Chat 服务时，内置 Agent 会在绘图阶段收到与素材匹配的参考。设为 `false` 或省略变量即可关闭。外部 ACP 与独立 Image 使用各自的生成路径。

提交生成任务时会记录参考版本。要比较开关效果，应在切换后提交相同规格的新任务。重试旧任务会沿用原来的选择。不同参考版本及关闭组分别缓存配方和成品。[配置、实验与复验说明](../../../../resources/pixelbolt-art/README.md)

## 验收记录

| 路径 | 结果 |
| --- | --- |
| 内置 Chat 真实调用 | 保存 DeepSeek `deepseek-flash` 后，连接测试、指南针规划、生成、质检、预览与 PNG / WebP 下载通过。 |
| 本地真实 ACP | 从官方 Registry 安装 Codex 2.13.0，验证 ACP v1 与结构化工具。移除测试进程的 `OPENAI_*`，将安装项作为自定义命令保存，生成玻璃生态瓶。规划后切回内置 Agent，旧计划仍由 Codex 生成，质检、预览与 PNG / WebP 下载通过。 |
| 注册表之外的 ACP 命令 | 独立协议测试程序覆盖手动设置、权限拒绝、隔离的 stdio MCP 和结构化结果提交。 |
| Image 生产 | 使用本机兼容服务验证模型列表、独立密钥、连接测试、配置冻结、Worker 质检以及 PNG 预览和 WebP 下载。环境未配置真实生图供应商，外部模型的账号连接和图像质量待实测。 |
| 本地回归 | 44 项 Bun 测试通过。Playwright 20 项通过，包含桌面 Chromium 与 390 × 844 移动 WebKit。2 项按默认配置跳过的用例属于独立的真实骨骼导入。 |
| 真实样例 | 样例图及运行元数据位于本地 `artifacts/qa/model-agent-settings/`。 |
