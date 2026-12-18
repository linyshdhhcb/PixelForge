import { z } from "zod";
import { Id } from "./common";
export const target = "godot-scene-v1" as const;
export const ScenePrepare = z.strictObject({
  profile: z.literal(target),
  setId: Id.optional(),
  interaction: Id.optional(),
});
export const SceneCommit = ScenePrepare.extend({ setId: Id, digest: z.string().regex(/^[a-f0-9]{64}$/) });
export type Commit = z.infer<typeof SceneCommit>;
export type Prepared = Commit & {
  converter: string;
  snapshot: string;
  revisionIds: string[];
  dependencies: string[];
  bytes: number;
  files: number;
  strategy: "single";
  versions: { id: string; number: number; current: boolean }[];
};
