export { clearFrame, composite, createFrame, createFx } from "./src/core/fx.js";
import * as frostNova from "./src/fx/ice/frost-nova.js";
import * as flamePillar from "./src/fx/fire/flame-pillar.js";
import * as spiritFlame from "./src/fx/fire/spirit-flame.js";
import * as snow from "./src/fx/weather/snow.js";
import * as hitSpark from "./src/fx/impacts/hit-spark.js";
import * as shieldBlock from "./src/fx/impacts/shield-block.js";
import * as smallExplosion from "./src/fx/explosions/small-explosion.js";

export const recipes = {
  "frost-nova": { meta: frostNova.meta, create: frostNova.create },
  "flame-pillar": { meta: flamePillar.meta, create: flamePillar.create },
  "spirit-flame": { meta: spiritFlame.meta, draw: spiritFlame.draw },
  snow: { meta: snow.meta, draw: snow.draw },
  "hit-spark": { meta: hitSpark.meta, create: hitSpark.create },
  "shield-block": { meta: shieldBlock.meta, create: shieldBlock.create },
  "small-explosion": { meta: smallExplosion.meta, create: smallExplosion.create },
};
