import { test, expect } from "bun:test";
import type { AssetSpec } from "@/contracts/asset-plan";
import { VOXEL_SLOT_BYTES, type VoxelRecipe } from "@/contracts/voxel";
import { buildApi } from "@/server/api";
import { createProject } from "@/server/catalog/catalog";
import { makeTestStudio } from "@/server/testing";
import { lockedEngine, routeEngine } from "../registry";
import { voxelEngine, voxelFourViewEngine } from "./engine";

const spec: AssetSpec = {
  name: "Box", description: "Raised gold inset", key: "box", profile: "prop",
  production: "voxel-static", form: "still", size: 64, variant: {key:"default",label:"Box"},
  palette:{ policy:"strict", colors:["#112233","#ffcc00"] },
  voxel:{ grid:32, camera:"voxel-camera/1", mesh:"voxel-mesh/1", recipe:"voxel-recipe/2", cellsPerMeter:16 },
};
const legacySpec: AssetSpec = { ...spec, voxel:{ ...spec.voxel!, recipe:"voxel-recipe/1" } };

test("route a dedicated static engine and bind the exact inspected delivery to its frozen choice", async () => {
  const choice = routeEngine(spec, "aseprite", false)!;
  expect(choice).toMatchObject({id:"voxel", version:"2.0.0", modelRuns:4, outputBytes: VOXEL_SLOT_BYTES});
  expect(lockedEngine(choice, spec)).toBe(voxelFourViewEngine);
  expect(lockedEngine({...choice, version:"1.0.0", reason:"agent_authored_geometry",modelRuns:1},legacySpec)).toBe(voxelEngine);
  expect(lockedEngine({...choice, version:"3.0.0"},spec)).toBeUndefined();
  expect(lockedEngine({...choice, outputBytes:128},spec)).toBeUndefined();
  expect(lockedEngine({...choice, id:"pixelbolt"},spec)).toBeUndefined();
  expect(routeEngine({...spec, form:"clip"})).toBeNull();
  expect(routeEngine({...spec, voxel:undefined})).toBeNull();
  expect(routeEngine({...spec, production:undefined})).toBeNull();
  expect(routeEngine({...spec, variant:{...spec.variant, direction:"SW"}})).toBeNull();
  const draft: VoxelRecipe = {version:"voxel-recipe/1", grid:32, palette:spec.palette.colors,
    parts: [{id:"test",ops:[{op:"box",min:[5,0,5],max:[24,19,24],c:1},{op:"box",min:[12,9,25],max:[17,15,25],c:2}]}]};
  const render = () => voxelEngine.generate(draft, legacySpec, {
    workDir:"",signal: new AbortController().signal, dependencies:[],readDependency:async()=>{throw Error("unexpected");},
  });
  const image = await render();
  expect(voxelEngine.inspect(image).foreground).toBeGreaterThan(0);
  image.modelFiles![0]!.bytes[0] = 0;
  expect(() => voxelEngine.inspect(image)).toThrow();
  const second = await render();
  second.auxiliary![0]!.png[0] = 0;
  expect(() => voxelEngine.inspect(second)).toThrow();
});

test("local opt-in, explicit launch, manual submission and public gateway stay isolated", async () => {
  const previous = process.env.PIXELFORGE_VOXEL;
  const studio = makeTestStudio(), api = buildApi(studio);
  const { id } = createProject(studio.db, studio.clock, { name:"Switch test" });
  const base = "/api/v1/projects/" + id;
  const request = (s:string, payload:object, proxy=false) => api.inject({ url:s, method:"POST", payload,
    headers:{"idempotency-key":crypto.randomUUID(), ...(proxy && {"x-pixelforge-public-proxy":"1"})}});
  const caps = async (proxy:boolean) => {
    const res = await api.inject({url:base+"/generation/capabilities",headers:proxy?{"x-pixelforge-public-proxy":"1"}:{}});
    return res.json().engines.filter((item:{id:string})=>item.id==="voxel").length;
  };
  const brief = {prompt:"Small brass chest", locale:"en", voxel:{grid:32,cellPx:64}};
  const payload = {name:"Opt-in",brief,autoGenerate:true};
  const manual = {...brief, intent:{summary:"box", assets:[{key:"box",name:"Box",profile:"prop",
    description:"Small brass chest",production:"voxel-static"}]}};
  try {
    delete process.env.PIXELFORGE_VOXEL;
    const discover = "/api/v1/generation/capabilities";
    expect((await api.inject(discover)).json()).toEqual({ voxel: false });
    expect(await caps(false)).toBe(0);
    expect((await request("/api/v1/projects/launch",payload)).statusCode).toBeGreaterThanOrEqual(400);
    process.env.PIXELFORGE_VOXEL = "1";
    expect((await api.inject(discover)).json()).toEqual({ voxel: true });
    expect((await api.inject({ url: discover, headers: { "x-pixelforge-public-proxy": "1" } })).json()).toEqual({ voxel: false });
    expect(await caps(false)).toBe(3);
    expect(await caps(true)).toBe(0);
    expect((await request("/api/v1/projects/launch",payload,true)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await request(base+"/release/intake",{...brief,autoGenerate:true},true)).statusCode).toBeGreaterThanOrEqual(400);
    const create = base+"/generation/asset-plans";
    expect((await request(create,manual,true)).statusCode).toBeGreaterThanOrEqual(400);
    expect((await request(create,{...manual,budget:{maxOutputBytes:VOXEL_SLOT_BYTES-1}})).statusCode).toBeGreaterThanOrEqual(400);
    expect((await request(create,{...manual,productionMode:"image"})).statusCode).toBeGreaterThanOrEqual(400);
    const response = await request(create,manual);
    expect(response.statusCode).toBe(201);
    const {planId,plan} = response.json();
    expect(plan.slots).toHaveLength(1);
    const run = base+"/generation/asset-runs";
    const input = {planId,digest:plan.digest,slotIds:[plan.slots[0].id]};
    expect((await request(run,input,true)).statusCode).toBeGreaterThanOrEqual(400);
    delete process.env.PIXELFORGE_VOXEL;
    expect((await request(run,input)).statusCode).toBeGreaterThanOrEqual(400);
    process.env.PIXELFORGE_VOXEL = "1";
    const queued = await request(run,input);
    expect(queued.statusCode).toBe(202);
    const jobId = queued.json().jobId;
    const stop = await request(base+"/jobs/"+jobId+"/cancel",{},true);
    expect(stop.statusCode).toBeGreaterThanOrEqual(400);
    expect(studio.queue.get(jobId)!.state).toBe("queued");
    expect((await request(base+"/jobs/"+jobId+"/retry",{},true)).statusCode).toBeGreaterThanOrEqual(400);
    expect(studio.db.all("SELECT * FROM observability_events WHERE name='model.session'")).toHaveLength(0);
  } finally {
    if(previous===undefined)delete process.env.PIXELFORGE_VOXEL;
    else process.env.PIXELFORGE_VOXEL=previous;
    await api.close();studio.cleanup();
  }
});
