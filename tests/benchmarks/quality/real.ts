// One process per order. No implicit invocation from bun test.
import { strict as assert } from "node:assert";
import { randomUUID, createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { open, openDigest, baseline } from "./suite";
import { withDraftEvidence, type DraftTrace } from "@/agent/draft-evidence";
import { withQualityTrial } from "@/server/generation/engines/review/trial";
import sharp from "sharp";

const [flag, id] = process.argv.slice(2);

const cycle = process.argv[4] ?? "trial";
assert(/^(trial|q0[3-8]-v[1-9][0-9]?)$/.test(cycle));
const paired = flag === "--pair-real";
const trial = flag === "--trial-real" || paired && cycle==="q08-v2";
const shadow = flag === "--shadow-real" || trial || paired;
const samples:Uint8Array[]=[];
assert(flag === "--real" || shadow);
const root = "artifacts/qa/quality-v1";
for (const dir of ["artifacts","artifacts/qa",root]) assert(lstatSync(dir).isDirectory());
const hash = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
const seal = root+"/holdout.json";
assert(lstatSync(seal).isFile() && lstatSync(seal).size < 65536);
assert.equal(hash(readFileSync(seal)), "066d988f3ca550529c432b88ee8f87d17209b471e5130819c034fe0257f2b335");
assert.equal(openDigest,"7ba8447d3521981a348b69e7e64ce9d4692d29c455dc8650c85306613beacbdf");
const held:typeof open=paired?JSON.parse(readFileSync(seal,"utf8")).held:[];
const item=[...open,...held].find(x=>x.id===id);
assert(item);
const head = Bun.spawnSync(["git","rev-parse","HEAD"]).stdout.toString().trim();
assert(/^[0-9a-f]{40}$/.test(head));
if(paired){
  assert(cycle==="q08-v1"||cycle==="q08-v2");
  assert(head.startsWith("6815d1a"));
  assert.equal(Bun.spawnSync(["git","diff","--quiet","HEAD","--","src","starter"]).exitCode,0);
}
if (!shadow) {
  assert.equal(head,baseline);
  assert.equal(Bun.spawnSync(["git","diff","--quiet","HEAD","--","src","starter"]).exitCode,0);
}
assert.equal(process.env.OPENAI_MODEL,"deepseek-flash");
assert(process.env.OPENAI_API_KEY);
process.env.PIXELFORGE_VOXEL = "1";
const folder = root+"/"+(trial || paired ? cycle+"-" : shadow ? "shadow-" : "")+item.id;
const traces: DraftTrace[] = [];
mkdirSync(folder);
const start = Date.now();
const rec: Record<string, unknown> = {id, baseline, openDigest, stage:"launch", amount:null,startedAt:new Date().toISOString()};
let calls = 0;
const save = (result:string) => writeFileSync(folder+"/metrics.json", JSON.stringify({
  ...rec,head,...((trial||paired) && {cycle}),...(shadow && {traces}),result,calls,ms:Date.now()-start
},null,2), {flag:"wx"});
const timer = setTimeout(() => {save("timeout");process.exit(1)},600000);
const send = globalThis.fetch;
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.origin !== "https://api.deepseek.com" || !/^\/(v1\/)?chat\/completions$/.test(url.pathname))
    throw Error("Unexpected endpoint");
  if ([401,402,403].includes(Number(rec.lastStatus))) throw Error("Billing unavailable");
  if (calls >= 20) { rec.limit = true; throw Error("Call limit"); }
  calls++;
  const response = await send(input,{...init,redirect:"error"});
  rec.lastStatus = response.status;
  return response;
}, {preconnect: send.preconnect});
const { buildApi } = await import("@/server/api");
const { makeTestStudio } = await import("@/server/testing");
const { activePlannerModel } = await import("@/agent/pi-session");
const { readRun, lookupAssetPlan } = await import("@/server/generation/planning/asset-harness");
const { summarize } = await import("../voxel/workflow");
const studio = makeTestStudio(), api = buildApi(studio);
const {budget: _budget, ...brief} = item.brief;
let planEnd = Infinity;
let result = "failed";
try {
  const planner = activePlannerModel();
  rec.model = planner.id;
  rec.fingerprint = planner.fingerprint;
  const launched = await api.inject({method:"POST",url:"/api/v1/projects/launch",
    headers:{"idempotency-key":randomUUID()},payload:{name:"QA "+id,brief,autoGenerate:false}});
  assert.equal(launched.statusCode,201);
  const project = launched.json().project.id, base = "/api/v1/projects/"+project;
  rec.stage = "plan";
  const planRequest = async () => api.inject({method:"POST",url:base+"/generation/asset-plans",payload:item.brief});
  const planned = await (trial && /^[AP]/.test(item.id) ? withQualityTrial(samples,planRequest) : planRequest());
  assert.equal(planned.statusCode,201);
  const {planId,plan} = planned.json();
  const {slots} = lookupAssetPlan(studio.db,project,planId).plan;
  rec.slots = slots.map(s => ({engine:s.engine?.id,version:s.engine?.version,seed:s.spec.seed}));
  rec.stage = "submit";
  const submitted = await api.inject({method:"POST",url:base+"/generation/asset-runs",
    headers:{"idempotency-key":randomUUID()},payload:{planId,digest:plan.digest,slotIds:slots.map(s=>s.id)}});
  assert.equal(submitted.statusCode,202);
  planEnd = studio.db.get<{last:number}>("SELECT COALESCE(MAX(id),0) AS last FROM observability_events")!.last;
  rec.stage = "produce";
  const produce = () => trial ? withQualityTrial(samples,()=>studio.runner().runOnce()) : studio.runner().runOnce();
  await (shadow ? withDraftEvidence(traces,produce) : produce());
  const run = readRun(studio,project,submitted.json().jobId);
  if ((paired||trial) && item.id.startsWith("A")) rec.clips=run.slots.map((slot,i)=>({
    direction:slots[i]?.spec.variant.direction, action:slots[i]?.spec.variant.action,
    preview:slot.artifact?.preview,
  }));
  rec.state = run.job.state;
  rec.errors = run.slots.map(s => (s.error as {code?:string} | undefined)?.code);
  rec.stage = "download";
  const files: Record<string,string> = {};
  rec.files = files;
  const download = async (fileId:string, format:string, name:string, digest?:string) => {
    const res = await api.inject(base+"/media/"+fileId+"/download?format="+format);
    assert.equal(res.statusCode,200);
    const data = res.rawPayload;
    if (digest) assert.equal(hash(data),digest);
    if (format === "png") await sharp(data,{limitInputPixels:16777216}).stats();
    files[name] = hash(data);
    writeFileSync(folder+"/"+name,data,{flag:"wx"});
  };
  for (const [i,slot] of run.slots.entries()) {
    const out = slot.artifact;
    if (!out) continue;
    await download(out.fileId,"png",i+".png");
    if (brief.voxel) {
      const atlas = out.auxiliary!.find(a=>a.key==="atlas")!;
      await download(atlas.fileId,"png",i+"-views.png",atlas.sha256);
      for (const ext of ["vox","glb"]) {
        const file = out.modelFiles!.find(m=>m.format===ext)!;
        await download(file.fileId,ext,i+"."+ext,file.sha256);
        if (ext === "glb") await download(file.fileId,"voxel-zip",i+".zip");
      }
    }
  }
  rec.stage = "produce";
  assert(run.slots.length && run.slots.every(s=>s.artifact) && run.job.state==="succeeded");
  assert(calls>0);
  rec.stage = "delivered";
  result = "delivered";
} catch (err) {
  rec.error = err instanceof Error ? err.name : "unknown";
  if (err instanceof assert.AssertionError && typeof err.actual==="number") rec.status=err.actual;
} finally {
  const rows = studio.db.all<Parameters<typeof summarize>[0][number]>(
    "SELECT id,name,duration_ms,attributes_json FROM observability_events ORDER BY id");
  Object.assign(rec,summarize(rows,planEnd));
  for (const [i,data] of samples.entries()) writeFileSync(folder+"/draft-"+i+".png",data,{flag:"wx"});
  rec.drafts = samples.map(hash);
  save(result);
  clearTimeout(timer);
  await api.close();
  studio.cleanup();
  console.log(id,result,rec.stage,calls,rec.lastStatus);
}
