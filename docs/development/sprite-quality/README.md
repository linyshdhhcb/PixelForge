# 素材质量重构

[架构审查](architecture.md)

- [01 逐帧图像检测](01-frame.md)
- [02 生产质量门槛](02-worker.md)
- [03 三款游戏素材核验](03-demos.md)
- [04 游戏播放与交付回归](04-playback.md)

## 复测入口

- 在仓库根目录运行 `bun run audit:demos --review`，打开 `artifacts/qa/demo-motion.html` 及同目录 JSON。页面引用仓库内原图，需保留相对目录。
- 运行 `bun run test:motion` 和 `bun run test:xiantian`。本地 Web 启动后用安装有 Playwright 和 Chromium 的 Python 运行 `python demos/test_combat_motion.py`。
- 执行 `bun run check` 核对文档、类型与生产回归。角色动画的 frameQuality 写入新修订技术记录，原有历史保持不变。
- 仅针对角色 clip 更新缓存策略。首次重新生产可能需要重新生成。现有 Demo 验证使用原始素材，不消耗付费模型额度。

## 生成质量与交付

每项文档末尾记录验收范围和已知限制。[第 18 项](18-acceptance.md)包含真实模型与浏览器复测命令。

- [05 地形共享边验收](05-terrain.md)
- [06 角色转身一致性](06-facing.md)
- [07 多方向联合生成与视觉复核](07-multiview.md)

- [08 生成引擎美术质量](08-art.md)
- [09 角色身份与造型资产库](09-library.md)
- [10 多动作联合生成](10-actions.md)
- [11 四向和八向动画](11-directions.md)
- [12 视觉质检和自动返修](12-repair.md)
- [13 项目级美术风格统一](13-style.md)
- [14 场景与地块生成](14-terrain.md)
- [15 特效生成](15-effects.md)
- [16 游戏 UI 素材](16-ui.md)
- [17 素材智能拆分与组合](17-parts.md)
- [18 全站真实生产验收](18-acceptance.md)
