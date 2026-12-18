import { sourceStamp } from "./source";
import { existsSync, lstatSync, mkdirSync, readFileSync, statfsSync } from "node:fs";
import path from "node:path";
import { canonicalDigest } from "@/domain/canonical-json";
import { loadConfig, trialLimit } from "@/server/config";
import { migrate } from "@/server/db/migrate";
import { openStudio } from "@/server/studio";
import { buildApi } from "@/server/api";
import { checkAseprite } from "@/server/generation/engines/aseprite/runtime";
import { readSettings, saveSettings } from "@/server/runtime-settings";
import { lookupAssetPlan } from "@/server/generation/planning/asset-harness";
import type { AssetIntent, PlanIR } from "@/contracts/asset-plan";
import { compareSpec, counterpart, ensure, errorTag, load, save, setDigest, sha, type Case, type Run } from "./base";

export async function openBench(dir: string, cap: number, fresh: boolean, initializeCopy?: (dataDir:string)=>void) {
  const stateFile = path.join(dir, "run.json");
  const dataDir = path.join(dir, "local-data");
  ensure(fresh ? !existsSync(stateFile) && !existsSync(dataDir) : existsSync(stateFile), "check_run_or_resume");
  const acp = process.env.PIXELFORGE_BENCH_CODEX_ACP;
  const node = Bun.which("node");
  ensure(node && acp && path.isAbsolute(acp) && existsSync(acp), "set_pixelforge_bench_codex_acp");
  const command = { name: "Codex", command: node, args: [acp] };
  const tools = trialLimit(process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS, "planner");
  ensure(!tools || cap <= tools, "session_cap_exceeds_config");
  process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS = String(cap);
  process.env.PIXELFORGE_DATA_DIR = dataDir;
  process.env.PIXELFORGE_LOG_DIR = path.join(dir, "logs");
  process.env.PIXELFORGE_STARTER_DATA = "0";
  for (const key of Object.keys(process.env)) if (key.startsWith("OPENAI_")) delete process.env[key];
  const config = loadConfig();
  const stamp = sourceStamp();
  const old = fresh ? null : load<Run>(stateFile);
  if (!fresh)
    ensure(
      existsSync(config.paths.database) &&
        lstatSync(dataDir).isDirectory() &&
        lstatSync(config.paths.database).isFile(),
      "missing_run_database",
    );
  if (old) ensure(old.environment.source === stamp.source, "source_changed");
  const disk = statfsSync(dir);
  const free = disk.bavail * disk.bsize;
  ensure(free > config.minFreeBytes, "disk_space");
  const native = await checkAseprite(config.paths.staging);
  ensure(native.available, "native_unavailable");
  const agent = { mode: "local" as const, command };
  const env = {
    model: process.env.PIXELFORGE_BENCH_MODEL ?? null,
    agent: "Codex",
    adapterHash: sha(readFileSync(acp)),
    reviewer: process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_PATH ? "codex" : "off",
    reviewModel: process.env.PIXELFORGE_ASEPRITE_REVIEW_CODEX_MODEL || null,
    native: native.version,
    platform: process.platform,
    bun: Bun.version,
    concurrency: config.generationConcurrency,
  };
  const identity = canonicalDigest({ env, command, cap, setDigest });
  const run: Run = old ?? {
    version: 1,
    name: path.basename(dir),
    setDigest,
    identity,
    startedAt: new Date().toISOString(),
    environment: { ...env, ...stamp, freeBytes: free },
    cap,
    frozen: {},
    units: {},
    approved: {},
  };
  ensure(
    run.identity === identity && run.cap === cap && run.setDigest === setDigest && run.name === path.basename(dir),
    "frozen_environment_changed",
  );
  if(fresh)initializeCopy?.(dataDir);
  const studio = openStudio({ config, skipMigrationCheck: true });
  try {
    migrate(studio.db);
    if (fresh&&!initializeCopy) saveSettings(studio, { revision: null, agent });
    ensure(canonicalDigest(readSettings(studio).agent) === canonicalDigest(agent), "agent_changed");
    const app = buildApi(studio);
    const persist = () => save(stateFile, run);
    const used = () =>
      studio.db.get<{ units: number }>("SELECT units FROM trial_counters WHERE key='planner'")?.units ?? 0;
    const post = async <T>(url: string, payload: object, key?: string) => {
      const r = await app.inject({ method: "POST", url, payload, ...(key && { headers: { "idempotency-key": key } }) });
      if (r.statusCode >= 400) throw new Error(r.statusCode === 429 ? "http_429" : (r.json().code ?? "request_failed"));
      return r.json<T>();
    };
    const create = async (name: string, pixelEnginePreference: string) =>
      (await post<{ project: { id: string } }>("/api/v1/projects", { name, pixelEnginePreference })).project.id;
    persist();
    return {
      dir,
      run,
      studio,
      app,
      used,
      persist,
      post,
      create,
      close: async () => {
        await app.close();
        studio.db.close();
      },
    };
  } catch (error) {
    studio.db.close();
    throw error;
  }
}
export type Bench = Awaited<ReturnType<typeof openBench>>;
const brief = (item: Case) => ({
  prompt: item.prompt,
  locale: "zh-CN",
  productionMode: "agent",
  budget: { maxModelRuns: 8, maxVariants: 16, maxOutputBytes: 8 * 1024 * 1024 },
});
type View = { planId: string; plan: PlanIR };

