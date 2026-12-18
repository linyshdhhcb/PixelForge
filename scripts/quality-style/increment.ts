import { Database } from "bun:sqlite";
import path from "node:path";
import { copyFileSync, cpSync, mkdirSync, readFileSync } from "node:fs";
import { decode } from "fast-png";
import { load, ensure, type Run } from "../quality-bench/base";
import type { Media } from "../quality-bench/media";
import type { PlanIR } from "@/contracts/asset-plan";
import { singleEffectTimeline } from "@/domain/production/compile-plan";
import { checkEffectFinish } from "@/server/generation/engines/animation/effect-finish";
import { DomainFailure } from "@/server/errors";

export function fromPrevious(root: string, prior: string) {
  const source = path.resolve(root, "..", prior);
  const { plan, prompt } = load<{ plan: PlanIR; prompt: string }>(path.join(source, "spec.json"));
  const approved = load<Media[]>(path.join(source, "approved.json"));
  const run = load<Run>(path.join(source, "run.json"));
  const slots = plan.slots.filter((s) => s.requirement === "required");
  const affected = slots.filter((slot) =>
    singleEffectTimeline(plan.intent.assets.find((a) => a.key === slot.spec.key)!),
  );
  for (const slot of affected) {
    const spec = {
      ...slot.spec,
      effectTimeline: singleEffectTimeline(plan.intent.assets.find((a) => a.key === slot.spec.key)!),
    };
    const clip = approved[slots.indexOf(slot)]!;
    const { data, width, channels } = decode(readFileSync(path.join(source, "set", clip.png)));
    ensure(channels === 4, "invalid_atlas");
    const frames = clip.frames.map((f) => {
      const buf = new Uint8Array(spec.size ** 2 * 4);
      for (let y = 0; y < spec.size; y++) {
        const offset = ((f.rect[1]! + y) * width + f.rect[0]!) * 4;
        buf.set(data.subarray(offset, offset + spec.size * 4), y * spec.size * 4);
      }
      return buf;
    });
    let detected = false;
    try {
      checkEffectFinish(spec, frames);
    } catch (e) {
      if (e instanceof DomainFailure && e.details?.reason === "effect_end_incomplete") detected = true;
      else throw e;
    }
    ensure(detected, "regression_not_reproduced");
  }
  const setup = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    const base = path.join(source, "local-data");
    const old = new Database(path.join(base, "studio.sqlite"), { readonly: true });
    try {
      old.query("VACUUM INTO ?").run(path.join(dir, "studio.sqlite"));
    } finally {
      old.close();
    }
    cpSync(path.join(base, "blobs"), path.join(dir, "blobs"), { recursive: true });
    copyFileSync(path.join(base, ".runtime-settings-key"), path.join(dir, ".runtime-settings-key"));
    copyFileSync(path.join(source, "reference.png"), path.join(root, "reference.png"));
  };
  return { setup, plan, run, prompt, approved, slots, affected };
}
