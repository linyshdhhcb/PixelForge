// Opt-in local real-provider acceptance: API -> plan -> worker -> scoped downloads.
import { lstat, mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { strict as assert } from "node:assert";
import { readZip } from "@/lib/zip";
import sharp from "sharp";
import { activePlannerModel } from "@/agent/pi-session";
import { VOXEL_FILES, VoxelRecipe, type VoxelFileKind } from "@/contracts/voxel";
import { inspectViews } from "@/server/generation/engines/voxel/bake";
import { executionById } from "@/server/runtime-settings";
import { buildApi } from "@/server/api";
import { makeTestStudio } from "@/server/testing";
import { lookupAssetPlan, readRun } from "@/server/generation/planning/asset-harness";
import { checkZip, summarize } from "../../tests/benchmarks/voxel/workflow";
import { cases, digest, groups, names as allNames, settings, suiteDigest, suitePath, type Name } from "../../tests/benchmarks/voxel/shared-cases";
import { boundedFile, verifyFolder } from "./voxel-verify-real";

const args = process.argv.slice(2);
const suite = args[0] === "--suite" ? args.splice(0,2)[1] ?? "" : undefined;
const repair = args.indexOf("--repair");
const feedback = repair >= 0 ? args.splice(repair,2)[1]?.trim() : undefined;
const names = args.length === 1 && args[0] === "all" && suite ? allNames
  : args.map(key => !suite && groups.some(g=>key===g) ? key+"1" : key) as Name[];
if (!names.length || names.some(name => !Object.hasOwn(cases,name)) || new Set(names).size !== names.length)
  throw Error("Choose distinct IDs, e.g. --suite quality-v1 prop1 weapon1, or --suite quality-v1 all");
if (repair >= 0 && (!suite || names.length !== 1 || !feedback || feedback.length > 500))
  throw Error("Specify one existing suite case and a 1–500 character correction");
process.env.PIXELFORGE_VOXEL = "1";
const root = suite === undefined ? `artifacts/qa/voxel/slice-real-${Date.now()}` : suitePath(suite);
await mkdir(root,{recursive:true});
assert.ok((await lstat(root)).isDirectory());
console.log("OUTPUT",root);
let failed = false;
for (const name of names) {
  const id = suite ? name + (feedback ? "-r" : "") : args[names.indexOf(name)]!;
  const folder = `${root}/${id}`;
  const planner = activePlannerModel();
  if (feedback) {
    const previous = `${root}/${name}`;
    assert.ok((await lstat(previous)).isDirectory());
    const first = JSON.parse((await boundedFile(previous+"/metrics.json", 2*1024*1024)).toString());
    assert.equal(first.name, name);
    assert.equal(first.suiteDigest, suiteDigest);
    assert.equal(first.modelFingerprint, planner.fingerprint);
  }
  // Atomic reservation. Never overwrite a finished or in-flight attempt.
  await mkdir(folder);
  const voxel = settings(name);
  const brief = {prompt:[cases[name],feedback].filter(Boolean).join("\n"), locale:"en", voxel};
  const studio = makeTestStudio(), api = buildApi(studio);
  const record:Record<string,unknown> = {name, id, suiteDigest, ...voxel, feedback:Boolean(feedback),
    ...(feedback && {feedbackHash:digest(feedback)}), model:planner.id, modelFingerprint:planner.fingerprint, stage:"launch"};
  let planEnd = Infinity;
  const start = performance.now();
  try {
    const launched = await api.inject({method:"POST",url:"/api/v1/projects/launch",headers:{"idempotency-key":randomUUID()},
      payload:{name:`Voxel QA ${name}`,brief,autoGenerate:false}});
    assert.equal(launched.statusCode,201);
    const project = launched.json().project.id, base = `/api/v1/projects/${project}`;
    record.stage = "plan";
    const planned = await api.inject({method:"POST",url:`${base}/generation/asset-plans`,
      payload:brief});
    if (planned.statusCode !== 201) record.status = planned.statusCode;
    assert.equal(planned.statusCode,201);
    const {planId,plan} = planned.json();
    assert.equal(plan.slots.length,1);
    const frozen = lookupAssetPlan(studio.db,project,planId);
    const slot = frozen.plan.slots[0]!;
    const execution = executionById(studio, frozen.executionId!);
    assert.equal(activePlannerModel(execution).fingerprint, planner.fingerprint);
    assert.equal(execution.image, undefined);
    record.seed = slot.spec.seed ?? null;
    record.colors = slot.spec.palette.colors;
    record.planId = planId;
    record.engine = `${slot.engine?.id}@${slot.engine?.version}`;
    record.profile = slot.spec.profile;
    assert.equal(slot.engine?.id,"voxel");
    assert.equal(slot.spec.voxel?.grid,voxel.grid);
    assert.equal(slot.spec.size,voxel.cellPx);
    record.stage = "submit";
    const submitted = await api.inject({method:"POST",url:`${base}/generation/asset-runs`,headers:{"idempotency-key":randomUUID()},
      payload:{planId,digest:plan.digest,slotIds:[slot.id]}});
    assert.equal(submitted.statusCode,202);
    const jobId = submitted.json().jobId;
    record.jobId = jobId;
    planEnd = studio.db.get<{last:number}>("SELECT COALESCE(MAX(id),0) AS last FROM observability_events")!.last;
    record.stage = "produce";
    await studio.runner().runOnce();
    const run = readRun(studio,project,jobId);
    record.state = run.job.state;
    if (!run.slots[0]?.artifact) {
      const error = run.slots[0]?.error as {code?:string;details?:{reason?:string;issue?:string}} | undefined;
      record.failure = {code:error?.code,reason:error?.details?.reason,issue:error?.details?.issue};
      throw Error("No published artifact");
    }
    record.stage = "download";
    const output = run.slots[0].artifact;
    const model = (key:VoxelFileKind) => output.modelFiles!.find(file => file.format === key)!;
    const sources = {cover:output,atlas:output.auxiliary![0]!,metadata:{fileId:output.metadataFileId!,sha256:output.metadataSha256!},
      glb:model("glb"),vox:model("vox"),"voxel-recipe":model("voxel-recipe")};
    const files = [];
    let recipe:VoxelRecipe | undefined;
    record.revisionId = output.revisionId;
    for (const key of Object.keys(VOXEL_FILES) as VoxelFileKind[]) {
      const def = VOXEL_FILES[key], source = sources[key];
      const response = await api.inject(`${base}/media/${source.fileId}/download?format=${def.name.split(".")[1]}`);
      assert.equal(response.statusCode,200);
      assert.ok(response.rawPayload.length <= def.maxBytes);
      assert.equal(digest(response.rawPayload),source.sha256);
      files.push({path:def.name,purpose:key,role:def.role,mime:def.mime,bytes:response.rawPayload.length,sha256:source.sha256});
      await writeFile(`${folder}/${def.name}`,response.rawPayload);
      if (key === "voxel-recipe") recipe = VoxelRecipe.parse(JSON.parse(response.rawPayload.toString()));
      if (key === "glb") {
        const glb = response.rawPayload;
        assert.equal(glb.toString("ascii",0,4),"glTF");
        const doc = JSON.parse(glb.toString("utf8",20,20+glb.readUInt32LE(12)));
        const triangles = doc.accessors[doc.meshes[0].primitives[0].indices].count / 3;
        assert.ok(Number.isSafeInteger(triangles) && triangles > 0);
        record.triangles = triangles;
      }
    }
    record.bytes = files.reduce((sum,file)=>sum+file.bytes,0);
    record.stage = "zip";
    const zip = await api.inject(`${base}/media/${sources.glb.fileId}/download?format=voxel-zip`);
    assert.equal(zip.statusCode,200);
    record.zip = checkZip(zip.rawPayload,files,String(record.engine));
    await writeFile(`${folder}/asset.zip`,zip.rawPayload);
    record.stage = "verify";
    assert.ok(recipe);
    assert.equal(recipe.grid,voxel.grid);
    assert.deepEqual(recipe.palette,slot.spec.palette.colors);
    record.vox = await verifyFolder(folder);
    await inspectViews({
      cover:await boundedFile(folder+"/cover.png",VOXEL_FILES.cover.maxBytes),
      atlas:await boundedFile(folder+"/views.png",VOXEL_FILES.atlas.maxBytes),
      metadata:JSON.parse((await boundedFile(folder+"/views.json",VOXEL_FILES.metadata.maxBytes)).toString()),
    },recipe.palette,voxel.cellPx as 64|128);
    assert.equal(recipe.version,"voxel-recipe/3");
    const archive=readZip(zip.rawPayload,{maxEntries:8,maxTotalBytes:4*1024*1024,maxEntryBytes:3*1024*1024});
    const strip=Buffer.from(archive.read("slices.png"));
    const {data,info}=await sharp(strip).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    const raw=Buffer.from(recipe.slices!,"base64");
    assert.equal(info.width,32);
    assert.equal(info.height,raw.length/32);
    raw.forEach((c,i)=>assert.equal(data.subarray(i*4,i*4+4).toString("hex"),
      c ? recipe!.palette[c-1]!.slice(1).toLowerCase()+"ff" : "00000000"));
    await writeFile(folder+"/slices.png",strip);
    record.slicesHash=digest(strip);
    assert.equal(run.job.state,"succeeded");
    record.stage = "verified";
  } catch (error) {
    failed = true;
    record.error = error instanceof Error ? error.name : "unknown";
    if (error instanceof assert.AssertionError && typeof error.actual === "number") record.actual = error.actual;
  } finally {
    const rows = studio.db.all<{id:number;name:string;duration_ms:number|null;attributes_json:string}>(
      "SELECT id,name,duration_ms,attributes_json FROM observability_events WHERE name IN ('model.session','model.submission_rejected','slot.failed','slot.render') ORDER BY id");
    record.events = rows.map(row => ({name:row.name,ms:row.duration_ms,...JSON.parse(row.attributes_json)}));
    Object.assign(record,summarize(rows,planEnd));
    record.ms = Math.round(performance.now()-start);
    await writeFile(`${folder}/metrics.json`,JSON.stringify(record,null,2));
    console.log(name,record.stage,record.state,record.failure,record.ms);
    await api.close(); studio.cleanup();
  }
}
if (failed) process.exitCode = 1;
