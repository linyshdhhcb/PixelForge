import { Database } from "bun:sqlite";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { canonicalDigest } from "@/domain/canonical-json";
import { writeZip } from "@/lib/zip";
import { loadConfig } from "@/server/config";
import { BlobStore } from "@/server/storage/blob-store";
import { STARTER_DIR } from "./starter-data";

type Value = string | number | null;
type Row = Record<string, Value>;

// 只从可交付资产及其项目历史构建种子。运行配置、回复、日志、上传和导出缓存不在清单中。
const tables = [
  "projects", "style_revisions", "assets", "asset_revisions", "revision_edges", "blobs", "revision_files",
  "reviews", "asset_tags", "jobs", "job_attempts", "job_parts", "asset_plans", "asset_plan_outputs",
  "workspace_batches", "workspace_batch_jobs", "release_inventories", "release_groups", "release_items",
  "release_slots", "release_art_reviews",
] as const;
type Table = typeof tables[number];
const selection: Partial<Record<Table, string>> = {
  blobs: "WHERE sha256 IN (SELECT blob_sha256 FROM revision_files)",
  job_attempts: "WHERE id IN (SELECT job_attempt_id FROM asset_revisions UNION SELECT current_attempt_id FROM jobs)",
};

function sanitize(table: Table, row: Row) {
  if (table === "asset_plans") row.execution_id = null;
  if (table === "release_inventories") { row.execution_id = null; row.auto_run = 0; }
  if (table === "release_groups") {
    row.lock_token = null;
    row.lock_at = null;
    row.next_attempt_at = null;
    row.replan_requested = 0;
  }
  if (table === "workspace_batches") {
    const snapshot = JSON.parse(String(row.snapshot_json));
    snapshot.executionId = null;
    row.snapshot_json = JSON.stringify(snapshot);
    row.digest = canonicalDigest(snapshot);
    row.schedule_dirty = 0;
  }
  if (table === "jobs") {
    const request = JSON.parse(String(row.request_json));
    delete request.executionId;
    row.request_json = JSON.stringify(request);
    row.request_digest = canonicalDigest({ kind: row.kind, request });
    row.batch_resume = 0;
  }
  if (table === "job_attempts") {
    row.worker_id = "starter";
    row.error_json = null;
  }
  if (table === "job_parts") {
    row.remote_id = null;
    row.raw_blob_sha256 = null;
    row.raw_mime = null;
  }
  return row;
}

function sqlValue(value: Value) {
  if (typeof value !== "string") return value === null ? "NULL" : String(value);
  if (value.includes("\0")) throw new Error("初始化文本包含无效的空字节。");
  return "'" + value.replaceAll("'", "''") + "'";
}

function checkPrivateText(value: string) {
  const secrets = [process.env.OPENAI_API_KEY, process.env.PIXELFORGE_IMAGE_API_KEY, process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN];
  if (/\bsk-(?:proj-)?[a-z0-9_-]{20,}/i.test(value) ||
      secrets.some(secret => secret && secret.length >= 12 && value.includes(secret))) {
    throw new Error("在准备公开的初始化内容中检测到凭据，导出已停止。");
  }
}

const config = loadConfig();
const db = new Database(config.paths.database, { readonly: true, strict: true });
let captured;
try {
  captured = db.transaction(() => {
    if (db.query("SELECT 1 FROM jobs WHERE state NOT IN ('succeeded','failed','cancelled') LIMIT 1").get()) {
      throw new Error("仍有未完成的任务，请等任务结束后再导出初始化数据。");
    }
    if (db.query("SELECT 1 FROM jobs WHERE kind <> 'generation' LIMIT 1").get()) {
      throw new Error("初始化包仅支持素材生成项目的任务历史。");
    }
    const records = Object.fromEntries(tables.map(table => [table, db.query<Row, []>(
      "SELECT * FROM " + table + " " + (selection[table] ?? "") + " ORDER BY rowid",
    ).all().map(row => sanitize(table, row))])) as Record<Table, Row[]>;
    const inserts = tables.flatMap(table => records[table].map(row =>
      `INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.values(row).map(sqlValue).join(", ")});`));
    return { sql: ["-- PixelForge 示例工作区。请通过启动脚本导入。", ...inserts, ""].join("\n"),
      blobs: records.blobs, projects: records.projects.length, assets: records.assets.length };
  })();
} finally {
  db.close();
}
checkPrivateText(captured.sql);
const store = new BlobStore(config.paths.blobs, path.join(config.paths.staging, "tmp"));
const entries = [];
for (const blob of captured.blobs) {
  const sha = String(blob.sha256);
  const bytes = await store.read(sha);
  if (bytes.length !== blob.bytes || new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== sha) {
    throw new Error(`当前工作区的素材存储校验失败：${sha}`);
  }
  if (blob.mime === "application/json") checkPrivateText(new TextDecoder().decode(bytes));
  entries.push({ path: sha, bytes, compress: blob.mime === "application/json" });
}
const media = writeZip(entries);
await mkdir(STARTER_DIR, { recursive: true });
await Promise.all([
  writeFile(path.join(STARTER_DIR, "initialize.sql"), captured.sql),
  writeFile(path.join(STARTER_DIR, "media.zip"), media),
]);
console.log(`已导出 ${captured.projects} 个项目、${captured.assets} 个素材记录、${entries.length} 个媒体文件。`);
