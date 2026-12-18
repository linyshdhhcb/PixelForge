import { z } from "zod";
import type { AssetSpec } from "@/contracts/asset-plan";
import { DurationMs, HexColor, Slug } from "@/contracts/common";
import { ArtOperation, compileArtOps, drawingFits, type DrawOp } from "@/contracts/pixelbolt-recipe";
import { animationFitsPixelBudget } from "@/lib/media/animation-budget";

const Name = Slug.max(24);
const Point = z.strictObject({ x: z.int().min(0).max(63), y: z.int().min(0).max(63) });
const Tone = z.enum(["ink", "shadow", "base", "light", "accent"]);
const Material = z.strictObject({
  name: Name, base: HexColor, ink: HexColor.optional(), shadow: HexColor.optional(),
  light: HexColor.optional(), accent: HexColor.optional(),
});
const Shape = ArtOperation.omit({ color: true }).extend({ tone: Tone });
const Shapes = z.array(Shape).min(1).max(20);
const Part = z.strictObject({
  name: Name, material: Name, role: z.enum(["body", "detail", "effect"]),
  pivot: Point.optional(), parent: Name.optional(), shapes: Shapes,
});
const Change = z.strictObject({
  part: Name, dx: z.int().min(-63).max(63).optional(), dy: z.int().min(-63).max(63).optional(),
  angle: z.number().min(-720).max(720).optional(), hidden: z.boolean().optional(), shapes: Shapes.optional(),
});
const Pose = z.strictObject({
  atMs: z.int().nonnegative(),
  ease: z.enum(["smooth", "linear", "hold"]).optional(), changes: z.array(Change).max(10),
});
const Motion = z.strictObject({
  durationMs: DurationMs, driver: Name, poses: z.array(Pose).min(2), beatTimes: z.array(z.int().nonnegative()).optional(),
});
export const Drawing = z.strictObject({
  pivot: Point, materials: z.array(Material).min(1).max(8), parts: z.array(Part).min(1).max(10), motion: Motion.optional(),
});
export const AsepriteGeometryRecipe = z.strictObject({
  type: z.literal("aseprite/2"), runtimeVersion: z.string().min(1).max(80), drawing: Drawing,
  visualReview: z.strictObject({
    status: z.enum(["applied", "kept", "unavailable", "interrupted"]), edits: z.int().nonnegative().optional(),
    findings: z.array(z.strictObject({ target: z.string(), frame: z.int().positive(), issue: z.string() })).max(4).optional(),
  }).optional(),
});

export type GeometryDrawing = z.infer<typeof Drawing>;
export type GeometryMaterial = z.infer<typeof Material>;
export type GeometryPart = z.infer<typeof Part>;
export type GeometryPose = z.infer<typeof Pose>;
export type GeometryShape = z.infer<typeof Shape>;

export function partOps(shapes: GeometryShape[], material: GeometryMaterial) {
  if (shapes.some(shape => !material[shape.tone])) return null;
  const { data } = compileArtOps(shapes.map(({ tone, ...op }) => ({ ...op, color: material[tone]! })));
  return data ?? null;
}

function geometryOnly(ops: DrawOp[]) {
  return ops.map(({ color: _, ...op }) => op);
}

