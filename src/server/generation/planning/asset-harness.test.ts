import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { ObservationPage } from "@/contracts/observability";
import { ArtRecipe } from "@/contracts/pixelbolt-recipe";
import { readPngInfo } from "@/lib/media/png";
import { buildApi } from "../../api";
import { createProject, listAssets } from "../../catalog/catalog";
import { makeTestStudio } from "../../testing";

test("runs a confirmed selection with isolated inputs, recovery, budget and traceable downloads", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const initialModel = process.env.OPENAI_MODEL;
  const initialEndpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-fixture";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  try {
    const project = createProject(studio.db, studio.clock, { name: "QA fixtures" });
    const other = createProject(studio.db, studio.clock, { name: "Separate project" });
    const base = `/api/v1/projects/${project.id}`;
    const foreign = `/api/v1/projects/${other.id}`;
    const route = `${base}/generation`;
    const intent = {
      summary: "Bottles and cat", assets: [
        { key: "bottle", name: "Bottle", profile: "prop", description: "A potion bottle", variants: [
          { key: "gold", label: "Gold" }, { key: "blue", label: "Blue" },
        ] },
        { key: "cat", name: "Cat", profile: "character", production: "spritekiln", description: "A small cat", directions: ["N"], actions: ["idle"] },
      ],
    };
    const prompt = "Gold and blue bottles and a small cat.\n" + "Use a shared style and transparent sprites.\n".repeat(220) + "Keep the cat north-facing.";
    const brief = { prompt, locale: "en", intent };
    const create = (payload: Record<string, unknown>) => app.inject({ method: "POST", url: `${route}/asset-plans`, payload });
    expect((await create({ ...brief, tool: "shell", projectPath: "../private" })).statusCode).toBe(422);
    expect((await create({ ...brief, prompt: " \n " })).statusCode).toBe(422);
    const planned = await create(brief);
    expect(planned.statusCode).toBe(201);
    const { planId, plan, traceId } = planned.json();
    expect(traceId).toMatch(/^[a-f0-9]{32}$/);
    expect(planned.headers["x-pixelforge-trace-id"]).toBe(traceId);
    const requestId = planned.headers["x-pixelforge-request-id"];
    expect((await app.inject(`${route}/workspace`)).json()).toMatchObject({
      project: { id: project.id }, plan: { planId, prompt: brief.prompt }, runs: [],
    });
    expect((await app.inject(`${foreign}/generation/workspace`)).json()).toMatchObject({ plan: null, runs: [] });
    expect((await create({ ...brief, previousPlanId: "apn_missing" })).statusCode).toBe(404);
    expect((await app.inject(`${foreign}/generation/asset-plans/${planId}`)).statusCode).toBe(404);
    const submit = (key: string, slotIds: string[], modelRuns = 4, prefix = base, digest = plan.digest) => app.inject({
      method: "POST", url: `${prefix}/generation/asset-runs`, headers: { "idempotency-key": key },
      payload: { planId, digest, slotIds, modelRuns },
    });
    const selection = ["bottle:gold", "bottle:blue"];
    expect((await submit("foreign", selection, 4, foreign)).statusCode).toBe(404);
    expect((await submit("changed", selection, 4, base, "0".repeat(64))).json().code).toBe("revision_conflict");
    expect((await submit("under-budget", selection, 0)).json().code).toBe("budget_exceeded");
    expect((await submit("missing", ["cat:n-idle"])).json()).toMatchObject({
      code: "capability_missing", details: { slotId: "cat:n-idle", reasons: ["capability_unavailable"] },
    });

    const submitted = await submit("run", selection);
    expect(submitted.statusCode).toBe(202);
    const { jobId, statusUrl } = submitted.json();
    expect(submitted.headers["x-pixelforge-trace-id"]).toBe(traceId);
    expect(submitted.headers["x-pixelforge-request-id"]).not.toBe(requestId);
    expect((await submit("run", selection)).json()).toMatchObject({ jobId, created: false });
    expect((await app.inject(`${foreign}/generation/asset-runs/${jobId}`)).statusCode).toBe(404);
    const gold = ArtRecipe.parse({ type: "art/1", ops: [
      { op: "rect", x: 13, y: 5, w: 6, h: 7, color: "#d5a84d" },
      { op: "ellipse", x: 7, y: 10, w: 18, h: 16, color: "#87551e" },
      { op: "ellipse", x: 10, y: 12, w: 12, h: 10, color: "#d5a84d" },
    ] });
    const blue = ArtRecipe.parse({ ...gold, ops: gold.ops.map((shape, index) =>
      ({ ...shape, color: index === 1 ? "#16518a" : "#73d5ff" })) });
    const initial = studio.queue.claim("interrupted")!.attempt;
    studio.queue.ensureParts(initial, selection.map(partKey => ({ partKey })));
    studio.queue.updatePart(initial, selection[0]!, { remote_state: "completed", processed_json: JSON.stringify({ recipe: { drawing: gold, draftsReviewed: 1 } }) }, { countSubmission: true });
    studio.queue.updatePart(initial, selection[1]!, { remote_state: "sending" }, { countSubmission: true });
    studio.clock.advance(31_000);
    expect(await studio.runner().runOnce()).toBe(true);
    const paused = (await app.inject(statusUrl)).json();
    expect(paused.job).toMatchObject({ state: "needs_attention", attemptCount: 2, actions: { retryMayCharge: true } });
    expect(paused.events[0].kind).toBe("plan.confirmed");
    expect(paused.events.slice(1).map((event: { kind: string }) => event.kind).sort())
      .toEqual(["slot.needs_attention", "slot.published"]);
    const published = paused.slots[0].artifact;
    expect(published).toBeTruthy();
    expect(paused.slots[1].artifact).toBeNull();

    const retry = (acknowledgePossibleCharge: boolean) => app.inject({
      method: "POST", url: `${base}/jobs/${jobId}/retry`, payload: { acknowledgePossibleCharge },
    });
    expect((await retry(false)).json().code).toBe("submission_uncertain");
    expect((await retry(true)).statusCode).toBe(200);
    const restarted = studio.queue.claim("recipe-saved")!.attempt;
    studio.queue.updatePart(restarted, selection[1]!, { remote_state: "completed", processed_json: JSON.stringify({ recipe: { drawing: blue, draftsReviewed: 1 } }) }, { countSubmission: true });
    studio.clock.advance(31_000);
    expect(await studio.runner().runOnce()).toBe(true);
    const complete = (await app.inject(statusUrl)).json();
    expect(complete.job).toMatchObject({ state: "succeeded", attemptCount: 4 });
    expect(complete.slots[0].artifact).toEqual(published);
    const after = paused.events.at(-1).seq;
    expect((await app.inject(`${statusUrl}?after=${after}`)).json().events.map((event: { kind: string }) => event.kind))
      .toEqual(["slot.published", "run.completed"]);
    expect(listAssets(studio.db, project.id)).toHaveLength(2);
    expect((await app.inject(`${route}/workspace`)).json().runs).toMatchObject([{ id: jobId, planId, state: "succeeded", statusUrl }]);
    const summaries = (await app.inject("/api/v1/projects")).json().projects;
    expect(summaries[0]).toMatchObject({ id: project.id, assetCount: 2 });
    expect(complete.slots.map((slot: { artifact: { fileId: string } }) => slot.artifact.fileId)).toContain(summaries[0].coverFileId);
    for (const { artifact } of complete.slots) {
      expect((await app.inject(`${foreign}/media/${artifact.fileId}`)).statusCode).toBe(404);
      const png = await app.inject(`${base}/media/${artifact.fileId}`);
      expect(readPngInfo(png.rawPayload)).toMatchObject({ width: 32, height: 32, colorType: 6 });
      expect(createHash("sha256").update(png.rawPayload).digest("hex")).toBe(artifact.sha256);
      const provenance = studio.db.get("SELECT job_attempt_id FROM asset_revisions WHERE id = :id", { id: artifact.revisionId });
      expect(provenance).toMatchObject({ job_attempt_id: expect.any(String) });
    }
    const exportPath = `/media/${published.fileId}/download`;
    const original = (await app.inject(`${base}/media/${published.fileId}`)).rawPayload;
    const rgba = await sharp(original).ensureAlpha().raw().toBuffer();
    const pngDownload = await app.inject(base + exportPath + "?format=png");
    expect(pngDownload.rawPayload).toEqual(original);
    expect(pngDownload.headers["x-pixelforge-trace-id"]).toBe(traceId);
    expect((await app.inject(statusUrl + "/qa")).statusCode).toBe(200);
    const logs = (await app.inject(base + "/logs?limit=100&traceId=" + traceId)).json<ObservationPage>();
    expect(logs.entries.every(event => event.traceId === traceId && event.projectId === project.id)).toBe(true);
    expect(logs.entries.map(event => event.name)).toEqual(expect.arrayContaining([
      "plan.create", "plan.compile", "plan.confirmed", "job.enqueued", "job.started", "job.recovered",
      "job.retry_requested", "slot.render", "slot.inspect", "slot.published", "run.completed", "qa.inspect", "asset.download",
    ]));
    expect(logs.entries.filter(event => event.name === "job.started").map(event => event.attributes.attempt)).toEqual([4, 2]);
    expect(logs.entries.filter(event => event.name === "plan.confirmed")).toHaveLength(1);
    expect(logs.entries.find(event => event.name === "slot.render")).toMatchObject({ source: "worker",
      jobId, planId, durationMs: expect.any(Number), slotId: expect.any(String), attemptId: expect.any(String) });
    const byRequest = (await app.inject(base + "/logs?requestId=" + requestId)).json<ObservationPage>();
    expect(byRequest.entries.map(event => event.name)).toEqual(["api.request", "plan.create", "plan.compile"]);
    expect(logs.entries.find(event => event.name === "asset.download")?.attributes.outputBytes).toBe(original.byteLength);
    expect(JSON.stringify(logs)).not.toContain(brief.prompt);
    expect((await app.inject(foreign + "/logs?traceId=" + traceId)).json<ObservationPage>().entries).toEqual([]);
    for (const [format, mime] of [["webp", "image/webp"], ["jpeg", "image/jpeg"], ["svg", "image/svg+xml"]]) {
      const download = await app.inject(`${base}${exportPath}?format=${format}&name=potion&background=ffffff`);
      expect(download.statusCode).toBe(200);
      expect(download.headers["content-type"]).toBe(mime);
      expect(download.headers["content-disposition"]).toBe(`attachment; filename="potion.${format === "jpeg" ? "jpg" : format}"`);
      expect(await sharp(download.rawPayload).metadata()).toMatchObject({ width: 32, height: 32, hasAlpha: format !== "jpeg" });
      if (format !== "jpeg") expect(await sharp(download.rawPayload).ensureAlpha().raw().toBuffer()).toEqual(rgba);
    }
    expect((await app.inject(`${foreign}${exportPath}?format=svg`)).statusCode).toBe(404);
    expect((await app.inject(`${base}${exportPath}?format=unsupported`)).statusCode).toBe(400);
    const gif = await app.inject(base + exportPath + "?format=gif");
    expect(gif.statusCode).toBe(422);
    expect(gif.json().code).toBe("invalid_animation_export");
    const cached = await submit("cache", selection, 0);
    expect(cached.statusCode).toBe(202);
    expect(await studio.runner().runOnce()).toBe(true);
    const reused = (await app.inject(cached.json().statusUrl)).json();
    expect(reused.job).toMatchObject({ state: "succeeded", result: { modelRuns: 0 } });
    expect(reused.events.map((event: { kind: string }) => event.kind))
      .toEqual(["plan.confirmed", "slot.reused", "slot.reused", "run.completed"]);
    process.env.OPENAI_MODEL = "different-model";
    const frozen = await submit("changed-default", selection, 0);
    expect(frozen.statusCode).toBe(202);
    expect(await studio.runner().runOnce()).toBe(true);
    expect((await app.inject(frozen.json().statusUrl)).json().job).toMatchObject({ state: "succeeded", result: { modelRuns: 0 } });
    const next = (await create(brief)).json();
    const newModel = await app.inject({ method: "POST", url: route + "/asset-runs",
      headers: { "idempotency-key": "new-model" }, payload: { planId: next.planId, digest: next.plan.digest, slotIds: selection, modelRuns: 0 } });
    expect(newModel.json().code).toBe("budget_exceeded");
  } finally {
    if (initialModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = initialModel;
    if (initialEndpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = initialEndpoint;
    await app.close();
    studio.cleanup();
  }
});

