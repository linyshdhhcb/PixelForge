import path from "node:path";
import { readFile } from "node:fs/promises";
import { readZip } from "@/lib/zip";
import { REPO_ROOT, type StudioConfig } from "@/server/config";
import type { Db } from "@/server/db/connection";
import { BlobStore } from "@/server/storage/blob-store";

export const STARTER_DIR = path.join(REPO_ROOT, "starter");

export async function stageStarterData(config: StudioConfig) {
  const [sql, media] = await Promise.all([
    readFile(path.join(STARTER_DIR, "initialize.sql"), "utf8"),
    readFile(path.join(STARTER_DIR, "media.zip")),
  ]);
  const archive = readZip(media);
  const store = new BlobStore(config.paths.blobs, path.join(config.paths.staging, "tmp"), config.minFreeBytes);
  const sizes = new Map<string, number>();
  for (const name of archive.paths) {
    if (!/^[a-f0-9]{64}$/.test(name)) throw new Error("初始化素材包包含无效的内容散列。");
    const bytes = archive.read(name);
    if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== name) {
      throw new Error(`初始化素材的 SHA-256 不匹配：${name}`);
    }
    await store.putBytes(bytes);
    sizes.set(name, bytes.length);
  }
  return { sql, sizes };
}

export function loadStarterData(db: Db, { sql, sizes }: Awaited<ReturnType<typeof stageStarterData>>) {
  // 项目与风格、素材与修订、任务与执行记录存在环形引用，提交前统一检查。
  db.exec("PRAGMA defer_foreign_keys = ON");
  db.exec(sql);
  const problems = db.all("PRAGMA foreign_key_check");
  if (problems.length) throw new Error(`初始化数据存在无效的引用：${JSON.stringify(problems[0])}`);
  const rows = db.all<{ sha256: string; bytes: number }>("SELECT sha256, bytes FROM blobs");
  if (rows.length !== sizes.size || rows.some(row => sizes.get(row.sha256) !== row.bytes)) {
    throw new Error("初始化 SQL 与素材包的媒体清单不一致。");
  }
  if (db.get("SELECT 1 FROM jobs WHERE state NOT IN ('succeeded', 'failed', 'cancelled')") ||
      db.get("SELECT 1 FROM workspace_batches WHERE schedule_dirty<>0") ||
      db.get("SELECT 1 FROM release_inventories WHERE auto_run<>0")) {
    throw new Error("初始化包包含可能自动执行的生产任务。");
  }
  return { projects: db.get<{ count: number }>("SELECT COUNT(*) count FROM projects")!.count, files: rows.length };
}
