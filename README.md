<p align="center"><img src="web/public/home/mark.svg" width="80" height="80" alt="PixelForge pixel cat"></p>

# PixelForge

**English** · [简体中文](README.zh-CN.md#本地启动) · [Evidence & limits](docs/release/capabilities.md) · [Changelog](CHANGELOG.md)

Turn a brief into pixel art you can inspect, revise and use in a game. PixelForge plans related assets, runs independent jobs in parallel, checks each result and tracks the exact revisions that ship together. Use the local Web app, CLI, TypeScript SDK or MCP.

## Quick start

From a checkout with Node.js 20.9+ and Bun 1.4.5+, run

```sh
node scripts/pixelforge.mjs setup
```

[![Firefly chime at actual speed](docs/release/media/desktop-chime.gif)](docs/release/media/desktop-chime.gif)
**No model key needed to play.** Open [the local scene](http://127.0.0.1:3001/starter), switch to EN, walk up to the shop, ring the bell or press Space to cast. On touch screens use the on-screen controls. Open the chime and save its animation. Extract the [Godot 4.3 demo](starter/godot.zip), open `project.godot` and press F5.

![Cangchaofang running in PixelForge](docs/release/media/desktop-scene.png)

[Download the recipe](docs/release/media/desktop-recipe.zip) · [Mobile view](docs/release/media/mobile-scene.png) · [Godot in action](docs/release/media/godot.png) · [Offline comparison](docs/release/index.html) (open locally)

The fresh workspace contains **32 projects and 178 downloadable assets**, including 150 animated and 28 static items. The library folds 80 stages into 98 cards. The pack has 375 unique media objects including 15 editable source files. Two internal bindings are excluded from the asset count. Set `PIXELFORGE_STARTER_DATA=0` before the first setup to start empty. Upgrades leave existing workspaces intact.

## Create and revise

1. Open [Home](http://127.0.0.1:3001/). In model settings configure a compatible chat model for the built-in Pi Agent or select a signed-in local ACP Agent. Generation and edits can consume provider quota.
2. For a tested route, select Pixelbolt and ask for “One static 32 × 32 transparent celadon travel flask with a cork stopper, gold collar and a highlight from the upper left.” Watch planning, drawing and checks in the workbench.
3. With [structured stills and conversation edits](docs/release/capabilities.md) enabled, ask “Change only the cork to red. Preserve the flask and collar.” Compare the candidate with the original before adopting it. The original remains downloadable.
4. Download the approved PNG or use an animated asset to export a GIF, sheet and timing data. For a complete scene, check the approved set in the scene preview before building a Godot project. The supplied playable scene is a separate example.

![Inspect the approved chime recipe](docs/release/media/desktop-recipe.png)

A recipe ZIP carries indexed pixels, frame rectangles, timings, dependencies and a PNG preview. Import it from Home to replay it in a separate project. Editable native layers require the Aseprite route and a compatible local installation.

## Architecture

| Area | Implementation |
| --- | --- |
| Web | Next.js, React, TypeScript, Radix UI, Chinese and English |
| API and jobs | Bun, Fastify, SQLite, content-addressed blobs and resumable workers |
| Agents | Pi Coding Agent SDK, local ACP, validated intent and dependency-aware variant plans |
| Rendering | Pixelbolt, optional Aseprite, OpenBone rigs, PixelFX, tilemaps and PPAE packing utilities |
| Delivery | PNG, GIF, sheets, versioned recipes, portable ZIP and eligible Godot scenes |

```text
src/agent          planning and model sessions
src/contracts      validated data and tool protocols
src/domain         compilation, constraints and scene playback
src/server         catalog, generation, workers and exports
src/client         TypeScript client
web/               application and Playwright tests
starter/           pinned sample media, database and scene
scripts/           local services and verification
docs/              plans, test records and offline demo
```

Use the MCP page for local stdio configuration. After setup try `bun run cli prj_local starter.info` or the [shared SDK](src/client/index.ts). See [service commands, upgrade and rollback](docs/release/operations.md), [contribution guide](CONTRIBUTING.md), [security](SECURITY.md) and [third-party and sample terms](THIRD_PARTY_NOTICES.md). PixelForge code is released under [MIT](LICENSE).
