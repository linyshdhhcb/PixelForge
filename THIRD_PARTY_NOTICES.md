# Third-party notices and sample rights

[MIT](LICENSE) covers the PixelForge contribution. Retain applicable license files and attributions when redistributing source or assets. Trademarks belong to their owners.

## Bundled components

- [ply2d](https://github.com/danielwh2/ply2d), version 0.1.1, Copyright (c) 2026 Daniel White. [MIT license](https://github.com/danielwh2/ply2d/blob/main/LICENSE). The permission and warranty terms in the repository [MIT text](LICENSE) apply to this notice as well.

- Backend ancestry includes [Pixel Studio](https://github.com/alanfrigo/pixel-studio), version 0.1.0 in the source checkout. Copyright (c) 2026 Alan Frigo. [Upstream MIT notice](https://raw.githubusercontent.com/alanfrigo/pixel-studio/main/LICENSE). The permission and warranty terms in the repository [MIT text](LICENSE) apply to this notice as well.
- [PixelFX runtime](vendor/pixelfx/README.md), Patch and Hugo Duprez, 0.3.1. Modified source subset, [MIT](vendor/pixelfx/LICENSE).
- [PPAE runtime](vendor/ppae/README.md), Mairon31, 0.2.0-alpha.1. Apache-2.0 license included in the vendored package. Retain it with the package.
- [Pixelbolt](https://github.com/skulitom/Pixelbolt) 0.23.0 and the [reference library](resources/pixelbolt-art/library/README.md). See [source commits and per-file restrictions](resources/pixelbolt-art/library/sources.json) and [archive hashes](resources/pixelbolt-art/library/packs/archives.json). Seven distributable archives include two Pixelbolt snapshots, Neon Voyage, selected FanZeros assets, Pocketbolt, Asset Curator (MIT subject to embedded notices), and muzzle-pixel-fx (CC0). Eight local-only sources are excluded. Preserve all embedded exceptions. The [local notice](resources/pixelbolt-art/upstream/LICENSE) matches the [pinned upstream file](https://raw.githubusercontent.com/skulitom/Pixelbolt/14805e63264908630597cdb8091ef6eb7d4e868f/LICENSE) after line-ending normalization.
- [Fonts](web/public/fonts/) are distributed under their adjacent SIL OFL 1.1 notices. The UI uses Inter, JetBrains Mono, Pixelify Sans and a [Noto Sans SC](https://github.com/google/fonts/tree/a85815a42757630ce188fdad368c2dfc444d4773/ofl/notosanssc) variable font [subset](tools/design/typography/subset-ui.py). The [Noto Sans SC license](web/public/fonts/noto-sans-sc-OFL.txt) accompanies the WOFF2 file.
- [Agent SVGs](web/public/icons/agents/) retain their embedded notices, including T3 Tools. [Workspace icons](web/public/icons/pixel/) have [editable sources](tools/design/icon-preview/). Product names and marks identify integrations.
- [Three.js](https://github.com/mrdoob/three.js/tree/r188) 0.188.0, including GLTFLoader and OrbitControls. Copyright © 2010-2026 three.js authors. The [MIT license](https://github.com/mrdoob/three.js/blob/r188/LICENSE) is included in the package.
- [Khronos GLB test sources and attribution](tests/fixtures/rig-import/SOURCES.md), [Fox terms](tests/fixtures/rig-import/Fox-LICENSE.md) and [Rigged Figure terms](tests/fixtures/rig-import/RiggedFigure-LICENSE.md) travel with the fixtures. Respect CC0 and CC BY 4.0 per contribution, including attribution for adapted work.

## Starter and other art

The [starter/2 manifest](starter/manifest.json) records the included demo under MIT. On 2026-12-18 the maintainer authorized distribution of the self-made Cangchaofang outputs, sanitized recipes and demo project under that license. The [demo captures](docs/media/) show the same sample. They exclude private sessions and input references. The older Qinglan Valley collection was already part of the repository starter. Retain its provenance for review. This grant does not cover user inputs, customer assets or third-party models. The current selection includes the approved flask outputs. Private evaluation sessions, earlier drafts and comparison reports are excluded. No Aseprite or Godot executable is bundled. No right to redistribute other designers’ reference art is implied.

## Installed dependencies

See [root](package.json), [Web](web/package.json) and [lockfile](bun.lock) for exact resolution. Installed packages carry their own notices. This is a source distribution. Recheck transitive notices before producing binaries.

| License | Direct dependencies checked on 2026-12-18 |
| --- | --- |
| MIT | Pi Coding Agent SDK 1.8.0, @gltf-transform/core 4.5.1, MCP SDK 1.32.2, OpenBone core/runtime 0.4.17, Pebbly aseprite-ai-artist 0.8.5, fast-png 8.0.0, Fastify 5.12.8, gl-matrix 3.4.4, Pixelbolt 0.23.0, TypeBox 1.3.27, wavefunctioncollapse 2.1.0, Zod 4.6.7 |
| MIT | Radix dialog 1.3.5 and select 2.4.2, Next.js 16.4.6, React and React DOM 19.3.1, OverlayScrollbars 2.17.1, @types/bun 1.4.5, @types/node 26.6.6, @types/react 19.3.0 and @types/react-dom 19.3.0 |
| Apache-2.0 | sharp 0.35.6, TypeScript 6.0.3, Playwright Test 1.65.2, vendored PPAE as above |

## GitHub Octicons

The three game demos embed [mark-github-24](https://github.com/primer/octicons/blob/main/icons/mark-github-24.svg) from GitHub Octicons.

MIT License

Copyright (c) 2026 GitHub Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## CPython for Windows

PixelForge Desktop 0.3.0 redistributes the unmodified [CPython 3.14.4 Windows x64 embeddable distribution](https://www.python.org/downloads/release/python-3144/). The Python Software Foundation license and component notices are included in `runtime/python/LICENSE.txt`.