export function geometryDraftSchema(spec: AssetSpec, first?: () => GeometryDrawing | undefined, allowCompositionDraft = false) {
  return z.strictObject({
    drawing: Drawing.optional(),
    pivot: Point.optional(),
    parts: z.array(Part).min(1).max(10).optional(),
    materials: z.array(Material).min(1).max(8).optional(),
    motion: Motion.optional(),
    keepOriginal: z.literal(true).optional(),
  }).superRefine((draft, ctx) => {
    const issue = (message: string, path: (string | number)[] = []) => ctx.addIssue({ code: "custom", message, path });
    const input = resolveGeometryDraft(draft, first?.());
    if (!input) return issue("Submit the complete drawing first. After review, submit a drawing, complete changed sections or keepOriginal.");
    const { pivot, materials, parts, motion } = input;
    const inside = ({ x, y }: typeof pivot) => x < spec.size && y < spec.size;
    if (!inside(pivot)) issue("Place the sprite pivot within the canvas.", ["drawing", "pivot"]);
    const palette = new Set(spec.palette.colors.map(color => color.toLowerCase()));
    const materialMap = new Map(materials.map(mat => [mat.name, mat]));
    if (materialMap.size !== materials.length) issue("Use unique material names.", ["drawing", "materials"]);
    if (spec.palette.policy === "strict") materials.forEach(({ name: _, ...tones }, i) => {
      if (Object.values(tones).some(color => color && !palette.has(color.toLowerCase()))) {
        issue("Use only approved palette colors.", ["drawing", "materials", i]);
      }
    });
    const partMap = new Map<string, GeometryPart>();
    const checkShapes = (shapes: GeometryShape[], part: GeometryPart, path: (string | number)[]) => {
      const mat = materialMap.get(part.material);
      if (!mat) return issue("Use an existing material name.", path);
      for (const [index, shape] of shapes.entries()) {
        if (!mat[shape.tone]) {
          issue("Define the " + shape.tone + " color in material " + mat.name + ".", [...path, index, "tone"]);
          continue;
        }
        const ops = partOps([shape], mat);
        if (!ops) issue("Supply the required coordinates for " + shape.op + ".", [...path, index]);
        else if (!drawingFits({ ops }, spec.size)) issue("Keep the " + shape.op + " inside the " + spec.size + "px canvas.", [...path, index]);
      }
    };
    for (const [i, part] of parts.entries()) {
      if (partMap.has(part.name)) issue("Use unique part names.", ["drawing", "parts", i, "name"]);
      if (part.parent && !partMap.has(part.parent)) issue("Place the named parent before the child.", ["drawing", "parts", i, "parent"]);
      if (part.pivot && !inside(part.pivot)) issue("Place the part pivot within the canvas.", ["drawing", "parts", i, "pivot"]);
      checkShapes(part.shapes, part, ["drawing", "parts", i, "shapes"]);
      partMap.set(part.name, part);
    }
    if (!parts.some(part => part.role === "body")) issue("Mark the visible main form as body.", ["drawing", "parts"]);
    if (spec.form === "still") {
      if (motion) issue("Omit motion for a static sprite.", ["drawing", "motion"]);
      return;
    }
    if (!motion) {
      if (!allowCompositionDraft) issue("Supply durationMs, a primary moving part and its key poses.", ["drawing", "motion"]);
      return;
    }
    const driver = partMap.get(motion.driver);
    if (!driver || driver.role === "effect") issue("Name the visible primary moving part, such as a lid or bell.", ["drawing", "motion", "driver"]);
    const beats = spec.animation?.beats ?? [];
    let lastTime = -1;
    const driverPoses = new Set<string>();
    if (motion.poses[0]?.atMs !== 0) issue("The first pose must start at 0 ms.", ["drawing", "motion", "poses", 0, "atMs"]);
    if (!animationFitsPixelBudget(spec.size, spec.size, spec.frameCount ?? motion.poses.length) ||
        (spec.frameCount !== undefined && (spec.frameCount < motion.poses.length || spec.frameCount > motion.durationMs))) {
      issue("Fit distinct key poses into the frame and pixel budget.", ["drawing", "motion", "poses"]);
    }
    for (const [i, pose] of motion.poses.entries()) {
      const path = ["drawing", "motion", "poses", i];
      if (pose.atMs <= lastTime || pose.atMs >= motion.durationMs) issue("Use strictly increasing times inside the clip duration.", [...path, "atMs"]);
      lastTime = pose.atMs;
      const seen = new Set<string>();
      for (const [j, change] of pose.changes.entries()) {
        const part = partMap.get(change.part);
        const location = [...path, "changes", j];
        if (!part || seen.has(change.part)) { issue("Use each existing part name at most once per pose.", location); continue; }
        seen.add(change.part);
        if (change.angle && !part.pivot) issue("Set the rotating part's pivot at its joint.", location);
        if (change.shapes) checkShapes(change.shapes, part, [...location, "shapes"]);
      }
      if (driver && !pose.changes.find(change => change.part === driver.name)?.hidden) {
        const change = pose.changes.find(item => item.part === driver.name);
        const material = materialMap.get(driver.material);
        const ops = material && partOps(change?.shapes ?? driver.shapes, material);
        driverPoses.add(JSON.stringify([change?.dx ?? 0, change?.dy ?? 0, change?.angle ?? 0, ops && geometryOnly(ops)]));
      }
    }
    const times = motion.beatTimes ?? [];
    const poseTimes = new Set(motion.poses.map(pose => pose.atMs));
    if (times.length !== beats.length || times.some((time, i) => !poseTimes.has(time) || (i > 0 && time <= times[i - 1]!))) {
      issue("Supply beatTimes with one existing pose time in milliseconds per requested beat, in order. Omit it if there are no beats.",
        ["drawing", "motion", "beatTimes"]);
    }
    if (driver && driverPoses.size < 2) issue("Change the primary part's visible position, angle or geometry in at least two poses.", ["drawing", "motion", "poses"]);
  });
}

function resolveGeometryDraft(draft: { drawing?: GeometryDrawing; pivot?: GeometryDrawing["pivot"];
  parts?: GeometryPart[]; materials?: GeometryMaterial[];
  motion?: GeometryDrawing["motion"]; keepOriginal?: true }, first?: GeometryDrawing): GeometryDrawing | undefined {
  const patched = !!(draft.pivot || draft.parts || draft.materials || draft.motion);
  if ([!!draft.drawing, !!draft.keepOriginal, patched].filter(Boolean).length !== 1) return;
  if (draft.drawing) return draft.drawing;
  if (draft.keepOriginal) return first;
  const pivot = draft.pivot ?? first?.pivot;
  const parts = draft.parts ?? first?.parts;
  const materials = draft.materials ?? first?.materials;
  if (!pivot || !parts || !materials) return;
  return { pivot, parts, materials, motion: draft.motion ?? first?.motion };
}

export { resolveGeometryDraft };
