# 07 多方向联合生成与视觉复核 · Agent 计划

1. 核验本地模型能力、参考图输入、输出协议和费用边界。只用项目已有配置，不记录凭据。
2. 同一角色共用身份描述和原画，多方向联合出图。视觉模型同时检查原画和候选，按朝向记录面部、衣甲、武器与朝向问题。审查异常及不通过不得自动替换。
3. 三款游戏分别使用真实角色素材，保留原图、碰撞与动画。隔离预览，逐款浏览器取帧检查。记录真实模型、覆盖范围、失败及回退。
4. 测试结构校验、拒绝分支和回归，保留可复现指令与前后对比，未经确认不发布线上。

## 实施与验收 · 2026-12-24

PixelBolt identity.3 仅为 64 px 四向 NPC 的必需方向联合编制图层。主视图生成时一次提交所有其他方向的站姿，再做原有主视图复核与一次联合复核。方向任务沿用已审图层，只提交动作偏移。无额外方向时不增加视觉调用。沿用本地 PIXELFORGE_VISUAL_REVIEW_ENGINES=pixelbolt 与 PIXELFORGE_VISUAL_REVIEW_CODEX_PATH 配置，需已登录的可用视觉审查器。引擎版本变更后旧计划需重新规划。

实测素材通过内置 Image 模型参考各游戏原始实机图生成，使用项目 runVisualProof 调用本机已登录的 Codex 视觉复核。共六次角色组复核。仙田首版通过，机甲先因炮臂镜像、再因新增天线拒绝，第三版通过。魔剑士初版面罩异色拒绝，第二版通过。重绘由本次开发人工触发。真实 PNG 流程与 PixelBolt 分层配方不同，后者做了离线测试，未走真实模型队列全链路。

本地启动 3001 后执行 python demos/test_facing.py after 获取基准，bun tools/asset-quality/review-multiview.ts 可重新调用模型复核（会消耗额度，优先读取 artifacts/multiview 下对应的 -strip.png）。bun tools/asset-quality/install-multiview.ts 校验报告和图像摘要并输出裁片坐标，新图需同步更新游戏裁切参数。python demos/test_multiview.py 调用实际游戏绘制函数，以受控方向生成场景截图。上排原图，下排候选，顺序右、正、左、背。去掉 ?turns=7 即恢复默认。只预览静止四向，机甲仅初始枪，移动、战斗和技能仍走旧图。

回归 bun run check 264/264，三个游戏 12 个静止方向及移动回退通过。python demos/test_combat_motion.py 通过。仙田手机 WebKit 首次点按超时，改为单进程、90 秒上限复跑 4/4 通过，耗时 20 秒。
