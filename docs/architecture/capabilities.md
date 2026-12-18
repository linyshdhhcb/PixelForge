# Tested capabilities • 18 December 2026

[English](../../README.md) · [简体中文](../../README.zh-CN.md) · [Verification](../development/testing.md)

The original reports are archived locally. The scores below belong to their dated test sets. Model responses and planning instructions can change. The current build has separate end-to-end checks. A passing file check alone says nothing about how good an asset looks.

| Evidence | What was tested | Boundary |
| --- | --- | --- |
| 01 Baseline (archived) | 20 technical passes, 17 usable | Fixed briefs |
| 02 Stills (archived) | 5 wins, 2 draws, 1 loss, 8/8 usable | Pixelbolt and Aseprite, including a silhouette regression |
| 03 Motion (archived) | 7 wins, 4 draws, 1 loss, 10/12 usable | A3 failed usability on both routes |
| 04 Visual review (archived) | Preserved 8/8 originals | Controlled corrections, separate reviewer configuration |
| 05 Revision (archived) | 8/8 edits, 231 frames checked | Compatible source recipes, manual adoption |
| 06 Style (archived) | 24/24 group assignments, 10/12 usable | Project references require rights |
| 07 Characters (archived) | 13/13 submitted cases | Fixed directions, actions and outfit changes |
| 08 Sets (archived) | 12/12 affected updates, 0 extra | Two 23-item sets |
| 09 Scenes (archived) | 88/88 browser replay checks | Supported interactive scenes |
| 10 Runtime (archived) | Godot 4.3 desktop F5, movement, interaction, cast and reopen | No Unity exporter claim |
| 11 Starter (archived) | 277/277 revision checks including two bindings | Offline after dependencies install, replay uses indexed pixels |
| 12 Candidate (archived) | Windows 11 and Debian container. DeepSeek and Codex generated and edited the same brief | No macOS or Linux GUI certification. Independent first-use trials pending |

The [offline page](../media/index.html) measures one licensed 48-frame export. Historical blind comparisons used visual models, with recognition before revealing briefs and a third vote for conflicting preferences. The prices for these accounts are unknown. No extrapolation to unseen styles.

## Opt-in routes

Edit the local environment before restarting. See [configuration](../../.env.example) for current defaults. Existing approved files and the installed demo can be viewed with these features off.

| Feature | Environment setting |
| --- | --- |
| Structured props and conversational revisions | `PIXELFORGE_STRUCTURED_STILLS=1`, `PIXELFORGE_CONVERSATION_EDITS=1` |
| Directed timing and character consistency | `PIXELFORGE_DIRECTED_MOTION=1`, `PIXELFORGE_CHARACTER_IDENTITY=1` |
| Revision sets and scene testing | `PIXELFORGE_REVISION_SETS=1`, `PIXELFORGE_SCENE_PREVIEW=1` |
| New Godot scene bundles | `PIXELFORGE_GODOT_SCENE=1`, requires a valid adopted scene |
| Visual review | Configure the review engines and executable in the local environment |

Use Pixelbolt without Aseprite. Install a licensed Aseprite separately for native layered files. Godot is required only for running its project. A logged-in ACP program can run without an OpenAI key. Built-in model generation requires a configured compatible endpoint. An optional image provider is separate.
