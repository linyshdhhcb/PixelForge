import type { PropSpec } from "@/contracts/static-prop";
import type { Palette } from "@/contracts/style";
import { createImage, encodePng, fillRect, getPixel, readPngInfo, type Rgba } from "@/lib/media/png";
import { tx } from "@/i18n/locales";
import { DomainFailure } from "../../../errors";

export const PROP_ENGINE_VERSION = "static-prop/1";

// Each mask describes a 16-pixel canvas. D, M, L and H are successive material tones.
const masks = {
  potion: [
    "................", ".....OOOOOO.....", ".....OWWWWO.....", ".....OWWWWO.....",
    "....OOOOOOOO....", "....OHWWWWDO....", ".....OHMMDO.....", "....OHMMMDDO....",
    "...OPLLMMMDDO...", "...OPLMMLMDDO...", "...OPLMLLMDDO...", "...ODMMMDDDDO...",
    "...ODDDDDDDDO...", "....OOOOOOOO....", "................", "................",
  ],
  coin: [
    "................", ".....OOOOOO.....", "...OOHHHHLLDO...", "..OHHLLLLMMDDO..",
    "..OHLOOOOOODDO..", ".OHLODMMMMODDDO.", ".OHLODMHMMODDDO.", ".OHLODHLLMODDDO.",
    ".OHLODLHMMDODDO.", ".OLLODMHMMODDDO.", ".OLMOMMMDDODDDO.", "..OMDOOOOOODDO..",
    "..OMMMDDDDDDDO..", "...OODDDDDDOO...", ".....OOOOOO.....", "................",
  ],
  key: [
    "................", "................", "...OOOO.........", "..OHHHLO........",
    ".OHLOOLLO.......", ".OLLO.ODO.......", ".OMMOOODO.......", "..ODDLMO........",
    "...OOODLO.......", "......ODLO......", ".......ODLO.....", "........ODLOO...",
    ".........ODLDO..", "..........ODLO..", "...........OO...", "................",
  ],
} satisfies Record<PropSpec["template"], string[]>;

const ramps = {
  red: ["852d37", "cc3947", "ef6572", "ffb0a8"],
  blue: ["274692", "4270d8", "699aff", "a7d3ff"],
  gold: ["875522", "cb8b2e", "edb940", "ffe791"],
  green: ["276345", "3b9862", "6cc584", "b2e2ad"],
  purple: ["5e398b", "8c55c6", "ba80e4", "e4bbff"],
  silver: ["4e5774", "7886a6", "a8b6cf", "e3edf7"],
} satisfies Record<PropSpec["color"], string[]>;

function rgba(hex: string): Rgba {
  const rgb = Number.parseInt(hex.replace("#", ""), 16);
  return [(rgb >>> 16) & 255, (rgb >>> 8) & 255, rgb & 255, 255];
}

function difference(a: Rgba, b: Rgba): number {
  return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
}

export function renderStaticProp(spec: PropSpec, seed: number, stylePalette: Palette) {
  const [dark, mid, light, shine] = ramps[spec.color].map(rgba);
  const paint: Record<string, Rgba> = {
    O: rgba("23202c"), D: dark!, M: mid!, L: light!, H: shine!, W: rgba("a57858"), P: light!,
  };
  const styleColors = stylePalette.colors.map(({ hex }) => rgba(hex));
  if (stylePalette.policy === "strict") {
    for (const [key, desired] of Object.entries(paint)) {
      paint[key] = styleColors.reduce((best, candidate) => difference(desired, candidate) < difference(desired, best) ? candidate : best);
    }
  }

  const image = createImage(spec.size, spec.size);
  const scale = spec.size / 16;
  let random = seed >>> 0;
  masks[spec.template].forEach((row, y) => {
    for (const [x, symbol] of [...row].entries()) {
      if (symbol === ".") continue;
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const tone = symbol === "P" ? ((random >>> 28) < 6 ? "H" : "L") : symbol;
      const color = paint[tone]!;
      fillRect(image, x * scale, y * scale, scale, scale, color);
    }
  });

  const pivot = [spec.size / 2, 15 * scale] as const;
  const permitted = new Set(Object.values(paint).map((color) => color.join(",")));
  const used = new Set<string>();
  let foreground = 0;
  for (let y = 0; y < spec.size; y++) {
    for (let x = 0; x < spec.size; x++) {
      const pixel = getPixel(image, x, y);
      if (!pixel[3]) continue;
      foreground++;
      used.add(pixel.join(","));
    }
  }
  const png = encodePng(image);
  const info = readPngInfo(png);
  if (info?.width !== spec.size || info.height !== spec.size || foreground === 0
    || foreground === spec.size ** 2 || used.size < 2 || [...used].some((color) => !permitted.has(color))
    || pivot.some((coordinate) => coordinate < 0 || coordinate >= spec.size)) {
    throw new DomainFailure("validation_failed", tx("O sprite não passou na validação da paleta ou da imagem", "The sprite failed palette or image validation"));
  }
  return { png, pivot, foreground, paletteColors: used.size };
}
