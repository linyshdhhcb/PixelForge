# PixelForge browser demo · 在线体验版

Open **Models and Agent** and enter a trusted HTTPS OpenAI-compatible base URL, Chat model ID and restricted API key. Save, then open Projects, name a project and describe 1–4 static sprites. PixelBolt renders PNGs in the browser. Use the same project name to append assets. Click a sprite to download. Samples and games require no key.

在 **模型与 Agent** 填写可信的 HTTPS 接口地址（例如以 /v1 结尾）、Chat 模型名及限额 API Key。保存后进入「项目」，填写项目名与需求，每批可生成 1–4 张静态 PNG。同名项目自动追加，点击图片下载。示例和试玩无需密钥。

You can visit other sections in the same tab during generation. Return to Projects to see progress or download completed images. Keep this tab open without reloading. If some drawings fail, **Retry failed** sends only the listed names to the configured model and may incur charges. Successful retries form a new batch. For missing or duplicate names, describe the items separately.

生成期间可在同一标签页切换站内栏目，回到「项目」查看进度或下载已完成的图片。请保持标签页打开，避免刷新。部分绘制失败时，「重试失败项」只把列出的名称发给当前模型，可能产生费用。重试成功的图片会单独成批。缺名或重名的素材请单独描述后生成。

The browser sends your prompt and key directly to the selected service. It must support Chat Completions and CORS for Authorization and Content-Type. Requests including tests may incur charges. Credentials stay in page memory until reload. Projects live in IndexedDB on this browser and origin only. Clearing site data removes them. Use the local app for Aseprite, imports and local agents.

浏览器直接向指定服务发送密钥和提示词。服务须支持 Chat Completions 及带 Authorization 和 Content-Type 的跨域访问。测试和生成可能计费。配置仅保留在页面内存中，刷新后需重填。项目只保存在当前浏览器的 IndexedDB 中，清除站点数据会删除项目。Aseprite、导入和本地 Agent 请使用本地版。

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

## Search and discovery · 搜索与引用

The [online demo](https://linyshdhhcb.github.io/PixelForge/) links to the [pixel art tutorial](https://linyshdhhcb.github.io/PixelForge/en/guide/) and [voxel downloads](https://linyshdhhcb.github.io/PixelForge/en/voxel/). Both articles are available in English and Simplified Chinese. The [sitemap](https://linyshdhhcb.github.io/PixelForge/sitemap.xml) lists public pages. The optional [llms.txt](https://linyshdhhcb.github.io/PixelForge/llms.txt) links to the source, license and sample inventory. Project, model settings and integration pages use `noindex`.

[在线版](https://linyshdhhcb.github.io/PixelForge/)提供中英文[像素画教程](https://linyshdhhcb.github.io/PixelForge/guide/)和[体素模型下载](https://linyshdhhcb.github.io/PixelForge/voxel/)。公开页面、分享信息和结构化数据由 `tools/pages/seo.mjs` 生成，教程正文在 `tools/pages/guides.mjs`。素材统计取自 `starter/manifest.json`。项目、模型设置和接入页面保留 `noindex`。

Run `bun run pages:build` and `bun run pages:test` after changes. The crawler test disables JavaScript, follows links from the homepage and checks canonical URLs, language alternates, structured data and downloads. GitHub hosts this project under `/PixelForge/`. A [robots.txt file applies at the host root](https://developers.google.com/search/docs/crawling-indexing/robots/create-robots-txt), outside this project's deployment path.

修改后运行上述构建和测试命令。测试会禁用 JavaScript，从首页检查公开页面能否通过普通链接访问，并核对规范网址、语言版本、结构化数据和下载。项目部署在子目录中，抓取规则由域名根目录的 `robots.txt` 管理。

## Google Search Console

Add the URL-prefix property `https://linyshdhhcb.github.io/PixelForge/` in [Search Console](https://search.google.com/search-console/). For HTML tag verification, put only the public tag's `content` value in the GitHub Actions repository variable `GOOGLE_SITE_VERIFICATION`. Run Pages again, verify ownership, and submit [sitemap.xml](https://linyshdhhcb.github.io/PixelForge/sitemap.xml). Keep the verification value configured.

在 Search Console 添加上述网址前缀资源。选择 HTML 标记验证，将标记中的 `content` 值填入仓库的 Actions 变量 `GOOGLE_SITE_VERIFICATION`。重新运行 Pages 工作流，通过验证后提交站点地图。请保留验证变量。
