import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { REPO_ROOT } from "@/server/config";
import type { AssetIntent, PlanIR } from "@/contracts/asset-plan";
import input from "../../docs/qa/asset-quality/cases/v1.json";

export function ensure(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message);
}
export const sha = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
export const setDigest = sha(JSON.stringify(input));
ensure(setDigest === "8d901ed0ff6b0eec8e2fcc2bdaaae87e5aed9b88980f8daa74285a88e5932fc1", "case_set_changed");
const Route = z.enum(["aseprite", "pixelbolt", "auto"]);
export type Route = z.infer<typeof Route>;
export const cases = z
  .array(
    z.object({
      id: z.string().regex(/^[SAK][1-4]$/),
      prompt: z.string(),
      size: z.number().int(),
      routes: z.array(Route),
      playback: z.enum(["once", "loop", "still"]),
      heldOut: z.boolean(),
    }),
  )
  .parse(input.cases);
export type Case = (typeof cases)[number];
export const units = cases.flatMap((item) => item.routes.map((route) => ({ item, route, key: item.id + "-" + route })));
export type Unit = (typeof units)[number];
export const core = ["S1", "A1"];

export function selectCases(set: string) {
  const ids = set === "all" ? cases.map((c) => c.id) : set === "core" ? core : set.split(",");
  ensure(
    ids.length && new Set(ids).size === ids.length && ids.every((id) => cases.some((c) => c.id === id)),
    "unknown_case",
  );
  return cases.filter((c) => ids.includes(c.id));
}

export const root = path.join(REPO_ROOT, "artifacts/qa/asset-quality/01");
export function directory(name: string, create = false) {
  ensure(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name), "use_a_run_name_not_a_path");
  let dir = REPO_ROOT;
  for (const part of [...path.relative(REPO_ROOT, root).split(path.sep), name]) {
    dir = path.join(dir, part);
    if (create && !existsSync(dir)) mkdirSync(dir);
    ensure(
      lstatSync(dir).isDirectory() &&
        realpathSync(dir) === path.join(realpathSync(REPO_ROOT), path.relative(REPO_ROOT, dir)),
      "unsafe_run_directory",
    );
  }
  return dir;
}
export function save(file: string, data: unknown) {
  const tmp = file + "." + randomUUID() + ".tmp";
  writeFileSync(tmp, typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
  for (let attempt = 0; ; attempt++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (error) {
      if (attempt >= 6 || !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? ""))
        throw error;
      Bun.sleepSync(15 * 2 ** attempt);
    }
  }
}
export const load = <T>(file: string): T => JSON.parse(readFileSync(file, "utf8"));
export const errorTag = (error: unknown) => {
  const message = error instanceof Error ? error.message : "";
  return /^[a-z][a-z0-9_.-]{1,80}$/.test(message) ? message : "unexpected_error";
};
export type Frozen = {
  id: string;
  promptHash: string;
  baseProject: string;
  status: "planning" | "planned" | "failed";
  planId?: string;
  intent?: AssetIntent;
  notes?: string[];
  error?: string;
  elapsedMs?: number;
};
export type Entry = {
  key: string;
  projectId: string;
  planId: string;
  fingerprint: string;
  slotIds: string[];
  specHash: string;
  styleHash: string;
  engines: string[];
  blocked: string[];
  expectedCalls: number;
  jobId?: string;
  digest: string;
};
export type Run = {
  version: 1;
  name: string;
  setDigest: string;
  identity: string;
  cap: number;
  startedAt: string;
  environment: Record<string, unknown>;
  frozen: Record<string, Frozen>;
  units: Record<string, Entry>;
  approved: Record<string, string>;
};
export function compareSpec(item: Case, plan: PlanIR): string[] {
  const notes: string[] = [];
  const selected = plan.slots.filter((s) => s.requirement === "required");
  const stages = selected.map((s) => s.spec.variant.effectStage);
  if (plan.intent.assets.length !== 1 || !selected.length) notes.push("asset_count");
  if (selected.some((s) => s.spec.size !== item.size)) notes.push("size");
  if (item.id === "K1") {
    const expected = ["charge", "release", "impact", "dissipate", "sequence"];
    if (stages.length !== 5 || expected.some((id) => !stages.some((s) => s === id))) notes.push("stage_set");
  } else if (item.id === "K2") {
    if (!stages.includes("sustain") || stages.some((s) => s !== "sustain" && s !== "sequence")) notes.push("stage_set");
  } else if (selected.length !== 1) notes.push("variant_count");
  if (item.id === "K4" && selected.some((s) => s.spec.variant.direction !== "E" || s.spec.variant.action !== "walk"))
    notes.push("character_action");
  if (selected.some((s) => (item.playback === "still" ? s.spec.form !== "still" : s.spec.form !== "clip")))
    notes.push("form");
  const intent = plan.intent.assets[0];
  if (item.playback !== "still" && intent?.animation?.playback && intent.animation.playback !== item.playback)
    notes.push("playback");
  if (item.id.startsWith("S") || item.id.startsWith("A")) {
    if (selected.some((s) => s.spec.profile !== "prop" && s.spec.profile !== "ui")) notes.push("profile");
  } else if (
    selected.some(
      (s) =>
        s.spec.profile !==
        ({ K1: "effect", K2: "effect", K3: "environment", K4: "character" } as Record<string, string>)[item.id],
    )
  )
    notes.push("profile");
  return notes;
}
export function counterpart(run: Run, id: string) {
  const chosen = units.filter((u) => u.item.id === id).map((u) => run.units[u.key]);
  ensure(chosen.length && chosen.every(Boolean), "incomplete_plan");
  ensure(
    new Set(chosen.map((e) => e!.specHash)).size === 1 && new Set(chosen.map((e) => e!.styleHash)).size === 1,
    "route_spec_mismatch",
  );
  return sha(JSON.stringify([run.identity, run.frozen[id], chosen.map((e) => e!.digest)]));
}
