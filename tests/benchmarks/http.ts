// Run with bun --no-env-file tests/benchmarks/http.ts. Use bundled examples and throwaway projects only.
import { channel } from "node:diagnostics_channel";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { FastifyInstance, HTTPMethods } from "fastify";
import { buildApi } from "@/server/api";
import { loadConfig } from "@/server/config";
import { migrate } from "@/server/db/migrate";
import { openStudio } from "@/server/studio";
import { loadStarterData, stageStarterData } from "../../scripts/starter-data";

const root = await mkdtemp(path.join(tmpdir(), "pixelforge-http-"));
const config = loadConfig({ PIXELFORGE_DATA_DIR: root, PIXELFORGE_LOG_DIR: path.join(root, "logs") });
const studio = openStudio({ config, skipMigrationCheck: true });
const { db } = studio;
const routes = new Map<string, HTTPMethods>();
const init = channel("fastify.initialization");
const collect = (context: unknown) => {
  const { fastify } = context as { fastify: FastifyInstance };
  fastify.addHook("onRoute", ({ url, method }) => {
    for (const verb of [method].flat()) {
      if (verb !== "HEAD" && url.startsWith("/api/v1/")) routes.set(verb + " " + url, verb);
    }
  });
};
init.subscribe(collect);
const app = buildApi(studio);
init.unsubscribe(collect);

function stats(times: number[]) {
  times.sort((a, b) => a - b);
  const quantile = (q: number) => +times[Math.ceil(times.length * q) - 1]!.toFixed(3);
  return { n: times.length, medianMs: quantile(0.5), p95Ms: quantile(0.95) };
}

try {
  const data = await stageStarterData(config);
  db.transaction(() => {
    migrate(db);
    loadStarterData(db, data);
  });
  await app.ready();
  if (!routes.size) throw new Error("Could not enumerate Fastify routes");
  const project = db.get<{ id: string }>("SELECT project_id id FROM assets GROUP BY project_id ORDER BY count(*) DESC LIMIT 1")!.id;
  const asset = db.get<{ id: string }>("SELECT id FROM assets WHERE project_id=:project ORDER BY id LIMIT 1", { project })!.id;
  const base = "/projects/" + project;
  const cases: Record<string, string> = {
    health: "/health", capabilities: "/generation/capabilities", projects: "/projects",
    library: "/assets/search?groupSkills=1", page: "/assets/search?groupSkills=1&page=10",
    filtered: "/assets/search?groupSkills=1&motion=animated&status=approved",
    projectSearch: base + "/assets/search", assets: base + "/assets",
    detail: base + "/assets/" + asset, revisions: base + "/assets/" + asset + "/revisions",
    workspace: base + "/generation/workspace", summary: base + "/generation/workspace-summary",
    exports: base + "/exports", batches: base + "/generation/batches",
    motionSets: base + "/generation/motion-sets", toolSources: base + "/generation/tool-sources",
    profiles: "/export-profiles", diagnostics: "/diagnostics", logs: "/diagnostics/logs",
    project: base, projectLogs: base + "/logs", plans: base + "/generation/plans",
    replies: base + "/generation/workspace-replies", styles: base + "/style-revisions",
    rigSources: base + "/rig-sources",
  };
  const results: Record<string, ReturnType<typeof stats>> = {};
  const bodyHashes: Record<string, string> = {};
  for (const [name, suffix] of Object.entries(cases)) {
    const times: number[] = [];
    for (let i = -3; i < 25; i++) {
      const start = performance.now();
      const res = await app.inject({ method: "GET", url: "/api/v1" + suffix });
      if (i >= 0) times.push(performance.now() - start);
      if (res.statusCode !== 200) throw new Error(name + " failed with HTTP " + res.statusCode);
      if (i === 0 && (name === "motionSets" || name === "toolSources")) {
        bodyHashes[name] = new Bun.CryptoHasher("sha256").update(res.body).digest("hex");
      }
    }
    results[name] = stats(times);
  }

  // Exercise the common HTTP guard on every registered method without running mutations or providers.
  const denied: number[] = [];
  const before = db.get<{ n: number }>("SELECT count(*) n FROM projects")!.n;
  for (const [key, method] of routes) {
    const url = key.slice(method.length + 1).replace(/:[A-Za-z0-9_]+/g, "fixture");
    const start = performance.now();
    const res = await app.inject({ method, url, headers: { host: "invalid.example" } });
    denied.push(performance.now() - start);
    if (res.statusCode !== 403 || res.json().code !== "forbidden_host") throw new Error("Origin check failed for " + key);
  }
  if (db.get<{ n: number }>("SELECT count(*) n FROM projects")!.n !== before) throw new Error("Projects changed");

  // Every write targets a project created by this iteration in the temporary database.
  const writes: Record<string, number[]> = {};
  for (let i = -3; i < 25; i++) {
    const send = async (label: string, method: HTTPMethods, suffix: string, payload: Record<string, unknown>) => {
      const start = performance.now();
      const response = await app.inject({ method, url: "/api/v1/projects" + suffix, payload });
      if (i >= 0) (writes[label] ??= []).push(performance.now() - start);
      if (response.statusCode !== 200 && response.statusCode !== 201) throw new Error(label + " failed with HTTP " + response.statusCode);
      return response.json();
    };
    const name = "Benchmark " + i;
    const { project: current } = await send("createProject", "POST", "", { name });
    const url = "/" + current.id;
    await send("rename", "PATCH", url, { expectedName: name, name: name + " updated" });
    await send("engine", "PATCH", url + "/pixel-engine", { expectedPreference: "auto", preference: "pixelbolt" });
    await send("styleLocks", "PUT", url + "/style/locks", {
      locks: ["palette"], expectedActiveStyleRevisionId: current.activeStyleRevisionId,
    });
    const { asset: created } = await send("createAsset", "POST", url + "/assets", {
      family: "item", kind: "misc", name: "Fixture",
    });
    await send("tag", "POST", url + "/assets/" + created.id + "/tags", { tag: "sample", enabled: true });
    await send("removeProject", "DELETE", url, { expectedName: name + " updated" });
  }
  if (db.get<{ n: number }>("SELECT count(*) n FROM projects")!.n !== before) throw new Error("Fixture cleanup failed");
  for (const [label, times] of Object.entries(writes)) results[label] = stats(times);
  console.log(JSON.stringify({ routes: routes.size, denied: stats(denied), results, bodyHashes }, null, 2));
} finally {
  await app.close();
  db.close();
  await rm(root, { recursive: true, force: true });
}
