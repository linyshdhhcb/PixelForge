import { expect, test } from "bun:test";
import { PlanBrief, type AssetSpec } from "@/contracts/asset-plan";
import { buildApi } from "../../api";
import { createProject, listAssets } from "../../catalog/catalog";
import { makeTestStudio } from "../../testing";
import { createAssetPlan, readRun } from "../planning/asset-harness";
import { agentArtEngine, engineCandidates, routeEngine } from "./registry";

test("new runs and the worker refuse preset and outdated generation paths", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Agent-only" });
    const base = `/api/v1/projects/${project.id}/generation`;
    const headers = { "idempotency-key": "legacy-replay" };
    for (const path of ["jobs", "specs", "plans", "plan-jobs"]) {
      const response = await app.inject({ method: "POST", url: `${base}/${path}`, headers, payload: { prompt: "Potion" } });
      expect(response.json()).toMatchObject({ code: "capability_missing", details: { reason: "agent_geometry_required" } });
    }
    const { planId, plan } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Potion", locale: "en" }), {
      summary: "Potion", assets: [{ key: "bottle", name: "Bottle", profile: "prop", archetype: "potion", description: "A twisted vial", size: 32 }],
    });
    expect(plan.slots[0]?.engine?.version).toBe("pixelbolt/0.23.0+agent-art.3");
    const legacyChoice = { ...plan.slots[0]!.engine!, version: "pixelbolt/0.23.0+art.2" };
    const legacyPlan = { ...plan, slots: [{ ...plan.slots[0]!, engine: legacyChoice, engineCandidates: [legacyChoice] }] };
    studio.db.run("UPDATE asset_plans SET plan_json = :plan WHERE id = :id", { id: planId, plan: JSON.stringify(legacyPlan) });
    const response = await app.inject({ method: "POST", url: `${base}/asset-runs`, headers,
      payload: { planId, digest: plan.digest, slotIds: ["bottle:default"] } });
    expect(response.json()).toMatchObject({ code: "capability_missing", details: { reason: "agent_geometry_required" } });
    const { job } = studio.queue.enqueue({ projectId: project.id, kind: "generation", idempotencyKey: "queued-legacy-art", request: {
      type: "asset-plan/1", planId, digest: plan.digest, slots: ["bottle:default"], modelRuns: 1, outputBytes: 1024 * 1024,
      locale: "en", planner: { id: "unused", fingerprint: "0".repeat(64) },
    } });
    expect(await studio.runner().runOnce()).toBe(true);
    expect(readRun(studio, project.id, job.id).job).toMatchObject({ state: "failed", error: { details: { reason: "agent_geometry_required" } } });
    expect(listAssets(studio.db, project.id)).toHaveLength(0);
  } finally {
    await app.close();
    studio.cleanup();
  }
});

test("draws arbitrary archetypes and requires model-authored motion instead of stock clips", async () => {
  const spec: AssetSpec = { key: "creature", name: "Creature", description: "Beetle scuttles east", profile: "character", form: "clip",
    production: "creature", archetype: "iridescent-beetle", size: 32, palette: { policy: "guided", colors: [] },
    variant: { key: "e-walk", label: "Walk east", direction: "E", action: "walk" } };
  expect(engineCandidates(spec)).toEqual([routeEngine(spec)!]);
  expect(routeEngine(spec)?.modelRuns).toBe(1);
  const context = { workDir: "", signal: new AbortController().signal, dependencies: [],
    readDependency: async () => { throw new Error("Unexpected dependency"); } };
  const recipe = { type: "agent-animation/1", drawing: { pivot: { x: 16, y: 24 }, parts: [
    { name: "carapace", ops: [{ op: "ellipse", x: 8, y: 7, w: 15, h: 14, color: "#229896" }] },
    { name: "legs", ops: [{ op: "rect", x: 10, y: 19, w: 2, h: 5, color: "#282942" }] },
  ], frames: [
    { durationMs: 90, changes: [] },
    { durationMs: 110, changes: [{ part: "legs", dx: 2 }] },
    { durationMs: 90, changes: [{ part: "legs", dx: 4 }] },
  ] } };
  const output = await agentArtEngine.generate(recipe, spec, context);
  expect(output.preview?.frames.map(frame => frame.durationMs)).toEqual([90, 110, 90]);
  expect(output.metadata?.source).toBe("agent-authored-geometry");
  expect(() => agentArtEngine.generate({ template: "cat" }, spec, context)).toThrow();
  expect(routeEngine({ ...spec, production: "openbone" })?.modelRuns).toBe(1);
});

test("rejects disconnected fragments presented as a completed potion", () => {
  const spec: AssetSpec = { key: "potion", name: "Potion", description: "Cut glass potion", profile: "prop", form: "still",
    production: "icon", archetype: "potion", size: 32, palette: { policy: "guided", colors: [] },
    variant: { key: "default", label: "Default" } };
  const drawing = { type: "art/1", ops: [
    { op: "rect", x: 5, y: 3, w: 5, h: 5, color: "#eebc94" },
    { op: "rect", x: 18, y: 11, w: 5, h: 5, color: "#542e3c" },
    { op: "rect", x: 8, y: 21, w: 5, h: 5, color: "#b1384b" },
  ] };
  const signal = new AbortController().signal;
  const context = { workDir: "", signal, dependencies: [], readDependency: async () => { throw new Error("Unexpected dependency"); } };
  expect(() => agentArtEngine.generate({ drawing, draftsReviewed: 1 }, spec, context)).toThrow(
    expect.objectContaining({ details: { reason: expect.stringContaining("fragmented_subject") } }),
  );
});
