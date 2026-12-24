# PixelForge 用户体验重构

按序执行。每阶段先检查前一阶段验收记录。修复失败项后重验，不跳过。

- [01 修复交付链路](01-delivery.md)
- [02 统一素材与版本](02-versions.md)
- [03 工作台布局与导航](03-studio.md)
- [04 修改与版本对照](04-editing.md)
- [05 首页与创建流程](05-onboarding.md)
- [06 资产库与详情](06-library.md)
- [07 简化审核和导出](07-export.md)
- [08 统一设计规范](08-system.md)
- [09 真实流程回归与录屏](09-acceptance.md)

## 本地验收

九阶段按顺序完成。桌面 Chromium 与手机 WebKit 共 116 项通过。bun run check 复跑 252 项通过。详细证据见本地 artifacts/ux-refactor/index.html 和各阶段文末记录。设计约定见 [共享控件](controls.md)。

本轮仅核验本地已配置的工作区。常规需求可先确认方案，发行清单仍需使用自动模式。任务恢复使用当前标签页的会话存储。大文件在下载时需额外内存用于完整性校验。
