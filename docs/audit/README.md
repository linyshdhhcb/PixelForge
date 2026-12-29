# PixelForge 首次使用与交付体验验收

最新的[性能复查](performance.md)记录了 Chrome DevTools MCP 跟踪、桌面与移动端回归、API 计时和[逐路由覆盖情况](http-routes.md)。

后续的[组件与排版复查](component-design.md)记录第二轮界面调整、浏览器测量、截图和测试结果。下文保留首次验收时的记录。

审查日期为 2026 年 12 月 29 日。基线为本地 `main` 的 `e6050f5` 和开始走查时已有的工作区变更。三位专项审查者分别以初次创作者、键盘与移动用户、技术美术作者的操作路径复现问题，先写明判据，再修改并复测。走查结束后按功能分批提交，独立画布原型和 C01–C10 研发记录单独保存在 `a0f5174`。

**核心发现**　最容易造成实际损失的三个问题分别是浅色模式看不清选择内容、输入法选词触发提交、画布丢失选中的动作帧。首屏的美术和模板则决定新用户在没有素材和模型密钥时能否看懂入口。这两类问题都在本轮处理。

| 专项 | 范围 | 可逐项复查的内容 |
| --- | --- | --- |
| [UI 与可读性](ui-ux.md) | UI-01 至 UI-09 | 首屏、规划、设置、MCP、项目、生产和交付。含原始对比度、修复后实测值和截图索引 |
| [输入与操作](interaction.md) | IX-01 至 IX-08 | 中文输入、类型切换、未确认订单、Tab 与 Esc、滚轮、移动错误提示 |
| [技术美术](tech-art.md) | TA-01 至 TA-04 | 选帧与朝向、色板、背景和导出。含图像尺寸、像素、拒绝分支及内置媒体校验 |
| [宣发取景](launch.md) | 可直接使用的短稿 | 中英文文案、图片顺序、20 秒拍摄脚本和对外说明边界 |

## 首次到访的实际操作

1. 从空工作区进入首页，不需要模型密钥即可选模板、改字、恢复原输入。先打开「创作指南」看示例，按 Esc 返回原按钮。
2. 在含批准初始包的工作区，向下滚动到最近项目，可先试玩《深渊魔剑》并查看资产。要生成新内容，先按提示配置模型或本地 Agent，核对用途与费用后再提交。
3. 需要核对数量或变体时选择「先确认方案」。直接生成沿用原有自动生产流程。两条路径均可能发生模型调用。
4. 在工作台暂停动画并选择姿态，观察色板。进入无限画布，检查姿态和图层，再导出透明 PNG。背景参考只用于对照。

## 跨页面联调

P0 表示无法可靠完成核心操作，P1 表示有误操作、内容丢失或实质使用障碍，P2 表示影响理解和恢复效率。下表与三个专项记录有交叉，不合并计算缺陷总数。

| 编号与优先级 | 修改前和复现方法 | 修改后及其理由 | 验收位置 |
| --- | --- | --- | --- |
| H1 · P1 | 空项目同时展现功能说明、配置、类型和模板。1024 × 768 仅露出约 6 像素的示例，390 宽看不到示例。 | 新主视觉采用猫咪铁匠、砧台和发光方块的完整场景，工具与指南后置。四幅场景卡和两项补充题材直接填入需求，空工作区也能看到使用范例。 | [首页结构](../../web/features/home/home-dashboard.tsx)、[模板与指南](../../web/features/home/inspiration.tsx)，对应 UI-06 |
| H2 · P1 | 输入自定义文本后依次切换模板、3D、设置和返回。需要判断哪些操作会提交，能否取回原文。 | 按钮明示动作、费用和字数。选择模板聚焦编辑器，原文可恢复。新需求保留在当前标签页，设置后可继续。模板不发送订单，明确提交才继续。 | [首页回归](../../web/e2e/home-experience.e2e.ts)、[既有流程](../../web/e2e/workspace.e2e.ts) |
| H3 · P2 | 320–390 宽切英文，检查装饰符、提交按钮、项目名称和 GitHub 链接。原版出现孤行及截断。 | 缩小插画裁切范围，将手机品牌链接移至顶部，优先保证可操作的文字和按钮。画布、像素维度与引擎用三个独立的已有图标。 | [响应式样式](../../web/features/home/home.css)、[外壳](../../web/shared/layout/app-shell.tsx)，对应 UI-07、UI-08 |
| H4 · P2 | 项目读取返回 503 或搜索不存在的项目，用户只能猜测是没有项目还是读取失败。 | 区分加载、失败、空列表和无匹配。可独立重试或清除条件，保留编辑器内容。 | [首页回归](../../web/e2e/home-experience.e2e.ts) |
| H5 · P1 | 在线静态站使用本地多素材需求会产生动画、地图等超出当前浏览器生成能力的预期。仅模拟系统配色也无法验证应用主题。 | 在线版六组描述以透明 PNG 为目标，注明 1–4 张和模型前提。设置与项目表单使用主题变量，验收点击实际切换按钮。 | [中英文示例](../../web/features/home/home-copy.ts)、[Pages 冒烟](../../tools/pages/smoke.mjs) |
| L1 · P1 | 真实初始包切浅色，资产状态的浅绿色文字落在浅灰底上，横幅被纯色覆盖，视图选择难辨。 | 按卡片底色计算，「已批准」对比度从 1.27∶1 升至 5.91∶1，「待审核」从 1.51∶1 升至 6.68∶1。保留图文横幅，选中视图有描边与底色。 | [资产库](../../web/app/library/library.css)、[对比度回归](../../web/e2e/theme-contrast.e2e.ts) |

