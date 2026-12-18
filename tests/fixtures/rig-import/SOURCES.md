# 骨骼导入验收样例

两个 GLB 与 Khronos glTF Sample Assets 提供的文件字节一致。样例用于复验蒙皮、动画导入和帧烘焙，许可证随对应文件保存。

| 样例 | 署名与授权 | 上游记录 |
| --- | --- | --- |
| `Fox.glb` | PixelMannen 建模（CC0 1.0），tomkranis 骨骼绑定与动画（CC BY 4.0），Asobo Studio 与 scurest 转换为 glTF（CC BY 4.0） | [Khronos Fox](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox) |
| `RiggedFigure.glb` | Cesium（CC BY 4.0） | [Khronos Rigged Figure](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/RiggedFigure) |

浏览器复验通过 `PIXELFORGE_RIG_PROOF` 指定本地 `Fox.glb`，并使用运行中的本地 API 和 Worker。
