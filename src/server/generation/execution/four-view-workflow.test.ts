import { expect, spyOn, test } from "bun:test";
import { PlanBrief } from "@/contracts/asset-plan";
import { readZip } from "@/lib/zip";
import { buildApi } from "@/server/api";
import { createProject, getRevision } from "@/server/catalog/catalog";
import { executionById } from "@/server/runtime-settings";
import { makeTestStudio } from "@/server/testing";
import { createAssetPlan, lookupAssetPlan, readRun, requestPlanRun } from "../planning/asset-harness";
import { slotCacheKey } from "../production-cache";
import { drawSections } from "../engines/voxel/sections";
import * as shared from "../engines/voxel/section-agent";

test("the 2D pixel engine creates a section voxel revision with scoped downloads", async () => {
  const planner = spyOn(shared,"designSections").mockImplementation(async spec=>
    (await drawSections({height:20,code:"def section(z):\n    oval(6,6,20,20,z%2)"},32,spec.palette.colors)).recipe);
  const prior = process.env.PIXELFORGE_VOXEL;
  const studio = makeTestStudio(), api = buildApi(studio);
  try {
    process.env.PIXELFORGE_VOXEL = "1";
    const project = createProject(studio.db, studio.clock, {name:"Four-view test"}).id;
    const {plan,planId} = await createAssetPlan(studio, project,
      PlanBrief.parse({prompt:"A wooden crate",locale:"en",voxel:{grid:32,cellPx:64}}),
      {summary:"Crate",assets:[{key:"crate",name:"Crate",profile:"prop",production:"voxel-static",description:"Wooden crate"}]});
    const slot = plan.slots[0]!;
    expect(slot.engine?.version).toBe("3.0.0");
    const executionId = lookupAssetPlan(studio.db,project,planId).executionId!;
    expect(executionById(studio,executionId).image).toBeUndefined();
    const request = {planId,digest:plan.digest,slotIds:[slot.id]};
    expect(() => requestPlanRun(studio,project,{...request,modelRuns:0},"insufficient-budget")).toThrow();
    expect(planner).not.toHaveBeenCalled();
    const job = requestPlanRun(studio,project,request,"section-job").job.id;
    expect(await studio.runner().runOnce()).toBe(true);
    const result = readRun(studio,project,job);
    expect(result.job.error).toBeNull();
    expect(studio.queue.parts(job)[0]!.submit_count).toBe(1);
    expect(planner).toHaveBeenCalledTimes(1);
    const output = result.slots[0]!.artifact!;
    const revision = getRevision(studio.db,project,output.revisionId);
    expect(revision.status).toBe("approved");
    expect(revision.files).toHaveLength(6);
    expect(revision.technicalReport).toMatchObject({engineVersion:"3.0.0",recipe:{parts:[],slices:expect.any(String)}});
    const glb = output.modelFiles!.find(file => file.format === "glb")!;
    const url = `/api/v1/projects/${project}/media/${glb.fileId}/download?format=voxel-zip`;
    const response = await api.inject({url});
    expect(response.statusCode).toBe(200);
    const archive = readZip(response.rawPayload, {maxEntries:8,maxEntryBytes:3*1024*1024,maxTotalBytes:4*1024*1024});
    const strip=Buffer.from(archive.read("slices.png"));
    expect([strip.readUInt32BE(16),strip.readUInt32BE(20)]).toEqual([32,640]);
    expect(JSON.parse(Buffer.from(archive.read("manifest.json")).toString()).engine).toBe("voxel@3.0.0");
    expect((await api.inject({url,headers:{"x-pixelforge-public-proxy":"1"}})).statusCode).toBeGreaterThanOrEqual(400);
    const other = createProject(studio.db,studio.clock,{name:"Other"}).id;
    expect((await api.inject({url:url.replace(project,other)})).statusCode).toBeGreaterThanOrEqual(400);
    const runConfig = {planner:{id:"fixture",fingerprint:"a".repeat(64)},locale:"en" as const};
    expect(slotCacheKey(slot,{...runConfig,executionId:"a".repeat(64)})).not.toBe(slotCacheKey(slot,{...runConfig,executionId:"b".repeat(64)}));
    const character = await createAssetPlan(studio, project,
      PlanBrief.parse({prompt:"A static voxel knight",locale:"en",voxel:{grid:32,cellPx:64}}),
      {summary:"Knight",assets:[{key:"knight",name:"Knight",profile:"character",production:"voxel-static",description:"Static knight"}]});
    const charSlot = character.plan.slots[0]!;
    expect(charSlot).toMatchObject({spec:{profile:"character",form:"still"},engine:{version:"3.0.0"}});
    const charJob = requestPlanRun(studio,project,{planId:character.planId,digest:character.plan.digest,slotIds:[charSlot.id]},"character-voxel-job").job.id;
    expect(await studio.runner().runOnce()).toBe(true);
    const charResult = readRun(studio,project,charJob);
    expect(charResult.job.error).toBeNull();
    expect(getRevision(studio.db,project,charResult.slots[0]!.artifact!.revisionId).files).toHaveLength(6);
    expect(planner).toHaveBeenCalledTimes(2);
  } finally {
    if (prior === undefined) delete process.env.PIXELFORGE_VOXEL; else process.env.PIXELFORGE_VOXEL = prior;
    planner.mockRestore(); await api.close(); studio.cleanup();
  }
}, 30000);
