import { expect, spyOn, test } from "bun:test";
import { readFileSync } from "node:fs";
import * as engines from "./engines";
import { rasterImage } from "./pixelbolt";
import { requestExport, getExport } from "../export/exports";
import * as pi from "@/agent/pi-session";
import { readAssetChecklist } from "@/agent/project-inventory";
import { PlanBrief, type PlanIR } from "@/contracts/asset-plan";
import { buildApi } from "../api";
import { createProject } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { DomainFailure } from "../errors";
import { createAssetPlan } from "./asset-harness";
import { confirmBatch, createBatch, readBatch, scheduleWorkspaceBatches } from "./workspace-batches";
import { workspaceSummary } from "./workspace-summary";

test("one complete checklist plans every asset, normalizes map inputs and previews a split production batch", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const identity = { id: "project-inventory-fixture", fingerprint: "8".repeat(64) };
  const prompt = readFileSync(new URL("../../../docs/qa/game-art-xuanling-valley-prompt.md", import.meta.url), "utf8");
  const mapParts = {
    "farm-terrain": { profile: "tile", production: "autotile", size: 16 },
    "farm-house": { profile: "environment", production: "building", size: 64 },
    "farm-tree": { profile: "environment", production: "tree", size: 32 },
    "farm-map": { profile: "map", production: "farm-map", size: 16, dependsOn: ["farm-house", "farm-terrain", "farm-tree"] },
  };
  const plannedKeys: string[] = [];
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const context = input.context as { projectScope: { assigned: NonNullable<ReturnType<typeof readAssetChecklist>>["entries"] } };
    const assigned = context.projectScope.assigned;
    expect(assigned.length).toBeLessThanOrEqual(8);
    plannedKeys.push(...assigned.map(entry => entry.key));
    const assets = assigned.map(entry => ({
      key: entry.key, name: entry.key, description: entry.brief.slice(0, 300),
      ...(mapParts[entry.key as keyof typeof mapParts] ??
        { profile: "prop", size: entry.key === "title-art" || entry.key === "ending-art" ? 320 : 32 }),
      variants: Array.from({ length: entry.variants! }, (_, index) => ({ key: "v-" + (index + 1), label: "Variant " + (index + 1) })),
    }));
    if (assets.length > 1) expect(input.schema.safeParse({ summary: "Fixture", assets: assets.slice(1) }).success).toBe(false);
    return { value: input.schema.parse({ summary: "Fixture", assets }), model: identity, draftsReviewed: 0 };
  });
  try {
    const inventory = readAssetChecklist(prompt)!;
    expect(inventory.entries).toHaveLength(115);
    expect(inventory.entries.find(entry => entry.key === "hero")?.variants).toBe(16);
    const project = createProject(studio.db, studio.clock, { name: "Complete project fixture" });
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN
      ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const base = "/api/v1/projects/" + project.id + "/generation";
    const response = await app.inject({ method: "POST", url: base + "/asset-plans", headers, payload: { locale: "zh-CN", prompt } });
    expect(response.statusCode).toBe(201);
    const { plan, draftBatchId } = response.json<{ plan: PlanIR; draftBatchId: string }>();
    expect(new Set(plannedKeys)).toEqual(new Set(inventory.entries.map(entry => entry.key)));
    expect(plannedKeys).toHaveLength(115);
    expect(plan.projectScope).toMatchObject({ assetCount: 115, requiredVariants: 207 });
    expect(plan.slots.filter(slot => slot.requirement === "required")).toHaveLength(207);
    for (const key of ["farm-tree", "farm-house"]) {
      expect(plan.slots.find(slot => slot.spec.key === key)).toMatchObject({ spec: { production: "map-object" }, blockedBy: [] });
    }
    expect(plan.slots.find(slot => slot.spec.key === "farm-map")).toMatchObject({
      blockedBy: [], dependencies: ["farm-house:v-1", "farm-terrain:v-1", "farm-tree:v-1"],
    });
    const draft = readBatch(studio.db, project.id, draftBatchId);
    expect(draft.state).toBe("draft");
    expect(draft.snapshot.logical).toHaveLength(207);
    expect(draft.snapshot.chunks.length).toBeGreaterThan(1);
    expect(draft.snapshot.chunks.flatMap(chunk => chunk.slotIds)).toHaveLength(205);
    expect(draft.snapshot.chunks.every(chunk => chunk.slotIds.length <= plan.budget.maxVariants &&
      chunk.modelRuns <= plan.budget.maxModelRuns)).toBe(true);
    expect(draft.snapshot.logical.filter(row => row.ordinal === -1).map(row => row.slot.spec.key).sort()).toEqual(["ending-art", "title-art"]);
    const workspace = (await app.inject({ url: base + "/workspace-summary", headers })).json();
    expect(workspace.draftBatchId).toBe(draftBatchId);

    // A controlled renderer makes all 205 publications reproducible without model credentials.
    const realLookup = engines.lockedEngine;
    const renderer = spyOn(engines, "lockedEngine").mockImplementation((choice, spec) => {
      const original = realLookup(choice,spec);
      if (!original) return;
      return { ...original, validateInputs: undefined, async prepare() { await Bun.sleep(3); return { fixture: true }; },
        generate(_recipe, spec) {
          const pixels = new Uint8Array(spec.size * spec.size * 4);
          pixels.set([40, 100, 80, 255, 211, 172, 104, 255]);
          return rasterImage(pixels, spec.size, spec.size);
        } };
    });
    try {
      confirmBatch(studio, project.id, draftBatchId, draft.digest, false);
      const workers = [studio.runner(), studio.runner()];
      for (let round = 0; round < 150; round++) {
        const state = readBatch(studio.db, project.id, draftBatchId).state;
        if (state !== "running" && state !== "queued") break;
        const progress = await Promise.all(workers.map(worker => worker.runOnce()));
        if (progress.every(value => !value)) studio.clock.advance(2600);
      }
      const result = workspaceSummary(studio.db, project.id, {batchId:draftBatchId});
      expect(result.totals).toMatchObject({planned:207,generated:205,passed:205,failed:2});
      expect(result.batch!.state).toBe("blocked");
      expect(result.batch!.concurrencyPeak).toBe(2);
      expect(result.jobs.every(job => job.state === "succeeded")).toBe(true);
      const revisionIds = result.variants.flatMap(item => item.artifact ? [item.artifact.revisionId] : []);
      expect(new Set(revisionIds).size).toBe(205);
      const delivery = requestExport(studio, project.id, {profile:"portable-v1", revisionIds});
      await workers[0]!.runOnce();
      expect(getExport(studio.db, project.id, delivery.export.id).state).toBe("ready");
      console.info("Whole-project production QA", { chunks:result.jobs.length, peak:result.batch!.concurrencyPeak, ...result.totals });
    } finally { renderer.mockRestore(); }
  } finally {
    fixture.mockRestore();
    await app.close();
    studio.cleanup();
  }
}, 30_000);

