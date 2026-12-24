import { z } from "zod";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { realpath } from "node:fs/promises";
import { PlanDirection } from "@/contracts/asset-plan";
import { rasterIR } from "@/contracts/asset-ir";
import { compileMotion, type MotionInput } from "@/domain/production/motion-set";
import { readPngInfo } from "@/lib/media/png";

const point = z.tuple([z.number(), z.number()]);
const manifest = z.strictObject({
  version: z.literal("preview/1"),
  clips: z.array(z.strictObject({
    action: z.enum(["walk","idle"]), direction: PlanDirection,
    file: z.string().min(1), pivot: point, anchors: z.array(point).max(128).optional(),
    frames: z.array(z.strictObject({
      name: z.string().min(1).max(100), rect: z.tuple([z.int(),z.int(),z.int(),z.int()]),
      durationMs: z.int().min(1).max(60000),
    })).min(1).max(128),
  })).min(8).max(16),
});

/** A local manifest may only embed PNGs under its own directory. */
export async function loadMotionPack(path: string) {
  const base = dirname(await realpath(path));
  const spec = manifest.parse(await Bun.file(path).json());
  const inputs: MotionInput[] = [];
  const sheets: Record<string,string> = {};
  const directions = spec.clips.some(c => c.direction.length === 2) ? 8 : 4;
  for (const dir of PlanDirection.options.filter(d => directions === 8 || d.length === 1)) {
    for (const action of ["walk","idle"]) {
      if (!spec.clips.some(c => c.direction === dir && c.action === action))
        throw new Error("Missing " + action + "/" + dir);
    }
  }
  let total = 0;
  for (const clip of spec.clips) {
    const absolute = await realpath(resolve(base, clip.file));
    const local = relative(base, absolute);
    if (isAbsolute(local) || local.startsWith("..") || !/\.png$/i.test(local)) throw new Error("Expected a local PNG");
    const file = Bun.file(absolute);
    if (file.size > 4 * 1024 * 1024) throw new Error("Sheet exceeds 4 MiB");
    const png = await file.bytes();
    const info = readPngInfo(png);
    if (!info || info.width * info.height > 4194304) throw new Error("Invalid or oversized PNG");
    const hash = new Bun.CryptoHasher("sha256").update(png).digest("hex");
    if (!sheets[hash]) {
      total += png.length;
      if (total > 16 * 1024 * 1024) throw new Error("Motion pack exceeds 16 MiB");
      sheets[hash] = "data:image/png;base64," + Buffer.from(png).toString("base64");
    }
    const raster = rasterIR({ width: info.width, height: info.height, pivot: clip.pivot,
      preview: { kind: "animation", frames: clip.frames } }, hash);
    inputs.push({ action: clip.action, direction: clip.direction, anchors: clip.anchors, raster });
  }
  return { motion: compileMotion(inputs), sheets, directions };
}
