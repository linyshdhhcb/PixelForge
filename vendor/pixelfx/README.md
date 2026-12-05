# PixelFX runtime subset

This unminified Bun bundle uses [Patch PixelFX 0.3.1](https://github.com/patch-gg/pixelfx/tree/5294518ce7c72e48b6100a744596e0acf57f2826). The MIT license and both copyright notices are in [LICENSE](LICENSE).

The selected source modules are `src/core/fx.js`, `src/fx/ice/frost-nova.js`, `src/fx/fire/flame-pillar.js`, `src/fx/fire/spirit-flame.js`, `src/fx/weather/snow.js`, `src/fx/impacts/hit-spark.js`, `src/fx/impacts/shield-block.js` and `src/fx/explosions/small-explosion.js`, plus their required core and recipe helpers. No upstream preview files, gallery, or image assets are shipped. The adapter disables the procedural preview actor and uses the foreground-only snowfall draw function.

PixelFX's particle simulation adapts Hugo Duprez's Sprite Fusion VFX work. Its recipes credit Sprite Fusion's [explosion](https://www.spritefusion.com/pixel-art-vfx/explosion), [shield](https://www.spritefusion.com/pixel-art-vfx/shield), [holy light](https://www.spritefusion.com/pixel-art-vfx/holy-light), [fire](https://www.spritefusion.com/pixel-art-vfx/fire), [snow](https://www.spritefusion.com/pixel-art-vfx/snow) and [impact](https://www.spritefusion.com/pixel-art-vfx/impact) recipes.

To rebuild, copy [bundle-entry.js](bundle-entry.js) to the pinned upstream checkout root and run `bun build bundle-entry.js --target=bun --format=esm --outfile=<PixelForge>/vendor/pixelfx/index.js` from that checkout.
