import { z } from "zod";
import { Id } from "./common";

/** One locally inspected, approved file. No model, file path or URL can be supplied here. */
export type ReferencePreview = {
  projectId: string;
  assetId: string;
  revisionId: string;
  fileId: string;
  sha256: string;
  number: number;
  title: string;
  origin: string;
  width: number;
  height: number;
  styleRevisionId: string | null;
  colors: string[];
  bounds: [number, number, number, number];
};

export const ReferencePose = z.strictObject({
  direction: z.enum(["N", "E", "S", "W"]),
  handedness: z.enum(["left", "right", "either"]),
  headHeight: z.int().min(2).max(56),
  feature: z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]+$/),
});
export type ReferencePose = z.infer<typeof ReferencePose>;

const source = { revisionId: Id, sha256: z.string().regex(/^[0-9a-f]{64}$/) };
const confirmation = { ...source, consent: z.literal("local-only"), requestId: z.uuid() };
export const ReferenceDerivation = z.discriminatedUnion("action", [
  z.strictObject({ ...source, action: z.literal("inspect") }),
  z.strictObject({ ...confirmation, action: z.literal("design"), pose: ReferencePose }),
  z.strictObject({ ...confirmation, action: z.literal("idle") }),
  z.strictObject({ ...source, action: z.enum(["adopt", "discard"]), resultId: Id }),
]);
export type ReferenceDerivation = z.infer<typeof ReferenceDerivation>;

export type ReferenceResult = Pick<ReferencePreview,
  "projectId" | "assetId" | "revisionId" | "fileId" | "number" | "title" | "sha256"
> & {
  mode: "design" | "idle";
  status: "candidate" | "approved" | "rejected";
  pose: ReferencePose;
  durations: number[];
};
export type ReferenceState = { pose: ReferencePose | null; results: ReferenceResult[] };
