import {surfaceProof} from "./surface-proof";
import { thumbnailCues } from "./readability";
import { expandDetails } from "./detail";
import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";
import { partOps } from "../aseprite/geometry-recipe";
import { renderPixelFrames, spriteImage } from "../pixelbolt/pixelbolt";
import type { Artwork } from "./composition";

export class PartIssue extends DomainFailure {
  constructor(
    readonly part: string,
    readonly codeId: string,
    readonly hint: string,
  ) {
    super("validation_failed", "Invalid part in static composition.", { reason: codeId });
  }
}
export function pixelArtwork(art: Artwork, spec: AssetSpec) {
  const drawing = expandDetails(art.drawing, art.detail, spec.size);
  const layers = drawing.parts.map((p) => ({
    name: p.name,
    ops: partOps(
      p.shapes,
      drawing.materials.find((m) => m.name === p.material)!,
    )!,
  }));
  const ops = layers.flatMap((l) => l.ops);
  const [pixels, ...planes] = renderPixelFrames(spec.size, [{ name: "composite", ops }, ...layers], spec.palette);
  const image = spriteImage(pixels!, spec.size);
  return { pixels: pixels!, planes, graphic: { ...image, pivot: [drawing.pivot.x, drawing.pivot.y] } };
}
function luminance(pixels: Uint8Array, index: number) {
  return pixels[index * 4]! * 0.2126 + pixels[index * 4 + 1]! * 0.7152 + pixels[index * 4 + 2]! * 0.0722;
}
export function inspectComposition(
  art: Artwork,
  spec: AssetSpec,
  pixels: Uint8Array,
  planes: Uint8Array[],
  checkTones = false,
  checkThumbnail = false,
) {
  const { drawing, composition: c } = art;
  const n = spec.size,
    count = n * n;
  if (planes.length !== drawing.parts.length || planes.some((p) => p.length !== count * 4))
    throw new Error("layer_count_mismatch");
  const owner = new Int8Array(count).fill(-1);
  const parts = drawing.parts.map((p, i) => {
    let painted = 0;
    for (let k = 0; k < count; k++)
      if (planes[i]![k * 4 + 3]) {
        painted++;
        owner[k] = i;
      }
    return { id: p.name, material: p.material, painted, visible: 0 };
  });
  const levels = [0, 0, 0, 0],
    warnings: string[] = [];
  const strict = new Set(spec.palette.colors.map((color) => color.toLowerCase()));
  const visited = new Set<number>();
  let islands = 0,
    edges = 0,
    soft = 0;
  const neighbors = (at: number) => [
    at >= n ? at - n : -1,
    at + n < count ? at + n : -1,
    at % n ? at - 1 : -1,
    (at + 1) % n ? at + 1 : -1,
  ];
  for (let k = 0; k < count; k++) {
    const i = owner[k]!;
    if (Boolean(pixels[k * 4 + 3]) !== i >= 0) throw new Error("layer_alpha_mismatch");
    if (i < 0) continue;
    const part = parts[i]!;
    part.visible++;
    if (
      spec.palette.policy === "strict" &&
      !strict.has("#" + Buffer.from(pixels.subarray(k * 4, k * 4 + 3)).toString("hex"))
    )
      throw new PartIssue(part.id, "invalid_palette", "Use only approved tones.");
    const l = luminance(pixels, k);
    const band = Math.floor(l / 64);
    levels[band] = levels[band]! + 1;
    for (const other of neighbors(k)) {
      if (other <= k || owner[other] === -1 || owner[other] === i) continue;
      edges++;
      if (Math.abs(l - luminance(pixels, other)) < 14) soft++;
    }
    if (visited.has(k)) continue;
    islands++;
    const todo = [k];
    visited.add(k);
    while (todo.length) {
      for (const v of neighbors(todo.pop()!))
        if (v >= 0 && owner[v] !== -1 && !visited.has(v)) {
          visited.add(v);
          todo.push(v);
        }
    }
  }
  for (const part of parts) {
    if (!part.visible && (part.id === c.subject || part.id === c.feature))
      throw new PartIssue(
        part.id,
        part.painted ? "covered_part" : "empty_part",
        "Leave a visible area. Adjust overlap or move the named part forward.",
      );
    if (part.visible < part.painted * 0.1) warnings.push("occlusion." + part.id);
  }
  if (checkTones) {
    const value = (hex: string) => luminance(Buffer.from(hex.slice(1), "hex"), 0);
    for (const mat of drawing.materials) {
      const used = new Set(
        drawing.parts.filter((p) => p.material === mat.name).flatMap((p) => p.shapes.map((s) => s.tone)),
      );
      if (used.has("light") && mat.light && value(mat.light) <= value(mat.base))
        warnings.push("light_not_brighter." + mat.name);
      if (used.has("shadow") && mat.shadow && value(mat.shadow) >= value(mat.base))
        warnings.push("shadow_not_darker." + mat.name);
    }
    for (const [i, p] of parts.entries()) {
      if (p.visible < 4) continue;
      let dark = 0,
        wash = 0;
      for (let k = 0; k < count; k++)
        if (owner[k] === i) {
          const val = luminance(pixels, k);
          if (val < 58) dark++;
          if (val > 227) wash++;
        }
      if (dark > p.visible * 0.8) warnings.push("check_on_dark." + p.id);
      if (wash > p.visible * 0.6) warnings.push("check_highlights." + p.id);
    }
  }
  const anchor = drawing.pivot.y * n + drawing.pivot.x;
  if (!pixels[anchor * 4 + 3] && ["equipment", "vehicle-part"].includes(spec.production ?? ""))
    throw new PartIssue(c.subject, "anchor_off_sprite", "Place the pivot on a solid grip or mount pixel.");
  if (islands > 1) warnings.push("separate_clusters");
  if (edges && soft / edges > 0.6) warnings.push("soft_boundary");
  if (levels.filter(Boolean).length < 3) warnings.push("compressed_values");
  const subjectArea = parts.find((p) => p.id === c.subject)!.visible;
  return {
    subjectArea,
    ...(spec.styleGuide?.drawing?.version==="surface/2"&&{surfaceProof:surfaceProof(pixels,n,owner,parts)}),
    parts,
    levels,
    edges,
    soft,
    islands,
    warnings,
    exceptions: c.exceptions ?? [],
    ...(checkThumbnail && {
      thumbnail: thumbnailCues(
        pixels,
        n,
        owner,
        parts.map((p) => p.id),
        art.detail?.relation === "coating" ? c.feature : undefined,
      ),
    }),
  };
}
