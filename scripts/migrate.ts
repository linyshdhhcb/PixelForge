import { mkdirSync } from "node:fs";
import { loadConfig } from "@/server/config";
import { Db } from "@/server/db/connection";
import { migrate, migrationStatus } from "@/server/db/migrate";
import { loadStarterData, stageStarterData } from "./starter-data";

export async function runMigrations() {
  const config = loadConfig();
  mkdirSync(config.paths.dataDir, { recursive: true });
  const db = new Db(config.paths.database);
  try {
    const starter = process.env.PIXELFORGE_STARTER_DATA !== "0" && migrationStatus(db).current === 0
      ? await stageStarterData(config) : null;
    const outcome = starter ? db.transaction(() => {
      const fresh = migrationStatus(db).current === 0;
      const applied = migrate(db);
      return { applied, seeded: fresh ? loadStarterData(db, starter) : null };
    }) : { applied: migrate(db), seeded: null };
    const applied = outcome.applied.map(m => `${String(m.version).padStart(4, "0")}_${m.name}`);
    return { ...outcome, applied, version: migrationStatus(db).current, sqlite: db.sqliteVersion() };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const result = await runMigrations();
  console.log(
    result.applied.length
      ? `已应用数据库迁移：${result.applied.join(", ")}（schema v${result.version}，SQLite ${result.sqlite}）`
      : `数据库版本已是 v${result.version}（SQLite ${result.sqlite}）。`,
  );
  if (result.seeded) console.log(`已导入 ${result.seeded.projects} 个示例项目和 ${result.seeded.files} 个媒体文件。`);
}