// The model plans once. Both routes compile the exact same immutable intent in separate projects.
export async function freeze(ctx: Bench, item: Case) {
  const { run, studio, post, create, persist, dir } = ctx;
  let saved = run.frozen[item.id];
  if (!saved) {
    ensure(ctx.used() < run.cap, "budget_exceeded");
    const baseProject = await create("Baseline " + item.id, "auto");
    saved = run.frozen[item.id] = { id: item.id, baseProject, promptHash: sha(item.prompt), status: "planning" };
    persist();
    const start = Date.now();
    try {
      const { plan, planId } = await post<View>(
        "/api/v1/projects/" + baseProject + "/generation/asset-plans",
        brief(item),
      );
      saved.planId = planId;
      saved.intent = plan.intent;
      saved.notes = compareSpec(item, plan);
      saved.status = "planned";
    } catch (error) {
      saved.error = errorTag(error);
      saved.status = "failed";
    } finally {
      saved.elapsedMs = Date.now() - start;
      persist();
    }
  }
  if (saved.status === "planning") {
    const row = studio.db.get<{ id: string }>("SELECT id FROM asset_plans WHERE project_id=:p", {
      p: saved.baseProject,
    });
    ensure(row, "uncertain_planning_no_resubmit");
    const { plan } = lookupAssetPlan(studio.db, saved.baseProject, row.id);
    Object.assign(saved, { status: "planned", planId: row.id, intent: plan.intent, notes: compareSpec(item, plan) });
    persist();
  }
  ensure(saved.promptHash === sha(item.prompt), "input_mismatch");
  if (!saved.intent) throw new Error(saved.error ?? "planning_failed");
  for (const route of item.routes) {
    const key = item.id + "-" + route;
    if (run.units[key]) continue;
    const projectId = await create("Quality " + key, route);
    const { plan, planId } = await post<View>("/api/v1/projects/" + projectId + "/generation/asset-plans", {
      ...brief(item),
      intent: saved.intent satisfies AssetIntent,
    });
    const slots = plan.slots.filter((s) => s.requirement === "required");
    const blocked = slots.flatMap((s) => s.blockedBy);
    if (!slots.length || slots.some((s) => !s.engine || (route !== "auto" && s.engine.id !== route)))
      blocked.push("capability_unavailable");
    const folder = path.join(dir, key);
    mkdirSync(folder, { recursive: true });
    save(path.join(folder, "spec.json"), { planId, plan });
    run.units[key] = {
      key,
      projectId,
      planId,
      digest: plan.digest,
      fingerprint: canonicalDigest(readSettings(studio).agent),
      styleHash: plan.styleDigest,
      specHash: canonicalDigest(slots.map((s) => s.spec)),
      engines: slots.map((s) => s.engine?.id + "@" + s.engine?.version),
      blocked,
      slotIds: slots.map((s) => s.id),
      expectedCalls: slots.reduce((v, s) => v + (s.engine?.modelRuns ?? 0), 0),
    };
    persist();
  }
  console.log(
    JSON.stringify({ case: item.id, notes: saved.notes, approval: counterpart(run, item.id), sessions: ctx.used() }),
  );
}
