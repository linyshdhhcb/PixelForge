<!-- Generated from tools/readme/template.md.in and tools/readme/translations.json with bun run docs:write -->
[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md)

[文档](docs/README.md) · [验收与限制](docs/architecture/capabilities.md) · [更新记录](CHANGELOG.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge" />
</p>

<h1 align="center">PixelForge</h1>

**PixelForge** 能通过 **ACP** 调用你电脑上的 **Codex、Claude Code、OpenCode** 等 Agent 来做游戏素材。说说你想要什么，比如一张 2D 精灵图、一段角色动画、一个技能特效或一个 3D 体素模型。你也可以接自己的大模型 API，或打开这个开源像素画编辑器，直接动手画。

![PixelForge 像素锻造台与仙田、机甲和地牢骑士](docs/media/banner.png)

<p align="center">
  <a href="#通过-acp-接入本机-agent">接入本机 Agent</a> · <a href="https://linyshdhhcb.github.io/PixelForge/">打开在线版</a> · <a href="https://linyshdhhcb.github.io/PixelForge/guide/">像素画入门指南</a> · <a href="https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe">下载 Windows x64 桌面版</a> · <a href="#本地启动">从源码启动</a> · <a href="#功能列表">功能对比</a>
</p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

## 通过 ACP 接入本机 Agent

请用 **Windows 桌面版**或[从源码启动](#本地启动)。在线演示版不能启动你电脑上的程序。[ACP (Agent Client Protocol)](https://agentclientprotocol.com/get-started/introduction) 就是 PixelForge 跟本机 Agent 沟通的方式。你写需求，Agent 给出绘制步骤，PixelForge 把它们画成素材。

先打开你想用的 Agent，完成登录，试着问一句话，确认它能正常回复。下面几种方式**选一种就行**。

| Agent | 需要安装什么 | 可执行文件或命令 | 启动参数 |
| --- | --- | --- | --- |
| Codex | [Codex 的 ACP 适配器](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` | 留空 |
| Claude Code | [Claude 的 ACP 适配器](https://github.com/agentclientprotocol/claude-agent-acp) | `claude-agent-acp` | 留空 |
| OpenCode | [OpenCode 命令行版自带 ACP](https://opencode.ai/docs/acp/) | `opencode` | `acp` |

1. 打开「模型与 Agent」，选「本地 Agent」，点击「检测本机 Agent」。找到想用的 Agent 后，点它旁边的「使用」。
2. **没找到？** 点「打开 ACP Registry」，搜索对应的适配器。如果有可用版本，点「安装」。它会以你当前的系统账号运行，只安装你信任的程序。
3. 点「测试 ACP 连接」，看到「ACP v1 与结构化工具验证通过」后，点「保存 Agent」。PixelForge 沿用 Agent 的登录状态，不用再填 Chat API 密钥。测试和生成都可能消耗额度或产生费用。
4. 回到首页，输入“画一个 32×32 的像素宝箱，金色锁扣，透明背景”，点击「创建项目」。看到结果后，在工作台接着说“把箱盖打开，锁扣还是金色”。对比新旧版本，满意再采用。

**ACP 和 MCP 选哪个？** 在 PixelForge 里让 Agent 干活，选 ACP。在 Agent 里调用 PixelForge 的工具，才需要配置 MCP。

**手动填写。** 点「手动添加命令」，给 Agent 起个名字，照上表分栏填写。以 OpenCode 为例，命令栏填 `opencode`，参数栏单独一行填 `acp`。Windows 上可以填 `.exe` 的完整路径。若适配器是 JS 脚本，命令填 `node`，参数第一行填脚本路径。测试失败时，先检查登录状态，再确认 Agent 支持 ACP v1 和工具调用。

**想用自己的 API？** 选「内置 Agent」，点「保存 Agent」。在「Chat / Coding 模型」中填写供应商、Base URL、Model ID 和 API Key，点「测试连接」，成功后点「保存模型」。想自己画，直接点首页的「自由创作」。

## 示例与界面语言

**8 个示例项目，979 项可下载素材，含 510 项动态和 469 项静态。** 同一技能的不同阶段合并展示，资产库共 911 张卡片。[示例包清单](starter/manifest.json)的素材总数包含 68 项阶段素材，包内共有 1969 个不同的媒体对象。

**界面语言** · 在线版、Windows 桌面版（v0.3.6）和从源码运行的本地工作台均支持简体中文、英语、日语、韩语、西班牙语、巴西葡萄牙语和俄语。首次打开时按浏览器偏好选择语言。通过顶部工具栏切换后，浏览器会为当前站点保存你的选择。重启 Windows 桌面版后可能需要重新选择语言。输入的原文保持不变，新增五种语言的生成请求沿用英文规划设置。

## 无需密钥，直接画画和做动画

在首页点击**自由创作**，即可打开 32 × 32 的透明画布，也可以切换到 16、64 或 128 像素方图。每种尺寸在当前浏览器中单独保留一份草稿。清除站点数据会删除草稿。

用图层分开绘制角色和背景。复制一帧，打开洋葱皮，对照上一帧微调动作。调整每帧时长后，可以导出 PNG、动画 PNG（APNG）或精灵图集。

**在 Windows 桌面版或源码版中**，打开项目素材的「精修」，点击「保存工程」即可将图层和时间轴保存在本机服务端。编辑特效时，可在「阶段与事件」里增删、改名、排序、跨阶段移帧和指定事件触发帧。点击「保存候选」并采用后，在素材库预览完整动画或单个阶段，点击「继续编辑动画」即可接着修改。

## 使用 PixelForge 需要 API 密钥吗？

无需密钥即可[浏览和下载示例素材](https://linyshdhhcb.github.io/PixelForge/library/)、[试玩三款游戏](#在线试玩)或[下载 Godot 4.3 示例工程](https://linyshdhhcb.github.io/PixelForge/starter/)。

- **在线生成** · 使用自己的 API 密钥接入兼容 OpenAI 的 Chat 服务。模型生成绘图指令，PixelBolt 在浏览器中将其绘制为静态 PNG，每批 1–4 张。[在线版配置与部署](docs/pages.md)
- **本地生成** · 安装 [Windows 桌面版](desktop/README.md)或[在本机部署 PixelForge](#本地启动)。配置 Chat/Coding 模型，或接入已登录的本地 ACP Agent。图像模型为可选项。

## 从输入需求到比对版本

- **生成前** · 在本地工作台确认素材类型、预计费用和 3D 可用状态，再提交任务。
- **任务中断时** · 本地提交断线后，刷新原标签页核对任务再重试。在线版请保持标签页打开，避免刷新。可先下载成功的图片，再单独重试列出的失败项。
- **导出前** · 在素材库对照两个版本，高亮变化的像素，按原始分辨率检查局部。需要 3D 模型时，下载包含 VOX 和 GLB 的模型包。

## 3D 体素作品

[下载体素模型，了解如何为 2D 和 3D 游戏选择文件](https://linyshdhhcb.github.io/PixelForge/voxel/)

首次初始化本地工作区后，在**资产库**按项目选择 **3D 体素 · 造物工坊**。打开素材可旋转模型、查看切片，下载 GLB、VOX 或包含八向图集的 ZIP。以下为浏览器操作的 OBS 静音实录，已缩短等待时间。

| 红色跑车 | 双发战斗机 | 青瓦小屋 |
| :---: | :---: | :---: |
| ![红色跑车 · 360°](docs/media/voxel/roadster.gif) | ![双发战斗机 · 360°](docs/media/voxel/fighter.gif) | ![青瓦小屋 · 360°](docs/media/voxel/cottage.gif) |
| [生成实录](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.mp4) · [下载 ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.zip) | [生成实录](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.mp4) · [下载 ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.zip) | [生成实录](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.mp4) · [下载 ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.zip) |

<details>
<summary>查看八方向精灵图集</summary>

**红色跑车**

![红色跑车](docs/media/voxel/roadster.png)

**双发战斗机**

![双发战斗机](docs/media/voxel/fighter.png)

**青瓦小屋**

![青瓦小屋](docs/media/voxel/cottage.png)

</details>

## 在线试玩

点击播放按钮即可在本页观看 1 分钟静音实录。录像使用 OBS 录制，包含自动操作和指定战斗场景。试玩建议使用电脑键鼠。

### 一亩仙田

种田、炼丹与渡劫 · [**开始游戏**](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/) · [高清原片](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/gameplay.mp4)

![一亩仙田素材集锦 · 修士动作、灵植与农具](docs/media/yimu-xiantian-assets.png)

https://github.com/user-attachments/assets/3d12730e-0b06-4972-8602-a385bac27fb4

### 钢铁余烬

机甲、建塔与虫潮防守 · [**开始游戏**](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/) · [高清原片](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/gameplay.mp4)

![钢铁余烬素材集锦 · 机甲、虫群与武器](docs/media/gangtie-yujin-assets.png)

https://github.com/user-attachments/assets/5d3ad41c-4d8d-4361-b5e4-aeee84b23995

### 深渊魔剑

魔剑双修与十层地牢 · [**开始游戏**](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/) · [高清原片](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/gameplay.mp4)

![深渊魔剑素材集锦 · 魔剑士、守护者与装备](docs/media/shenyuan-mojian-assets.png)

https://github.com/user-attachments/assets/c5522e49-b1a3-49d1-b951-5b43f518eb0f

## 项目截图

| 首页 | 模型配置（示例值） |
|:---:|:---:|
| [![输入需求或从模板开始创建项目](docs/media/home.png)](docs/media/home.png) | [![模型配置（示例值）](docs/media/models.png)](docs/media/models.png) |

| 项目概览 | Agent 工作台 |
|:---:|:---:|
| [![项目概览](docs/media/workbench.png)](docs/media/workbench.png) | [![Agent 工作台](docs/media/agent.png)](docs/media/agent.png) |

| 资产库 | 素材详情与动画帧 |
|:---:|:---:|
| [![资产库](docs/media/library.png)](docs/media/library.png) | [![素材详情与动画帧](docs/media/detail.png)](docs/media/detail.png) |

## 功能列表

| 功能 | 在线版 | 本地版 |
| --- | --- | --- |
| 自由创作 | 分层绘制、逐帧动画、PNG、APNG 和精灵图集 | 分层绘制、逐帧动画、PNG、APNG 和精灵图集 |
| 游戏试玩 | 三款游戏免密钥试玩 | 从本地项目加载三款游戏 |
| 试改样例 | 仅本地 | 无需配置模型，修改精灵、播放动画或旋转体素模型 |
| 资产库 | 搜索示例、预览动画、下载素材 | 还可管理生成的素材、查看历史修订 |
| 模型接入 | 自带密钥，使用兼容 OpenAI 的 Chat 接口 | Chat、Coding、可选 Image 模型及本地 ACP Agent |
| PixelBolt 生成 | 每批 1–4 张静态 PNG，可选 16、24、32、48、64 像素方图 | 精灵、动画帧和自动瓦片 |
| 3D 体素（实验） | 需使用本地版 | 二维切片堆叠、旋转预览，导出 GLB、VOX 和 PNG |
| 项目管理 | 创建项目、追加素材、按批次删除 | 批量规划、质量检查、任务重试、修订对比 |
| Agent 工作台 | 仅本地 | 直接在画布新建精灵、动画或体素。通过顶栏「工作流工具」进入六个项目页面，点击「Agent 工作台」回到画布。体素修改需校验通过并手动采用后才能下载。 |
| 画布与精修 | 本地工作台 | 在画布上组合素材。进入精修，编辑图层、动画帧、特效阶段和事件，保存工程或提交候选。 |
| 进阶制作 | 预览已有动画和特效 | Aseprite 图层、骨骼动画、技能特效和瓦片地图 |
| 导出与复用 | 下载生成的 PNG、示例配方和 Godot 示例工程 | 导入配方、打包已采用的修订、导出符合条件的 Godot 场景 |
| 数据存储 | 当前浏览器的 IndexedDB | 本机 SQLite 数据库和素材文件 |
| 开发者工具 | 需连接本地服务 | MCP、CLI、SDK |

**在线生成** · [配置 Chat 模型](https://linyshdhhcb.github.io/PixelForge/settings/)并保存，在同一标签页点击「**进入项目**」。填写项目名和素材需求并生成，点击预览图下载 PNG。

浏览器直接将密钥和需求发给所选服务。请使用限额密钥和支持跨域请求（CORS）的可信 HTTPS 接口。测试和生成可能计费。刷新页面会清除密钥。清除站点数据会删除[浏览器中的项目](https://linyshdhhcb.github.io/PixelForge/studio/)，请提前下载素材。

## 本地启动

安装 Git、Node.js 20.9+ 和 Bun 1.4.5+，重新打开终端。

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

[首页](http://127.0.0.1:3001/) · [资产库](http://127.0.0.1:3001/library) · [试玩深渊魔剑](http://127.0.0.1:3001/starter)

在本地版首页或空白 Agent 工作台点击「**试改样例**」，无需配置模型就能编辑《一亩仙田》的 32 × 32 灵水壶。可以一键换成暖橙或冰蓝，逐像素绘制，撤销、重做或恢复原图。

- **动画**支持播放四帧待机动作、逐帧查看、下载序列图和编辑单帧副本。原序列不会改变。
- **3D 体素**默认显示木屋的八向图。点击「3D 模型」后可旋转、缩放。设备不支持 WebGL 2 时，仍可浏览八向图或下载含 VOX 和 GLB 的原始 ZIP。

想保留修改，请在切换样例或关闭窗口前下载编辑后的 PNG。试改不会写入项目。

浏览、试玩和下载示例无需密钥。仅首次启动新工作区时导入示例。需要空库时，在首次启动前设置 `PIXELFORGE_STARTER_DATA=0`。

可在顶部切换语言。走到封印门前激活传送门，或按空格施法。手机使用屏幕控件。要在 Godot 4.3 运行，解压示例工程，打开 `project.godot` 并按 F5。

![A0352 传送门旋转原速动图](docs/media/desktop-chime.gif) **64 × 64 · 6 帧 · 0.6 s**

[手机预览](docs/media/mobile-scene.png) · [Godot 工程](starter/godot.zip) · [离线演示（请在本地打开）](docs/media/index.html)

## 生成第一项素材

1. 在「模型与 Agent」配置兼容 OpenAI 接口的 Chat/Coding 模型，或选择已登录的本地 ACP Agent。Image 模型可选。
2. 在首页「从模板开始」选一幅场景，或输入以下需求。选模板只填入描述，可以继续修改。核对用量提示后点击「创建项目」。想在绘制前检查变体，打开「生成设置」并勾选「先确认方案」。规划也可能收费。

   > 为俯视奇幻游戏绘制一盏 32×32 铜灯。透明背景，左上受光，提手轮廓清晰，灯芯为暖琥珀色。

3. 在工作台查看 Agent 自动规划、生成和质检。试着追问「底座加铜绿，保留提手」。比较新旧修订后再采用候选。
4. 在验收页查看结果，在交付页下载采用修订的单文件或资源包。符合条件的场景可先核对摆放再导出到 Godot。

在本地「交付」页预检通用 ZIP，查看文件大小、运行依赖与缺件。角色基础稿、动作和物件可选「Godot 角色与物件」，已采用的场景可选「Godot 可运行工程」。Windows 建议解压到较短的路径再打开工程。需要 VOX 和 GLB 时，请下载单件体素 ZIP，通用包只收录体素封面。

在 2D 下描述体素模型时，点击「切换到 3D」会保留原文，此时不会开始生成。在「生成设置」里调整网格和单格尺寸，或直接保留默认值。确认后点「创建项目」。在工作台点「导出」，默认选中完整体素 ZIP。只想画出立体风格的平面素材，可写「2D 体素风精灵图」。

提交前，在输入框旁核对交付内容和模型用量提示。点快捷修改只会填入草稿，核对目标版本后点「修改」才会提交。在详情的版本记录里切换已批准的版本，可预览或下载对应文件。候选需要先采用才能导出。

在本地工作台选中已采用的 64 × 64 站姿精灵，点击「制作待机动画」。手机端先打开「详情」。点下巴或头盔下沿设置参考线，核对朝向、惯用手与标志物，采用设计后再确认制作四帧呼吸待机。采用后可直接下载 GIF 或 PNG 序列图。全程在本机处理，不调用模型。请使用透明背景，头顶至少留一行空白。

在本地 Agent 模式下启用 `PIXELFORGE_VOXEL=1`，选中已采用的单张 PNG，点击「制作静态体素」。请使用透明背景、轮廓相连、至少两色的单件素材。调整厚度、边缘与背面配色，本机按正面轮廓推算不可见的面，图片不会发送给模型。检查八向图、旋转候选，采用后可编辑切片或下载体素 ZIP。产物为静态物件，不含骨骼和动画。

动画或体素加入画布前可先选好帧或朝向。关闭「精修」后回到原图层，保留缩放和撤销记录。采用新版后，原图层仍绑定之前的版本。导出的透明 PNG 不含参考背景。

工作台提示「提交未确认」时，请先核对任务记录。浏览器允许会话存储时，在同一标签页刷新可恢复该项目未确认的新建需求，不会自动重发。

## 实验性 3D 体素

本地版每次生成一件静态道具、武器、植物、建筑或角色。Windows 桌面版已内置 Python，双击启动即可选择 3D 体素。源码运行时需在 PATH 中提供 Python 3.10 或更新版本。请配置 Chat/Coding 模型或本地 ACP Agent。无需 Image 模型或 GPU 推理。模型调用和重试可能产生费用。

仅源码运行需要手动启用。在同一个 PowerShell 窗口中运行以下命令。

```powershell
$env:PIXELFORGE_VOXEL = "1"
node scripts/pixelforge.mjs restart
```

在首页或工作台选择「3D 体素」，描述一个主体。在素材库查看八方向，展开「切片分解」旋转并调节层间距。单素材体素 ZIP 包含 VOX、GLB、从底到顶排列的切片 PNG、图集、封面、配方和元数据。项目 ZIP 只含封面。在 Agent 工作台选中可编辑的已采用模型，打开「切片」逐格绘制或擦除，每次修改一层，检查八方向预览后确认采用。旧修订保留原文件。

使用前请检查比例与细节。自动检查覆盖文件完整性与结构连通性。当前不支持体素动画、批量生成和场景导出。[工作流和验收记录](docs/development/voxel/README.md)

## 技术亮点

- **规划** · 变体编译器检查方向、动作、阶段和依赖。长清单自动拆批，无依赖任务并行执行，下游等上游质检通过再运行。
- **恢复** · Worker 使用租约与检查点，计划锁定重试所用的引擎版本。可局部重跑，并通过 Trace ID 关联 API 与 Worker 日志。
- **修订** · 保留历史结果，对比候选，按采用的修订组合交付。资产库播放完整技能动画，详情中可单独查看阶段。
- **配方复用** · 在素材详情查看配方，从首页导入 ZIP 到独立项目。包内含索引像素、调色板、帧矩形、时序、依赖和 PNG 预览，不含引擎私有指令。重复导入复用副本。

[下载传送门配方](docs/media/desktop-recipe.zip)

![配方详情](docs/media/desktop-recipe.png)

## 素材生成引擎

| 引擎 | 职责 |
| --- | --- |
| [Pixelbolt](src/server/generation/engines/registry.ts) | 栅格化 Agent 几何和关键帧，制作精灵、动画和自动瓦片。 |
| Aseprite | 可选原生图层与可编辑源文件。 |
| [OpenBone](src/server/generation/engines/animation/agent-rig.ts) | 校验骨骼、图层和时间轴，采样预览帧。 |
| [PixelFX](src/server/generation/engines/pixelfx/pixelfx.ts) | 将 Pixelbolt 渲染的各阶段组装成完整特效。 |
| [PixelForge Tilemap](src/server/generation/engines/map/agent-map.ts) | 根据格网、道路、瓦片和构件摆放合成地图。 |
| [Image Provider](src/server/generation/engines/image-engine.ts) | 归一化独立生图模型输出的静态素材。 |
| [PPAE](src/server/generation/engines/ppae/ppae-raster.ts) | 打包动画图集。早期 PPAE 角色与 WFC 布局保留为历史夹具。 |

### Aseprite

在 Worker 主机安装 Aseprite，加入 PATH 或设置 `PIXELFORGE_ASEPRITE_PATH` 后重启。在首页选择 Aseprite 或在范围页设置下一份计划的偏好。无界面保存探测通过后，支持 32×32 和 64×64 静态道具、图标和普通道具逐帧动画。在资产库或交付页下载同一修订的 `.aseprite` 文件。

可选看图评审使用 PATH 中已登录的 Codex 或 `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH`。每项预算含一次创作和一次评审。Worker 先保存合格初稿再评审关键帧，局部修订须通过原生检查，评审中断可回退初稿。

### DeepSeek + Pixelbolt

DeepSeek 编写绘图指令。在 `.env` 设置 `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` 并重启，可检索本地配方，在目标画布试绘道具示例，并检查角色动作部件。示例配置开启，省略变量时关闭。

[参考来源](resources/pixelbolt-art/README.md) · [参考素材库](resources/pixelbolt-art/library/README.md)

## 技术栈

| 层级 | 组件 |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript 6, Radix UI |
| API | Bun, Fastify 5, Zod 4 |
| Agent | Pi Coding Agent SDK, ACP, PixelForge Asset Harness |
| 存储与任务 | SQLite, SHA-256 CAS, Worker |
| 媒体 | Sharp, fast-png, PNG, GIF, WebP, JPEG, SVG |
| 测试 | Bun Test, Playwright (Chromium, WebKit) |

### MCP, CLI & SDK

从 MCP 接入页复制 Codex 或 Claude Code 的本地 stdio 配置。CLI 和 SDK 与 Web 共用生产 API。将 `prj_PROJECT` 替换为项目 ID。 [TypeScript SDK](src/client/index.ts)

```sh
bun run cli prj_local starter.info
bun run cli prj_PROJECT project.describe
```

## 项目目录

```text
PixelForge/
├─ web/         app/  features/  shared/  public/  e2e/
├─ src/
│  ├─ agent/    规划与会话
│  ├─ client/   CLI, MCP, SDK
│  ├─ contracts/
│  ├─ domain/   变体编译
│  ├─ server/   api/  catalog/  db/  generation/  jobs/  release/  storage/
│  └─ worker/
├─ schemas/     JSON Schema
├─ starter/     初始化 SQL、媒体和示例场景
├─ resources/   绘图参考
├─ vendor/      第三方组件
├─ scripts/     服务与迁移
├─ tests/       benchmarks/  fixtures/  integration/
├─ tools/       design/  readme/
└─ docs/        architecture/  development/  guides/  media/
```

## 配置与排查

```sh
node scripts/pixelforge.mjs doctor
node scripts/pixelforge.mjs start
node scripts/pixelforge.mjs status
node scripts/pixelforge.mjs restart
node scripts/pixelforge.mjs stop
```

- 保持 `PIXELFORGE_API_ORIGIN` 与 `PORT` 一致（API 默认 3000）。Web 使用 `PIXELFORGE_WEB_PORT`（默认 3001）。 [健康检查](http://127.0.0.1:3000/api/v1/health)
- API 和 Worker 共用 `PIXELFORGE_DATA_DIR`（默认 `data/`）。通过 `PIXELFORGE_GENERATION_CONCURRENCY` 调整并发，通过 `PIXELFORGE_BUN` 指定 Bun 路径。
- 检查 `.pixelforge/launcher.log` 和 `logs/yyyy-mm-dd/local-*.log`。用 `PIXELFORGE_LOG_DIR` 更改日志目录。

[环境变量](.env.example) · [升级与回滚](docs/guides/operations.md)

## 参与贡献

反馈问题请附可复现提示词、任务状态和脱敏错误。修改共用模板和译文后，重新生成所有语言版本。替换初始化包时同步更新锁定摘要，用空库验证首次启动和重启。

```sh
bun run docs:write
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
bun run --cwd web test:hmr
```

[Issues](https://github.com/linyshdhhcb/PixelForge/issues) · [贡献指南](CONTRIBUTING.md) · [测试](docs/development/testing.md) · [初始化清单](starter/manifest.json) · [安全反馈](SECURITY.md)

## 许可证

[MIT](LICENSE) · [第三方与示例授权](THIRD_PARTY_NOTICES.md)
