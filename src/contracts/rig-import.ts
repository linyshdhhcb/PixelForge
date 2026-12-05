import { z } from "zod";
import { Id } from "./common";
import type { SlotOutput } from "./asset-plan";

export const MAX_RIG_SOURCE_BYTES = 16 * 1024 * 1024;

export const RigSourceInput = z.strictObject({
  name: z.string().trim().min(1).max(120).regex(/^[^/\\\u0000-\u001f]+\.(?:glb|gltf)$/i),
  license: z.string().trim().min(1).max(120),
  credit: z.string().trim().max(600).default(""),
});

export const RigBakeInput = z.strictObject({
  sourceId: Id,
  animation: z.int().min(0).max(63),
  size: z.union([z.literal(32), z.literal(64), z.literal(128)]).default(64),
  fps: z.union([z.literal(8), z.literal(12), z.literal(16)]).default(12),
  direction: z.enum(["S", "E", "N", "W"]).default("S"),
  playback: z.enum(["loop", "once"]).default("loop"),
});

export type RigBakeInput = z.infer<typeof RigBakeInput>;

export interface RigSourceView {
  id: string;
  name: string;
  sha256: string;
  format: "glb" | "gltf";
  license: string;
  credit: string;
  jointCount: number;
  triangles: number;
  animations: { index: number; name: string; durationMs: number; available: boolean }[];
}

export interface RigBakeResult {
  sourceId: string;
  animation: number;
  fileStem: string;
  output: SlotOutput;
  links: { baseRevisionId: string; rigRevisionId: string; motionRevisionId: string };
}
