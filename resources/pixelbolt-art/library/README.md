# Pixelbolt 素材库

收录范围是本次 GitHub 检索定位到的 Pixelbolt 美术目录。每个来源固定到一次提交，目录、版本和授权范围见 [sources.json](sources.json)。本库按原路径保存配方、配套调色板、图集、预览和来源说明。文件数包含这些配套文件，一个文件不一定是一件独立作品。

## 从成品找到画法

| 想改进什么 | 看成品 | 在对应 ZIP 中找什么 |
| --- | --- | --- |
| 石墙的厚度、小建筑的凹口 | [地牢场景](previews/pixelbolt-023/room.png) | `pixelbolt-023` 中的 `showcase/diorama/art/room.json` 分开画墙顶和立面，`examples/iso-cottage.stack.json` 有独立门窗细节。 |
| 鸟类拍翅 | [海鸥拍翅动画](previews/pixelbolt-023/gull-flap.png) | `showcase/tidewatch/art/recipes/gull.json` 中的 `flap` 有上举、中段、下拍、回中四个姿势，调色板在上一级目录。 |
| 复杂主体和附属物怎样一起动 | [深夜拉面摊](previews/pixelbolt-023/night-shift.gif) | `showcase/midnight-ramen/midnight-ramen.json` 包含组位移和各图层的动作。 |
| 飞船转向和特效 | [Neon Voyage 飞船](previews/neon-voyage/rocket.png) | `neon-voyage` 中的 `art/rocket.poses.json`、`art/nova.fx.json` 和共享调色板。 |
| 治疗法阵的起势和消退 | [FanZeros 治疗法阵图集](previews/piexl-fx/pb-healing-circle-fx.png) | `piexl-fx` 收录的 `pb-*` 图集。该动作用平面光环和立起的光柱表现不同阶段。 |
| 短促闪光的节奏 | [CC0 特效预览](previews/muzzle-pixel-fx/fx-muzzle-shot-4x.gif) | `muzzle-pixel-fx` 中的 `recipe/fx-muzzle.fx.json`，同包有成品和许可。 |

## 归档目录

| 可随项目分发的部分 | 内容 | 文件数 |
| --- | --- | ---: |
| [官方 v0.23.0](packs/pixelbolt-023.zip) | 该版的 examples、showcase、文档配图、绘图指南和 Skill，保留各作品的附带声明，包括 Kenney 来源声明。Gallery 中仅提供预览的作品仍按预览收录。 | 619 |
| [官方 main 增量](packs/pixelbolt-main-delta.zip) | 相对上述版本新增或变动的文件，含许可证和说明。需要完整目录时先解压 v0.23.0，再把增量解压到同一份副本。 | 22 |
| [Neon Voyage](packs/neon-voyage.zip) | 作者独立游戏的美术源文件、导出图集及媒体，MIT。 | 55 |
| [CC0 特效包](packs/muzzle-pixel-fx.zip) | 取自 Bemowo Survivors 中带独立 CC0 声明的特效子目录。 | 15 |
| [FanZeros Pixelbolt 素材](packs/piexl-fx.zip) | 该项目标明来自 Pixelbolt 的导出图、对应许可与早期 MIT 演示目录。 | 140 |
| [Pocketbolt](packs/pocketbolt.zip) | 吉祥物、横幅、生成脚本及预览，MIT。 | 9 |
| [Asset Curator](packs/asset-curator.zip) | 双帧标记动画的配方写在生成器源文件中，附 MIT 许可。 | 3 |

[文件索引](packs/index.tsv) 每行包含包名、上游路径、文件类型、配方中声明的动作名称和 SHA-256。可用表格工具打开，或在本目录用 `rg -i "gull|flap|cottage|autotile" packs/index.tsv` 搜索。解压时保留相对路径，许多配方共用调色板或引用其他文件。[归档摘要](packs/archives.json)

本次另有八份本机查阅包，位于 `local-only/`，有独立的 `index.tsv`。包括 element-roguelike 的元素特效、Bemowo 的其他效果、作者个人 GitHub 主页和个人站点美术、Tetherbore 游戏美术、ForgeHorde 的效果对比图、aico-office 的角色配件，以及 ai-play 的村落、森林、农场与角色图集。这些目录的素材授权尚未逐项确认，因此单独保存在本机，Git 会忽略它们。来源和固定版本同样列在 sources.json 中。

## PixelForge 如何使用

开启 `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` 后，r4 新任务先按素材名称、规格描述、类别和动作检索[本地索引快照](catalog/current.json)。索引对可分发包里的原生 JSON 配方和 PNG、GIF、WebP 预览去重。代码、说明文档和仅供本机查阅的包不参与生产检索。

PixelForge 自动给 DeepSeek 至多两份匹配摘要。配方摘要可包含部件、连接关系、动作、帧序和颜色。预览摘要记录首图的明暗缩略图和代表色。匹配依据来自原文件，像风车的帆叶连接转轴、蜂蜜滴落的循环都能被检索到。名称与描述支持英文关键词及常见中文词。初次结果不足时，内置 DeepSeek 可在同一绘图会话中用英文关键词再查一次。查询在本地完成，模型调用工具会占用一次对话轮次。未命中时仍可按原需求绘制。

原有[十条画法](studies.json)作为补充继续使用。开关关闭时没有素材检索工具。提交任务时固定索引版本，旧任务重试和缓存仍使用各自的版本。成品好看与否仍需人工对照。

## 按固定版本重新收集

已收录的素材及检索快照可直接离线使用。在本目录用 Python 3 和 Pillow 重新收集时，`collect.py` 会根据 `sources.json` 下载归档并重建检索快照。第二条同时获取本机查阅包。已有的包可单独运行第三条离线重建快照。保留旧快照供在途任务重试。收集过程不执行上游脚本。

```sh
python collect.py
python collect.py --local-only
python build_catalog.py
```

接入新的可复用素材包时，把其来源、许可、固定提交和收录路径加入 `sources.json`，重新运行收集命令即可，检索器会读取新增文件里的名称、动作和部件。重启 PixelForge 后提交新任务即可使用新索引，无需为每件素材编写画法或选择规则。
