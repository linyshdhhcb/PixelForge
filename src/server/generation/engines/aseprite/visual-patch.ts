import { z } from "zod";
import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetSpec } from "@/contracts/asset-plan";
import { geometryDraftSchema, type GeometryDrawing, type GeometryShape } from "./geometry-recipe";

const Tone = z.enum(["ink", "shadow", "base", "light", "accent"]);
const Shape = z.strictObject({
  op: z.enum(["rect", "ellipse", "polygon", "line", "pixel"]),
  tone: Tone, coords: z.array(z.number()),
});
const Finding = z.strictObject({ target: z.string(), frame: z.number(), issue: z.string() });
export const VisualReview = z.strictObject({
  findings: z.array(Finding),
  colors: z.array(z.strictObject({ name: z.string(), tone: Tone, color: z.string() })),
  shapes: z.array(z.strictObject({ name: z.string(), index: z.number(), shape: Shape })),
  poses: z.array(z.strictObject({
    atMs: z.number(), name: z.string(), field: z.enum(["angle", "dx", "dy", "hidden"]), value: z.number(),
  })),
  timing: z.array(z.strictObject({ atMs: z.number(), newTimeMs: z.number() })),
  durationMs: z.number().nullable(),
});
export type VisualReview = z.infer<typeof VisualReview>;
export type VisualReviewRecord =
  { status: "applied" | "kept"; findings: VisualReview["findings"]; edits: number } |
  { status: "unavailable" };

function withinLimits(review: VisualReview) {
  return review.findings.length <= 4 && review.colors.length <= 4 && review.shapes.length <= 4 &&
    review.poses.length <= 6 && review.timing.length <= 4;
}

function decodeShape(value: z.infer<typeof Shape>): GeometryShape | null {
  const { coords, op, tone } = value;
  if (coords.some(n => !Number.isSafeInteger(n))) return null;
  const [x, y, w, h] = coords;
  if (op === "polygon" && coords.length >= 6 && coords.length <= 24 && coords.length % 2 === 0) {
    const points = Array.from({ length: coords.length / 2 }, (_, i) => ({ x: coords[i * 2]!, y: coords[i * 2 + 1]! }));
    return { op, tone, points };
  }
  if (op === "pixel" && coords.length === 2) return { op, tone, x, y };
  if (coords.length !== 4) return null;
  if (op === "rect" || op === "ellipse") return { op, tone, x, y, w, h };
  if (op === "line") return { op, tone, x, y, x2: w, y2: h };
  return null;
}

export function applyVisualPatch(base: GeometryDrawing, review: VisualReview, spec: AssetSpec, frameCount: number) {
  const candidate = structuredClone(base);
  const targets = new Set([
    ...base.materials.map(material => "material:" + material.name),
    ...base.parts.map(part => "part:" + part.name),
    ...(base.motion ? ["timing", ...base.parts.map(part => "motion:" + part.name)] : []),
  ]);
  if (!withinLimits(review) || review.findings.some(finding =>
        !targets.has(finding.target) || !Number.isInteger(finding.frame) || finding.frame < 1 || finding.frame > frameCount ||
        !finding.issue.trim() || finding.issue.length > 240)) return null;
  const approved = new Set(review.findings.map(finding => finding.target));
  const edited = new Set<string>();
  function claim(target: string, key: string) {
    if (!approved.has(target) || edited.has(key)) return false;
    edited.add(key);
    return true;
  }
  for (const edit of review.colors) {
    const material = candidate.materials.find(value => value.name === edit.name);
    if (!material || !/^#[0-9a-fA-F]{6}$/.test(edit.color) || !claim("material:" + edit.name, "color:" + edit.name + ":" + edit.tone)) return null;
    material[edit.tone] = edit.color;
  }
  for (const edit of review.shapes) {
    const part = candidate.parts.find(value => value.name === edit.name);
    const shape = decodeShape(edit.shape);
    if (!part || !shape || !Number.isInteger(edit.index) || edit.index < 0 || edit.index > part.shapes.length ||
        !claim("part:" + edit.name, "shape:" + edit.name + ":" + edit.index)) return null;
    part.shapes[edit.index] = shape;
  }
  const motion = candidate.motion;
  for (const edit of review.poses) {
    const pose = motion?.poses.find(value => value.atMs === edit.atMs);
    if (!pose || !candidate.parts.some(part => part.name === edit.name) ||
        !claim("motion:" + edit.name, "pose:" + edit.atMs + ":" + edit.name + ":" + edit.field)) return null;
    let change = pose.changes.find(value => value.part === edit.name);
    if (!change) {
      change = { part: edit.name };
      pose.changes.push(change);
    }
    if (edit.field === "hidden") {
      if (edit.value !== 0 && edit.value !== 1) return null;
      change.hidden = edit.value === 1;
    } else change[edit.field] = edit.value;
  }
  if (review.timing.length || review.durationMs !== null) {
    if (!motion || !approved.has("timing")) return null;
    const edits = new Map(review.timing.map(edit => [edit.atMs, edit.newTimeMs]));
    if (edits.size !== review.timing.length || [...edits.keys()].some(time => !motion.poses.some(pose => pose.atMs === time))) return null;
    motion.beatTimes = motion.beatTimes?.map(time => edits.get(time) ?? time);
    for (const pose of motion.poses) pose.atMs = edits.get(pose.atMs) ?? pose.atMs;
    if (review.durationMs !== null) motion.durationMs = review.durationMs;
  }
  if (!geometryDraftSchema(spec).safeParse({ drawing: candidate }).success || canonicalDigest(base) === canonicalDigest(candidate)) return null;
  return { drawing: candidate, edits: edited.size + review.timing.length + (review.durationMs === null ? 0 : 1) };
}

export function selectVisualPatch(base: GeometryDrawing, review: VisualReview, spec: AssetSpec, frameCount: number) {
  if (!withinLimits(review)) return null;
  const complete = applyVisualPatch(base, review, spec, frameCount);
  if (complete) return { ...complete, findings: review.findings, partial: false };

  // Keep all edits to a single target together. Test each group with the edits already accepted.
  const accepted = new Set<string>();
  let best: (NonNullable<ReturnType<typeof applyVisualPatch>> & { findings: VisualReview["findings"]; partial: boolean }) | null = null;
  for (const target of new Set(review.findings.map(finding => finding.target))) {
    const include = (name: string) => name === target || accepted.has(name);
    const selected = {
      findings: review.findings.filter(finding => include(finding.target)),
      colors: review.colors.filter(edit => include("material:" + edit.name)),
      shapes: review.shapes.filter(edit => include("part:" + edit.name)),
      poses: review.poses.filter(edit => include("motion:" + edit.name)),
      timing: include("timing") ? review.timing : [],
      durationMs: include("timing") ? review.durationMs : null,
    };
    const patch = applyVisualPatch(base, selected, spec, frameCount);
    if (!patch || patch.edits === best?.edits) continue;
    accepted.add(target);
    best = { ...patch, findings: selected.findings, partial: true };
  }
  return best;
}
