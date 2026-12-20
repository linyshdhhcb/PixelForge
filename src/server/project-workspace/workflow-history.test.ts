import { expect, test } from "bun:test";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "../catalog/catalog";
import { confirmBatch, createBatch } from "../generation/execution/workspace-batches";
import { createAssetPlan } from "../generation/planning/asset-harness";
import { makeTestStudio } from "../testing";
import { workspaceSummary } from "./workspace-summary";

test("workflow history combines appended batches without merging reused slot names or changing deep links", async () => {
  const studio = makeTestStudio();
  try {
    const { id } = createProject(studio.db, studio.clock, { name: "History" });
    const batches: string[] = [];
    for (const name of ["First", "Second"]) {
      const { plan, planId } = await createAssetPlan(studio, id, PlanBrief.parse({ prompt: name, locale: "en" }),
        { summary: name, assets: [{ key: "item", name, profile: "prop", description: name + " relic" }] });
      const draft = createBatch(studio, id, { selections: [{ planId, digest: plan.digest, slotIds: [plan.slots[0]!.id] }] }, false);
      confirmBatch(studio, id, draft.id, draft.digest, false);
      batches.push(draft.id);
    }
    const all = workspaceSummary(studio.db, id, { history: "1" });
    expect(all.wholeProject).toBe(true);
    expect(all.variants.map(item => item.slot.spec.name)).toEqual(["First", "Second"]);
    expect(new Set(all.variants.map(item => item.id)).size).toBe(2);
    expect(all.groups[0]?.planned).toBe(2);
    expect(all.variants.map(item => item.batchId)).toEqual(batches);
    for (const batchId of batches) {
      const scoped = workspaceSummary(studio.db, id, { history: "1", batchId });
      expect(scoped.wholeProject).toBe(false);
      expect(scoped.totals.planned).toBe(1);
      expect(scoped.batch?.id).toBe(batchId);
    }
  } finally { studio.cleanup(); }
});
