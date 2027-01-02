<!-- Generated from tools/readme/template.md.in and tools/readme/translations.json with bun run docs:write -->
[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Русский](README.ru.md)

[Documentation](docs/README.md) · [Tested scope](docs/architecture/capabilities.md) · [Changelog](CHANGELOG.md)

<p align="center">
  <img src="web/public/home/mark.svg" width="104" height="104" alt="PixelForge" />
</p>

<h1 align="center">PixelForge</h1>

**PixelForge** lets you ask **Codex, Claude Code or OpenCode** on your computer to make game art through **ACP**. Describe a 2D sprite, a character animation, a spell effect or a 3D voxel model. You can also connect your own LLM API or draw by hand in the open-source pixel editor.

![PixelForge pixel art forge with a farm, a mech and a dungeon knight](docs/media/banner.png)

<p align="center">
  <a href="#connect-a-local-agent-via-acp">Connect via ACP</a> · <a href="https://linyshdhhcb.github.io/PixelForge/">Try PixelForge online</a> · <a href="https://linyshdhhcb.github.io/PixelForge/en/guide/">Pixel art tutorial</a> · <a href="https://github.com/linyshdhhcb/PixelForge/releases/download/v0.3.6/PixelForge_0.3.6_x64-setup.exe">Download for Windows x64</a> · <a href="#quick-start">Run from source</a> · <a href="#features">Compare editions</a>
</p>

<p align="center">
  <a href="web/package.json"><img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-111827?style=flat-square&amp;logo=nextdotjs" /></a>
  <a href="package.json"><img alt="TypeScript 6" src="https://img.shields.io/badge/TypeScript-6-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" /></a>
  <a href="package.json"><img alt="Bun 1.4" src="https://img.shields.io/badge/Bun-1.4-25222A?style=flat-square&amp;logo=bun" /></a>
  <a href="package.json"><img alt="Fastify 5" src="https://img.shields.io/badge/Fastify-5-263242?style=flat-square&amp;logo=fastify" /></a>
  <a href="src/server/db"><img alt="SQLite" src="https://img.shields.io/badge/SQLite-Catalog-0F80CC?style=flat-square&amp;logo=sqlite" /></a>
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/License-MIT-1F947C?style=flat-square" /></a>
</p>

## Connect a local Agent via ACP