## 视觉和动效依据

- 首屏同时展示主体和动作。桌面将低纹理背景留给左侧文字，手机将主体留在标题旁，编辑器独占下一行。首屏插画为独立的静态品牌资产，模板封面沿用仓库图片。缩略图和棋盘格保留原始像素边缘。
- 保留已有的 WorkspaceIcon 和 SVG 资源。模板悬停由支持悬停的指针触发，键盘有选中和焦点反馈。首次进入的插画缓动为 500 ms，模板选中反馈为 220 ms，常用按钮按压为 120 ms。减少动态效果时跳过装饰过渡，输入和提交不等待动画。
- 视觉基准见 [DESIGN.md](../../DESIGN.md)。本地修改前取景位于 `artifacts/qa/experience/pre1440.png`、`pre390.png`。最终宣发图仅取自单独的全新初始包工作区，拍摄期间拦截非本机和非 GET 请求。

## 数据与权限边界

按 linyi-app-security 的开发模式检查变更。未修改认证、数据库结构、生成合同、计费规则或下载授权。模型、MCP 和提交异常走隔离请求，真实导入使用独立临时数据库、API 和 Worker。未使用个人项目、生产数据或密钥，未发送到外部扫描服务。

- 模拟提交中断后刷新，保留最近一条未确认的新建请求，按标签页和项目隔离。只在用户主动重试相同内容时复用提交编号。验证禁用浏览器存储、跨项目、切换语言、清空和收到成功回执。
- 未采用或无权限的素材不能通过场景导出。检查 403、404、无效参考图、尺寸超限和恢复授权，成功后解码下载文件验证选帧与透明度。后端授权仍由既有服务负责。
- 体素能力被拒绝时保留原计划，不替换为二维订单。MCP 无效目录不能复制配置。在线版测试使用模拟服务，验证刷新后密钥不残留于受检的浏览器存储。

## 浏览器验收记录

环境为 Windows、Bun 1.4.5、Node 24.16.0、Next.js 16.4.6 和 Playwright 1.65.2。桌面 Chromium 为 1440 × 900，移动 WebKit 为 390 × 844。首页另查 320、1024、1280 像素宽度，覆盖中英文和深浅主题。

| 步骤 | 实际结果 | 结论 |
| --- | --- | --- |
| `bun run --cwd web test:e2e` | 首轮 248 项，240 通过、4 失败、4 跳过，耗时 17.5 分钟 | 首轮四个失败保留在本地 `artifacts/qa/experience/e2e.log` |
| 最新构建定向复测 | 同一命令加 `--workers=1`，按名称选取下列 12 个场景。每端 12 个，24/24 通过，耗时 3.2 分钟 | 涵盖首轮所有失败项，还包括新增资产库主题用例和两端的相关流程。重复用例不叠加入首轮总数 |
| 两项按设备跳过 | 中等宽度与缓存耗时、30 次 WebGL 上下文压力只在桌面执行，桌面均通过 | 移动端保留项目原有跳过条件 |
| 两项需独立服务的跳过 | [真实骨骼导入](../../web/e2e/rig-import-live.e2e.ts) 另起空库和 Worker，用仓库 Fox.glb 执行。桌面 Walk 为 8 帧，手机 Run 为 14 帧，分别有 8 和 14 个不同帧 | 均验证导入、播放、暂停、GIF 与 PNG 解码、JSON 帧数和 24 个骨骼关节、修订来源与工作任务结果 |

复测选择条件如下。浏览器配置保留仓库的超时、触控参数和预期值。

```sh
bun run --cwd web test:e2e --workers=1 --grep "home-experience|浅色资产库|资产库跨项目|从二维项目追加体素|页面滚动时显示滑块|R02 project canvas|R03 scene export|新建草稿可撤回|需求、变体选择|模型未就绪时可以访问"
```

- 桌面滚动条测试在读取透明度前截图，跟踪中截图耗时 2475 ms，超过 1000 ms 的自动隐藏时间。Chromium 直接读取透明度，WebKit 仅截取一个像素促使浏览器绘制，继续检查出现及隐藏。产品时限和测试阈值保持原值。
- 手机画布、场景导出、追加体素在操作期间超时。跟踪显示目标已解析，浏览器未能在时限内完成点击。分开资源密集的构建后按原断言复跑通过。首次超时的根因未完全确定，保留为 Windows WebKit 稳定性观察项。
- 真实导入的临时配置初次未识别浏览器项目，改用仓库同款设备参数。测试库仅写入本机忽略目录，未改变在运行的用户服务或工作区。

