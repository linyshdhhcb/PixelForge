# Godot 4 静态体素互操作验收

本检查仅面向 PixelForge 本地生成的成对 GLB 和 VOX，不接收网络地址或外部上传文件。无需新增应用依赖。使用官方 Godot 4.5.1 桌面编辑器的控制台程序，全程加 `--headless`。下面在仓库根目录运行 PowerShell，`GODOT4` 指向本机可信的控制台可执行文件。

## 运行时导入

```powershell
$godot = $env:GODOT4
$dir = (Get-Item -LiteralPath tests/benchmarks/voxel/godot).FullName
$model = (Get-Item -LiteralPath artifacts/qa/voxel/engine/A1/model.glb).FullName
& $godot --headless --path $dir --script verify.gd -- $model --a1
if ($LASTEXITCODE -ne 0) { throw "Godot import failed" }
```

只需传本地绝对 GLB 路径。脚本读取同目录同名 VOX。检查其它样件时移除 `--a1`。测试通过需同时看到一行 `PASS` 和退出码 0。运行时入口调用 `GLTFDocument.append_from_buffer`、`generate_scene`，再从真实的 `MeshInstance3D` 读取几何和材质。

## 编辑器导入

先通过上述运行时检查。用全新临时目录放两份模型副本，避免编辑器在原始交付目录旁生成导入文件。

```powershell
$tmp = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("pf-voxel-" + [guid]::NewGuid().ToString("N")))
Set-Content -LiteralPath (Join-Path $tmp.FullName "project.godot") -Value "config_version=5" -Encoding ascii
Copy-Item -LiteralPath $model,([IO.Path]::ChangeExtension($model,"vox")) -Destination $tmp.FullName
& $godot --headless --path $tmp.FullName --import
if ($LASTEXITCODE -ne 0) { throw "Editor import failed" }
& $godot --headless --path $tmp.FullName --script (Join-Path $dir "verify.gd") -- (Join-Path $tmp.FullName "model.glb") --a1 --packed
if ($LASTEXITCODE -ne 0) { throw "PackedScene verification failed" }
```

`--packed` 使用编辑器生成的 `PackedScene` 实例。必须看到 `"input":"PackedScene"`。两条路径都检查单个三角网格、线性顶点色参与材质、硬边法线和 Godot 顺时针正面。把导入顶点还原到 16 格/米、底面中心为原点的网格，独立解析 VOX v150 的 `(x, N−1−z, y)`，逐个外露单位面核对颜色与方位，再核对总面积与有向体积。默认导入压缩允许位置误差 0.002 格，每通道颜色容差约为 8 位值的一个量化级。A1 额外核对前锁和后铰链，以防两个文件同时翻转却互相吻合。

## B 阶段实测

Windows x64，Godot `4.5.1.stable.official.f62fdbde1`。运行时导入 8/8 通过，模型最小 Y 均为 0。A1 同时通过编辑器导入及 PackedScene 复读。结果应与本地 `artifacts/qa/voxel/engine/report.json` 对照。

| 样件 | 占用格 | 外露单位面 | 导入三角形 | 包围盒 X × Y × Z（米） |
|---|---:|---:|---:|---|
| A1 | 9674 | 3550 | 1342 | 1.5 × 1.4375 × 1.5 |
| A2 | 10950 | 3666 | 240 | 1.5 × 1.4375 × 1.5 |
| A3 | 7967 | 3310 | 1676 | 1.5 × 1.9375 × 1.5 |
| A4 | 8104 | 3328 | 1126 | 2 × 1.75 × 1.25 |
| A5 | 2356 | 1912 | 236 | 1 × 2 × 1 |
| A6 | 5530 | 3160 | 346 | 1.625 × 2 × 1.625 |
| A8 | 10584 | 6138 | 1472 | 2.75 × 3 × 1.375 |
| A10 | 17794 | 13946 | 1054 | 2.5625 × 3 × 2.5 |

A1 的 GLB SHA-256 为 `15706553134663e2567d8c7cbd6ba8c9ac37d18fce40084679182676b2463ad9`。金锁位于 +Z 的格子 (14,12,27)，铰链位于 −Z 的 (8,13,4)。四种临时副本对照都以退出码 1 拒绝，包括损坏 GLB 文件头、外部缓冲 URI、A1 GLB 配 A2 VOX、修改 VOX 的金色色板项。未执行图形界面截图、碰撞、动画或其它引擎版本验证。
