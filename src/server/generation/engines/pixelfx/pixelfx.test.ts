import { expect, spyOn, test } from "bun:test";
import { decode } from "fast-png";
import sharp from "sharp";
import { PlanBrief, type AssetSpec, type SlotOutput } from "@/contracts/asset-plan";
import { VfxPayload } from "@/contracts/vfx-item";
import { createProject, getRevision } from "../../../catalog/catalog";
import { buildApi } from "../../../api";
import { makeTestStudio } from "../../../testing";
import { useLegacyEngineFixtures } from "../legacy/legacy-engines.fixture";
import { createAssetPlan, readRun, requestPlanRun } from "../../planning/asset-harness";
import { pixelfxEngine } from "./pixelfx";
import { effectIssue } from "./pixelfx-raster";
import { lockedEngine, routeEngine } from "../legacy/legacy-engines.fixture";

const ice = { key: "frost", name: "Frost Nova", description: "A cyan frost nova", profile: "effect", production: "skill-effect",
  effect: { element: "ice", shape: "burst" }, color: "#56bdf2", seed: 117, size: 64 };

test("renders named PixelFX impacts as distinct animation atlases", async () => {
  const shield: AssetSpec = { key: "shield", name: "Shield block", description: "Energy shield", profile: "effect", production: "hit-effect",
    form: "clip", size: 64, palette: { policy: "guided", colors: [] }, effect: { element: "arcane", shape: "shield" },
    variant: { key: "impact", label: "Impact", effectStage: "impact", direction: "E" } };
  const explosion: AssetSpec = { ...shield, key: "explosion", name: "Explosion", size: 128, effect: { element: "fire", shape: "explosion" } };
  const signal = new AbortController().signal;
  const outputs = await Promise.all([shield, explosion].map(async spec => {
    const choice = routeEngine(spec)!;
    expect(choice).toMatchObject({ id: "pixelfx", modelRuns: 0 });
    expect(choice.version).toEndWith("+impacts.1");
    const engine = lockedEngine(choice, spec)!;
    const recipe = await engine.prepare(spec, { dataDir: "", locale: "en", signal, dependencies: [] });
    const art = await engine.generate(recipe, spec, { workDir: "", signal, dependencies: [],
      readDependency: async () => { throw new Error("Named impacts use native simulation"); } });
    expect(VfxPayload.safeParse(art.catalog?.payload).success).toBe(true);
    expect(art.preview?.playback).toBe("once");
    expect(art.preview?.frames.length).toBeGreaterThan(10);
    return art;
  }));
  expect(outputs[0]?.metadata?.sources).toMatchObject([{ recipe: "shield-block" }]);
  expect(outputs[1]?.metadata?.sources).toMatchObject([{ recipe: "small-explosion" }]);
  expect(routeEngine({ ...shield, variant: { ...shield.variant, direction: "N" } })).toBeNull();
});

