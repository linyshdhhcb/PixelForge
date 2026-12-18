import {z} from "zod";
import {Direction} from "./projection";
import {ReferenceProof} from "./style";
import {Id} from "./common";

const notes = z.string().trim().min(1).max(400);
const license = ReferenceProof.pick({ license: true, origin: true, allowExternal: true });
export const ReferenceInput = z.strictObject({
  expected: Id,
  source: z.discriminatedUnion("type", [
    license.extend({
      type: z.literal("upload"),
      name: z
        .string()
        .trim()
        .min(1)
        .max(128)
        .regex(/^[^/\\]+\.png$/i),
      png: z.string().min(24).max(900000),
    }),
    license.extend({ type: z.literal("revision"), id: Id }),
    z.strictObject({ type: z.literal("rules") }),
    z.strictObject({ type: z.literal("remove"), id: Id }),
  ]),
  replace: Id.optional(),
  instruction: notes.optional(),
  strict: z.boolean().default(false),
  extract: z.boolean().default(false),
  askVision: z.boolean().default(false),
  lightFrom: Direction.optional(),
  height: z.int().min(1).max(1024).optional(),
  angle: z.number().min(0).max(90).optional(),
});

// Project-scoped automation cannot opt into sharing an image, read paths, or upload arbitrary files.
export const LocalStyleChange=ReferenceInput.extend({
 askVision:z.literal(false).default(false),
 source:z.discriminatedUnion("type",[
  license.extend({type:z.literal("revision"),id:Id,allowExternal:z.literal(false).default(false)}),
  z.strictObject({type:z.literal("rules")}),z.strictObject({type:z.literal("remove"),id:Id})
 ])
});