test("workflow API isolates preview source, scopes project and enqueues one selected subgraph",async()=>{
  const s=makeTestStudio(),app=buildApi(s);
  try{
    const p=createProject(s.db,s.clock,{name:"Workflow"});
    const other=createProject(s.db,s.clock,{name:"Other"});
    const base="/api/v1/projects/"+p.id+"/generation";
    const created=await app.inject({method:"POST",url:base+"/asset-plans",payload:{prompt:"Make three bottles",locale:"en",
      intent:{summary:"Bottles",assets:["gold","blue","cyan"].map(key=>({key,profile:"prop",name:key,description:key+" bottle"}))}}});
    expect(created.statusCode).toBe(201);
    const {planId,plan}=created.json();
    const [a,b]=plan.slots;
    const run=(id:string)=>app.inject({method:"POST",url:"/api/v1/projects/"+id+"/generation/workflow-runs",
      payload:{planId,digest:plan.digest,root:a.id,extra:[b.id]}});
    expect((await run(other.id)).statusCode).toBe(404);
    const result=await run(p.id);
    expect(result.statusCode).toBe(200);
    const {jobId}=result.json();
    expect((await run(p.id)).json().jobId).toBe(jobId);
    const {readRun,lookupAssetPlan}=await import("./asset-harness");
    expect(readRun(s,p.id,jobId).slots).toHaveLength(2);
    expect(lookupAssetPlan(s.db,p.id,planId).plan.slots[0]?.dependencies).toEqual([]);
  }finally{await app.close();s.cleanup()}
});
