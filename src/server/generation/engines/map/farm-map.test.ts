import { expect, test } from "bun:test";
import { decode } from "fast-png";
import { PlanBrief } from "@/contracts/asset-plan";
import { solveFarm } from "@/domain/production/farm-solver";
import { TilemapPayload } from "@/contracts/world";
import { createProject, getRevision } from "../../../catalog/catalog";
import { makeTestStudio } from "../../../testing";
import { useLegacyEngineFixtures } from "../legacy/legacy-engines.fixture";
import { createAssetPlan, readRun, requestPlanRun } from "../../planning/asset-harness";
import { inspectRun } from "../../execution/run-quality";

test("publishes a real farm map and repairs a bounded shoreline while retaining all component revisions", async () => {
  const model = process.env.OPENAI_MODEL, endpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-farm";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  const studio = makeTestStudio();
  const restoreEngines = useLegacyEngineFixtures();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Farm map" });
    const brief = PlanBrief.parse({ prompt: "Farm map with a reachable cottage and east shore", locale: "en" });
    const asset = { key: "farm", name: "Farm", profile: "map", production: "farm-map", description: "Cottage by a river", seed: 71 };
    const create = (overrides: object = {}, previousPlanId?: string) =>
      createAssetPlan(studio, project.id, { ...brief, previousPlanId }, { summary: "Farm", assets: [{ ...asset, ...overrides }] });
    const first = await create();
    const roundTrip = await createAssetPlan(studio, project.id, brief, JSON.parse(JSON.stringify(first.plan.intent)));
    expect(roundTrip.plan.slots.map(slot => slot.digest)).toEqual(first.plan.slots.map(slot => slot.digest));
    const unlinked = { ...first.plan.intent, assets: first.plan.intent.assets.map(item => ({ ...item, dependsOn: [] })) };
    const resolved = await createAssetPlan(studio, project.id, brief, unlinked);
    expect(resolved.plan.slots.map(slot => slot.digest)).toEqual(first.plan.slots.map(slot => slot.digest));
    const seasonal = await createAssetPlan(studio, project.id, brief, { ...unlinked, assets: unlinked.assets.map(item => item.production === "map-tree"
      ? { ...item, variants: ["spring", "summer", "autumn", "winter"].map(season => ({ key: season, label: season, season })) } : item) });
    expect(seasonal.plan.slots.at(-1)?.dependencies).toContain("farm-map-tree:summer");
    expect(seasonal.plan.slots.at(-1)?.dependencies).toHaveLength(3);
    expect(first.plan.slots.map(slot => slot.engine?.id)).toEqual(["pixelbolt", "ppae", "ppae", "wfc"]);
    const runner = studio.runner();
    async function execute(plan: typeof first, key: string) {
      const { job } = requestPlanRun(studio, project.id,
        { planId: plan.planId, digest: plan.plan.digest, slotIds: ["farm:default"], modelRuns: 0 }, key);
      await runner.runOnce();
      return readRun(studio, project.id, job.id);
    }
    const firstRun = await execute(first, "farm-first");
    expect(firstRun.slots.map(slot => slot.error)).toEqual([null, null, null, null]);
    expect(firstRun.job.state).toBe("succeeded");
    expect((await inspectRun(studio, project.id, firstRun.job.id)).findings).toEqual([]);
    const exported = firstRun.slots.at(-1)!.artifact!;
    async function read(file: typeof exported) {
      return JSON.parse(new TextDecoder().decode(await studio.blobs.read(file.metadataSha256!)));
    }
    const map = await read(exported);
    expect(solveFarm(map.layout, map.seed, [5, 4], 2).masks).toEqual(map.masks);
    expect(exported.auxiliary?.map(file => file.key)).toEqual(["atlas", "layers"]);
    expect(map.tilemap.generatedLayers.image.rect).toEqual([0, 0, 224, 192]);
    expect(map.navigation[0]).toEqual(map.entrance);
    expect(map.navigation.at(-1)).toEqual(map.goal);
    const cells = new Set(map.collision.map((cell: number[]) => cell.join(",")));
    expect(map.navigation.every((cell: number[]) => !cells.has(cell.join(",")))).toBe(true);
    expect(map.road.length).toBeGreaterThan(2);
    expect(map.trees.length).toBeGreaterThan(2);
    expect(map.masks.some((mask: number) => mask !== 0 && mask !== 15)).toBe(true);
    expect(TilemapPayload.safeParse(getRevision(studio.db, project.id, exported.revisionId).payload).success).toBe(true);
    const png = decode(await studio.blobs.read(exported.sha256));
    const layers = decode(await studio.blobs.read(exported.auxiliary!.find(file => file.key === "layers")!.sha256));
    expect([png.width, png.height, layers.width, layers.height]).toEqual([224, 192, 896, 192]);
    for (let y = 0; y < png.height; y++) {
      expect(layers.data.slice(y * layers.width * 4, (y * layers.width + png.width) * 4))
        .toEqual(png.data.slice(y * png.width * 4, (y + 1) * png.width * 4));
    }
    const repeated = await execute(first, "farm-repeated");
    expect(repeated.slots.map(slot => slot.artifact)).toEqual(firstRun.slots.map(slot => slot.artifact));
    const shifted = await execute(await create({ seed: 72 }), "farm-shifted");
    expect(shifted.job.state).toBe("succeeded");
    expect((await read(shifted.slots.at(-1)!.artifact!)).masks).not.toEqual(map.masks);
    const blocked = await execute(await create({ layout: { blocked: [map.entrance] } }, first.planId), "farm-blocked");
    expect(blocked.job.state).toBe("failed");
    expect(blocked.slots.at(-1)?.error).toMatchObject({ details: { reason: "cottage_entrance_unreachable" } });
    const contradictory = await execute(await create({ layout: { pins: [
      { cell: [13, 5], terrain: "land" }, { cell: [13, 5], terrain: "water" },
    ] } }, first.planId), "farm-contradictory");
    expect(contradictory.job.state).toBe("failed");
    expect(contradictory.slots.at(-1)?.error).toMatchObject({ details: { reason: "terrain_constraints_conflict" } });
    const x = 11;
    const y = Array.from({ length: 8 }, (_, i) => i + 2).find(row => map.masks[x + row * 14] !== 15)!;
    expect(y).toBeDefined();
    const repair = [10, y - 1, 4, 3];
    const repairedPlan = await create({ layout: { repair, pins: [{ cell: [x, y], terrain: "water" }] } }, first.planId);
    const repaired = await execute(repairedPlan, "farm-repaired");
    expect(repaired.slots.at(-1)?.error).toBeNull();
    expect(repaired.job.state).toBe("succeeded");
    const local = await read(repaired.slots.at(-1)!.artifact!);
    expect(local.previousMapRevisionId).toBe(exported.revisionId);
    expect(local.rebuiltCells).toBe(12);
    expect(local.road).toEqual(map.road);
    expect(local.sourceAssets).toEqual(map.sourceAssets);
    expect(local.masks[x + y * 14]).toBe(15);
    expect(local.masks.every((mask: number, i: number) => {
      const inside = i % 14 >= 10 && Math.abs(Math.floor(i / 14) - y) <= 1;
      return inside || mask === map.masks[i];
    })).toBe(true);
  } finally {
    restoreEngines();
    if (model === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = model;
    if (endpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = endpoint;
    studio.cleanup();
  }
});

import {terrain,rotate,createTerrain} from "./terrain";
import {fixture} from "../derived-fixture";
test("seeded terrain preserves every shared edge, corner mask and project input",async()=>{
 const s=makeTestStudio();
 try{
  const project=createProject(s.db,s.clock,{name:"Fields"}).id;
  const map=await Bun.file("demos/yimu-xiantian/assets/map.png").bytes();
  const id=fixture(s,project,await s.blobs.putBytes(map),640,368);
  const corners=[[0,1,2],[1,2,0],[0,2,1]];
  const settings={size:16,seed:87,rotation:0,roughness:.21,textures:[{x:368,y:218},{x:309,y:149},{x:172,y:215}].map(t=>({...t,id})),corners};
  expect(rotate(rotate(rotate(rotate(corners))))).toEqual(corners);
  const run=(rotation:number,seed=87)=>terrain({...settings,rotation,seed},[map,map,map]);
  const g=await run(0);
  expect(g.metadata.masks[0]).toEqual([1,10,4]);
  expect((await run(0)).png).toEqual(g.png);
  expect((await run(0,88)).png).not.toEqual(g.png);
  for(let i=0;i<4;i++){
    const {data}=decode((await run(i)).png);
    const pixel=(x:number,y:number)=>data.slice((y*32+x)*4,(y*32+x+1)*4);
    for(let n=0;n<32;n++){
      expect(pixel(n,15)).toEqual(pixel(n,16));
      expect(pixel(15,n)).toEqual(pixel(16,n));
    }
  }
  const rev=await createTerrain(s,project,settings);
  expect(rev.status).toBe("candidate");
  expect(s.db.get("SELECT 1 FROM revision_edges WHERE from_revision_id=:rev AND to_revision_id=:id",{rev:rev.id,id})).toBeTruthy();
 }finally{s.cleanup()}
});
