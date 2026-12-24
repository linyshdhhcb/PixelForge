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
