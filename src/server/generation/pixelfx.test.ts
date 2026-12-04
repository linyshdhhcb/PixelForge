import { expect, spyOn, test } from "bun:test";
import { decode } from "fast-png";
import { PlanBrief, type SlotOutput } from "@/contracts/asset-plan";
import { VfxPayload } from "@/contracts/vfx-item";
import { createProject, getRevision } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { createAssetPlan, readRun, requestPlanRun } from "./asset-harness";
import { pixelfxEngine } from "./pixelfx";
import { effectIssue } from "./pixelfx-raster";

const ice = { key: "frost", name: "Frost Nova", description: "A cyan frost nova", profile: "effect", production: "skill-effect",
  effect: { element: "ice", shape: "burst" }, color: "#56bdf2", seed: 117, size: 64 };

test("PixelFX stages publish alpha, timing and approved assembly lineage, then retry only a changed failed stage", async () => {
  const previousModel = process.env.OPENAI_MODEL;
  const previousEndpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-pixelfx";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  const studio = makeTestStudio();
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
    const phases = ["charge", "release", "impact", "dissipate"];
    expect(data.stages.map((row: { stage: string }) => row.stage)).toEqual(phases);
    expect(data.events.map((row: { name: string }) => row.name)).toEqual(phases);
    expect(data.stages.map((row: { sourceRevisionId: string }) => row.sourceRevisionId)).toEqual(phases.map(phase => outputs.get(`frost:${phase}`)!.revisionId));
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
    for (const phase of ["charge", "release", "dissipate"]) expect(repaired.get(`frost:${phase}`)).toEqual(outputs.get(`frost:${phase}`));

    const fire = await createAssetPlan(studio, project.id, brief, { summary: "Fire", assets: [assets[1]] });
    const fireJob = queued(fire, ["fire:sequence"], "pixel-fx-fire");
    await studio.runner().runOnce();
    expect(readRun(studio, project.id, fireJob.id).job.state).toBe("succeeded");
  } finally {
    if (previousModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previousModel;
    if (previousEndpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousEndpoint;
    studio.cleanup();
  }
});
