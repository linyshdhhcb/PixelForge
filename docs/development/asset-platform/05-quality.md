# 5. 自动化质量评测

## Agent 执行条件

先核对[总表](README.md)和上一批验收记录。从lib/media、三个 Demo开始，复用已有合同与测试工具。

## 交付

建立 PNG 批量评测命令，机器可读报告，支持可选的透明度、颜色及平铺检查。

## 实施顺序与约束

1. 在 `src/lib/media/raster-audit.ts` 使用 Sharp 解码，限制为 16777216 像素以内，复用第 3 项的计数器。
2. 在 `scripts/audit-sprites.ts` 按输入顺序每行输出一份 JSON。--binary 检查半透明，--colors N 限制可见 RGB 数，--seamless 仅用于要求对边完全相等的瓦片。
3. 失败继续处理剩余文件，整批退出码为 1。保留 SHA-256 便于同条件对比。图集边缘不同不等于无法平铺，禁止默认启用硬阈值。

## 验收

```sh
bun test raster-audit.test
bun scripts/audit-sprites.ts demos/yimu-xiantian/assets/down.png demos/gangtie-yujin/assets/B001.png demos/demo-03/assets/atlas.png
```

实测三个游戏素材，损坏文件和超标输入失败，合法输入结果可重复。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

模型盲评和历史趋势。
