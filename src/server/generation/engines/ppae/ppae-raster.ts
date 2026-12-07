import type { AnchorPoint, PixelBuffer } from "@pixelproject/ppae";
import type { AssetSpec, PreviewFrame } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";
import { rasterImage } from "../pixelbolt/pixelbolt";

export type Point = [number, number];
export type Raster = Pick<PixelBuffer, "width" | "height" | "data">;
export type Source = { buffer: Raster; pivotTexel: readonly [number, number]; anchors?: Readonly<Record<string, AnchorPoint>> };
export type ImageFrame = { pixels: Uint8Array; pivot: Point; anchors: Record<string, Point> };

export function ppaeIssue(reason: string) {
  return new DomainFailure("validation_failed", "PPAE asset validation failed", { reason });
}

export function normalizedFrames(sources: readonly Source[], size: number, palette: AssetSpec["palette"]): ImageFrame[] {
  const pivot: Point = [Math.floor(size / 2), Math.floor(size * 7 / 8)];
  let scale = 1;
  for (const { buffer, pivotTexel: [x, y] } of sources) {
    scale = Math.min(scale, pivot[0] / Math.max(1, x), (size - pivot[0]) / Math.max(1, buffer.width - x),
      pivot[1] / Math.max(1, y), (size - pivot[1]) / Math.max(1, buffer.height - y));
  }
  return sources.map(({ buffer, pivotTexel: [x, y], anchors }) => {
    const width = Math.max(1, Math.round(buffer.width * scale));
    const height = Math.max(1, Math.round(buffer.height * scale));
    const left = Math.min(size - width, Math.max(0, pivot[0] - Math.round(x * scale)));
    const top = Math.min(size - height, Math.max(0, pivot[1] - Math.round(y * scale)));
    const pixels = new Uint8Array(size * size * 4);
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        const src = (Math.floor(row * buffer.height / height) * buffer.width + Math.floor(column * buffer.width / width)) * 4;
        pixels.set(buffer.data.subarray(src, src + 4), ((top + row) * size + left + column) * 4);
      }
    }
    const outputAnchors: Record<string, Point> = {};
    for (const [key, anchor] of Object.entries(anchors ?? {})) {
      const point: Point = [left + Math.round(anchor.texelX * scale), top + Math.round(anchor.texelY * scale)];
      if (point.every(value => value >= 0 && value < size)) outputAnchors[key] = point;
    }
    return { pixels: withPalette(pixels, palette), pivot, anchors: { ...outputAnchors, ground: pivot } };
  });
}

export function withPalette(pixels: Uint8Array, palette: AssetSpec["palette"]) {
  if (palette.policy !== "strict") return pixels;
  const colors = palette.colors.map(hex => [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16)));
  const mapped = new Map<number, number[]>();
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const r = pixels[i]!, g = pixels[i + 1]!, b = pixels[i + 2]!;
    const key = (r << 16) + (g << 8) + b;
    let best = mapped.get(key);
    if (!best) {
      const distance = (rgb: number[]) => (rgb[0]! - r) ** 2 + (rgb[1]! - g) ** 2 + (rgb[2]! - b) ** 2;
      best = colors.reduce((nearest, color) => distance(color) < distance(nearest) ? color : nearest);
      mapped.set(key, best);
    }
    pixels.set(best, i);
  }
  return pixels;
}

export function ppaeStrip(frames: readonly ImageFrame[], size: number, names: readonly string[], durationMs?: number, minColors = 2,
    atlasColumns = frames.length) {
  const columns = Math.min(atlasColumns, frames.length);
  const width = size * columns;
  const height = size * Math.ceil(frames.length / columns);
  const pixels = new Uint8Array(width * height * 4);
  const rects: PreviewFrame[] = frames.map((frame, index) => {
    const x = (index % columns) * size;
    const y = Math.floor(index / columns) * size;
    for (let row = 0; row < size; row++) {
      const start = row * size * 4;
      pixels.set(frame.pixels.subarray(start, start + size * 4), ((y + row) * width + x) * 4);
    }
    return { name: names[index]!, rect: [x, y, size, size], durationMs };
  });
  return { graphic: rasterImage(pixels, width, height, { allowOpaque: true, minColors }), rects };
}
