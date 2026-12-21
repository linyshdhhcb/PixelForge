# 一亩仙田 · V7

双击 [index.html](index.html) 即可离线游玩。游戏内嵌素材，不依赖 PixelForge 服务或数据库。

## 继续原存档

从 PixelForge 仓库根目录运行以下命令。只需 Python 3。

    python -m http.server 7316 --bind 127.0.0.1 --directory demos

- [正式游戏](http://127.0.0.1:7316/yimu-xiantian/) 使用当前浏览器的本地存储，键名为 taoxi.demo.1。沿用同一浏览器、协议、主机和端口即可读取旧进度。直接打开本地文件或改用 localhost 会切换存储环境。
- [练习模式](http://127.0.0.1:7316/yimu-xiantian/?trial=1) 自带药材，刷新重置。
- [渡劫试炼](http://127.0.0.1:7316/yimu-xiantian/?dao=1) 从第一次引雷前开始，独立于正式存档。

点击地图自动寻路，或用 WASD 移动、E 互动。按 1–5 选工具和种子，B 打开背包，M 前往坊市，R 打开修行录，H 查阅手记。

## 源码与构建

- src 保存页面模板、样式、游戏逻辑和地图布局。
- assets 保存运行时 PNG，assets/source 保存可编辑的 Aseprite 素材与界面绘制脚本，motion 子目录保留工作台原始动画。
- preview 保存 V7 截图及各阶段玩法演示。早期演示中的界面可能与当前版本不同。
- index.html 是单文件构建产物。修改源码或素材后用 Node.js 重新构建，无需安装 npm 包。

从仓库根目录执行：

    node demos/yimu-xiantian/build.cjs
    node demos/yimu-xiantian/tests/economy.cjs
    node demos/yimu-xiantian/tests/cultivation.cjs

浏览器测试复用 web 的 Playwright 依赖和浏览器配置，需要 Bun、Python 3、Chromium 和 WebKit。测试会在 7317 上启动独立服务。

    bun run --cwd web test:e2e --config ../demos/yimu-xiantian/tests/playwright.config.cjs

![主界面](preview/ui-main.jpg)

