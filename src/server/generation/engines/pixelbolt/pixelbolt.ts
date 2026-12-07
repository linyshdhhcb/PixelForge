import { encodePNG, renderProject } from "pixelbolt";
import type { Palette } from "@/contracts/style";
import type { SpritePlan } from "@/contracts/sprite-plan";
import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import type { AssetPreview } from "@/contracts/asset-plan";
import type { AssetFamily } from "@/contracts/common";
import type { MotionPayload } from "@/contracts/motion";
import type { BasePayload, RigPayload } from "@/contracts/sprites";
import { tx } from "@/i18n/locales";
import { readPngInfo } from "@/lib/media/png";
import { DomainFailure } from "../../../errors";

export const PIXELBOLT_ENGINE = "pixelbolt/0.23.0";

export type Graphic = ReturnType<typeof rasterImage> & {
  metadata?: Record<string, unknown>;
  preview?: AssetPreview;
  catalog?: { family: AssetFamily; kind: string; payload: unknown };
  riggedMotion?: {
    source: string;
    name: string;
    base: { payload: BasePayload; png: Uint8Array };
    rig: Omit<RigPayload, "baseRevisionId">;
    motion: Omit<MotionPayload, "jointSocketMap">;
    jointSockets?: Omit<MotionPayload["jointSocketMap"][number], "rigRevisionId">[];
  };
  auxiliary?: Array<Pick<ReturnType<typeof rasterImage>, "png" | "width" | "height"> & { key: "atlas" | "layers" }>;
};

function rgbDistance(a: string, b: string) {
  return [1, 3, 5].reduce((sum, start) =>
    sum + (Number.parseInt(a.slice(start, start + 2), 16) - Number.parseInt(b.slice(start, start + 2), 16)) ** 2, 0);
}

export function renderPixelFrames(
  size: number, frames: { name: string; ops: DrawOp[] }[],
  palette: { policy: "strict" | "guided"; colors: string[] },
) {
  const resolve = (color: string) => palette.policy === "strict" && palette.colors.length > 0
    ? palette.colors.reduce((best, candidate) => rgbDistance(candidate, color) < rgbDistance(best, color) ? candidate : best)
    : color;
  const rendered = renderProject({
    version: 1, name: "pixelforge-art", width: size, height: size, animations: {},
    frames: frames.map(frame => ({ ...frame, ops: frame.ops.map(op => ({ ...op, color: resolve(op.color) })) })),
  });
  if (rendered.warnings.length || rendered.frames.length !== frames.length) {
    throw new DomainFailure("validation_failed", tx("O motor rejeitou a composição", "Pixelbolt rejected the composition"));
  }
  return rendered.frames.map(frame => frame.data);
}

export function rasterImage(pixels: Uint8Array, width: number, height: number, options: { allowOpaque?: boolean; minColors?: number } = {}) {
  const colors = new Set<string>();
  let foreground = 0;
  let foot = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    foreground++;
    foot = Math.floor(i / 4 / width);
    colors.add(pixels.subarray(i, i + 3).join(","));
  }
  const png = encodePNG(pixels, width, height);
  const info = readPngInfo(png);
  if (info?.width !== width || info.height !== height || foreground === 0 ||
      (!options.allowOpaque && foreground >= width * height) || colors.size < (options.minColors ?? 2)) {
    throw new DomainFailure("validation_failed", tx("O sprite não passou nas verificações de transparência e paleta", "Sprite failed transparency or palette checks"));
  }
  return { png, width, height, foreground, paletteColors: colors.size, pivot: [Math.floor(width / 2), foot] };
}

export function spriteImage(pixels: Uint8Array, size: number) {
  return rasterImage(pixels, size, size);
}

export function renderSpritePlan(plan: SpritePlan, palette: Palette) {
  const [pixels] = renderPixelFrames(plan.size, [{ name: "still", ops: plan.shapes }],
    { policy: palette.policy, colors: palette.colors.map(({ hex }) => hex) });
  return spriteImage(pixels!, plan.size);
}
