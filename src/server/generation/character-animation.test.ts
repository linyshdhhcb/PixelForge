import { expect, test } from "bun:test";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject, getRevision } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { createAssetPlan, readRun, requestPlanRun } from "./asset-harness";

const farmer = {
  key: "farmer", name: "Farmer", description: "Four-direction farmer", profile: "character", production: "npc",
  archetype: "villager_farmer", size: 64, color: "#24613a",
};
const scout = {
  key: "scout", name: "Clockwork Scout", description: "Clockwork scout waving with its IK arm",
  profile: "character", production: "openbone", archetype: "clockwork-scout",
};

test("bakes OpenBone poses and reuses unaffected approved character revisions", async () => {
  const previous = process.env.OPENAI_MODEL;
  const previousEndpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-animation";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Character animation" });
    const brief = PlanBrief.parse({ prompt: "Farmer and clockwork scout", locale: "en", budget: { maxModelRuns: 0 } });
    const input = { summary: "Characters", assets: [farmer, scout] };
    const first = await createAssetPlan(studio, project.id, brief, input);
    expect(first.plan.slots).toHaveLength(12);
    expect(first.plan.slots.flatMap(slot => slot.blockedBy)).toEqual([]);

    async function generate(plan: typeof first, key: string) {
      const { job } = requestPlanRun(studio, project.id, { planId: plan.planId, digest: plan.plan.digest,
        slotIds: plan.plan.slots.map(slot => slot.id), modelRuns: 0 }, key);
      expect(await studio.runner().runOnce()).toBe(true);
      const run = readRun(studio, project.id, job.id);
      expect(run.job).toMatchObject({ state: "succeeded", result: { modelRuns: 0 } });
      return run;
    }
    const initial = await generate(first, "animation-initial");
    const farmerSlots = initial.slots.filter(slot => slot.motion?.assetKey === "farmer");
    for (const action of ["idle", "walk"]) {
      const facings = farmerSlots.filter(slot => slot.motion?.action === action);
      expect(new Set(facings.map(slot => slot.artifact?.sha256)).size).toBe(4);
    }
    const wave = initial.slots.find(slot => slot.id === "scout:e-wave")!.artifact!;
    expect(wave.preview).toMatchObject({ kind: "animation", playback: "once" });
    expect(wave.preview?.frames).toHaveLength(7);
    const waveJson = JSON.parse(new TextDecoder().decode(await studio.blobs.read(wave.metadataSha256!)));
    expect(waveJson).toMatchObject({ imageFile: "pixelforge-scout-e-wave.png", preview: wave.preview, playback: "once",
      direction: "E", action: "wave", totalDurationMs: 700, markers: [{ name: "hand-raised", frameId: "f3", atMs: 200 }],
      bake: { constraints: ["arm_ik"] } });
    expect(waveJson.bake.maxTargetErrorPx).toBeLessThan(1);
    expect(waveJson.bakedTracks).toEqual(expect.arrayContaining([expect.objectContaining({ target: "ik", id: "arm_ik" })]));
    expect(new Set(waveJson.anchorPoints.map((points: { main_hand: number[] }) => points.main_hand.join(","))).size).toBeGreaterThan(3);
    const changed = "scout:e-wave";
    const edited = await createAssetPlan(studio, project.id, { ...brief, previousPlanId: first.planId }, {
      ...input, assets: [farmer, { ...scout, variants: first.plan.slots.filter(slot => slot.spec.key === scout.key)
        .map(({ id, spec }) => ({ ...spec.variant, frameDurationMs: id === changed ? 140 : undefined })) }],
    });
    expect(edited.changes?.affected).toEqual([changed]);
    const final = await generate(edited, "animation-revised");
    for (const slot of final.slots) {
      const original = initial.slots.find(item => item.id === slot.id)!.artifact!;
      expect(slot.artifact?.sha256).toBe(original.sha256);
      expect(getRevision(studio.db, project.id, slot.artifact!.revisionId).status).toBe("approved");
      if (slot.id === changed) {
        expect(slot.artifact?.revisionId).not.toBe(original.revisionId);
        expect(slot.artifact?.preview?.frames[2]?.durationMs).toBe(140);
        const json = JSON.parse(new TextDecoder().decode(await studio.blobs.read(slot.artifact!.metadataSha256!)));
        expect(json.sourceDigest).toBe(waveJson.sourceDigest);
        expect(json.markers[0].atMs).toBe(280);
      } else expect(slot.artifact).toEqual(original);
    }
  } finally {
    if (previous === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previous;
    if (previousEndpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousEndpoint;
    studio.cleanup();
  }
});