## 真实示例与滚动检查

在独立 API 工作区装载仓库初始包，用正式 Web 构建核对中文、英文、深色、浅色、项目滚动区、指南、资产库、体素与试玩。桌面和手机的取景脚本检查了文档宽度，所有采样点均无横向溢出。手机使用 390 × 844 CSS 像素并按设备像素比 3 保存原图。桌面宣发首图选择 1440 × 860，让模板卡保持完整。

复查发现，滚动后内容会从吸顶工具栏的上边缘和手机两行之间露出。给工具栏上方补入与工作区底色一致的遮挡层，避免文字叠在固定导航旁。该层不接受点击，菜单仍处于上层。

## 验收结论与交付范围

仓库根目录执行 `bun run check` 通过，包括 README 一致性、TypeScript 检查和 103 个文件的 450 项离线测试。吸顶导航调整后，用 `bun run --cwd web test:e2e --workers=1` 单独选择工作区导航、项目检索与切换语言、滚动条显隐、指南与搜索恢复三组路径，两端 6/6 通过。测试记录均在本机 `artifacts/qa/experience/`。

| 渠道 | 结果 | 范围 |
| --- | --- | --- |
| 简体中文和英文 README | 本地更新 | 同步首页取景、从模板开始、方案确认与工作台恢复说明。通过 `bun run docs:write` 和 `bun run docs:check` |
| GitHub Pages | 本地验证通过，未部署 | `bun run pages:build` 导出 8 个项目、979 条修订记录、911 张资产卡。`bun run pages:test` 通过，含主视觉解码、模板零请求、实际切换主题、示例试玩、模拟模型和多格式下载 |
| GitHub Releases | 未发布 | 本次仅在本地交付改动，无新标签、附件或外部推送 |
| Windows 启动程序 | 启动逻辑无需修改 | 未改进程管理和启动参数，本轮未执行安装版启动验证 |
| Windows 安装包 | 待下次发版 | 已安装用户需要包含新版 Web 的软件包。尚未签名、全新安装、升级或回滚验收 |

**验收边界**　可据此演示已有示例、模板编辑、工作台和文件交付。当前记录未验证付费供应商、真实自然语言生成的美术品质、真实手机输入法、物理触屏或屏幕阅读器。移动操作使用 WebKit 设备模拟。未做对外发布、客户端升级或真实用户转化率实验。宣发中不能将输入内容和示例作品当成同一次生成的前后对照。

## 本地取景与复核

本地 `artifacts/qa/experience/PixelForge-Press-Kit.zip` 收录 8 张原始截图和 [launch.md](launch.md)。逐项读取打包后的文件，核对名称、字节长度和 SHA-256。未包含测试项目、模型、凭据或日志。README 的[首页预览](../media/home.png)与包中的中文桌面首图一致。

临时取景脚本曾在移动导入测试通过后继续执行了不属于该分支的截图步骤，出现页面变量未定义。纠正分支后，整段导入复测和两端取景均以退出码 0 完成。一次桌面截图中类型图标未绘出，重新取景前增加 SVG 图形边界检查，复核中英文原图并确认图标出现。此前未绘出的原因未能稳定复现。日常回归可在无缓存 Chromium 下继续观察。

## 主视觉来源

[部署用 WebP](../../web/public/home/forge.webp) 为 1774 × 887、187422 字节。使用内置图像生成工具制作，使用 Sharp 转码，未引入外部字体、图标库或第三方图片服务。原始生成文件保存在本机生成记录中，文件名为 `exec-572bdf02-a90f-4a80-93b1-8e8fe280d99c.png`。

<details>
<summary>制作主视觉使用的原始提示词</summary>

```text
Create an original wide 2:1 landscape pixel art illustration to be used as the background of a game asset creation app. Full bleed picture only. A tiny white cat blacksmith with blue-turquoise eyes, charcoal-brown leather apron and big copper goggles resting on its forehead forges a radiant turquoise 3D pixel cube on a dark steel anvil with a little raised mallet in its paw. A few glowing orange square sparks leap off the anvil. Carefully designed, irresistibly cute face, very clear silhouette at small size. The open-air workshop has old timber rafters overhead, a few copper tools hanging at the far right, a glowing furnace and lantern on the far right and a couple of gems on the worktable. Through the arch a beautiful blue hour mountain valley with teal pine trees, a river, illuminated distant alpine towers, peach streaks in an indigo twilight sky. Cinematic lighting and charming storytelling like a lovingly handcrafted 16-bit indie RPG title screen. True pixel art with a uniform pixel grid and clear stepped hard edges, large well-placed pixel clusters, clean shapes and rich limited palette of midnight navy, violet shadows, turquoise and warm firelight. No vector or painterly blur.
COMPOSITION IMPORTANT: entire character, anvil and luminous cube positioned as a group in the RIGHT third, cat face centered at x=78%, y=40%, cube at x=66%, y=56%, comfortably away from the edges. Left half of the image is quiet dark indigo negative space in the shade of the workshop with sparse tiny stars and silhouettes receding toward the center. No lettering, no typography, no logos, no interface, no borders.
```

</details>
