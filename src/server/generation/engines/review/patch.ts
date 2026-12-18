import type { AssetSpec } from "@/contracts/asset-plan";
import type { GeometryDrawing } from "../aseprite/geometry-recipe";
import { motionDocument, raster } from "../motion/articulated";
import { pixelArtwork } from "../still-art/inspect";
import { draftSchema, type Draft, type Decision } from "./evidence";
import type { Graphic } from "../pixelbolt/pixelbolt";
import sharp from "sharp";

const rgb = (s: string) => Buffer.from(s.slice(1), "hex");
const luma = (s: string) => rgb(s).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i]!, 0);
const nearWhite = (s: string, ratio: number) =>
  "#" + Buffer.from(rgb(s).map((k) => Math.round(k + (255 - k) * ratio))).toString("hex");

export function propose(input: Draft, decision: Decision, spec: AssetSpec) {
  const choice = decision.patch;
  if (!choice) return;
  const finding = decision.findings[choice.finding];
  if (!finding) return;
  const { operation, index } = choice;
  const draft = structuredClone(input);
  const drawing: GeometryDrawing = draft.drawing;
  const target = drawing.parts.find((p) => p.name === finding.part);
  if (!target || (!["uncover", "timing"].includes(operation) && index !== -1)) return;
  const targets = new Set([target.name]);
  const bounds = { x: 0, y: 0, w: spec.size, h: spec.size };
  const colors = new Map<string, Set<number>>();
  let gain = 0;
  if (operation === "highlight") {
    if (!("composition" in draft) || spec.palette.policy === "strict") return;
    const mat = drawing.materials.find((m) => m.name === target.material)!;
    if (!mat.light || luma(mat.light) - luma(mat.base) > 10 || luma(mat.base) > 218) return;
    for (const p of drawing.parts) if (p.material === mat.name) targets.add(p.name);
    for (const tone of ["light", "accent"] as const) {
      const current = mat[tone];
      if (!current) continue;
      const next = nearWhite(mat.base, tone === "light" ? 0.4 : 0.78);
      if (luma(next) <= luma(current) + 10) continue;
      gain = Math.max(gain, luma(next) - luma(current));
      const allowed = colors.get(current.toLowerCase()) ?? new Set<number>();
      colors.set(current.toLowerCase(), allowed.add(parseInt(next.slice(1), 16)));
      mat[tone] = next;
    }
    if (gain < 18) return;
  } else if (operation === "uncover") {
    if (!("composition" in draft) || target.shapes.length < 3 || index !== target.shapes.length - 1) return;
    const cover = target.shapes[index];
    if (
      !cover ||
      cover.op !== "rect" ||
      !cover.w ||
      !cover.h ||
      cover.w * cover.h < spec.size ** 2 * 0.035 ||
      cover.w * cover.h > spec.size ** 2 * 0.34
    )
      return;
    Object.assign(bounds, { x: cover.x, y: cover.y, w: cover.w, h: cover.h });
    target.shapes.splice(index, 1);
  } else {
    const motion = drawing.motion;
    if (
      !motion ||
      !("performance" in draft) ||
      motion.driver !== target.name ||
      draft.performance.fixed.includes(target.name)
    )
      return;
    const poses = motion.poses;
    const list = poses.map((p) => p.changes.find((c) => c.part === target.name));
    const angles = list.map((c) => c?.angle ?? 0);
    const range = Math.max(...angles) - Math.min(...angles);
    if (operation === "amplitude") {
      if (
        !target.pivot ||
        range < 2 ||
        range > 16 ||
        Math.max(...angles.map(Math.abs)) > 16 ||
        !draft.performance.principles.includes("suspension")
      )
        return;
      const scale = Math.min(4, 42 / range);
      for (const c of list) if (c?.angle) c.angle = Math.round(c.angle * scale * 10) / 10;
      gain = range * (scale - 1);
    } else if (operation === "close_loop") {
      if (draft.performance.end !== "cycle" || poses.length < 4 || !target.pivot) return;
      const tail = list.at(-1),
        a = angles[0]!,
        b = angles.at(-2)!;
      if (
        tail?.angle === undefined ||
        Math.abs(b - a) > 8 ||
        Math.abs(tail.angle - a) < 5 ||
        Math.abs(tail.angle - a) > 50 ||
        draft.performance.events.some((e) => e.key === poses.length - 1 && e.part === target.name)
      )
        return;
      const delta = poses.at(-1)!.atMs - poses.at(-2)!.atMs;
      const next = b + ((a - b) * delta) / (motion.durationMs - poses.at(-2)!.atMs);
      gain = Math.abs(tail.angle - a) - Math.abs(next - a);
      tail.angle = Math.round(next * 10) / 10;
      if (gain < 4) return;
    } else {
      if (
        index <= 0 ||
        index >= poses.length - 1 ||
        spec.animation?.beats?.length ||
        motion.beatTimes?.length ||
        draft.performance.events.some((e) => e.key === index) ||
        draft.performance.followers.length
      )
        return;
      const prev = poses[index - 1]!,
        curr = poses[index]!,
        next = poses[index + 1]!;
      if (prev.ease === "hold" || curr.ease === "hold" || Math.min(curr.atMs - prev.atMs, next.atMs - curr.atMs) > 25)
        return;
      const mid = Math.floor((prev.atMs + next.atMs) / 2);
      gain = Math.abs(curr.atMs - mid);
      if (gain < 30 || gain > 120) return;
      curr.atMs = mid;
    }
    for (const p of drawing.parts) if (p.parent && targets.has(p.parent)) targets.add(p.name);
    if (draft.performance.fixed.some((n) => targets.has(n))) return;
  }
  return { draft: draftSchema.parse(draft), operation, targets, bounds, colors, gain };
}

