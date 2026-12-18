import sharp from "sharp";
import { createHash, randomBytes } from "node:crypto";
import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetSpec } from "@/contracts/asset-plan";
import type { Graphic } from "../pixelbolt/pixelbolt";
import type { GeometryDrawing } from "../aseprite/geometry-recipe";
import { StillRecipe } from "../still-art/composition";
import { MotionRecipe } from "../motion/articulated";
import { z } from "zod";

export const draftSchema = z.union([StillRecipe, MotionRecipe]);
export type Draft = z.infer<typeof draftSchema>;
export const digest = (input: Uint8Array) => createHash("sha256").update(input).digest("hex");
export const decisionSchema = z.strictObject({
  proof: z.string(),
  findings: z.array(
    z.strictObject({
      defect: z.enum(["lost_reflection", "obstruction", "small_motion", "loop_jump", "uneven_timing", "other"]),
      part: z.string(),
      frame: z.int(),
      endFrame: z.int(),
    }),
  ),
  patch: z
    .strictObject({
      operation: z.enum(["highlight", "uncover", "amplitude", "close_loop", "timing"]),
      finding: z.int(),
      index: z.int(),
    })
    .nullable(),
});
export type Decision = z.infer<typeof decisionSchema>;
export function samples(image: Graphic, drawing?: GeometryDrawing) {
  let elapsed = 0;
  const frames =
    image.preview?.kind === "animation"
      ? image.preview.frames
      : [{ rect: [0, 0, image.width, image.height], durationMs: 0 }];
  const timeline = frames.map((frame, i) => {
    const entry = { number: i + 1, at: elapsed, rect: frame.rect, hold: frame.durationMs ?? 0 };
    elapsed += entry.hold;
    return entry;
  });
  const chosen = new Set([0, timeline.length - 1]);
  if (timeline.length > 1) {
    chosen.add(1);
    chosen.add(timeline.length - 2);
    for (let i = 1; i < 5; i++) chosen.add(Math.round((i * (timeline.length - 1)) / 5));
    for (const pose of drawing?.motion?.poses ?? []) {
      const index =
        timeline.reduce((a, b) => (Math.abs(a.at - pose.atMs) <= Math.abs(b.at - pose.atMs) ? a : b)).number - 1;
      chosen.add(index);
    }
  }
  return timeline.filter((_, i) => chosen.has(i));
}
export async function evidence(image: Graphic, draft: Draft, spec: AssetSpec, engine: string) {
  const drawing: GeometryDrawing = draft.drawing;
  const frames = samples(image, drawing),
    n = spec.size;
  const {png,challenge}=await visualSheet(image,n,frames);
  const fixed = "performance" in draft ? draft.performance.fixed : [];
  const request = {
    version: "visual/1" as const,engine,recipe:canonicalDigest(draft),source:digest(image.png),
    native:image.sourceFiles?.map(f=>digest(f.bytes))??[],sheet:digest(png),fixed,constraints:canonicalDigest(spec),
    frames:frames.map(({number,at,hold})=>({number,at,hold})),
  };
  return { png, challenge, request };
}
export async function visualSheet(image:Graphic,n:number,frames:ReturnType<typeof samples>){
  const challenge = randomBytes(3).toString("hex").toUpperCase();
  const columns = Math.min(4, frames.length),
    zoom = frames.length > 20 ? 2 : 4;
  const cell = zoom * n + n + 30,
    row = zoom * n + 46;
  const width = columns * cell,
    height = Math.ceil(frames.length / columns) * row + 42;
  const text = (s: string, x: number, y: number, w: number) => ({
    left: x,
    top: y,
    input: Buffer.from(
      '<svg width="' +
        w +
        '" height="26"><text x="1" y="20" font-family="monospace" font-size="17" fill="white">' +
        s +
        "</text></svg>",
    ),
  });
  const layers = [text(challenge, 10, 4, width - 12)];
  for (const [i, frame] of frames.entries()) {
    const [left, top, w, h] = frame.rect;
    if (w !== n || h !== n || left === undefined || top === undefined) throw Error("invalid_rectangle");
    const tile = sharp(image.png).extract({ left, top, width: n, height: n });
    const x = (i % columns) * cell + 8,
      y = Math.floor(i / columns) * row + 36;
    layers.push(
      text("#" + frame.number + "  " + frame.at + " ms", x, y, cell - 10),
      { left: x, top: y + 30, input: await tile.clone().png().toBuffer() },
      {
        left: x + n + 8,
        top: y + 30,
        input: await tile
          .resize(n * zoom, n * zoom, { kernel: "nearest" })
          .png()
          .toBuffer(),
      },
    );
  }
  const png = await sharp({ create: { width, height, channels: 3, background: "#242a36" } })
    .composite(layers)
    .png()
    .toBuffer();
  return {png,challenge};
}
export type Evidence = Awaited<ReturnType<typeof evidence>>;
export function checkDecision(raw: unknown, proof: Evidence, draft: Draft) {
  const result = decisionSchema.parse(raw);
  if (result.proof !== proof.challenge) throw Error("image_not_verified");
  const seen = new Set(proof.request.frames.map((f) => f.number));
  if (
    result.findings.length > 4 ||
    result.findings.some(
      (f) =>
        !draft.drawing.parts.some((p) => p.name === f.part) ||
        !seen.has(f.frame) ||
        !seen.has(f.endFrame) ||
        f.endFrame < f.frame,
    )
  )
    throw Error("invalid_finding");
  const edit = result.patch;
  if (edit) {
    const issue = result.findings[edit.finding];
    const expected = {
      highlight: "lost_reflection",
      uncover: "obstruction",
      amplitude: "small_motion",
      close_loop: "loop_jump",
      timing: "uneven_timing",
    }[edit.operation];
    if (!issue || issue.defect !== expected || proof.request.fixed.includes(issue.part)) throw Error("unrelated_patch");
  }
  return result;
}

// Reference-bound proof, kept with the adopted revision. Never exported as an asset.
export async function comparison(first: Graphic, next: Graphic, size: number) {
  const panels = [];
  let count = 1;
  for (const [row, image] of [first, next].entries()) {
    const frames =
      image.preview?.kind === "animation" ? image.preview.frames : [{ rect: [0, 0, size, size], durationMs: 0 }];
    count = Math.min(6, frames.length);
    let time = 0;
    const schedule = frames.map((f) => {
      const at = time;
      time += f.durationMs ?? 0;
      return { ...f, at };
    });
    for (let i = 0; i < count; i++) {
      const entry =
        schedule.findLast((f) => f.at <= Math.floor(((time - 1) * i) / Math.max(1, count - 1))) ?? schedule[0]!;
      const [left, top] = entry.rect;
      const input = await sharp(image.png)
        .extract({ left: left!, top: top!, width: size, height: size })
        .png()
        .toBuffer();
      panels.push({ input, left: i * (size + 2), top: row * (size + 3) });
    }
  }
  return (
    await sharp({ create: { width: count * (size + 2) - 2, height: size * 2 + 3, channels: 3, background: "#1d2330" } })
      .composite(panels)
      .png()
      .toBuffer()
  ).toString("base64");
}