Use the **Windows app** or [run from source](#quick-start). The hosted demo cannot launch programs on your computer. [ACP (Agent Client Protocol)](https://agentclientprotocol.com/get-started/introduction) lets PixelForge send your request to an Agent and turn its drawing instructions into game assets.

First, sign in to the Agent you want to use and check that it can answer a prompt on its own. Pick **one** of the setups below.

| Agent | What to install | Executable | Arguments |
| --- | --- | --- | --- |
| Codex | [Codex ACP adapter](https://github.com/agentclientprotocol/codex-acp) | `codex-acp` | Leave blank |
| Claude Code | [Claude Agent ACP adapter](https://github.com/agentclientprotocol/claude-agent-acp) | `claude-agent-acp` | Leave blank |
| OpenCode | [OpenCode CLI includes ACP](https://opencode.ai/docs/acp/) | `opencode` | `acp` |

1. Open **Models and Agent** → **Local Agent** → **Find installed Agents**. Click **Use** next to your Agent.
2. **Missing from the list?** Choose **Open ACP Registry**, search for the adapter and click **Install** if available. Only install software you trust. It runs with your user account’s permissions.
3. Click **Test ACP connection**, then **Save Agent** once the test passes. PixelForge uses the Agent’s account. You can skip the Chat API fields. Testing and generating may use your quota or incur charges.
4. Back on Home, try “Draw a 32×32 pixel treasure chest with a gold lock on a transparent background.” Click **Create project**. In the workbench, try “Open the lid but keep the lock gold.” Compare the versions before approving the change.

**ACP or MCP?** Use ACP when you want PixelForge to call your Agent. Use MCP when you want to call PixelForge tools from inside the Agent.

**Manual setup.** Choose **Enter a custom command**, give the Agent a name and use the table above. For OpenCode, put `opencode` in the command field and `acp` on its own line in the arguments field. On Windows use the full path to the `.exe`. For a JavaScript adapter, enter `node` as the command and the script path as the first argument. If the test fails, check the login and make sure the Agent supports ACP v1 and tool calls.

**Prefer your own API?** Select **Built-in Agent** and click **Save Agent**. Under **Chat / Coding model**, enter your provider, Base URL, Model ID and API key. Click **Test connection**, then **Save model**. To draw without AI, choose **Free draw** on Home.

## Samples and languages

**8 sample projects and 979 downloadable assets, including 510 animations and 469 stills.** The library groups stages of the same skill together, showing 911 cards in all. The [starter manifest](starter/manifest.json) includes 68 stage assets in the total and lists 1969 distinct media objects.

**Interface language** · On the web, in the Windows app (v0.3.6) and when running from source, use the toolbar to switch between Simplified Chinese, English, Japanese, Korean, Spanish, Brazilian Portuguese and Russian. PixelForge initially uses your browser’s preferred language. The browser saves your choice for this site. You may need to select it again after restarting the Windows app. Your text stays unchanged. For the five new languages, generation uses the English planning setting.

## Draw and animate without an API key

Choose **Free draw** on the home page. Start on a transparent 32 × 32 canvas or switch to 16, 64 or 128 px. Each size has its own draft in this browser. Clearing site data removes these drafts.

Draw on separate layers. Duplicate a frame, turn on onion skinning and move the next pose a few pixels. Adjust the frame duration, then export a PNG, an animated PNG (APNG) or a sprite sheet.

**Project editing on Windows and from source.** Open Retouch on a project asset. Save project keeps editable layers and frames on the local server. For effects, rename and reorder stages, move frames between stages and assign event triggers. Save a candidate and approve it to preview the full animation or individual stages in the library. Choose Edit animation to resume.

## Do I need an API key?

You can [browse and download sample assets](https://linyshdhhcb.github.io/PixelForge/library/), [play three games](#play-the-games) and [download the Godot 4.3 demo](https://linyshdhhcb.github.io/PixelForge/starter/) without a key.

- **Generate in the browser** · Bring your own API key for an OpenAI-compatible Chat service. The model writes drawing commands and PixelBolt renders 1–4 static PNGs per batch in your browser. [Browser setup and deployment](docs/pages.md)
- **Generate locally** · Install the [Windows app](desktop/README.md) or [self-host PixelForge](#quick-start). Configure a Chat/Coding model or use a signed-in local ACP agent. An image model is optional.

## From a brief to a revision

- **Before generating** · In the local workspace, check the asset type, expected cost and 3D availability before confirming a run.
- **When a run stops** · After a local connection drops, reload the same tab to check for an existing task before retrying. In the browser demo, keep the tab open without reloading. Download successful images and retry only the listed failures.
- **Before exporting** · Compare two revisions in the library, highlight changed pixels and inspect a region at native resolution. For 3D assets, download the model package to get VOX and GLB files.

## 3D voxel showcase

[Download voxel models and learn which files to use for 2D and 3D games](https://linyshdhhcb.github.io/PixelForge/en/voxel/)

In a new local workspace, open **Library → 3D 体素 · 造物工坊**. Select a model to rotate it, inspect its slices or download GLB, VOX and a ZIP with all eight views. The silent OBS recordings show the browser workflow with waiting time shortened.

| Red sports car | Twin-engine fighter | Teal-roof cottage |
| :---: | :---: | :---: |
| ![Red sports car · 360°](docs/media/voxel/roadster.gif) | ![Twin-engine fighter · 360°](docs/media/voxel/fighter.gif) | ![Teal-roof cottage · 360°](docs/media/voxel/cottage.gif) |
| [Watch generation](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.mp4) · [Download ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/roadster.zip) | [Watch generation](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.mp4) · [Download ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/fighter.zip) | [Watch generation](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.mp4) · [Download ZIP](https://linyshdhhcb.github.io/PixelForge/voxel/cottage.zip) |

<details>
<summary>Eight-view sprite sheets</summary>

**Red sports car**

![Red sports car](docs/media/voxel/roadster.png)

**Twin-engine fighter**

![Twin-engine fighter](docs/media/voxel/fighter.png)

**Teal-roof cottage**

![Teal-roof cottage](docs/media/voxel/cottage.png)

</details>

## Play the games

Watch the one-minute videos here or play with a keyboard and mouse. The silent OBS recordings use scripted inputs and selected encounters.

### Yimu Xiantian

Farm, brew elixirs and cultivate · [**Play**](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/) · [Original MP4](https://linyshdhhcb.github.io/PixelForge/games/yimu-xiantian/gameplay.mp4)

![Yimu Xiantian sprites, crops and tools](docs/media/yimu-xiantian-assets.png)

https://github.com/user-attachments/assets/3d12730e-0b06-4972-8602-a385bac27fb4

### Steel Embers

Build turrets and fight the swarm · [**Play**](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/) · [Original MP4](https://linyshdhhcb.github.io/PixelForge/games/gangtie-yujin/gameplay.mp4)

![Steel Embers mech, enemies and weapons](docs/media/gangtie-yujin-assets.png)

https://github.com/user-attachments/assets/5d3ad41c-4d8d-4361-b5e4-aeee84b23995

### Abyss Blade

Fight through ten dungeon floors · [**Play**](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/) · [Original MP4](https://linyshdhhcb.github.io/PixelForge/games/shenyuan-mojian/gameplay.mp4)

![Abyss Blade hero, guardians and gear](docs/media/shenyuan-mojian-assets.png)

https://github.com/user-attachments/assets/c5522e49-b1a3-49d1-b951-5b43f518eb0f

## PixelForge workspace

| Home | Model settings (example values) |
|:---:|:---:|
| [![Create a project from a brief or template](docs/media/home.png)](docs/media/home.png) | [![Model settings (example values)](docs/media/models.png)](docs/media/models.png) |

| Project overview | Agent workbench |
|:---:|:---:|
| [![Project overview](docs/media/workbench.png)](docs/media/workbench.png) | [![Agent workbench](docs/media/agent.png)](docs/media/agent.png) |

| Asset library | Asset details and animation frames |
|:---:|:---:|
| [![Asset library](docs/media/library.png)](docs/media/library.png) | [![Asset details and animation frames](docs/media/detail.png)](docs/media/detail.png) |

## Features

| Feature | Browser | Local workspace |
| --- | --- | --- |
| Free draw | Layers, frame animation, PNG, APNG and sprite sheets | Layers, frame animation, PNG, APNG and sprite sheets |
| Games | Play all three demos without a key | Run the same games from local files |
| Try a sample | Local only | Edit a sprite, play an animation or rotate a voxel model without setting up a model provider |
| Asset library | Search samples, preview animations and download assets | Also manage generated assets and inspect revisions |
| Models | Bring your own OpenAI-compatible Chat API key | Chat, Coding, optional Image model and local ACP agents |
| PixelBolt generation | 1–4 static PNGs per batch, from 16 × 16 to 64 × 64 | Sprites, animation frames and autotiles |
| 3D voxels (experimental) | Available in the local workspace | Stack pixel slices, rotate and export GLB, VOX and PNG |
| Projects | Create projects, append assets and delete batches | Plan batches, check quality, retry tasks and compare revisions |
| Agent workbench | Local only | Create sprites, animations and voxel assets on the canvas. Open Workflow tools for the six project views, then return with Agent workbench. Approve validated voxel edits before downloading. |
| Canvas and retouch | Local workspace | Arrange assets on the canvas. Edit layers, frames, VFX stages and events in Retouch. Save a project or submit a candidate for approval. |
| Advanced tools | Preview existing animations and effects | Aseprite layers, skeletal animation, effects and tilemaps |
| Export and reuse | Save generated PNGs, download sample recipes and the Godot demo | Import recipes, package approved revisions and export eligible scenes to Godot |
| Storage | IndexedDB in the current browser | Local SQLite database and asset files |
| Developer tools | Requires the local service | MCP, CLI and SDK |

**Generate online** · [Configure Chat](https://linyshdhhcb.github.io/PixelForge/settings/), save and select **Open projects** in the same tab. Name your project, describe the sprites and generate. Click a preview to download the PNG.

The browser sends your key and prompt directly to the selected service. Use a restricted key and a trusted HTTPS endpoint that supports CORS. Testing and generation may incur charges. Refreshing clears the key. Download your assets before clearing site data, which deletes [browser projects](https://linyshdhhcb.github.io/PixelForge/studio/).

## Quick start

Install Git, Node.js 20.9+ and Bun 1.4.5+. Open a new terminal.

```sh
git clone https://github.com/linyshdhhcb/PixelForge.git
cd PixelForge
node scripts/pixelforge.mjs setup
```

[Home](http://127.0.0.1:3001/) · [Library](http://127.0.0.1:3001/library) · [Play the demo](http://127.0.0.1:3001/starter)

In the local workspace, select **Try a sample** on Home or in an empty Agent workbench. You can edit the 32 × 32 watering can from *Yimu Xiantian* without a model. Recolor it warm orange or ice blue in one click, draw individual pixels, undo or redo a change, or restore the original.

- **Animation** plays a four-frame idle cycle. Step through it, download the strip or edit a copy of one frame. The original strip stays unchanged.
- **3D voxel** opens eight views of a cottage. Select **3D model** to rotate and zoom with WebGL 2. Without it, use the eight views or download the original ZIP with VOX and GLB files.

Download your edited PNG before changing samples or closing the window. Samples never write to your project.

No key is required to browse, play or download samples. Setup seeds a new workspace only. Set `PIXELFORGE_STARTER_DATA=0` before first launch to start empty.

Switch languages in the header. Walk up to the gate to activate the portal or press Space to cast. Use touch controls on mobile. To run in Godot 4.3, extract the example, open `project.godot` and press F5.

![Dungeon portal at actual speed](docs/media/desktop-chime.gif) **64 × 64 · 6 frames · 0.6 s**

[Mobile](docs/media/mobile-scene.png) · [Godot project](starter/godot.zip) · [Offline gallery (open locally)](docs/media/index.html)

## Create your first asset

1. In Models and Agent, configure an OpenAI-compatible Chat/Coding model or select a signed-in local ACP agent. An Image provider is optional.
2. On Home, choose **Start with a template** or type the brief below. Selecting a template only fills the editor. Review the usage note, then click **Create project**. In **Options**, check **Review plan first** to inspect variants before drawing. Planning may incur charges.

   > Draw a 32×32 brass lantern for a top-down fantasy game. Use a transparent background, upper-left light, a distinct handle and a warm amber core.

3. Watch the agent plan, render and check results in the workbench. Try “Add verdigris to the base, preserve the handle.” Compare revisions before adopting a candidate.
4. Inspect results in Review. Download the accepted revision from Delivery as a single file or package. For eligible scenes check placement before exporting to Godot.

In the local Delivery page, preview the portable ZIP to check sizes, runtime dependencies and any missing files. Select **Godot characters and items** for character bases, clips and items, or **Playable Godot project** for an approved scene. On Windows, unzip to a short path before opening the project. For VOX and GLB, use the individual voxel ZIP. The portable ZIP includes only the cover of a voxel asset.

If your brief asks for a voxel model while 2D is selected, choose **Switch to 3D**. This keeps your text and starts no job. Check **Options** for grid and frame size or keep the defaults. Select **Create project** when ready. In the workbench, **Export** offers the complete voxel ZIP by default. For a flat image, describe a 2D voxel-style sprite.

Before sending, check the requested output and model usage next to the prompt. Quick edits fill in a draft. Check the revision and choose Edit to submit. In Details, switch between approved revisions to preview or download a specific file. Approve a candidate before exporting it.

In the local workspace, choose **Make idle animation** on an approved 64 × 64 standing sprite. Open **Details** on mobile. Click the chin or helmet edge to place the guide, check the facing, dominant hand and identifying feature, then approve the design. Confirm again for a four-frame breathing loop. After approval, download the GIF or PNG sheet directly. This edit runs on your device without model calls. Use a transparent background and leave at least one empty row above the head.

With `PIXELFORGE_VOXEL=1` in local Agent mode, select an approved single PNG and choose **Make a static voxel model**. The sprite needs a transparent background, one connected shape and at least two colors. Adjust depth, edges and back colors. This local tool estimates the hidden surfaces from the front silhouette without sending the image to a model. Check the eight views, rotate the candidate, then approve it to edit slices or download the voxel ZIP. The result is a static object with no rig or animation.

Choose a frame or angle before adding an animation or voxel to the canvas. Closing Retouch restores your selected layer, zoom and undo history. Approving an edit keeps existing layers on their original revision. The exported transparent PNG excludes the reference background.

If the workbench cannot confirm a submission, check the job history before retrying. With session storage available, reloading the same tab restores the unconfirmed creation brief for that project without sending it again.

## Experimental 3D voxels

Generate a single static prop, weapon, plant, building or character. Windows Desktop bundles Python. 3D is enabled by default on Windows Desktop. Source builds need Python 3.10+ on PATH. Configure a Chat/Coding model or local ACP agent. No Image model or GPU inference is required. Model calls and retries can incur charges.

For source installations only, run these commands in the same PowerShell window.

```powershell
$env:PIXELFORGE_VOXEL = "1"
node scripts/pixelforge.mjs restart
```

Choose 3D voxel on Home or in the workbench and describe a single subject. Inspect eight angles in the library, expand Explore slices to rotate and change spacing, or download the voxel ZIP for VOX, GLB, the bottom-first PNG strip, atlas, cover, recipe and metadata. The project ZIP includes only the cover. In Agent, open Slices on an approved editable model, paint or erase on one layer, preview all eight directions and approve the new revision. Existing revisions retain their original files.

Check proportions and details before shipping. Automatic checks cover file integrity and connectivity. Animation, batch creation and scene export remain unsupported. [Workflow and test notes](docs/development/voxel/README.md)

## Technical highlights

- **Planning** · The variant compiler checks directions, actions, stages and dependencies. Long lists split into batches automatically. Independent jobs run concurrently and dependent jobs wait for upstream checks.
- **Recovery** · Workers use leases and checkpoints. Plans pin engine versions for retries. Rerun affected parts and trace API and worker logs by trace ID.
- **Revisions** · Keep prior results, compare candidates and deliver a consistent set of approved revisions. The library plays full skill animations and exposes individual stages in details.
- **Portable recipes** · Inspect an asset’s recipe and import the ZIP from Home into a separate project. The package contains indexed pixels, palette, frame rectangles, timing, dependencies and a PNG preview. It excludes private engine commands. Reimport reuses the copy.

[Download the portal recipe](docs/media/desktop-recipe.zip)

![Recipe inspector](docs/media/desktop-recipe.png)

## Generation engines

| Route | Role |
| --- | --- |
| [Pixelbolt](src/server/generation/engines/registry.ts) | Rasterize agent geometry and keyframes for sprites, animation and autotiles. |
| Aseprite | Optional native layers and editable source files. |
| [OpenBone](src/server/generation/engines/animation/agent-rig.ts) | Validate rigs, layers and timelines and sample preview frames. |
| [PixelFX](src/server/generation/engines/pixelfx/pixelfx.ts) | Package stages rendered with Pixelbolt into a full effect. |
| [PixelForge Tilemap](src/server/generation/engines/map/agent-map.ts) | Compose maps from grids, roads, tiles and placed objects. |
| [Image Provider](src/server/generation/engines/image-engine.ts) | Normalize stills from an independent image model. |
| [PPAE](src/server/generation/engines/ppae/ppae-raster.ts) | Pack animation sheets. Earlier PPAE characters and WFC layouts are legacy fixtures. |

### Aseprite

Install Aseprite on the worker host via PATH or set `PIXELFORGE_ASEPRITE_PATH` and restart. Select Aseprite on Home or set the next plan’s preference in Scope. A headless save probe gates 32×32 and 64×64 still props, icons and ordinary prop animations. Download the matching `.aseprite` revision from Library or Delivery.

Optional visual review uses signed-in Codex on PATH or `PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH`. Plans budget one creation and one review per item. The worker saves a validated draft before reviewing keyframes. Local edits must pass native checks. Interrupted reviews can fall back to the draft.

### DeepSeek + Pixelbolt

DeepSeek writes drawing commands. Set `PIXELFORGE_DEEPSEEK_ART_REFERENCES=true` in `.env` and restart to search local recipes, try prop examples on the target canvas and check moving parts in character actions. The example enables it, omission disables it.

[References](resources/pixelbolt-art/README.md) · [Library](resources/pixelbolt-art/library/README.md)

## Stack

| Layer | Components |
| --- | --- |
| Web | Next.js 16, React 19, TypeScript 6, Radix UI |
| API | Bun, Fastify 5, Zod 4 |
| Agent | Pi Coding Agent SDK, ACP, PixelForge Asset Harness |
| Storage and jobs | SQLite, SHA-256 CAS, Worker |
| Media | Sharp, fast-png, PNG, GIF, WebP, JPEG, SVG |
| Testing | Bun Test, Playwright (Chromium, WebKit) |

### MCP, CLI & SDK

Use the MCP page to copy local stdio settings for Codex or Claude Code. The CLI and SDK share the Web production API. Replace `prj_PROJECT` with your project ID. [TypeScript SDK](src/client/index.ts)

```sh
bun run cli prj_local starter.info
bun run cli prj_PROJECT project.describe
```

## Repository layout

```text
PixelForge/
├─ web/         app/  features/  shared/  public/  e2e/
├─ src/
│  ├─ agent/    Planning and sessions
│  ├─ client/   CLI, MCP, SDK
│  ├─ contracts/
│  ├─ domain/   Variant compiler
│  ├─ server/   api/  catalog/  db/  generation/  jobs/  release/  storage/
│  └─ worker/
├─ schemas/     JSON Schema
├─ starter/     Seed SQL, media and example scene
├─ resources/   Drawing references
├─ vendor/      Third-party components
├─ scripts/     Services and migrations
├─ tests/       benchmarks/  fixtures/  integration/
├─ tools/       design/  readme/
└─ docs/        architecture/  development/  guides/  media/
```

## Operations

```sh
node scripts/pixelforge.mjs doctor
node scripts/pixelforge.mjs start
node scripts/pixelforge.mjs status
node scripts/pixelforge.mjs restart
node scripts/pixelforge.mjs stop
```

- Match `PIXELFORGE_API_ORIGIN` to `PORT` (API 3000). Web uses `PIXELFORGE_WEB_PORT` (3001). [Health](http://127.0.0.1:3000/api/v1/health)
- API and worker share `PIXELFORGE_DATA_DIR` (`data/`). Set parallelism with `PIXELFORGE_GENERATION_CONCURRENCY` and the Bun path with `PIXELFORGE_BUN`.
- Check `.pixelforge/launcher.log` and `logs/yyyy-mm-dd/local-*.log`. Override the log directory with `PIXELFORGE_LOG_DIR`.

[Environment](.env.example) · [Upgrade and rollback](docs/guides/operations.md)

## Contributing

Report reproducible prompts, job status and redacted errors. Edit the shared template and translations, then regenerate all languages. When replacing the starter, update its pinned digest and verify first launch and restart with an empty database.

```sh
bun run docs:write
bun run check
bun run --cwd web playwright install chromium webkit
bun run --cwd web test:e2e
bun run --cwd web test:hmr
```

[Issues](https://github.com/linyshdhhcb/PixelForge/issues) · [Guide](CONTRIBUTING.md) · [Testing](docs/development/testing.md) · [Starter manifest](starter/manifest.json) · [Security](SECURITY.md)

## License

[MIT](LICENSE) · [Third-party and sample terms](THIRD_PARTY_NOTICES.md)
