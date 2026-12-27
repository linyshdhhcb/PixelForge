import type { AssetPreview } from "./asset-plan";
import type { AssetFamily } from "./common";
import type { MotionPayload } from "./motion";
import type { BasePayload, RigPayload } from "./sprites";

export type Graphic = RasterOutput & {
  modelFiles?: Array<{ format: import("./voxel").VoxelModelFormat; bytes: Uint8Array }>;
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
  auxiliary?: Array<Pick<RasterOutput, "png" | "width" | "height"> & { key: "atlas" | "layers" }>;
  sourceFiles?: { format: "aseprite"; bytes: Uint8Array }[];
};

export interface RasterOutput {
  png: Uint8Array;
  width: number;
  height: number;
  foreground: number;
  paletteColors: number;
  pivot: number[];
}

/** Portable delivery descriptor. Pixel bytes live in the content-addressed store. */
export function rasterIR(image: { width: number; height: number; pivot: readonly number[]; preview?: AssetPreview },
  sha256: string, layers?: { width: number; height: number; sha256: string }) {
  const { width, height, pivot, preview } = image;
  const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
  if (!positive(width) || !positive(height) || pivot.length !== 2 || !pivot.every(Number.isFinite) ||
      !/^[a-f0-9]{64}$/.test(sha256)) throw new RangeError("Invalid raster descriptor");
  const sheet = preview?.kind === "layers" && layers ? layers : undefined;
  if (sheet && (!positive(sheet.width) || !positive(sheet.height) || !/^[a-f0-9]{64}$/.test(sheet.sha256)))
    throw new RangeError("Invalid layer sheet");
  for (const { rect: [x, y, w, h] } of preview?.frames ?? []) {
    if (![x, y].every(Number.isSafeInteger) || x < 0 || y < 0 || !positive(w) || !positive(h) ||
        x + w > (sheet?.width ?? width) || y + h > (sheet?.height ?? height)) throw new RangeError("Frame outside raster");
  }
  return { version: "raster/1" as const, sha256, width, height, pivot: [...pivot],
    ...(sheet && { layers: { ...sheet } }), ...(preview && { preview: structuredClone(preview) }) };
}

export type RasterIR = ReturnType<typeof rasterIR>;
