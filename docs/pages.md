# PixelForge browser demo · 在线体验版

The demo uses the same home, library and playable scene as the local app. It reads only the official starter pack. You can browse animations, download artwork, recipes and the Godot project, or save a brief as text. Generation, editing, imports and agent settings require the local app. SVG downloads embed a PNG.

在线版复用本地首页、素材库和试玩场景。可切换语言、搜索筛选、播放动画、下载图片、配方包与 Godot 工程。首页提交按钮将需求保存为文本。生成、编辑、导入和 Agent 设置请使用[本地完整版](../README.zh-CN.md)。在线 SVG 内嵌 PNG。

## Preview · 本地预览

Run from the repository root with Node.js 24 and Bun 1.4.5. 在仓库根目录运行以下命令。

```sh
bun install --frozen-lockfile
bun run pages:build
bun run pages:preview
```

Open [localhost](http://127.0.0.1:3218/PixelForge/). The preview binds only to loopback. Stop it with Ctrl+C.

在浏览器中打开上面的本机地址。预览只监听本机，按 Ctrl+C 停止。构建会在临时目录初始化示例数据，输出到 `pages-dist/`，不会连接开发数据库或启动 Worker。

## Test · 浏览器测试

```sh
node web/node_modules/@playwright/test/cli.js install chromium --only-shell
bun run pages:test
```

## GitHub Pages

Private repositories can run the build and tests manually. After making the repository public, choose **Settings → Pages → Build and deployment → GitHub Actions**, then **Actions → Pages → Run workflow** on main. Successful pushes to main deploy automatically. Use the deployment URL in About and both READMEs after verifying the live site.

私有仓库可手动触发构建和测试，不上传站点或发布。仓库公开后，首次在 **Settings → Pages** 选择 **GitHub Actions** 作为来源，再从 **Actions → Pages** 对 main 手动运行一次。此后推送到 main 并通过测试即可自动部署。首次上线验证后，将部署网址填入 About 和双语 README 的入口。请通过 `tools/readme/template.md.in` 修改入口，再运行 `bun run docs:write`。

Expected project URL · 预计地址 `https://linyshdhhcb.github.io/PixelForge/`
