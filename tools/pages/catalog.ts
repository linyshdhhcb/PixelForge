import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadConfig } from "@/server/config";
import { openStudio } from "@/server/studio";
import { migrate } from "@/server/db/migrate";
import { buildApi } from "@/server/api";
import { stageStarterData, loadStarterData } from "../../scripts/starter-data";

const root = mkdtempSync(path.join(tmpdir(), "pf-pages-"));
const config = loadConfig({ PIXELFORGE_DATA_DIR: root, PIXELFORGE_LOG_DIR: path.join(root, "logs") });
const studio = openStudio({ config, skipMigrationCheck: true });
const data = await stageStarterData(config);
studio.db.transaction(() => {
  migrate(studio.db);
  loadStarterData(studio.db, data);
});
const app = buildApi(studio);
async function get(url: string) {
  const response = await app.inject({ method: "GET", url: "/api/v1/" + url });
  if (response.statusCode !== 200) throw Error(url + " " + response.body.slice(0, 150));
  return response;
}

const out = process.argv[2];
if (!out) throw Error("Specify the Pages output directory");
const save = (name: string, bytes: string | Uint8Array) => Bun.write(path.join(out, name), bytes);
async function snapshot(url: string, name = url + ".json") {
  const response = await get(url);
  await save(name, response.rawPayload);
  return response;
}
try {
  const projects = (await get("projects")).json().projects.filter((p: any) => p.sample);
  if (projects.length !== data.m.counts.projects) throw Error("Unexpected sample project count");
  await save("projects.json", JSON.stringify({ projects, canManage: false }));
  await snapshot("projects/prj_local/starter");
  const scene = "projects/" + data.m.projectId + "/recipes/";
  await snapshot(scene + "scene");
  await snapshot(scene + "godot", "godot.zip");
  const cards = [];
  for (let page = 1; ; page++) {
    const result = (await get("assets/search?groupSkills=1&page=" + page)).json();
    cards.push(...result.assets);
    if (cards.length >= result.total) break;
    if (!result.assets.length) throw Error("Incomplete catalog");
  }
  if (cards.length !== data.m.counts.cards) throw Error("Unexpected card count");
  const styles = new Set<string>();
  const rows = studio.db.all<{ project_id: string; id: string }>("SELECT project_id,id FROM assets");
  for (const row of rows) {
    const base = "projects/" + row.project_id + "/";
    const detail = (await snapshot(base + "assets/" + row.id)).json();
    const card = cards.find((c) => c.id === row.id);
    if (card) card.tags = detail.tags;
    for (const rev of detail.revisions) {
      const style = base + "style/" + rev.styleRevisionId;
      if (rev.styleRevisionId && !styles.has(style)) {
        await snapshot(style);
        styles.add(style);
      }
      if (rev.status !== "approved") continue;
      await snapshot(base + "recipes/view/" + rev.id);
      await snapshot(base + "recipes/download/" + rev.id, "recipes/" + rev.id + ".zip");
      const image = rev.files.find((f: any) => f.role === "normalized");
      const meta = rev.files.find((f: any) => f.role === "metadata");
      const preview = (await snapshot(base + "media/" + meta.id, "media/" + meta.id + ".json")).json().preview;
      const url = base + "media/" + image.id;
      for (const file of rev.files.filter((f: any) => f.mime === "image/png")) {
        await snapshot(base + "media/" + file.id, "media/" + file.id + ".png");
      }
      if (preview?.kind === "animation" && preview.frames.length > 1) {
        await snapshot(url + "/download?format=gif&name=" + rev.id, "media/" + image.id + ".gif");
      }
      for (const file of rev.files.filter((f: any) => f.fileKey === "aseprite-source")) {
        await snapshot(
          base + "media/" + file.id + "/download?format=aseprite&name=" + rev.id,
          "media/" + file.id + ".aseprite",
        );
      }
    }
  }
  await save("cards.json", JSON.stringify(cards));
  console.log("Exported", projects.length, "projects,", rows.length, "records,", cards.length, "cards");
} finally {
  await app.close();
  studio.db.close();
  const { rmSync } = await import("node:fs");
  rmSync(root, { recursive: true, force: true });
}
