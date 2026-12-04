import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { z } from "zod";
import { PlanDirection, type AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "../errors";
import { animationGraphic, animationIssue, characterSourceDigest } from "./character-animation";
import type { AssetEngine, RenderContext } from "./engines";
import { withPalette } from "./ppae-raster";

const version = "0.4.0+explorer.1";
const size = 64;
const archetype = "explorer";
const worker = resolve(import.meta.dir, "../../../scripts/engines/spritekiln_worker.py");
const base = resolve(import.meta.dir, "../../../data/engines/spritekiln");
const defaultPython = resolve(base, process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const directions = PlanDirection.options;
const actions = ["idle", "walk"];
const capability = { profile: "character", form: "clip", production: "spritekiln", sizes: [size],
  archetypes: [archetype], directions, actions } as const;

const probed = new Map<string, boolean>();

function pythonPath() {
  const path = process.env.PIXELFORGE_SPRITEKILN_PYTHON || defaultPython;
  if (!isAbsolute(path) || !existsSync(path)) return null;
  if (!probed.has(path)) {
    try {
      const result = Bun.spawnSync([path, "-I", worker, "--probe"], {
        env: workerEnvironment(tmpdir()), stdout: "ignore", stderr: "ignore", timeout: 3_000,
      });
      probed.set(path, result.success);
    } catch {
      probed.set(path, false);
    }
  }
  return probed.get(path) ? path : null;
}

function workerEnvironment(temp: string) {
  const systemRoot = process.env.SystemRoot;
  return { ...(systemRoot ? { SystemRoot: systemRoot } : {}), TEMP: temp, TMP: temp,
    OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "1", SPRITEKILN_BACKEND: "numpy" };
}

const point = z.tuple([z.int().min(0).max(size - 1), z.int().min(0).max(size - 1)]);
const payload = z.object({
  pivot: point, yaw: z.number().min(-180).max(180),
  light: z.object({ dir: z.tuple([z.number(), z.number(), z.number()]), ambient: z.number(), mode: z.string() }).passthrough(),
  frames: z.array(z.object({
    rgba: z.string().length(Math.ceil(size * size * 4 / 3) * 4), durationMs: z.int().min(40).max(600),
    events: z.array(z.string().regex(/^[a-z][a-z0-9_]{0,31}$/)).max(4),
    anchors: z.record(z.enum(["main_hand", "back"]), point),
    normalSha256: z.string().regex(/^[a-f0-9]{64}$/),
  })).min(2).max(8),
});
const recipeSchema = z.object({ direction: PlanDirection, action: z.enum(["idle", "walk"]), color: z.string().regex(/^#[0-9a-f]{6}$/) });

async function readLimited(stream: ReadableStream<Uint8Array>, limit: number) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let result = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return result + decoder.decode();
      bytes += value.byteLength;
      if (bytes > limit) throw animationIssue("spritekiln_output_limit");
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}

async function render(recipe: z.infer<typeof recipeSchema>, spec: AssetSpec, ctx: RenderContext) {
  const python = pythonPath();
  if (!python) throw new DomainFailure("capability_missing", "SpriteKiln Python environment is unavailable");
  const timeout = AbortSignal.timeout(30_000);
  const signal = AbortSignal.any([ctx.signal, timeout]);
  const child = Bun.spawn([python, "-I", worker], {
    cwd: ctx.workDir, signal, stdin: new TextEncoder().encode(JSON.stringify({ ...recipe, direction: recipe.direction.toLowerCase() })),
    stdout: "pipe", stderr: "pipe",
    env: workerEnvironment(ctx.workDir),
  });
  let raw: string;
  try {
    const [output, , code] = await Promise.all([readLimited(child.stdout, 196_608), readLimited(child.stderr, 16_384), child.exited]);
    if (code !== 0) throw animationIssue(timeout.aborted ? "spritekiln_timeout" : "spritekiln_worker_failed");
    raw = output;
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
  }
  let data: z.infer<typeof payload>;
  try {
    data = payload.parse(JSON.parse(raw));
  } catch {
    throw animationIssue("spritekiln_invalid_output");
  }
  return animationGraphic(spec, data.frames.map(frame => ({
    pixels: withPalette(Buffer.from(frame.rgba, "base64"), spec.palette), pivot: data.pivot,
    anchors: { ...frame.anchors, ground: data.pivot }, durationMs: frame.durationMs, events: frame.events,
  })), "loop", {
    sourceDigest: characterSourceDigest(spec, version, recipe.color), archetype,
    source: { preset: archetype, version, color: recipe.color },
    yawDegrees: data.yaw, lighting: { space: "camera", ...data.light }, sampling: "draft",
    normalSha256: data.frames.map(frame => frame.normalSha256),
  });
}

export const spritekilnEngine: AssetEngine = {
  id: "spritekiln", version,
  capabilities: () => pythonPath() ? [capability] : [],
  supports: spec => Boolean(pythonPath()) && spec.profile === capability.profile && spec.form === capability.form &&
    spec.production === capability.production && spec.size === size && spec.archetype === archetype &&
    directions.some(direction => direction === spec.variant.direction) && actions.some(action => action === spec.variant.action),
  estimate: () => ({ modelRuns: 0, outputBytes: 64 * 1024 }),
  async prepare(spec) {
    return recipeSchema.parse({ direction: spec.variant.direction, action: spec.variant.action,
      color: (spec.variant.color ?? spec.color ?? "#416a84").toLowerCase() });
  },
  generate: (recipe, spec, ctx) => render(recipeSchema.parse(recipe), spec, ctx),
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};
