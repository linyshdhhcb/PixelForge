import path from "node:path";
import { official, STARTER_DIR } from "@/server/starter/official";
import { readZip } from "@/lib/zip";
import { type StudioConfig } from "@/server/config";
import type { Db } from "@/server/db/connection";
import { BlobStore } from "@/server/storage/blob-store";

export { STARTER_DIR };

export async function stageStarterData(config: StudioConfig, dir = STARTER_DIR) {
  const { m, file } = await official(dir);
  const [text, media] = await Promise.all([
    file("initialize.sql"),
    file("media.zip"),
    file("godot.zip"),
    file("scene.json"),
  ]);
  const sql = text.toString();
  const archive = readZip(media, { maxEntries: 1024, maxEntryBytes: 4 * 1024 * 1024, maxTotalBytes: 64 * 1024 * 1024 });
  const store = new BlobStore(config.paths.blobs, path.join(config.paths.staging, "tmp"), config.minFreeBytes);
  const sizes = new Map<string, number>();
  for (const name of archive.paths) {
    if (!/^[a-f0-9]{64}$/.test(name)) throw new Error("初始化素材包包含无效的内容散列。");
    const bytes = archive.read(name);
    if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== name) {
      throw new Error(`初始化素材的 SHA-256 不匹配：${name}`);
    }

    sizes.set(name, bytes.length);
  }
  const expected = new Set(m.revisions.flatMap((r) => r.files));
  if (expected.size !== sizes.size || [...expected].some((key) => !sizes.has(key))) throw Error("素材白名单不匹配");
  await store.ensureSpace([...sizes.values()].reduce((a, b) => a + b, 0) + text.length * 3);
  for (const name of archive.paths) await store.putBytes(archive.read(name));
  return { sql, sizes, m };
}

export function loadStarterData(db: Db, { sql, sizes, m }: Awaited<ReturnType<typeof stageStarterData>>) {
  // 项目与风格、素材与修订、任务与执行记录存在环形引用，提交前统一检查。
  db.exec("PRAGMA defer_foreign_keys = ON");
  db.exec(sql);
  const files = db.all<{ project_id: string; revision_id: string; blob_sha256: string }>(
    "SELECT project_id,revision_id,blob_sha256 FROM revision_files",
  );
  const expected = m.revisions.flatMap((r) => r.files.map((f) => [r.project, r.id, f].join("/"))).sort();
  if (
    files
      .map((f) => [f.project_id, f.revision_id, f.blob_sha256].join("/"))
      .sort()
      .join() !== expected.join()
  )
    throw Error("初始化授权清单不一致");
  const problems = db.all("PRAGMA foreign_key_check");
  if (problems.length) throw new Error(`初始化数据存在无效的引用：${JSON.stringify(problems[0])}`);
  const rows = db.all<{ sha256: string; bytes: number }>("SELECT sha256, bytes FROM blobs");
  if (rows.length !== sizes.size || rows.some((row) => sizes.get(row.sha256) !== row.bytes)) {
    throw new Error("初始化 SQL 与素材包的媒体清单不一致。");
  }
  if (
    db.get("SELECT 1 FROM jobs WHERE state NOT IN ('succeeded', 'failed', 'cancelled')") ||
    db.get("SELECT 1 FROM workspace_batches WHERE schedule_dirty<>0") ||
    db.get("SELECT 1 FROM release_inventories WHERE auto_run<>0")
  ) {
    throw new Error("初始化包包含可能自动执行的生产任务。");
  }
  return { projects: db.get<{ count: number }>("SELECT COUNT(*) count FROM projects")!.count, files: rows.length };
}
