import { expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildApi } from "../api";
import { makeTestStudio } from "../testing";
import { createProject } from "./projects";
import { insertUpload } from "./uploads";
import { cleanProjectFiles, registerProjectBytes, removeProject } from "./project-removal";

test("rename and permanently remove one project, preserving shared media and refusing stale names or active jobs", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const make = (name: string) => createProject(studio.db, studio.clock, { name });
  const a = make("River"), b = make("Valley");
  const upload = (project: string, data: string) => registerProjectBytes(studio, project, new TextEncoder().encode(data), blob =>
    insertUpload(studio.db, studio.clock, { projectId: project, originalName: "image.bin", expiresAt: null,
      blob: { ...blob, mime: "application/octet-stream", modality: "data", metadata: {} } }));
  const url = "/api/v1/projects/" + a.id;
  try {
    const single = await upload(a.id, "exclusive"), shared = await upload(a.id, "shared");
    await upload(b.id, "shared");
    const patch = await api.inject({ method: "PATCH", url, payload: { name: " Brook ", expectedName: "River" } });
    expect(patch.json().project.name).toBe("Brook");
    const del = (expectedName: string) => api.inject({ method: "DELETE", url, payload: { expectedName } });
    expect((await del("River")).statusCode).toBe(409);
    expect((await api.inject({ method: "DELETE", url, headers: { "x-pixelforge-public-proxy": "1" }, payload: { expectedName: "Brook" } })).statusCode).toBe(422);
    const { job } = studio.queue.enqueue({ projectId: a.id, kind: "generation", request: {}, idempotencyKey: "test-job" });
    const attempt = studio.queue.claim("project-delete-test")!;
    expect((await del("Brook")).json().code).toBe("project_busy");
    studio.queue.succeed(attempt.attempt, () => ({}));
    const folder = path.join(studio.config.paths.staging, job.id);
    mkdirSync(folder, { recursive: true }); writeFileSync(path.join(folder, "private.txt"), "staging");
    const exp = "exp_deletionfixture";
    studio.db.run("INSERT INTO exports (id,project_id,profile,profile_version,state,selection_json,created_at) VALUES (:id,:p,'portable','1','pending','{}',:at)",
      { id: exp, p: a.id, at: a.createdAt });
    const archive = path.join(studio.config.paths.exports, exp);
    mkdirSync(archive); writeFileSync(path.join(archive, "archive.zip"), "archive");
    expect((await del("Brook")).statusCode).toBe(200);
    expect((await api.inject({ url })).statusCode).toBe(404);
    expect(studio.db.all("PRAGMA foreign_key_check")).toEqual([]);
    expect(studio.db.all("SELECT id FROM projects")).toEqual([{ id: b.id }]);
    expect(studio.db.get("SELECT id FROM uploads WHERE project_id=:id", { id: a.id })).toBeUndefined();
    expect(await studio.blobs.exists(single.sha256)).toBe(false);
    expect(await studio.blobs.verify(shared.sha256)).toBe(true);
    expect(existsSync(archive) || existsSync(folder)).toBe(false);
    await cleanProjectFiles(studio);
    expect(studio.db.all("SELECT * FROM project_file_cleanup")).toEqual([]);
  } finally { await api.close(); studio.cleanup(); }
});

test("deferred cleanup rechecks shared storage when another project's Worker finishes", async () => {
  const studio = makeTestStudio();
  try {
    const a = createProject(studio.db, studio.clock, { name: "Temporary" });
    const b = createProject(studio.db, studio.clock, { name: "Active" });
    const attach = (project: string, text: string) => registerProjectBytes(studio, project, new TextEncoder().encode(text), blob =>
      insertUpload(studio.db, studio.clock, { projectId: project, originalName: "data.bin", expiresAt: null,
        blob: { ...blob, mime: "application/octet-stream", modality: "data", metadata: {} } }));
    const exclusive = await attach(a.id, "exclusive");
    const shared = await attach(a.id, "later reused");
    studio.queue.enqueue({ projectId: b.id, kind: "generation", request: {}, idempotencyKey: "active-writer" });
    const { attempt } = studio.queue.claim("other-writer")!;
    await removeProject(studio, a.id, a.name);
    expect(studio.db.get("SELECT id FROM projects WHERE id=:id", { id: a.id })).toBeUndefined();
    expect(studio.db.all("SELECT key FROM project_file_cleanup")).toHaveLength(2);
    await attach(b.id, "later reused");
    studio.queue.succeed(attempt, () => ({}));
    await cleanProjectFiles(studio);
    expect(await studio.blobs.exists(exclusive.sha256)).toBe(false);
    expect(await studio.blobs.verify(shared.sha256)).toBe(true);
    expect(studio.db.all("SELECT key FROM project_file_cleanup")).toHaveLength(0);
  } finally { studio.cleanup(); }
});
