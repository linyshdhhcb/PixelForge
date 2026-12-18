import { Database } from "bun:sqlite";
import { copyFileSync, cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { original } from "../quality-review/fixed";
import { openStudio } from "@/server/studio";
import { loadConfig } from "@/server/config";
import { getRevision } from "@/server/catalog/catalog";
import { conversationHistory, resolveArtwork } from "@/server/project-workspace/revision-chain";
import { sourceStamp } from "../quality-bench/source";
import { readSettings } from "@/server/runtime-settings";
import { ensure } from "../quality-bench/base";

const base = path.resolve("artifacts/qa/asset-quality");
for (const [item, location, allowed] of [
  ["A1", "03/motion-v1", 6],
  ["S2", "02/still-v5", 2],
] as const) {
  const origin = path.join(base, location, "local-data"),
    root = path.join(base, "05", item),
    data = path.join(root, "local-data");
  if (!existsSync(data)) {
    mkdirSync(data, { recursive: true });
    const source = new Database(path.join(origin, "studio.sqlite"), { readonly: true });
    try {
      ensure(!source.query("SELECT id FROM jobs WHERE state IN ('queued','running')").get(), "inflight");
      source.query("VACUUM INTO ?").run(path.join(data, "studio.sqlite"));
    } finally {
      source.close();
    }
    cpSync(path.join(origin, "blobs"), path.join(data, "blobs"), { recursive: true, force: false, errorOnExist: true });
    copyFileSync(path.join(origin, ".runtime-settings-key"), path.join(data, ".runtime-settings-key"));
  }
  process.env.PIXELFORGE_DATA_DIR = data;
  process.env.PIXELFORGE_LOG_DIR = path.join(root, "logs");
  process.env.PIXELFORGE_STARTER_DATA = "0";
  const studio = openStudio({ config: loadConfig() });
  try {
    ensure(readSettings(studio).agent.mode === "local", "local_only");
    const old = new Database(path.join(origin, "studio.sqlite"), { readonly: true });
    const start = (old.query("SELECT units FROM trial_counters WHERE key='planner'").get() as { units: number }).units;
    old.close();
    for (const route of ["pixelbolt", "aseprite"]) {
      const key = item + "-" + route;
      const { revision, source } = original(key);
      const { projectId, assetId } = studio.db.get<{ projectId: string; assetId: string }>(
        "SELECT project_id projectId,asset_id assetId FROM asset_revisions WHERE id=:id",
        { id: revision },
      )!;
      const record = getRevision(studio.db, projectId, revision);
      const { report, art } = resolveArtwork(studio.db, record);
      ensure(
        record.files.some((f) => f.sha256 === source),
        "different_png",
      );
      const history = conversationHistory(studio.db, projectId, assetId);
      const dir = path.join(root, route);
      mkdirSync(dir, { recursive: true });
      if (!existsSync(path.join(dir, "source.json")))
        writeFileSync(
          path.join(dir, "source.json"),
          JSON.stringify(
            {
              projectId,
              assetId,
              revision,
              source,
              planId: report.planId,
              start,
              cap: start + allowed,
              stamp: sourceStamp(),
            },
            null,
            2,
          ),
        );
      console.log(
        key,
        art.type,
        history.activeId,
        history.jobs.map((j) => [j.state, j.code]),
      );
    }
  } finally {
    studio.db.close();
  }
}
