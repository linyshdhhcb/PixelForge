import type { AssetSpec } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";
import type { Draft } from "../generation/engines/review/evidence";
import { frames } from "../generation/engines/review/patch";
import { renderStill } from "../generation/engines/still-art/engine";
import { inspectComposition } from "../generation/engines/still-art/inspect";
import { expandDetails } from "../generation/engines/still-art/detail";
import { renderArticulated } from "../generation/engines/motion/articulated";
import { renderNativeDrawing } from "../generation/engines/aseprite/render";
import { compileAsepriteGeometry } from "../generation/engines/aseprite/geometry-compile";
import { spriteImage, type Graphic } from "../generation/engines/pixelbolt/pixelbolt";
import { stop, type Command, type Layers, type State } from "./revision-art";

function groups(plane: Uint8Array, n: number) {
  const colors = new Map<string, { x: number; y: number }[]>();
  for (let i = 0; i < n * n; i++)
    if (plane[i * 4 + 3]) {
      const hex = "#" + Buffer.from(plane.subarray(i * 4, i * 4 + 3)).toString("hex");
      if (!colors.has(hex)) colors.set(hex, []);
      colors.get(hex)!.push({ x: i % n, y: Math.floor(i / n) });
    }
  return [...colors].map(([color, points]) => ({ kind: "pixels", color, points }));
}
export async function drawEdited(art: Draft, state: State, spec: AssetSpec, dir: string, signal: AbortSignal) {
  const layers: Layers = new Map();
  const n = spec.size;
  if (Boolean(art.runtimeVersion) !== (art.engine === "aseprite")) stop("edit_engine_mismatch");
  if ("performance" in art) {
    const { graphic } = await renderArticulated(spec, art, dir, signal, art.runtimeVersion, {
      sampling: state.sampling,
      layers,
    });
    return { graphic, layers };
  }
  const output = await renderStill(art, spec, dir, signal, art.runtimeVersion, art.type);
  const names = art.drawing.parts.map((p) => p.name);
  let graphic: Graphic = output.graphic;
  let planes = output.planes;
  if (state.cuts.length) {
    const modified = new Set<number>();
    for (const { part, pixels } of state.cuts) {
      const i = names.indexOf(part);
      if (i < 0) stop("edit_missing_layer");
      modified.add(i);
      for (const k of pixels) planes[i]!.fill(0, k * 4, k * 4 + 4);
    }
    if (art.runtimeVersion) {
      const doc = compileAsepriteGeometry(expandDetails(art.drawing, art.detail, n), spec);
      for (const i of modified) doc.frames[0]!.ops[i] = groups(planes[i]!, n);
      const reopened: Uint8Array[] = [];
      const native = await renderNativeDrawing(doc, spec, dir, signal, art.runtimeVersion, (_, px) =>
        reopened.push(px),
      );
      for (const i of modified) if (!Buffer.from(planes[i]!).equals(reopened[i]!)) stop("edit_cut_reopen");
      planes = reopened;
      graphic = native.graphic;
      output.pixels = native.previewPixels;
    } else {
      const composite = new Uint8Array(n * n * 4);
      for (const plane of planes)
        for (let i = 0; i < plane.length; i += 4) if (plane[i + 3]) composite.set(plane.subarray(i, i + 4), i);
      output.pixels = composite;
      graphic = { ...spriteImage(composite, n), pivot: graphic.pivot };
    }
  }
  names.forEach((name, i) => layers.set(name, [planes[i]!]));
  graphic.metadata = {
    ...graphic.metadata,
    composition: inspectComposition(
      art,
      spec,
      output.pixels,
      planes,
      art.type !== "still-art/1",
      art.type === "still-art/5",
    ),
  };
  return { graphic, layers };
}
export type RenderedEdit = Awaited<ReturnType<typeof drawEdited>>;
export async function checkEdit(
  before: RenderedEdit,
  after: RenderedEdit,
  targets: Set<string>,
  spec: AssetSpec,
  cmd: Command,
  draft: Draft,
  frameRange?: [number, number],
  region?: { x: number; y: number; width: number; height: number },
) {
  const a = await frames(before.graphic, spec.size),
    b = await frames(after.graphic, spec.size);
  if (
    canonicalDigest(before.graphic.pivot) !== canonicalDigest(after.graphic.pivot) ||
    a.length !== b.length ||
    !a.length
  )
    stop("edit_pivot_or_count");
  const locks = [...before.layers.keys()].filter((name) => !targets.has(name));
  let changed = 0,
    protectedPixels = 0;
  const n = spec.size,
    energy: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const old = a[i]!,
      next = b[i]!;
    if (old.start !== next.start || old.end !== next.end) stop("edit_timing_drift");
    const editable = !frameRange || (i + 1 >= frameRange[0] && i + 1 <= frameRange[1]);
    const mask = new Uint8Array(n * n);
    for (const [name, planes] of before.layers) {
      const prev = planes[i]!,
        now = after.layers.get(name)?.[i] ?? stop("edit_missing_layer");
      const selected = editable && targets.has(name);
      if (!selected && !Buffer.from(prev).equals(now)) stop("edit_layer_drift");
      for (let j = 0; j < mask.length; j++) {
        const k = j * 4,
          x = j % n,
          y = Math.floor(j / n);
        const inside =
          !region || (x >= region.x && x < region.x + region.width && y >= region.y && y < region.y + region.height);
        if (
          !inside &&
          selected &&
          (prev[k] !== now[k] || prev[k + 1] !== now[k + 1] || prev[k + 2] !== now[k + 2] || prev[k + 3] !== now[k + 3])
        )
          stop("edit_outside_region");
        if (prev[k + 3] || now[k + 3]) {
          if (selected && inside) mask[j] = 1;
          else if (prev[k + 3] && now[k + 3]) mask[j] = 0;
        }
      }
    }
    let power = 0;
    for (let j = 0; j < mask.length; j++) {
      const k = j * 4;
      if (mask[j] && next.rgba[k + 3]) power += next.rgba[k]! + next.rgba[k + 1]! + next.rgba[k + 2]!;
      if (!mask[j]) protectedPixels++;
      if (old.rgba.readUInt32BE(k) === next.rgba.readUInt32BE(k)) continue;
      if (!mask[j] || (cmd.op === "palette" && old.rgba[k + 3] !== next.rgba[k + 3])) stop("edit_boundary_drift");
      changed++;
    }
    energy.push(power);
  }
  if (!changed || !protectedPixels) stop("edit_no_local_change");
  let peakMs: number | undefined;
  if (cmd.op === "event" && cmd.event === "peak" && "performance" in draft && draft.drawing.motion) {
    const index = energy.indexOf(Math.max(...energy));
    peakMs = b[index]!.start;
    const poses = draft.drawing.motion.poses;
    const t = poses[cmd.key]!.atMs;
    if (peakMs < t || peakMs >= (poses[cmd.key + 1]?.atMs ?? draft.drawing.motion.durationMs))
      stop("edit_peak_unverified");
  }
  return {
    changed,
    protectedPixels,
    unchangedLayers: locks,
    unchangedOutsideRegion: true,
    frameCount: a.length,
    durationMs: a.at(-1)!.end,
    peakMs,
  };
}
