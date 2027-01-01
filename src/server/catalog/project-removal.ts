import { existsSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { DomainFailure } from "../errors";
import { newTraceId, observe } from "../observability";
import type { Studio } from "../studio";
import type { StoredBlob } from "../storage/blob-store";
import { getProject } from "./projects";

type CleanupFile = { kind: "blob" | "export" | "staging"; key: string };
const sourceHashes = `
  SELECT blob_sha256 AS hash FROM revision_files WHERE project_id=:project
  UNION SELECT blob_sha256 FROM uploads WHERE project_id=:project
  UNION SELECT normalized_sha256 FROM uploads WHERE project_id=:project
  UNION SELECT raw_blob_sha256 FROM job_parts WHERE job_id IN (SELECT id FROM jobs WHERE project_id=:project)
  UNION SELECT blob_sha256 FROM job_part_results WHERE job_id IN (SELECT id FROM jobs WHERE project_id=:project)
  UNION SELECT i.sha256 FROM run_inputs i JOIN generation_runs r ON r.id=i.run_id JOIN jobs j ON j.id=r.job_id WHERE j.project_id=:project`;
const remainingReferences = `SELECT 1 FROM revision_files WHERE blob_sha256=:key
  UNION ALL SELECT 1 FROM uploads WHERE blob_sha256=:key OR normalized_sha256=:key
  UNION ALL SELECT 1 FROM job_parts WHERE raw_blob_sha256=:key
  UNION ALL SELECT 1 FROM job_part_results WHERE blob_sha256=:key
  UNION ALL SELECT 1 FROM run_inputs WHERE sha256=:key LIMIT 1`;

// Interactive imports publish outside a Worker lease. Recheck presence under the same
// database write lock as collection before attaching a previously deduplicated file.
export async function registerProjectBytes<T>(studio: Studio, project: string, bytes: Uint8Array, register: (blob: StoredBlob) => T) {
  return registerProjectFiles(studio, project, [bytes], blobs => register(blobs[0]!));
}

export async function registerProjectFiles<T>(studio: Studio, project: string, files: Uint8Array[], register: (blobs: StoredBlob[]) => T) {
  for (;;) {
    getProject(studio.db, project);
    const blobs: StoredBlob[] = [];
    try {
      for (const bytes of files) blobs.push(await studio.blobs.putBytes(bytes));
      const result = studio.db.transaction(() => {
        getProject(studio.db, project);
        return blobs.every(blob => existsSync(blob.path)) ? { value: register(blobs) } : null;
      });
      if (result) return result.value;
    } catch (error) {
      for (const blob of blobs) studio.db.run("INSERT OR IGNORE INTO project_file_cleanup VALUES ('blob',:key)", { key: blob.sha256 });
      throw error;
    }
  }
}

function dropFile(studio: Studio, file: CleanupFile) {
  const db = studio.db;
  db.transaction(() => {
    if (db.get("SELECT 1 FROM jobs WHERE state='running' LIMIT 1")) return;
    if (!db.get(remainingReferences, { key: file.key })) {
      // This global, reproducible processing cache can also reference the retired bytes.
      db.run(`DELETE FROM process_results WHERE EXISTS
        (SELECT 1 FROM json_tree(outputs_json) WHERE atom=:key)`, { key: file.key });
      db.run("DELETE FROM blobs WHERE sha256=:key", { key: file.key });
      rmSync(studio.blobs.pathFor(file.key), { force: true });
    }
    db.run("DELETE FROM project_file_cleanup WHERE kind=:kind AND key=:key", file);
  });
}

export async function cleanProjectFiles(studio: Studio) {
  const files = studio.db.all<CleanupFile>(`SELECT kind,key FROM project_file_cleanup
    WHERE kind<>'blob' OR NOT EXISTS (SELECT 1 FROM jobs WHERE state='running') ORDER BY kind,key`);
  for (const file of files) {
    try {
      if (file.kind === "blob") { dropFile(studio, file); continue; }
      const root = file.kind === "export" ? studio.config.paths.exports : studio.config.paths.staging;
      const validId = file.kind === "export" ? /^exp_[a-z0-9]+$/i : /^job_[a-z0-9]+$/i;
      const target = path.resolve(root, file.key);
      if (!validId.test(file.key) || path.dirname(target) !== path.resolve(root)) throw new Error("Invalid cleanup target");
      await rm(target, { recursive: true, force: true });
      studio.db.run("DELETE FROM project_file_cleanup WHERE kind=:kind AND key=:key", file);
    } catch {
      studio.telemetry.write("system", "project.cleanup_failed", { traceId: newTraceId() }, { code: "storage_failed" }, "warn");
    }
  }
}

export async function removeProject(studio: Studio, project: string, expectedName: string) {
  const db = studio.db;
  db.transaction(() => {
    if (getProject(db, project).name !== expectedName) throw new DomainFailure("revision_conflict", "The project name changed.");
    if (db.get("SELECT 1 FROM jobs WHERE project_id=:project AND state='running' LIMIT 1", { project })) {
      throw new DomainFailure("project_busy", "Wait for the running project tasks to finish or cancel them before deleting.");
    }
    db.run(`INSERT OR IGNORE INTO project_file_cleanup SELECT 'blob',hash FROM (${sourceHashes}) WHERE hash IS NOT NULL`, { project });
    db.run("INSERT OR IGNORE INTO project_file_cleanup SELECT 'export',id FROM exports WHERE project_id=:project", { project });
    db.run("INSERT OR IGNORE INTO project_file_cleanup SELECT 'staging',id FROM jobs WHERE project_id=:project", { project });
    db.run("DELETE FROM observability_events WHERE project_id=:project", { project });
    db.run("DELETE FROM projects WHERE id=:project", { project });
  });
  observe("project.deleted", { outcome: "ok" });
  await cleanProjectFiles(studio);
}