test("keeps the remaining project runnable when a model cannot plan one entry", async () => {
  const studio = makeTestStudio();
  const fixture = spyOn(pi, "runPlanner").mockImplementation(async input => {
    const { assigned } = (input.context as { projectScope: { assigned: { key: string }[] } }).projectScope;
    if (assigned.some(entry => entry.key === "bad")) {
      throw new DomainFailure("provider_rejected", "Malformed asset specification");
    }
    return { value: input.schema.parse({ summary: "Scoped plan", assets: [{
      key: "portrait", name: "Portrait", description: "Standalone portrait", profile: "character", production: "portrait", size: 64,
      variants: [{ key: "neutral", label: "Neutral" }, { key: "warning", label: "Warning" }],
    }] }), model: { id: "fixture", fingerprint: "8".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const { id } = createProject(studio.db, studio.clock, { name: "Planning recovery" });
    const prompt = "- `bad` Broken fixture. Target 3 variants.\n- `portrait` Dialogue portrait. Target 2 variants.";
    const { plan } = await createAssetPlan(studio, id, PlanBrief.parse({ prompt, locale: "en" }));
    expect(plan.projectScope).toMatchObject({ assetCount: 2, requiredVariants: 5 });
    expect(plan.slots.filter(slot => slot.spec.key === "bad").map(slot => slot.blockedBy)).toEqual(
      Array.from({ length: 3 }, () => ["planning_incomplete"]));
    expect(plan.slots.filter(slot => slot.spec.key === "portrait").map(slot => [slot.spec.form, slot.blockedBy])).toEqual(
      [["still", []], ["still", []]]);
  } finally {
    fixture.mockRestore();
    studio.cleanup();
  }
});

test("a failed chunk blocks its dependents while an independent chunk keeps running", async () => {
  const studio = makeTestStudio();
  const active = spyOn(pi, "activePlannerModel").mockReturnValue({ id: "fixture", fingerprint: "8".repeat(64) });
  try {
    const { id } = createProject(studio.db, studio.clock, { name: "Production recovery" });
    const { plan, planId } = await createAssetPlan(studio, id, PlanBrief.parse({
      prompt: "Independent batches", locale: "en", budget: { maxVariants: 1, maxModelRuns: 1 },
    }), { summary: "Fixture", assets: ["bad", "dependent", "independent"].map(key => ({
      key, name: key, description: key, profile: "prop", dependsOn: key === "dependent" ? ["bad"] : [],
    })) });
    const draft = createBatch(studio, id, { entireProject: true, selections: [{ planId, digest: plan.digest,
      slotIds: plan.slots.map(slot => slot.id) }] }, false);
    expect(draft.snapshot.chunks).toHaveLength(3);
    confirmBatch(studio, id, draft.id, draft.digest, false);
    const first = studio.queue.claim("fixture-worker")!;
    studio.queue.fail(first.attempt, new DomainFailure("validation_failed", "Fixture failure"), { retryable: false });
    scheduleWorkspaceBatches(studio);
    expect(readBatch(studio.db, id, draft.id).jobs.map(job => [job.ordinal, job.state])).toEqual([[0, "failed"], [2, "queued"]]);
    const statuses = workspaceSummary(studio.db, id, { batchId: draft.id }).variants.map(row => [row.slot.spec.key, row.status]);
    expect(statuses).toEqual([["bad", "failed"], ["dependent", "blocked"], ["independent", "queued"]]);
  } finally {
    active.mockRestore();
    studio.cleanup();
  }
});
