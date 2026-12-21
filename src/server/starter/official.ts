import path from "node:path";
import { readFile, lstat } from "node:fs/promises";
import { REPO_ROOT } from "../config";
import type { Db } from "../db/connection";
import type { SceneSnapshot } from "@/contracts/scene-preview";

// Trusted release data only. User supplied archives never reach the SQL loader.
export const STARTER_DIR = path.join(REPO_ROOT, "starter");
export const PIN = "3dfac5ce134b11f5158726218b77691c585fb7ad02352c33d5c545a78748b03a";
export const hash = (b: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(b).digest("hex");
type Name = "initialize.sql" | "media.zip" | "godot.zip" | "scene.json";
type Manifest = {
  version: string;
  schema: number;
  projectId: string;
  counts: { projects: number; files: number; cards: number; assets: number };
  files: Record<Name, { sha256: string; size: number }>;
  revisions: { project: string; id: string; files: string[] }[];
};
async function read(dir: string, key: string, expected: string, size?: number) {
  const file = path.join(dir, key),
    s = await lstat(file);
  if (!s.isFile() || s.size > 32 * 1024 * 1024 || (size !== undefined && s.size !== size))
    throw Error("示例文件尺寸或路径无效 " + key);
  const bytes = await readFile(file);
  if (hash(bytes) !== expected) throw Error("示例文件摘要不一致 " + key);
  return bytes;
}
export async function official(dir = STARTER_DIR) {
  const m: Manifest = JSON.parse((await read(dir, "manifest.json", PIN)).toString());
  if (m.schema !== 28 || m.version !== "starter/2") throw Error("示例版本不兼容");
  return { m, file: (key: Name) => read(dir, key, m.files[key].sha256, m.files[key].size) };
}
export const installed = (db: Db, id: string) => !!db.get("SELECT 1 FROM projects WHERE id=:id", { id });
export async function demo(db: Db) {
  const pack = await official();
  if (!installed(db, pack.m.projectId)) return null;
  return { projectId: pack.m.projectId, counts: pack.m.counts };
}
export async function demoScene(db: Db, p: string) {
  const pack = await official();
  if (p !== pack.m.projectId || !installed(db, p)) return null;
  return JSON.parse((await pack.file("scene.json")).toString()) as SceneSnapshot;
}
