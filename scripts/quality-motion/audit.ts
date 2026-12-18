import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { animationClock } from "@/lib/media/animation-clock";
import { motionTrace, transition } from "@/server/generation/engines/motion/timeline";
import { directory, units, ensure, load, sha, save, root } from "../quality-bench/base";
import { replay } from "../quality-bench/report";
export const motionUnits = units.filter((u) => u.item.playback !== "still");
export function motionDir(name: string) {
  if (name === "base-v1") return directory(name);
  ensure(/^motion-[a-z0-9-]{1,32}$/.test(name), "invalid_directory");
  const parent = path.resolve(root, "../03");
  for (const p of [parent, path.join(parent, name)]) {
    if (!fs.existsSync(p)) fs.mkdirSync(p);
    ensure(fs.lstatSync(p).isDirectory(), "invalid_dir");
  }
  return path.join(parent, name);
}
export async function audit(name: string) {
  const dir = motionDir(name);
  const evidence = [];
  for (const { u, result: r } of replay(dir, motionUnits)) {
    ensure(r?.technical, "missing_output_" + u.key);
    const { size } = u.item;
    for (const m of r.revisions) {
      const file = path.join(dir, u.key, m.stage);
      const atlas = await sharp(file + ".png")
        .toColourspace("srgb")
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const gif = sharp(file + ".gif", { animated: true });
      const meta = await gif.metadata();
      const decoded = await gif.ensureAlpha().raw().toBuffer();
      const side = load<{
        preview: { frames: { rect: number[]; durationMs: number }[]; playback: string };
        events?: { atMs: number }[];
        stages?: {
          stage: string;
          firstFrame: number;
          frameCount: number;
          durationMs: number;
          sourceRevisionId?: string;
        }[];
      }>(file + ".json");
      ensure(
        meta.pages === m.frames.length &&
          meta.pageHeight === size &&
          meta.width === size &&
          side.preview.playback === u.item.playback &&
          side.preview.frames.length === m.frames.length,
        "timeline",
      );
      ensure(
        m.playback === "loop" ? meta.loop === 0 : !fs.readFileSync(file + ".gif").includes(Buffer.from("NETSCAPE2.0")),
        "gif_loop",
      );
      const holds = m.frames.map((f) => f.durationMs),
        clock = animationClock(holds);
      ensure(clock.delays && JSON.stringify(clock.delays) === JSON.stringify(meta.delay), "gif_time");
      const pixels = m.frames.map(({ rect, durationMs }, i) => {
        const [x, y, w, h] = rect as [number, number, number, number];
        const f = side.preview.frames[i]!;
        ensure(
          JSON.stringify(rect) === JSON.stringify(f.rect) &&
            f.durationMs === durationMs &&
            w === size &&
            h === size &&
            x >= 0 &&
            y >= 0 &&
            x + w <= atlas.info.width &&
            y + h <= atlas.info.height,
          "invalid_rect",
        );
        const b = Buffer.alloc(size * size * 4);
        for (let row = 0; row < size; row++) {
          const at = 4 * ((y + row) * atlas.info.width + x);
          atlas.data.copy(b, row * size * 4, at, at + size * 4);
        }
        ensure(sha(b) === m.sourceFrames![i], "source_changed");
        const page = decoded.subarray(i * b.length, (i + 1) * b.length);
        ensure(sha(page) === m.gif!.frameHashes[i], "gif_changed");
        let error = 0,
          visible = 0;
        for (let k = 0; k < b.length; k += 4) {
          ensure(page[k + 3]! >= 128 === b[k + 3]! >= 128, "gif_alpha");
          if (page[k + 3]) {
            visible++;
            for (let c = k; c < k + 3; c++) error += Math.abs(page[c]! - b[c]!);
          }
        }
        ensure(error <= visible * 36, "gif_color");
        return b;
      });
      const joins = [];
      if (m.stage === "sequence") {
        let i = 0;
        for (const stage of side.stages!) {
          const part = r.revisions.find(
            (part) => part.revisionId === stage.sourceRevisionId && part.stage === stage.stage,
          );
          ensure(
            part &&
              stage.firstFrame === i &&
              stage.frameCount === part.frames.length &&
              stage.durationMs === part.frames.reduce((a, f) => a + f.durationMs, 0),
            "missing_stage",
          );
          if (i) joins.push(transition(pixels[i - 1]!, pixels[i]!, size, holds[i - 1]!));
          for (const [j, frame] of part.frames.entries()) {
            ensure(frame.durationMs === holds[i] && part.sourceFrames![j] === m.sourceFrames![i], "wrong_segment");
            i++;
          }
        }
        ensure(i === m.frames.length, "incomplete_sequence");
      }
      for (const event of side.events ?? []) ensure(clock.boundaries.includes(event.atMs), "event_off_timeline");
      const trace = motionTrace(pixels, size, holds, m.playback === "loop");
      evidence.push({ key: u.key, stage: m.stage, frames: holds.length, clock, trace, joins });
      console.log(
        u.key,
        m.stage,
        holds.length,
        clock.totalMs,
        Math.max(...clock.errorMs!.map(Math.abs)),
        trace.sameEnds ? "same" : "",
        trace.jump ? "jump" : "",
      );
    }
  }
  const out = path.resolve(root, "../03", name + "-audit.json");
  save(out, evidence);
  console.log(
    sha(fs.readFileSync(out)),
    evidence.reduce((n, r) => n + r.frames, 0),
  );
}
if (import.meta.main) await audit(process.argv[2]!);
