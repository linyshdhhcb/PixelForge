import { z } from "zod";
import { Slug } from "@/contracts/common";
import { characterDirections } from "@/domain/production/character-identity";
import { DomainFailure } from "../../../errors";

export function requireIdentity(ok: unknown, message: string): asserts ok {
  if (!ok) throw new DomainFailure("validation_failed", message, { reason: "character_identity_mismatch" });
}
const Name = Slug.max(28);
const View = z.enum(characterDirections);
const Atom = z.array(z.int().min(0).max(64)).min(4).max(26);
const Layers = z
  .array(z.strictObject({ part: Name, ink: z.array(Atom).min(1).max(96) }))
  .min(3)
  .max(24);
export const Body = z.strictObject({
  handedness: z.enum(["left", "right", "both"]),
  features: z
    .array(
      z.strictObject({
        part: Name,
        role: z.enum(["head", "garment", "foot", "hand", "mark", "gear", "hair", "body", "trim"]),
        description: z.string().trim().min(1).max(72),
        side: z.enum(["left", "right", "center"]),
        views: z.array(View).min(1).max(8),
        colors: z.array(z.int().min(0).max(11)).min(1).max(12),
      }),
    )
    .min(5)
    .max(24),
});
const Delta = z.strictObject({ part: Name, x: z.int().min(-24).max(24), y: z.int().min(-24).max(24) });
export const Performance = z.strictObject({
  poses: z
    .array(
      z.strictObject({
        ms: z.int().min(35).max(700),
        offsets: z.array(Delta).max(24),
        accents: z.array(Atom).max(32).optional(),
      }),
    )
    .min(2)
    .max(96),
});
export const ViewDraft = Performance.extend({ layers: Layers });
export const Primary = ViewDraft.extend({
  body: Body,
  height: z.int().min(20).max(56),
  headHeight: z.int().min(5).max(36),
});
export const Turn = z.strictObject({direction:View,layers:Layers});
export const Joint = Primary.extend({turns:z.array(Turn).min(1).max(7)});
export const Capture = z.strictObject({
  code: z.string(),
  coherent: z.boolean(),
  facing: z.boolean(),
  anchors: z.boolean(),
});
const Hash = z.string().regex(/^[0-9a-f]{64}$/);
export const Recipe = Primary.extend({
  turns: Joint.shape.turns.optional(),
  repair:z.strictObject({previousSheet:Hash,directions:z.array(View).min(1).max(7)}).optional(),
  jointProof: z.strictObject({bank:Hash,sheet:Hash,code:z.string(),views:z.array(z.strictObject({
    direction:View,face:z.boolean(),costume:z.boolean(),weapon:z.boolean(),facing:z.boolean(),note:z.string(),
  }))}).optional(),
  type: z.literal("identity/1"),
  namespace: Hash,
  direction: View,
  action: Name,
  palette: z.array(z.string()).min(2).max(12),
  rootRevision: z.string().optional(),
  parentRevision: z.string().optional(),
  height: z.number().int(),
  headHeight: z.number().int(),
  pivot: z.tuple([z.int(), z.int()]),
  identity: Hash,
  wardrobe: z.string().optional(),
  visual: z.strictObject({ image: Hash, sheet: Hash, capture: Capture }).optional(),
});
export type Recipe = z.infer<typeof Recipe>;
export type Designed = z.infer<typeof Primary> & {turns?:z.infer<typeof Turn>[]};
export type Sheet = z.infer<typeof Body>;
export type Feature = Sheet["features"][number];
