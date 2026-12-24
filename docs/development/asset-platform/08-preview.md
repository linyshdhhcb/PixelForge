# 8. 游戏实机预览

## Agent 执行条件

先核对[总表](README.md)和上一批验收记录。从动作集、demos/yimu-xiantian/assets开始，复用已有合同与测试工具。

## 交付

提供离线角色测试场，键盘移动并检查方向和动画，复用采样函数。

## 实施顺序与约束

1. 运行 `bun run preview:motion`，打开 `artifacts/qa/motion-preview.html`。用 WASD 或屏幕按钮切换朝向，暂停后逐帧核对脚底十字标记。双方向键测试斜向。
2. 自有图集用 `bun scripts/preview-motion.ts path/to/manifest.json`。使用 preview/1 清单，clips 数组包含 N、E、S、W 每方向的 walk 和 idle。八向模式再补齐 NE、SE、SW、NW。每段可用 anchors 覆盖各帧的 pivot。PNG 仅从清单目录或其子目录读取。
3. 自定义图集仍使用仙田背景。打包结果内嵌 PNG，重跑会更新同一预览文件。导出前确认所选图片可以分享。入口位于 `tools/motion-preview/`，构建入口是 `scripts/preview-motion.ts`。

单段示例，需按上述规则补齐其他段

```json
{"action":"walk","direction":"E","file":"east.png","pivot":[16,30],"frames":[{"name":"step","rect":[0,0,32,32],"durationMs":125}]}
```

## 验收

```sh
bun test motion-pack.test
bun run test:motion
bun run test:xiantian --workers=1
python demos/test_combat_motion.py
```

实际素材验证移动、停止、朝向和离线使用，回归三个游戏。在隔离环境执行相应 Bun 测试，记录实际结果。失败时保留复现输入，停止进入下一批。回滚时仅撤销本批接入点，保留历史修订和文件。

## 后续扩展

战斗、地图及性能测试场。
