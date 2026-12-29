# 18 全站真实生产验收 · Agent 技术计划

## 前置
阅读 AGENTS.md、架构审查及第 17 项的真实验收记录。只处理当前阶段。先检查 首页、工作台、素材库、导出、回归脚本。

## 开发
补齐从发起、队列、审核、修订到下载的可重复验收。断言真实模型调用、任务状态、修订摘要和项目隔离。汇总前序缺陷及复测结果。
沿用 PixelForge 的 API、计划、队列、租约、修订及下载。同步记录结构化诊断，避免记录密钥与请求正文。变更界面时遵循项目技能和图标规范。

## 验收
通过本地首页实际创建项目并完成交付，复测三款游戏场景及关键失败路径，运行全套自动化和前端检查。
通过本地 PixelForge 真实 Agent 和 Worker 产生新素材。记录项目、任务、产物、失败与修复，检查下载摘要及实图。三个 Demo 只作验收环境，禁止外部生图替代和修改原游戏。模拟测试仅验证边界条件。

## 出口
前述验收通过才单独提交并继续。失败时留在本阶段修复，保留原始修订，回退仅撤本阶段实现。记录未覆盖范围。

## 真实生产回归

在仓库根目录执行。需要运行本地 Web、API 和 Worker，配置本地 Codex ACP 与视觉复核，安装 Python Playwright 和 Chromium。新任务会消耗模型额度，首页验收会在本机保留项目。隔离脚本也会产生本地数据库和运行记录，请勿提交 artifacts 目录或分享数据库。

| 命令 | 作用 |
|---|---|
| `python tests/acceptance/verify-live-home.py` | 发起四向项目，检查提交记录、质量报告、修订、工作台分层下载和资产库 |
| `python tests/acceptance/verify-live-home.py farm-时间戳` | 继续已有项目并检查相同任务，不创建新项目 |
| `bun tests/acceptance/verify-character-pipeline.ts knight combat-four` | 隔离生成四方向三动作并检查跨项目访问 |
| `bun tests/acceptance/verify-character-pipeline.ts mech idle-eight` | 隔离生成八向待机 |
| `bun tests/acceptance/verify-asset-pipeline.ts style` | 检查色板和修订隔离，参数还可分别指定 terrain、effect、panel |
| `bun tests/acceptance/verify-layer-archives.ts artifacts/pipeline/farm-时间戳` | 解包、重组并比较像素，无模型请求 |
| `python tests/acceptance/verify-character-scenes.py farm-时间戳 mech-时间戳 knight-时间戳` | 在浏览器内临时加载已下载图集，生成场景截图，不写入游戏 |

用脚本输出的实际目录名替换时间戳。场景检查通过绘制拦截器遍历帧，截取每段的首帧，不代表游戏已原生集成新角色或八向控制。动作播放与转向另由测试场及游戏回归验证。

## 验收记录
2026-12-24 本地首页创建 prj_264dec2323cc4bb1a541566aff4b03e2，任务 job_7d99a6a0e6484521a0c1b09b89ed3352，目录 farm-1798109704772。四项真实提交完成，无回退，资产库、修订、PNG/JSON 摘要、ZIP 逐像素重组通过。东向 9 帧被按 16 格计算导致误报，修正有效面积后原任务复测 0 项发现。画面偏白，未精确还原青色。
三场景只读重放药师 31 帧、机甲 91 帧、魔剑士 145 帧。真实拒绝及故障注入见第 10、12 项，跨项目访问见第 17 项。后端 270 通过，类型、文档及前端构建通过。浏览器首轮 115 通过、1 项移动端回复超时、2 项缺少显式模型路径跳过。回复单独重跑两次通过，配置本地 Fox.glb 后两端真实导入通过。动作预览 2 项和战斗回归通过。仙田首轮移动画布超时，串行复测 4 项通过。未改变超时或放宽测试断言。
