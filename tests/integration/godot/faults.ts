import { strict as assert } from "node:assert";
import path from "node:path";
import { readFileSync } from "node:fs";
import type { SceneSnapshot } from "@/contracts/scene-preview";
import { target } from "@/contracts/godot-scene";
import { activate, head } from "@/server/project-workspace/sets/store";
import { openStudio } from "@/server/studio";
import { JobRunner } from "@/server/jobs/runner";
import { getExport, requestExport } from "@/server/export/exports";
import { prepareScene } from "@/server/export/targets/scene/prepare";
import { readZip } from "@/lib/zip";
import { load, save, sha } from "../../benchmarks/bench/base";

const dir = path.resolve("artifacts/qa/asset-quality/10"),
  file = (n: string) => path.join(dir, n);
process.env.PIXELFORGE_DATA_DIR = file("local-data");
process.env.PIXELFORGE_LOG_DIR = file("logs");
process.env.PIXELFORGE_STARTER_DATA = "0";
process.env.PIXELFORGE_GODOT_SCENE = "1";
const s = openStudio();
assert.equal(path.resolve(s.config.paths.dataDir), file("local-data"));
const spring = load<SceneSnapshot>(file("../09/preview/spring.json")),
  autumn = load<SceneSnapshot>(file("../09/preview/autumn.json")),
  p = spring.projectId;
const args = { profile: target, setId: spring.setId };
const { prepared } = await prepareScene(s, p, args);
const report: { kind: string; tag?: string; digest?: string }[] = [];
const key = crypto.randomUUID();
const scene = { ...args, digest: prepared.digest };
const submit = (label: string) =>
  requestExport(s, p, { revisionIds: prepared.revisionIds, profile: target, scene }, key + "-" + label).export;
try {
  const pack = submit("restart");
  const stale = s.queue.claim("interrupted", true)!;
  assert.equal(stale.job.id, pack.jobId);
  s.queue.setStage(stale.attempt, "process");
  s.db.run("UPDATE job_attempts SET lease_expires_at='2000-01-01T00:00:00.000Z' WHERE id=:id", {
    id: stale.attempt.id,
  });
  const runner = new JobRunner(s, { workerId: "resumed", heartbeatMs: 1400 });
  assert(await runner.runOnce(true));
  assert.equal(getExport(s.db, p, pack.id).state, "ready");
  assert.equal(s.queue.get(pack.jobId!)!.attempt_count, 2);
  assert.equal(s.queue.heartbeat(stale.attempt), false);
  assert.equal(submit("restart").id, pack.id);
  report.push({ kind: "reclaimed" });
  const cancel = submit("cancel");
  s.queue.requestCancel(p, cancel.jobId!);
  assert.equal(getExport(s.db, p, cancel.id).state, "failed");
  report.push({ kind: "cancel" });
  const read = s.blobs.read.bind(s.blobs);
  try {
    for (const mode of ["missing", "corrupt"]) {
      s.blobs.read = async (hash) => {
        if (hash === spring.objects[0]!.sha256) {
          if (mode === "missing") throw Error("missing");
          return new Uint8Array(12);
        }
        return read(hash);
      };
      await assert.rejects(prepareScene(s, p, args));
      report.push({ kind: mode });
    }
  } finally {
    s.blobs.read = read;
  }
  const real = s.db.get.bind(s.db);
  try {
    s.db.get = ((sql: string, params: any) => {
      const value = real<Record<string, unknown>>(sql, params);
      return sql.includes("SELECT r.id, r.status") && params?.id === spring.interaction.revisionId
        ? { ...value, status: "rejected" }
        : value;
    }) as typeof s.db.get;
    await assert.rejects(prepareScene(s, p, args));
    report.push({ kind: "revoked" });
  } finally {
    s.db.get = real;
  }
  const switchTo = async (id: string) => {
    const h = head(s.db, p);
    if (h.id !== id) await activate(s, p, { id, expected: h.id, epoch: h.epoch });
  };
  const runs = load<{ tag: string; id: string; manifest: string; sha: string }[]>(
    file((process.argv[2] ?? "test1") + "/results.json"),
  );
  const start = head(s.db, p).id!;
  try {
    await switchTo(spring.setId);
    for (const r of runs) {
      const view = getExport(s.db, p, r.id);
      const bytes = readFileSync(path.join(s.config.paths.exports, view.id, view.fileName!));
      assert.equal(sha(bytes), r.sha);
      for (const mode of ["desktop", "mobile"]) {
        const down = readFileSync(file(mode + "-" + r.tag + ".zip")),
          archive = readZip(down);
        assert.equal(sha(archive.read("scene-manifest.json")), r.manifest);
        assert.equal(sha(archive.read("manifest.json")), sha(readZip(bytes).read("manifest.json")));
        assert.equal(new Set(archive.paths.map((path) => path.toLowerCase())).size, archive.paths.length);
        const manifest = JSON.parse(new TextDecoder().decode(archive.read("manifest.json")));
        const names = manifest.entries.map((e: { name: string }) => e.name);
        const asciiStem = (name: string) => name.replace(/[^a-z0-9]/gi, "").toLowerCase();
        assert(new Set(names.map(asciiStem)).size < names.length);
        assert(manifest.entries.some((e: { name: string }) => /[^\x00-\x7f]/.test(e.name)));
        report.push({ kind: mode, tag: r.tag, digest: sha(down) });
      }
    }
  } finally {
    await switchTo(start);
  }
  assert.equal(head(s.db, p).id, autumn.setId);
  save(file("faults.json"), report);
  console.log(report);
} finally {
  s.db.close();
}
