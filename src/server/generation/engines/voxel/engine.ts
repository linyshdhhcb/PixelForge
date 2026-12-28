import { createHash } from "node:crypto";
import { decode } from "fast-png";
import type { Graphic } from "@/contracts/asset-ir";
import type { AssetSpec } from "@/contracts/asset-plan";
import { VOXEL_MODEL_FORMATS, VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { pixelMetrics } from "@/lib/media/pixel-metrics";
import { DomainFailure } from "@/server/errors";
import type { AssetEngine } from "../engine-sdk";
import { designVoxels } from "./recipe";
import { checkedRecipe, renderVoxels } from "./render";
import { designSections } from "./section-agent";
import { designFourViews } from "./four-view-recipe";

function supports(spec: AssetSpec) {
  const settings = spec.voxel;
  return spec.production === "voxel-static" && (spec.profile === "prop" || spec.profile === "environment") &&
    spec.form === "still" && (spec.size === 64 || spec.size === 128) &&
    (settings?.grid === 32 || settings?.grid === 48) && settings.camera === "voxel-camera/1" &&
    settings.recipe === "voxel-recipe/1" && settings.mesh === "voxel-mesh/1" && settings.cellsPerMeter === 16 &&
    !spec.animation && !spec.character && !spec.layout && !spec.effect && !spec.glyphs && !spec.frameCount &&
    spec.palette.policy === "strict" && spec.palette.colors.length >= 2 && spec.palette.colors.length <= 12 &&
    spec.palette.colors.every(hex => /^#[a-f0-9]{6}$/i.test(hex)) &&
    new Set(spec.palette.colors.map(c => c.toLowerCase())).size === spec.palette.colors.length &&
    spec.variant.key === "default" && Object.keys(spec.variant).every(key => key === "key" || key === "label");
}

function requireSpec(spec: AssetSpec, dependencies: readonly unknown[]) {
  const compatible = spec.voxel && { ...spec, profile:spec.profile === "character" ? "prop" as const : spec.profile,
    voxel:{ ...spec.voxel, recipe:"voxel-recipe/1" as const } };
  if (!(supports(spec) || (compatible && supports(compatible))) ||
      dependencies.length || !spec.voxel || (spec.size !== 64 && spec.size !== 128)) {
    throw new DomainFailure("validation_failed", "Expected a single still voxel subject without dependencies.");
  }
  return { grid: spec.voxel.grid, size: spec.size, palette: spec.palette.colors } as const;
}

// The engine SDK has synchronous inspection. Bind the asynchronous format and view checks to this exact render.
const inspected = new WeakMap<Graphic, string>();
function fingerprint(image: Graphic) {
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  return canonicalJson({
    cover: sha(image.png), metadata: image.metadata, size: [image.width, image.height], pivot: image.pivot,
    foreground: image.foreground, colors: image.paletteColors,
    auxiliary: image.auxiliary?.map(({ key, png, width, height }) => [key, sha(png), width, height]),
    models: image.modelFiles?.map(({ format, bytes }) => [format, sha(bytes)]),
  });
}

export const voxelEngine: AssetEngine = {
  id: "voxel", version: "1.0.0", supports,
  capabilities: () => (["prop", "environment"] as const).map(profile => ({
    profile, form: "still", production: "voxel-static", sizes: [64, 128],
  })),
  estimate: () => ({ modelRuns: 1, outputBytes: VOXEL_SLOT_BYTES }),
  async prepare(spec, context) {
    const { grid, palette } = requireSpec(spec, context.dependencies);
    return designVoxels({ grid, palette, subject: [spec.name, spec.description].join("\n"),
      style: spec.styleGuide?.rules }, context);
  },
  async generate(input, spec, context) {
    const { grid, palette, size } = requireSpec(spec, context.dependencies);
    const recipe = checkedRecipe(input, grid, palette, spec.voxel!.recipe);
    const { files, metadata } = await renderVoxels(recipe, size, context.signal);
    const metrics = pixelMetrics(decode(files.cover));
    const image: Graphic = {
      png: files.cover, width: size, height: size, pivot: [...metadata.anchor as number[]],
      foreground: metrics.visible, paletteColors: metrics.distinctColors, metadata,
      auxiliary: [{ key: "atlas", png: files.atlas, width: size * 8, height: size }],
      modelFiles: VOXEL_MODEL_FORMATS.map(format => ({ format, bytes: files[format] })),
    };
    inspected.set(image, fingerprint(image));
    return image;
  },
  inspect(image) {
    if (image.sourceFiles || image.catalog || image.preview || image.riggedMotion ||
        inspected.get(image) !== fingerprint(image)) {
      throw new DomainFailure("validation_failed", "The inspected voxel delivery changed before publication.");
    }
    return { foreground: image.foreground, paletteColors: image.paletteColors };
  },
};

/** Replay existing 2.0.0 plans with their original four-view pipeline. */
export const voxelFourViewEngine: AssetEngine = {
  ...voxelEngine,
  version: "2.0.0",
  estimate: () => ({ modelRuns:4, outputBytes:VOXEL_SLOT_BYTES }),
  supports: spec => Boolean(spec.voxel?.recipe === "voxel-recipe/2" && supports({ ...spec,
    profile:spec.profile === "character" ? "prop" : spec.profile, voxel:{ ...spec.voxel, recipe:"voxel-recipe/1" } })),
  capabilities: () => (["prop", "environment", "character"] as const).map(profile => ({
    profile, form:"still", production:"voxel-static", sizes:[64,128],
  })),
  async prepare(spec, context) {
    requireSpec(spec, context.dependencies);
    return designFourViews(spec, context);
  },
};

export const voxelSectionEngine: AssetEngine = {
  ...voxelFourViewEngine,
  version:"3.0.0",
  estimate:()=>({modelRuns:1,outputBytes:VOXEL_SLOT_BYTES}),
  supports:spec=>Boolean(spec.voxel?.recipe==="voxel-recipe/3" &&
    voxelFourViewEngine.supports({...spec,voxel:{...spec.voxel,recipe:"voxel-recipe/2"}})),
  async prepare(spec,context){
    requireSpec(spec,context.dependencies);
    return designSections(spec,context);
  },
};
