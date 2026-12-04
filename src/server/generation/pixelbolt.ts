import { encodePNG, renderProject } from "pixelbolt";
import type { Palette } from "@/contracts/style";
import type { SpritePlan } from "@/contracts/sprite-plan";
import { tx } from "@/i18n/locales";
import { readPngInfo } from "@/lib/media/png";
import { DomainFailure } from "../errors";

export const PIXELBOLT_ENGINE = "pixelbolt/0.23.0";

function rgbDistance(a: string, b: string) {
  return [1, 3, 5].reduce((sum, start) =>
    sum + (Number.parseInt(a.slice(start, start + 2), 16) - Number.parseInt(b.slice(start, start + 2), 16)) ** 2, 0);
}

export function renderSpritePlan(plan: SpritePlan, palette: Palette) {
  const ops = plan.shapes.map((shape) => ({
    ...shape,
    color: palette.policy === "strict"
      ? palette.colors.reduce((best, candidate) =>
          rgbDistance(candidate.hex, shape.color) < rgbDistance(best.hex, shape.color) ? candidate : best).hex
      : shape.color,
  }));
  const rendered = renderProject({
    version: 1, name: "pixelforge-prop", width: plan.size, height: plan.size,
    frames: [{ name: "still", ops }],
  });
  const pixels = rendered.frames[0]!.data;
  const colors = new Set<string>();
  let foreground = 0;
  let foot = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    foreground++;
    foot = Math.floor(i / 4 / plan.size);
    colors.add(pixels.subarray(i, i + 3).join(","));
  }
  const png = encodePNG(pixels, rendered.width, rendered.height);
  const info = readPngInfo(png);
  if (rendered.warnings.length || info?.width !== plan.size || info.height !== plan.size ||
      foreground === 0 || foreground >= plan.size ** 2 || colors.size < 2) {
    throw new DomainFailure("validation_failed", tx("O sprite não passou nas verificações de transparência e paleta", "Sprite failed transparency or palette checks"));
  }
  return { png, foreground, paletteColors: colors.size, pivot: [Math.floor(plan.size / 2), foot] };
}