type Patch = NonNullable<ReturnType<typeof propose>>;
function allowedArea(source: Draft, proposal: Patch, spec: AssetSpec) {
  const n = spec.size;
  const area = new Uint8Array(n * n);
  for (const d of [source, proposal.draft]) {
    if ("performance" in d) {
      const { doc } = motionDocument(spec, d);
      for (const [i, layer] of doc.layers.entries())
        if (proposal.targets.has(layer)) {
          for (const mask of raster(doc, spec, i))
            for (let j = 0; j < area.length; j++)
              if (mask[j * 4 + 3]) {
                const x = j % n,
                  y = Math.floor(j / n);
                // Include the one-pixel difference between the native polygon edge and Pixelbolt.
                for (let dy = Math.max(0, y - 1); dy <= Math.min(n - 1, y + 1); dy++)
                  for (let dx = Math.max(0, x - 1); dx <= Math.min(n - 1, x + 1); dx++) area[dy * n + dx] = 1;
              }
        }
    } else {
      const { planes } = pixelArtwork(d, spec);
      const b = proposal.bounds;
      for (let i = 0; i < area.length; i++) {
        const x = i % n,
          y = Math.floor(i / n);
        if (x < b.x || x >= b.x + b.w || y < b.y || y >= b.y + b.h) continue;
        const top = planes.findLastIndex((plane) => !!plane[i * 4 + 3]);
        if (top >= 0 && proposal.targets.has(d.drawing.parts[top]!.name)) area[i] = 1;
      }
    }
  }
  return area;
}
export async function frames(g: Graphic, n: number) {
  const pixels = await sharp(g.png).toColourspace("srgb").ensureAlpha().raw().toBuffer();
  const preview = g.preview?.kind === "animation" ? g.preview.frames : [{ rect: [0, 0, n, n], durationMs: 0 }];
  let at = 0;
  return preview.map((f) => {
    const [left, top, w, h] = f.rect;
    if (w !== n || h !== n || left === undefined || top === undefined) throw Error("bad_rect");
    const rgba = Buffer.alloc(n * n * 4);
    for (let y = 0; y < n; y++) {
      const k = ((top + y) * g.width + left) * 4;
      pixels.copy(rgba, y * n * 4, k, k + 4 * n);
    }
    const start = at;
    at += f.durationMs ?? 0;
    return { rgba, start, end: at };
  });
}

export async function verifyChange(before: Graphic, after: Graphic, source: Draft, p: Patch, spec: AssetSpec) {
  if (
    JSON.stringify(before.pivot) !== JSON.stringify(after.pivot) ||
    (before.preview?.kind === "animation" ? before.preview.playback : null) !==
      (after.preview?.kind === "animation" ? after.preview.playback : null)
  )
    return;
  const area = allowedArea(source, p, spec);
  if (!area.includes(0)) return;
  const [a, b] = await Promise.all([frames(before, spec.size), frames(after, spec.size)]);
  if (a.at(-1)!.end !== b.at(-1)!.end) return;
  let changed = 0,
    brightened = 0,
    protectedPixels = 0;
  const revealed = new Set<number>();
  for (const time of new Set([...a, ...b].map((f) => f.start))) {
    const prev = a.findLast((f) => f.start <= time)!.rgba,
      next = b.findLast((f) => f.start <= time)!.rgba;
    for (let i = 0; i < area.length; i++) {
      const px = prev.readUInt32BE(i * 4),
        newPx = next.readUInt32BE(i * 4);
      if (!area[i]) protectedPixels++;
      if (px === newPx) continue;
      if (!area[i]) return;
      if (p.operation === "highlight") {
        const to = p.colors.get("#" + prev.toString("hex", i * 4, i * 4 + 3));
        if (!to?.has(newPx >>> 8) || (px & 255) !== (newPx & 255)) return;
        brightened++;
      }
      if (p.operation === "uncover" && newPx & 255) revealed.add(newPx);
      changed++;
    }
  }
  if (p.operation === "highlight" && brightened < 4) return;
  if (p.operation === "uncover" && (revealed.size < 4 || changed < spec.size)) return;
  if (!changed || !protectedPixels) return;
  return { changed, protectedPixels, gain: p.operation === "uncover" ? revealed.size : Math.round(p.gain * 100) / 100 };
}
