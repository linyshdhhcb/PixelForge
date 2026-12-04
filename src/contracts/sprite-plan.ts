import { z } from "zod";

const Shape = z.strictObject({
  op: z.enum(["rect", "ellipse"]),
  x: z.number().int().min(0).max(31),
  y: z.number().int().min(0).max(31),
  w: z.number().int().min(1).max(32),
  h: z.number().int().min(1).max(32),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

export const SpritePlan = z.strictObject({
  title: z.string().trim().min(1).max(80),
  size: z.literal([16, 32]),
  shapes: z.array(Shape).min(3).max(32),
}).superRefine(({ size, shapes }, ctx) => {
  shapes.forEach(({ x, y, w, h }, index) => {
    if (x + w > size || y + h > size) {
      ctx.addIssue({ code: "custom", path: ["shapes", index], message: "Shape extends outside the canvas" });
    }
  });
  if (new Set(shapes.map(({ color }) => color.toLowerCase())).size > 12) {
    ctx.addIssue({ code: "custom", path: ["shapes"], message: "Use no more than 12 colors" });
  }
});

export type SpritePlan = z.infer<typeof SpritePlan>;
