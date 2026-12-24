import { pixelMetrics } from "@/lib/media/pixel-metrics";
import type { AssetSpec } from "@/contracts/asset-plan";
import { decode } from "fast-png";
import { DomainFailure } from "../../errors";
import { observe } from "../../observability";
export function inspectStyle(spec: AssetSpec, image: Uint8Array) {
  const guide = spec.styleGuide;
  if (!guide) return;
  const colors = new Set(spec.palette.colors.map((hex) => parseInt(hex.slice(1), 16)));
  const decoded = decode(image);
  if (decoded.depth !== 8 || (decoded.channels !== 3 && decoded.channels !== 4))
    throw new DomainFailure("validation_failed", "Style inspection needs an RGB or RGBA raster.");
  const metrics = pixelMetrics(decoded, colors);
  const { outOfPalette, partial } = metrics;
  const paletteConflict = spec.palette.policy === "strict" && outOfPalette > 0;
  const invalid = paletteConflict ||
    (guide.transparency === "binary" && partial > 0 && !guide.exceptionRules.includes("partial_alpha"));
  observe("style.inspected", {
    sha256: guide.digest,
    references: guide.references.length,
    outOfPalette, partial, visible: metrics.visible,
    version: 1,
    outcome: invalid ? "failed" : "passed",
  });
  if (invalid)
    throw new DomainFailure("validation_failed", "Visible pixels violate the frozen style.", {
      reason: paletteConflict ? "style_palette_conflict" : "style_alpha_conflict",
      outOfPalette,
      partial,
    });
  return {
    version: guide.version,
    digest: guide.digest,
    references: guide.references,
    colors: spec.palette.colors,
    policy: spec.palette.policy,
    paletteOrigin: guide.paletteOrigin,
    indices: guide.colorIndices,
    exceptions: guide.exceptionRules,
    ...metrics,
  };
}
