// Opt-in real Agent workflow. Investment in failed attempts is counted too.
import { mkdir, writeFile } from "node:fs/promises";
import { createHash, randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { VOXEL_FILES, VOXEL_SLOT_BYTES, type VoxelFileKind } from "@/contracts/voxel";
import { diagnosticPath } from "@/contracts/submission-diagnostics";
import { readZip } from "@/lib/zip";
import type { SlotOutput } from "@/contracts/asset-plan";
import { buildApi } from "@/server/api";
import { makeTestStudio } from "@/server/testing";
import { lookupAssetPlan, readRun } from "@/server/generation/planning/asset-harness";
import { activePlannerModel } from "@/agent/pi-session";
import { cases, palette } from "./cases";

const suites = new Set(["v2", "v3", "v4", "v5", "pilot3", "pilot4", "pilot5"]);
export function outputSuite(value?: string) {
  if (!value) return "workflow";
  if (!suites.has(value)) throw Error("Invalid VOXEL_BENCH_SUITE");
  return "workflow-" + value;
}

type EventRow = { id: number; name: string; duration_ms: number | null; attributes_json: string };
export function summarize(rows: EventRow[], planEnd: number) {
  const usage = () => ({ sessions: 0, reportedSessions: 0, ms: 0, mayCharge: false, charged: false as boolean | null,
    inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
  const modelUsage = { plan: usage(), recipe: usage() };
  const failures = new Map<string, { phase: string; code: string; path: string; count: number }>();
  let renderMs: number | null = null;
  for (const row of rows) {
    const phase = row.id <= planEnd ? "plan" : "recipe";
    const fields = JSON.parse(row.attributes_json);
    if (row.name === "model.submission_rejected") {
      // The telemetry allowlist already strips validator messages and model arguments.
      const code = fields.issueCode ?? "unknown";
      const path = diagnosticPath(String(fields.issuePath ?? "root").split("."));
      const key = [phase, code, path].join(":");
      const issue = failures.get(key) ?? { phase, code, path, count: 0 };
      issue.count++;
      failures.set(key, issue);
    } else if (row.name === "model.session") {
      const current = modelUsage[phase];
      current.sessions++;
      current.ms += row.duration_ms ?? 0;
      current.mayCharge = true;
      current.charged = null; // Session telemetry is not a billing receipt.
      if (typeof fields.inputTokens === "number" || typeof fields.outputTokens === "number") current.reportedSessions++;
      for (const key of ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"] as const)
        if (typeof fields[key] === "number") current[key] += fields[key];
    } else if (row.name === "slot.render" && row.duration_ms !== null) {
      renderMs = (renderMs ?? 0) + row.duration_ms;
    }
  }
  return { modelUsage, validationFailures: [...failures.values()], renderMs };
}

type Download = { path: string; purpose: VoxelFileKind; role: string; mime: string; bytes: number; sha256: string };
export function checkZip(zip: Uint8Array, files: Download[], engine: string) {
  assert(zip.byteLength <= VOXEL_SLOT_BYTES);
  const archive = readZip(zip, { maxEntries: 8, maxEntryBytes: VOXEL_FILES.glb.maxBytes, maxTotalBytes: VOXEL_SLOT_BYTES });
  assert.deepEqual([...archive.paths].sort(), ["manifest.json", ...(engine==="voxel@3.0.0"?["slices.png"]:[]), ...Object.values(VOXEL_FILES).map(def => def.name)].sort());
  const manifest = JSON.parse(Buffer.from(archive.read("manifest.json")).toString("utf8"));
  assert.equal(files.length, 6);
  if(engine==="voxel@3.0.0"){
    const png=archive.read("slices.png");
    const extra={path:"slices.png",purpose:"slices",role:"derived",mime:"image/png",bytes:png.byteLength,
      sha256:createHash("sha256").update(png).digest("hex")};
    assert.deepEqual(manifest,{version:"voxel-package/1",engine,files:[...files,extra]});
  } else assert.deepEqual(manifest, { version: "voxel-package/1", engine, files });
  for (const file of files) {
    const content = archive.read(file.path);
    assert.equal(content.byteLength, file.bytes);
    assert.equal(createHash("sha256").update(content).digest("hex"), file.sha256);
  }
  return { verified: true, bytes: zip.byteLength, sha256: createHash("sha256").update(zip).digest("hex"), files };
}

const suite = outputSuite(process.env.VOXEL_BENCH_SUITE);
const targets = import.meta.main ? process.argv.slice(2) : [];
const feedback = process.env.VOXEL_FEEDBACK;
if (import.meta.main) {
  if (!targets.length || targets.some(k => !/^(?:auto|manual|[AB](?:[1-9]|10))$/.test(k))) throw Error("Choose auto, manual, A1…A10 or B1…B10");
  if (feedback && targets.length !== 1) throw Error("Feedback is specific to one asset");
  process.env.PIXELFORGE_VOXEL = "1";
}
for (const name of targets) {
  const automatic = name === "auto";
  const index = Number(name.slice(1)) - 1;
  const scenario = cases[index]?.[name.startsWith("A") ? 0 : 1];
  const small = automatic || index < 6;
  const folder = "artifacts/qa/voxel/" + suite + "/" + name + (feedback ? "-r" : "");
  await mkdir(folder, { recursive: true });
  if (await Bun.file(folder + "/metrics.json").exists()) throw Error("Output already exists for " + name);
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const start = performance.now();
  const record: Record<string,unknown> = { name, model: activePlannerModel().id, automatic, feedback: Boolean(feedback) };
  let stage = "launch";
  let planEnd = Infinity;
  try {
    const prompt = scenario ?? (automatic ? "一件青铜航海罗盘，圆盘、金色指针和顶部挂环" : "一座红顶风车小屋，四片风叶、圆窗、后门");
    const brief = { prompt: [prompt, feedback].filter(Boolean).join("。"), locale: "zh-CN",
      voxel: { grid: small ? 32 : 48, cellPx: small ? 64 : 128 } };
    const launch = await api.inject({ method:"POST", url:"/api/v1/projects/launch",
      headers: { "idempotency-key": randomUUID() },
      payload: { name: "Voxel QA " + name, brief, autoGenerate: automatic } });
    assert.equal(launch.statusCode, 201);
    const {project, creationId} = launch.json();
    const base = "/api/v1/projects/" + project.id;
    let jobId: string;
    stage = "plan";
    if (automatic) {
      // An already queued creation must complete even if operators close new submissions.
      delete process.env.PIXELFORGE_VOXEL;
      await studio.runner().runOnce();
      assert.equal(studio.queue.get(creationId)?.state, "succeeded");
      jobId = studio.db.get<{id:string}>("SELECT id FROM jobs WHERE project_id=:p AND id<>:c",
        {p:project.id,c:creationId})!.id;
    } else {
      const planned = await api.inject({ method:"POST", url:base + "/generation/asset-plans",
        payload: { ...brief, ...(scenario && { palette }) } });
      if (planned.statusCode !== 201) record.failure = planned.json().code ?? planned.json().error?.code;
      assert.equal(planned.statusCode, 201);
      const { planId, plan } = planned.json();
      assert.equal(plan.slots.length, 1);
      const slot = plan.slots[0];
      record.blocked = slot.blockedBy;
      assert.equal(slot.engine?.id, "voxel");
      stage = "submit";
      const submitted = await api.inject({method:"POST", url:base + "/generation/asset-runs",
        headers: { "idempotency-key":randomUUID() }, payload:{ planId, digest: plan.digest, slotIds:[slot.id] }});
      assert.equal(submitted.statusCode, 202);
      jobId = submitted.json().jobId;
    }
    record.jobId = jobId;
    const job = studio.queue.get(jobId)!;
    const view = lookupAssetPlan(studio.db, project.id, JSON.parse(job.request_json).planId);
    const slot = view.plan.slots[0]!;
    record.engine = slot.engine?.id + "@" + slot.engine?.version;
    record.colors = slot.spec.palette.colors;
    record.size = slot.spec.size;
    if (scenario) assert.deepEqual(slot.spec.palette.colors.map(c => c.toLowerCase()), palette);
    stage = "produce";
    planEnd = studio.db.get<{ last: number }>("SELECT COALESCE(MAX(id), 0) AS last FROM observability_events")!.last;
    await studio.runner().runOnce();
    const run = readRun(studio, project.id, jobId);
    const result = run.slots[0]!;
    record.state = run.job.state;
    if (!result.artifact) {
      const error = result.error as { code?:string; details?:{reason?:string} } | undefined;
      record.failure = [error?.code,error?.details?.reason];
      throw Error("No artifact");
    }
    stage = "download";
    const output: SlotOutput = result.artifact;
    record.revisionId = output.revisionId;
    const model = (key: VoxelFileKind) => output.modelFiles!.find(file => file.format === key)!;
    const sources = { cover: output, atlas: output.auxiliary![0]!,
      metadata: { fileId: output.metadataFileId!, sha256: output.metadataSha256! },
      glb: model("glb"), vox: model("vox"), "voxel-recipe": model("voxel-recipe") };
    let bytes = 0;
    const files: Download[] = [];
    for (const key of Object.keys(VOXEL_FILES) as VoxelFileKind[]) {
      const def = VOXEL_FILES[key];
      const source = sources[key];
      const res = await api.inject(base + "/media/" + source.fileId + "/download?format=" + def.name.split(".")[1]);
      assert.equal(res.statusCode, 200);
      assert.equal(createHash("sha256").update(res.rawPayload).digest("hex"), source.sha256);
      files.push({ path: def.name, purpose: key, role: def.role, mime: def.mime, bytes: res.rawPayload.length, sha256: source.sha256 });
      await writeFile(folder + "/" + def.name, res.rawPayload);
      bytes += res.rawPayload.length;
      if (key === "glb") {
        const length = res.rawPayload.readUInt32LE(12);
        const manifest = JSON.parse(res.rawPayload.subarray(20,20+length).toString());
        record.triangles = manifest.accessors[manifest.meshes[0].primitives[0].indices].count / 3;
      }
    }
    record.bytes = bytes;
    stage = "zip";
    const zip = await api.inject(base + "/media/" + sources.glb.fileId + "/download?format=voxel-zip");
    assert.equal(zip.statusCode, 200);
    record.zip = checkZip(zip.rawPayload, files, String(record.engine));
    await writeFile(folder + "/asset.zip", zip.rawPayload);
    stage = "verified";
  } catch (e) {
    record.error = e instanceof Error ? e.name : "Failed";
    if (e instanceof assert.AssertionError && typeof e.actual === "number") record.status = String(e.actual);
    process.exitCode = 1;
  } finally {
    process.env.PIXELFORGE_VOXEL = "1";
    const events = studio.db.all<EventRow>(
      "SELECT id,name,duration_ms,attributes_json FROM observability_events WHERE name IN ('model.session','model.submission_rejected','slot.render','slot.inspect','slot.publish','slot.failed','plan.create','job.finished') ORDER BY id");
    record.events = events.filter(row => row.name !== "model.submission_rejected")
      .map(row => ({ name: row.name, ms: row.duration_ms, ...JSON.parse(row.attributes_json) }));
    Object.assign(record, summarize(events, planEnd));
    if (typeof record.jobId === "string") record.remoteStates = studio.queue.parts(record.jobId).map(part => part.remote_state);
    record.ms = Math.round(performance.now()-start);
    record.stage = stage;
    await writeFile(folder + "/metrics.json", JSON.stringify(record,null,2));
    console.log(name, stage, record.state, record.status, record.failure, record.bytes, record.ms);
    await api.close();
    studio.cleanup();
  }
}
