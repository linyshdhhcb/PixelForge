import { z } from "zod";
import { Id } from "./common";

export const PROP_TEMPLATES = ["potion", "coin", "key"] as const;
export const PROP_COLORS = ["red", "blue", "gold", "green", "purple", "silver"] as const;
export const PROP_SIZES = [16, 32] as const;
export const PROP_LOCALES = ["zh-CN", "en"] as const;

export const PropBrief = z.strictObject({
  prompt: z.string().trim().min(1).max(240),
  locale: z.enum(PROP_LOCALES),
});
export const PropSpec = z.strictObject({
  template: z.enum(PROP_TEMPLATES),
  color: z.enum(PROP_COLORS),
  size: z.literal(PROP_SIZES),
  transparent: z.literal(true),
});
export const PropSubmission = PropBrief.extend({
  spec: PropSpec,
  styleRevisionId: Id,
  seed: z.number().int().min(0).max(0xffffffff).optional(),
});

export type PropBrief = z.infer<typeof PropBrief>;
export type PropSpec = z.infer<typeof PropSpec>;
export type PropSubmission = z.infer<typeof PropSubmission>;
export type PropIssue = { field: "template" | "color" | "size" | "transparent"; code: "unsupported" | "ambiguous" };