test("PixelFX stages publish alpha, timing and approved assembly lineage, then retry only a changed failed stage", async () => {
  const previousModel = process.env.OPENAI_MODEL;
  const previousEndpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-pixelfx";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const restoreEngines = useLegacyEngineFixtures();
  try {
    const project = createProject(studio.db, studio.clock, { name: "VFX acceptance" });
    const brief = PlanBrief.parse({ prompt: "PixelFX effects", locale: "en", budget: { maxModelRuns: 0 } });
    const assets = [ice,
      { ...ice, key: "fire", name: "Flame Pillar", production: "skill-effect", effect: { element: "fire", shape: "pillar" }, color: "#f78027" },
      { ...ice, key: "weather", name: "Snow", production: "weather-effect", effect: { element: "ice", shape: "snow" } },
      { ...ice, key: "wisps", name: "Arcane Wisps", production: "particle-effect", effect: { element: "arcane", shape: "wisps" } },
      { ...ice, key: "hit", name: "East hit spark", production: "hit-effect", effect: { element: "fire", shape: "sparks" }, directions: ["E"] },
    ];
    // Each request ships one skill timeline and independent effects within the default output budget.
    const first = await createAssetPlan(studio, project.id, brief, { summary: "PixelFX", assets: [assets[0], ...assets.slice(2)] });
    const active = first.plan.slots.filter(slot => slot.requirement !== "excluded");
    expect(active.map(slot => slot.engine?.id)).toEqual(Array(8).fill("pixelfx"));
    expect(first.plan.slots.find(slot => slot.id === "frost:sustain")).toMatchObject({ requirement: "excluded", engine: null });
    const queued = (plan: typeof first, slotIds: string[], key: string) =>
      requestPlanRun(studio, project.id, { planId: plan.planId, digest: plan.plan.digest, slotIds, modelRuns: 0 }, key).job;
    const original = queued(first, ["frost:sequence", "weather:sustain", "wisps:sustain", "hit:impact"], "pixel-fx-original");
    await studio.runner().runOnce();
    const run = readRun(studio, project.id, original.id);
    expect(run.job).toMatchObject({ state: "succeeded", result: { modelRuns: 0 } });
    const outputs = new Map(run.slots.map(slot => [slot.id, slot.artifact!]));
    const dataFor = async (item: SlotOutput) => JSON.parse(new TextDecoder().decode(await studio.blobs.read(item.metadataSha256!)));
    const sequence = outputs.get("frost:sequence")!;
    const data = await dataFor(sequence);
    expect(sequence.preview?.playback).toBe("once");
    for (const [key, loop] of [["frost:sequence", 1], ["weather:sustain", 0]] as const) {
      const artifact = outputs.get(key)!;
      const download = await api.inject(`/api/v1/projects/${project.id}/media/${artifact.fileId}/download?format=gif`);
      expect(download.statusCode).toBe(200);
      expect(download.headers["content-type"]).toBe("image/gif");
      const gif = await sharp(download.rawPayload, { animated: true }).metadata();
      expect(gif).toMatchObject({ width: 64, pageHeight: 64, pages: artifact.preview?.frames.length, loop, hasAlpha: true });
      const requestedMs = artifact.preview!.frames.reduce((sum, frame) => sum + frame.durationMs!, 0);
      expect(gif.delay?.reduce((sum, delay) => sum + delay, 0)).toBe(Math.round(requestedMs / 10) * 10);
    }
    const phases = ["charge", "release", "impact", "dissipate"];
    expect(data.stages.map((row: { stage: string }) => row.stage)).toEqual(phases);
    expect(data.events.map((row: { name: string }) => row.name)).toEqual(phases);
    expect(data.stages.map((row: { sourceRevisionId: string }) => row.sourceRevisionId)).toEqual(phases.map(phase => outputs.get(`frost:${phase}`)!.revisionId));
    const catalog = `/api/v1/assets/search?projectId=${project.id}&motion=animated`;
    expect((await api.inject(catalog)).json().total).toBe(8);
    const grouped = (await api.inject(catalog + "&groupSkills=1&limit=1&page=4")).json();
    expect(grouped).toMatchObject({ total: 4, page: 4 });
    expect(grouped.assets).toHaveLength(1);
    expect(grouped.assets[0]).toMatchObject({ coverAnimationFileId: expect.any(String), coverFrame: { rect: [0, 0, 64, 64] } });
    expect((await api.inject("/api/v1/projects")).json().projects).toContainEqual(expect.objectContaining({
      id: project.id, assetCount: grouped.total,
    }));
    expect((await api.inject(`/api/v1/projects/${project.id}/generation/workspace-summary`)).json())
      .toMatchObject({ libraryAssetCount: grouped.total });
    const stageQuery = outputs.get("frost:release")!.assetId;
    expect((await api.inject(catalog + "&groupSkills=1&q=" + stageQuery)).json()).toMatchObject({
      total: 1, assets: [{ id: sequence.assetId, name: "Frost Nova" }],
    });
    const inspectSequence = (asset: SlotOutput) => api.inject(`/api/v1/projects/${project.id}/assets/${asset.assetId}`);
    expect((await inspectSequence(sequence)).json().effectSequences[sequence.revisionId]).toEqual({
      name: "Frost Nova", stages: phases.map(stage => {
        const output = outputs.get(`frost:${stage}`)!;
        return { stage, assetId: output.assetId, revisionId: output.revisionId, frameCount: output.preview!.frames.length };
      }),
    });
    expect(VfxPayload.safeParse(getRevision(studio.db, project.id, sequence.revisionId).payload).success).toBe(true);
    const atlas = decode(await studio.blobs.read(sequence.sha256));
    expect([atlas.width, atlas.height, atlas.channels]).toEqual([sequence.width, sequence.height, 4]);
    for (const id of ["weather:sustain", "wisps:sustain"]) {
      const sidecar = await dataFor(outputs.get(id)!);
      expect(sidecar).toMatchObject({ playback: "loop", alpha: "partial", sources: [{ loopClosure: true }] });
    }
    expect(await dataFor(outputs.get("hit:impact")!)).toMatchObject({ playback: "once", direction: "E", events: [{ name: "impact", atMs: 0 }] });

    const changed = await createAssetPlan(studio, project.id, { ...brief, previousPlanId: first.planId }, {
      summary: "Recolor the hit", assets: [{ ...ice, variants: [{ key: "impact", label: "Impact", effectStage: "impact", color: "#ff74b9" }] }, ...assets.slice(2)],
    });
    expect(changed.changes?.affected).toEqual(["frost:impact", "frost:sequence"]);
    const repair = queued(changed, ["frost:sequence"], "pixel-fx-repair");
    const generate = pixelfxEngine.generate;
    let firstImpact = true;
    const invoked: string[] = [];
    const stub = spyOn(pixelfxEngine, "generate").mockImplementation((recipe, spec, context) => {
      const stage = spec.variant.effectStage!;
      invoked.push(stage);
      if (stage === "impact" && firstImpact) {
        firstImpact = false;
        throw effectIssue("acceptance_forced_impact_failure");
      }
      return generate(recipe, spec, context);
    });
    try {
      await studio.runner().runOnce();
      expect(readRun(studio, project.id, repair.id).job.state).toBe("failed");
      studio.queue.retry(project.id, repair.id);
      await studio.runner().runOnce();
    } finally {
      stub.mockRestore();
    }
    const revised = readRun(studio, project.id, repair.id);
    expect(revised.job.state).toBe("succeeded");
    expect(invoked).toEqual(["impact", "impact", "sequence"]);
    const repaired = new Map(revised.slots.map(slot => [slot.id, slot.artifact!]));
    expect(repaired.get("frost:impact")?.sha256).not.toBe(outputs.get("frost:impact")?.sha256);
    const repairedData = await dataFor(repaired.get("frost:sequence")!);
    expect(repairedData.events).toEqual(data.events);
    expect(repairedData.stages[2].sourceRevisionId).toBe(repaired.get("frost:impact")?.revisionId);
    const repairedSequence = repaired.get("frost:sequence")!;
    expect((await api.inject(catalog + "&groupSkills=1&q=Frost")).json()).toMatchObject({
      total: 1, assets: [{ id: repairedSequence.assetId, revisionId: repairedSequence.revisionId }],
    });
    expect((await inspectSequence(repairedSequence)).json().effectSequences[repairedSequence.revisionId].stages[2].revisionId)
      .toBe(repaired.get("frost:impact")!.revisionId);
    for (const phase of ["charge", "release", "dissipate"]) expect(repaired.get(`frost:${phase}`)).toEqual(outputs.get(`frost:${phase}`));

    // Edit the assembled effect itself, keeping its source revisions immutable.
    const endpoint="/api/v1/projects/"+project.id+"/assets/"+repairedSequence.assetId;
    const source={sourceRevisionId:repairedSequence.revisionId,sha256:repairedSequence.sha256,frame:0};
    const projectRead=(id:string,hash:string,index:number)=>api.inject(endpoint+"/pixel-project?"+
      new URLSearchParams({sourceRevisionId:id,sha256:hash,frame:String(index)}));
    const initial=(await projectRead(source.sourceRevisionId,source.sha256,0)).json();
    const track=initial.effect;
    expect(track.frames.length).toBe(repairedSequence.preview!.frames.length);
    const decoded=decode(await studio.blobs.read(source.sha256));
    const cells=repairedSequence.preview!.frames.map(({rect:[x,y,w,h]})=>{
      const cell=Buffer.alloc(w*h*4);
      for(let j=0;j<h;j++)cell.set(decoded.data.subarray(((y+j)*decoded.width+x)*4,((y+j)*decoded.width+x+w)*4),j*w*4);
      return cell.toString("base64");
    });
    const durations=repairedSequence.preview!.frames.map(f=>f.durationMs!);
    durations[0]!+=17;
    const overlay=Buffer.alloc(64*64*4);
    overlay.set([255,255,255,255]);
    const blank=Buffer.alloc(overlay.length).toString("base64");
    const drawing={w:64,h:64,v:1,layer:1,frame:0,fps:10,durations,effect:track,
      layers:[{name:"Original",visible:true,opacity:100,cells},
        {name:"Accent",visible:true,opacity:100,cells:cells.map((_,j)=>j===0?overlay.toString("base64"):blank)}]};
    const submit=(action:string,document:unknown,expectedVersion=0)=>api.inject({method:"POST",url:endpoint+"/"+action,
      payload:{...source,document:JSON.stringify(document),expectedVersion}});
    const broken=structuredClone(drawing);
    broken.effect.frames[0].events=["  "];
    expect((await submit("pixel-project",broken)).statusCode).toBe(422);
    const badOrder=structuredClone(drawing);
    badOrder.effect.frames[0].stage="impact";
    expect((await submit("pixel-candidates",badOrder)).statusCode).toBe(422);
    const saved=await submit("pixel-project",drawing);
    expect(saved.statusCode).toBe(200);
    const submitted=await submit("pixel-candidates",drawing,1);
    expect(submitted.statusCode).toBe(201);
    const candidate=getRevision(studio.db,project.id,submitted.json().id);
    const effect=VfxPayload.parse(candidate.payload);
    expect(effect.loop).toBe(false);
    expect(effect.frames.map(f=>f.frameId)).toEqual(repairedData.preview.frames.map((f:{name:string})=>f.name));
    expect(effect.frames.map(f=>f.durationMs)).toEqual(durations);
    expect(effect.stages).toEqual(repairedData.stages.map((s:{durationMs:number},j:number)=>
      ({...s,durationMs:s.durationMs+(j===0?17:0)})));
    expect(effect.events).toEqual(repairedData.events.map((e:{atMs:number},j:number)=>({...e,atMs:e.atMs+(j?17:0)})));
    const sidecar=candidate.files.find(f=>f.fileKey==="metadata")!;
    const meta=(await api.inject("/api/v1/projects/"+project.id+"/media/"+sidecar.id)).json();
    expect(meta.events).toEqual(effect.events);
    expect(meta.stages).toEqual(effect.stages);
    expect(meta.preview.playback).toBe("once");
    const approved=await api.inject({method:"POST",url:endpoint+"/reviews",payload:{revisionId:candidate.id,
      decision:"approve",expectedActiveRevisionId:source.sourceRevisionId,reason:null}});
    expect(approved.statusCode).toBe(200);
    const inspect=(await api.inject(endpoint)).json();
    expect(inspect.effectSequences[candidate.id].stages.map((s:{stage:string})=>s.stage)).toEqual(phases);
    const raster=candidate.files.find(f=>f.fileKey==="prop")!;
    expect([...decode(await studio.blobs.read(raster.sha256)).data.slice(0,4)]).toEqual([255,255,255,255]);
    const reopened=(await projectRead(candidate.id,raster.sha256,cells.length-1)).json();
    expect(JSON.parse(reopened.document)).toEqual(drawing);
    expect(reopened.effect).toEqual(track);

    // An inserted hold belongs to its stage and never duplicates its trigger.
    const extended=structuredClone(drawing);
    extended.effect.frames.splice(1,0,{id:"pf-"+crypto.randomUUID(),stage:"charge",events:[]});
    extended.durations.splice(1,0,90);
    for(const layer of extended.layers)layer.cells.splice(1,0,layer.cells[0]!);
    const next=await api.inject({method:"POST",url:endpoint+"/pixel-candidates",payload:{
      sourceRevisionId:candidate.id,sha256:raster.sha256,frame:0,expectedVersion:reopened.version,document:JSON.stringify(extended)}});
    expect(next.statusCode).toBe(201);
    const extendedEffect=VfxPayload.parse(getRevision(studio.db,project.id,next.json().id).payload);
    expect(extendedEffect.stages![0]!.frameCount).toBe(effect.stages![0]!.frameCount+1);
    expect(extendedEffect.stages![1]!.firstFrame).toBe(effect.stages![1]!.firstFrame+1);
    expect(extendedEffect.events).toEqual(effect.events!.map((e,j)=>({...e,atMs:e.atMs+(j?90:0)})));
    expect((await inspectSequence(repairedSequence)).json().asset.approvedRevisionId).toBe(candidate.id);

    // Rebuild the timeline with a new, named phase, reordered original frames and custom triggers.
    const custom=structuredClone(drawing);
    const stageId="stage-"+crypto.randomUUID();
    const order=[2,0,1,3];
    custom.effect.labels={[stageId]:"余焰",charge:"再蓄力"};
    custom.effect.frames=order.map((i,j)=>({...drawing.effect.frames[i],stage:j<2?stageId:"charge",
      events:j===1?["爆发 火花"]:j===3?["hit"]:[]}));
    custom.durations=[75,155,300,110];
    for(const layer of custom.layers)layer.cells=order.map(i=>layer.cells[i]!);
    const makeCustom=(doc:unknown)=>api.inject({method:"POST",url:endpoint+"/pixel-candidates",payload:{
      sourceRevisionId:candidate.id,sha256:raster.sha256,frame:0,expectedVersion:next.json().version,document:JSON.stringify(doc)}});
    const forged=structuredClone(custom);
    forged.effect.frames[0].sourceRevisionId=source.sourceRevisionId;
    expect((await makeCustom(forged)).statusCode).toBe(422);
    const named=await makeCustom(custom);
    expect(named.statusCode).toBe(201);
    const customRevision=getRevision(studio.db,project.id,named.json().id);
    const namedMeta=(await api.inject("/api/v1/projects/"+project.id+"/media/"+customRevision.files.find(f=>f.fileKey==="metadata")!.id)).json();
    expect(namedMeta.preview.stages).toEqual([
      {stage:stageId,label:"余焰",firstFrame:0,frameCount:2,durationMs:230},
      {stage:"charge",label:"再蓄力",firstFrame:2,frameCount:2,durationMs:410}]);
    expect(namedMeta.events).toEqual([{name:"爆发 火花",frameId:track.frames[0].id,atMs:75},
      {name:"hit",frameId:track.frames[3].id,atMs:530}]);
    expect(namedMeta.preview.frames[1].events).toEqual(["爆发 火花"]);
    expect((await api.inject({method:"POST",url:endpoint+"/reviews",payload:{revisionId:customRevision.id,
      decision:"approve",expectedActiveRevisionId:candidate.id,reason:null}})).statusCode).toBe(200);
    const visible=(await inspectSequence(repairedSequence)).json().effectSequences[customRevision.id];
    expect(visible.stages.map((s:{label:string})=>s.label)).toEqual(["余焰","再蓄力"]);
    const customHash=customRevision.files.find(f=>f.fileKey==="prop")!.sha256;
    const restored=(await projectRead(customRevision.id,customHash,2)).json();
    expect(restored.effect).toEqual(custom.effect);
    expect(JSON.parse(restored.document)).toEqual(custom);
    expect((await api.inject({method:"POST",url:endpoint+"/pixel-project",payload:{
      sourceRevisionId:customRevision.id,sha256:customHash,frame:2,expectedVersion:restored.version,
      document:restored.document}})).statusCode).toBe(200);

    const fire = await createAssetPlan(studio, project.id, brief, { summary: "Fire", assets: [assets[1]] });
    const fireJob = queued(fire, ["fire:sequence"], "pixel-fx-fire");
    await studio.runner().runOnce();
    expect(readRun(studio, project.id, fireJob.id).job.state).toBe("succeeded");
  } finally {
    await api.close();
    restoreEngines();
    if (previousModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previousModel;
    if (previousEndpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousEndpoint;
    studio.cleanup();
  }
});
