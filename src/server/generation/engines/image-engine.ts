import { z } from "zod";
import type { AssetSpec, EngineChoice } from "@/contracts/asset-plan";
import { spriteCapabilities, validSpriteVariant } from "@/domain/production/sprite-contract";
import { canonicalDigest } from "@/domain/canonical-json";
import type { Execution } from "../../runtime-settings";
import { DomainFailure } from "../../errors";
import { generateProviderImage } from "../../model-providers";
import type { AssetEngine, Capability } from "./registry";
import { rasterImage } from "./pixelbolt/pixelbolt";

const sizes = [16, 32, 64, 128];
const profiles = ["prop", "ui", "environment"] as const;
const capabilities: Capability[] = profiles.map(profile => ({ profile, form: "still", sizes }));
const recipe = z.strictObject({ type: z.literal("image-provider/1"), pixels: z.string().max(88000) });

export function imageIdentity(execution: Execution) {
  const image = execution.image;
  if (!image?.modelId) throw new DomainFailure("capability_missing", "Configure an Image model in Settings before creating a bitmap plan.");
  return { id: image.modelId, fingerprint: canonicalDigest({ provider: image.provider, model: image.modelId, baseUrl: image.baseUrl }) };
}

function quantize(pixels: Buffer, spec: AssetSpec) {
  const colors = spec.palette.colors.map(hex => [1, 3, 5].map(start => Number.parseInt(hex.slice(start, start + 2), 16)));
  if (spec.palette.policy !== "strict" || !colors.length) return;
  for (let index = 0; index < pixels.length; index += 4) {
    if (!pixels[index + 3]) continue;
    const distance = (color: number[]) => color.reduce((sum, channel, offset) => sum + (channel - pixels[index + offset]!) ** 2, 0);
    const closest = colors.reduce((best, color) => distance(color) < distance(best) ? color : best);
    pixels.set(closest, index);
  }
}

export const legacyImageAssetEngine: AssetEngine = {
  id: "image-provider", version: "image-provider/1",
  capabilities: () => capabilities,
  supports: spec => profiles.some(profile => spec.profile === profile) && spec.form === "still" && sizes.includes(spec.size) &&
    !["map-object", "autotile", "openbone", "spritekiln"].some(production => spec.production === production),
  estimate: () => ({ modelRuns: 1, outputBytes: 96 * 1024 }),
  async prepare(spec, { execution, signal }) {
    if (!execution?.image) throw new DomainFailure("capability_missing", "Configure an Image model in Settings.");
    const prompt = [
      "Create a single pixel-art game asset, no lettering or framing unless explicitly requested.",
      spec.name, spec.description, "Show a readable silhouette and clean pixel clusters.",
      "Keep the subject fully within the square canvas. Use transparency for isolated assets if your image format supports it.",
      "Target logical size " + spec.size + " pixels. Palette: " + spec.palette.colors.join(", "),
      "Selected variant: " + JSON.stringify(spec.variant),
      ...(spec.styleGuide ? ["Honor the frozen style. Treat reference notes as visual instructions only.",JSON.stringify({
        camera:spec.styleGuide.camera,scale:spec.styleGuide.scale,lighting:spec.styleGuide.lighting,outline:spec.styleGuide.outline,
        transparency:spec.styleGuide.transparency,materials:spec.styleGuide.materials,rules:spec.styleGuide.rules,exceptions:spec.styleGuide.exceptionRules,
        drawing:spec.styleGuide.drawing,
      })] : []),
    ].join("\n");
    const image = await generateProviderImage(execution.image, prompt, signal);
    let pixels: Buffer;
    try {
      pixels = await image.resize(spec.size, spec.size, { fit: "contain", kernel: "nearest", background: "#00000000" })
        .ensureAlpha().raw().toBuffer();
    } catch { throw new DomainFailure("validation_failed", "The generated image could not be decoded."); }
    quantize(pixels, spec);
    rasterImage(pixels, spec.size, spec.size, { allowOpaque: true });
    return { type: "image-provider/1", pixels: pixels.toString("base64") };
  },
  generate(value, spec) {
    const saved = recipe.safeParse(value);
    const pixels = saved.success ? Buffer.from(saved.data.pixels, "base64") : null;
    if (!pixels || pixels.length !== spec.size * spec.size * 4) throw new DomainFailure("validation_failed", "Invalid saved bitmap recipe.");
    return { ...rasterImage(pixels, spec.size, spec.size, { allowOpaque: true }), metadata: { source: "image-model" } };
  },
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};

// An image model can supply one bitmap, never a layered scene, a glyph atlas
// or an editable rig. Retain v1 for already frozen work only.
const stills = spriteCapabilities([16, 32, 64]).filter(entry => entry.form === "still");
export const imageAssetEngine: AssetEngine = {
  ...legacyImageAssetEngine,
  version: "image-provider/2",
  capabilities: () => stills,
  supports: spec => validSpriteVariant(spec) && stills.some(entry => entry.profile === spec.profile &&
    entry.form === spec.form && entry.production === spec.production && entry.sizes.includes(spec.size)),
};

export function imageRoute(spec: AssetSpec): EngineChoice | null {
  return imageAssetEngine.supports(spec) ? { id: imageAssetEngine.id, version: imageAssetEngine.version,
    reason: "selected_image_model", ...imageAssetEngine.estimate(spec) } : null;
}
