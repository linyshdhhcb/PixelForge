import { z } from "zod";
import { VoxelRequest, type SlotOutput } from "./asset-plan";
import { Id } from "./common";
import { VOXEL_SLOT_BYTES } from "./voxel";

export const ReferenceVolume = VoxelRequest.extend({
  depth: z.int().min(4).max(28),
  finish: z.enum(["round", "bevel"]),
  back: z.enum(["plain", "wrap"]),
});
export type ReferenceVolume = z.infer<typeof ReferenceVolume>;

const hash = z.string().regex(/^[0-9a-f]{64}$/);
const source = { revisionId: Id, sha256: hash };
const settings = {
  consent: z.literal("local-only"), productionMode: z.literal("agent"),
  maxOutputBytes: z.literal(VOXEL_SLOT_BYTES), volume: ReferenceVolume,
};
export const ReferenceVoxelPlan = z.strictObject({
  version: z.literal("reference-voxel/1"), mode: z.literal("voxel"),
  source: z.strictObject({ ...source, projectId: Id, assetId: Id, fileId: Id, number: z.int().positive(),
    styleRevisionId: Id.nullable() }),
  ...settings, key: hash, digest: hash,
});
export type ReferenceVoxelPlan = z.infer<typeof ReferenceVoxelPlan>;

export const ReferenceVoxel = z.discriminatedUnion("action", [
  z.strictObject({ ...source, action: z.literal("inspect") }),
  z.strictObject({ ...source, action: z.literal("create"), requestId: z.uuid(), ...settings }),
  z.strictObject({ ...source, action: z.enum(["adopt", "discard"]), resultId: Id }),
]);
export type ReferenceVoxel = z.infer<typeof ReferenceVoxel>;
export type ReferenceVoxelResult = {
  projectId: string;
  artifact: SlotOutput;
  status: "candidate" | "approved" | "rejected";
  number: number;
  volume: ReferenceVolume;
};
export type ReferenceVoxelState = { results: ReferenceVoxelResult[] };
