import { z } from "zod";
import { Id, HexColor } from "./common";
import { FarmLayout } from "./farm-layout";
import { MAX_RELEASE_ITEMS } from "./release";

const name = z.string().trim().min(1).max(96);
const shape = z.tuple([z.int().positive(), z.int().positive()]);
export const Binding = z.strictObject({
  revisionId: Id,
  footprint: shape,
  anchor: shape,
  occlusionAboveY: z.int().nonnegative(),
  door: z.int().nonnegative().optional(),
});
export type Binding = z.infer<typeof Binding>;
export const GroundInput = z.strictObject({
  kind: z.literal("ground"),
  revisions: z.array(Id).min(1).max(MAX_RELEASE_ITEMS),
  terrain: name,
  map: name,
  brief: z.string().trim().min(5).max(4096),
  tile: z.literal(16),
  layout: FarmLayout,
  objects: z.array(Binding).min(1).max(24),
});
export const SetInput = z.discriminatedUnion("kind", [
  GroundInput,
  z.strictObject({
    kind: z.literal("modify"),
    baseId: Id,
    epoch: z.int().positive(),
    instruction: z.string().trim().min(2).max(4096),
  }),
]);
export type SetInput = z.infer<typeof SetInput>;
export type GroundInput = z.infer<typeof GroundInput>;
export const ApplySet = z.strictObject({ id: Id, expected: Id.nullable(), epoch: z.int().nonnegative() });
export type ApplySet = z.infer<typeof ApplySet>;
export const EditSet = z.strictObject({
  palette: z
    .array(
      z.strictObject({
        revisionId: Id,
        colors: z
          .array(
            z.strictObject({
              from: HexColor,
              to: HexColor,
              operations: z.array(z.int().nonnegative()).min(1).max(256),
            }),
          )
          .min(1)
          .max(32),
        season: z.enum(["spring", "summer", "autumn", "winter"]).nullable(),
      }),
    )
    .max(48),
  wardrobe: z.array(z.strictObject({ exampleRevisionId: Id })).max(12),
});
export type EditSet = z.infer<typeof EditSet>;
