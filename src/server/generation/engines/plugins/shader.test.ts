import { expect, test } from "bun:test";
import { decode } from "fast-png";
import { join } from "node:path";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject, getRevision } from "../../../catalog/catalog";
import { makeTestStudio } from "../../../testing";
import { createAssetPlan, readRun, requestPlanRun } from "../../planning/asset-harness";
import { pinShader } from "./adapter";
import { lockedEngine } from "../registry";
import { activeShader, installShader, listShaders, runShader, selectShader, shaderBytes } from "./shader";

function wasm(...instructions: number[]) {
  const body = [0,...instructions,11];
  return Uint8Array.from([0,97,115,109,1,0,0,0, 1,8,1,96,3,127,127,127,1,127, 3,2,1,0,
    7,9,1,5,115,104,97,100,101,0,0, 10,body.length+2,1,body.length,...body]);
}
const invert = wasm(32,0,65,127,115); // local.get 0, i32.const -1, i32.xor
const loop = wasm(3,64,12,0,11,32,0);

test("module install is content addressed, project scoped and tamper evident", async () => {
  const studio = makeTestStudio();
  const root = studio.config.paths.dataDir;
  try {
    const hash = await installShader(root, invert);
    expect(await installShader(root, invert)).toBe(hash);
    expect(await listShaders(root)).toEqual([hash]);
    await selectShader(root, "a", hash);
    expect(await activeShader(root, "b")).toBeNull();
    expect(await activeShader(root, "a")).toBe(hash);
    // Valid WASM with private memory is deliberately outside the accepted ABI.
    const memory = Uint8Array.from([...invert.slice(0,23),5,3,1,0,1,...invert.slice(23)]);
    await expect(installShader(root, memory)).rejects.toThrow();
    await expect(installShader(root,new Uint8Array(65537))).rejects.toThrow();
    expect(await listShaders(root)).toEqual([hash]);
    await expect(shaderBytes(root, "../test")).rejects.toThrow();
    await Bun.write(join(root,"shader-v1",hash+".wasm"), wasm(32,0));
    await expect(shaderBytes(root, hash)).rejects.toThrow();
    await selectShader(root,"a",null);
    expect(await activeShader(root,"a")).toBeNull();
  } finally { studio.cleanup(); }
});

test("isolated shading keeps alpha, skips hidden colors and bounds runaway code", async () => {
  const pixels = Uint8Array.of(10,20,30,130, 1,2,3,0);
  expect([...await runShader(invert, pixels, 2)]).toEqual([245,235,225,130, 1,2,3,0]);
  const abort = new AbortController();
  const pending = runShader(loop,pixels,2,abort.signal);
  abort.abort();
  await expect(pending).rejects.toHaveProperty("name","AbortError");
  await expect(runShader(loop,pixels,2)).rejects.toMatchObject({ details: { reason: "shader_timeout" } });
}, 10000);

test("worker resumes a pinned shader after disable and publishes the new PNG", async () => {
  const studio = makeTestStudio(), root = studio.config.paths.dataDir;
  const keys = ["OPENAI_MODEL","OPENAI_BASE_URL","PIXELFORGE_STRUCTURED_STILLS"];
  const prior = keys.map(key => process.env[key]);
  Object.assign(process.env, { OPENAI_MODEL:"offline-fixture", OPENAI_BASE_URL:"http://localhost:9", PIXELFORGE_STRUCTURED_STILLS:"0" });
  try {
    const project = createProject(studio.db, studio.clock, { name:"Isolated shader" });
    const hash = await installShader(root,invert);
    const plan = () => createAssetPlan(studio,project.id,PlanBrief.parse({ prompt:"Hammer", locale:"en" }),
      { summary:"Hammer", assets:[{ key:"hammer", name:"Hammer", profile:"prop", size:32, description:"Copper hammer", production:"equipment" }] });
    await selectShader(root,project.id,hash);
    const pinned = await plan();
    const slot = pinned.plan.slots[0]!;
    expect(slot.engine?.version).toEndWith("+shader.1."+hash);
    expect(lockedEngine(slot.engine!,slot.spec)).toBeDefined();
    await selectShader(root,project.id,null);
    const bare = await plan();
    const base = bare.plan.slots[0]!;
    expect(base.digest).not.toBe(slot.digest);
    expect(pinShader(base.engine!, { ...base.spec, palette: { ...base.spec.palette, policy:"strict" } }, hash)).toBe(base.engine);
    expect(pinShader(base.engine!, { ...base.spec, form:"clip" }, hash)).toBe(base.engine);
    expect(pinShader({ ...base.engine!, id:"aseprite" }, base.spec, hash)?.version).toBe(base.engine!.version);
    const { job } = requestPlanRun(studio,project.id,{ planId:pinned.planId,digest:pinned.plan.digest,slotIds:[slot.id] },"pinned");
    const { attempt } = studio.queue.claim("fixture")!;
    studio.queue.ensureParts(attempt,[{ partKey:slot.id }]);
    const drawing = { type:"art/1", anchor:{role:"grip", at:[16,20]}, ops:[
      { op:"rect",x:8,y:6,w:16,h:6,color:"#243441" },
      { op:"rect",x:14,y:11,w:4,h:14,color:"#846d43" },
      { op:"line",x:8,y:6,x2:22,y2:6,color:"#b5c3cf" },
    ] };
    studio.queue.updatePart(attempt,slot.id,{ remote_state:"completed",
      processed_json:JSON.stringify({recipe:{drawing,draftsReviewed:1}}) },{countSubmission:true});
    studio.clock.advance(31000);
    await studio.runner().runOnce();
    const run = readRun(studio,project.id,job.id);
    expect(run.job.state,JSON.stringify(run.job.error)).toBe("succeeded");
    const artifact = run.slots[0]!.artifact!;
    const image = decode(await studio.blobs.read(artifact.sha256));
    const index = 4*(7*32+10);
    expect([...image.data.slice(index,index+4)]).toEqual([219,203,190,255]);
    const revision = getRevision(studio.db,project.id,artifact.revisionId);
    expect(revision.technicalReport).toMatchObject({ raster:{sha256:artifact.sha256},qa:{shader:{sha256:hash}} });
  } finally {
    keys.forEach((key,i) => { if (prior[i] === undefined) delete process.env[key]; else process.env[key]=prior[i]; });
    studio.cleanup();
  }
});
