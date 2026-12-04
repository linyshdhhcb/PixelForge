import { expect, test } from "bun:test";
import { AssetIntent, PlanBrief, type AssetSpec } from "@/contracts/asset-plan";
import { changedSlots, compilePlan } from "@/domain/production/compile-plan";
import { createProject } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { createAssetPlan, readRun, requestPlanRun } from "./asset-harness";
import { routeEngine } from "./engines";
import { preparePpae, renderPpae } from "./ppae";

const farmer = {
  key: "farmer", name: "Farmer", description: "Farmer with a green coat", profile: "character", production: "npc",
  archetype: "villager_farmer", color: "#24613a", size: 64,
  variants: [
    { key: "n-idle", label: "Facing north", direction: "N", action: "idle" },
    { key: "s-walk", label: "Walk south", direction: "S", action: "walk" },
    { key: "portrait-happy", label: "Happy", expression: "happy" },
    { key: "portrait-surprised", label: "Surprised", expression: "surprised" },
  ],
};

test("generates only selected PPAE character poses and links portraits to the published character revision", async () => {
  const previousModel = process.env.OPENAI_MODEL;
  const previousEndpoint = process.env.OPENAI_BASE_URL;
  process.env.OPENAI_MODEL = "offline-fixture";
  process.env.OPENAI_BASE_URL = "http://localhost:9";
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "PPAE" });
    const brief = PlanBrief.parse({ prompt: "Farmer and cat", locale: "en", budget: { maxModelRuns: 0 } });
    const { plan, planId } = await createAssetPlan(studio, project.id, brief, {
      summary: "Farmer and cat", assets: [farmer, {
        key: "cat", name: "Cat", description: "A cat", profile: "character", production: "creature", archetype: "cat",
        directions: ["S"], actions: ["idle"],
      }],
    });
    expect(plan.slots.map(slot => slot.id)).toEqual([
      "farmer:n-idle", "farmer:s-walk", "farmer:s-idle", "farmer:portrait-happy", "farmer:portrait-surprised", "cat:s-idle",
    ]);
    expect(plan.slots.at(-1)?.blockedBy).toEqual(["capability_unavailable"]);
    expect(plan.slots.filter(slot => slot.spec.variant.expression).map(slot => slot.dependencies)).toEqual([["farmer:s-idle"], ["farmer:s-idle"]]);
    const briefRun = requestPlanRun(studio, project.id, { planId, digest: plan.digest,
      slotIds: ["farmer:s-walk", "farmer:portrait-happy", "farmer:portrait-surprised"], modelRuns: 0 }, "ppae-test").job;
    expect(await studio.runner().runOnce()).toBe(true);
    const run = readRun(studio, project.id, briefRun.id);
    expect(run.job).toMatchObject({ state: "succeeded", result: { modelRuns: 0 } });
    const walk = run.slots.find(slot => slot.id === "farmer:s-walk")!.artifact!;
    expect(walk.preview?.frames).toHaveLength(4);
    expect(walk.width).toBe(256);
    const base = run.slots.find(slot => slot.id === "farmer:s-idle")!.artifact!;
    const portraits = run.slots.filter(slot => slot.id.includes(":portrait-")).map(slot => slot.artifact!);
    expect(portraits[0]?.sha256).not.toBe(portraits[1]?.sha256);
    const portraitMetadata = await Promise.all(portraits.map(async artifact =>
      JSON.parse(new TextDecoder().decode(await studio.blobs.read(artifact.metadataSha256!)))));
    expect(portraitMetadata.map(metadata => metadata.characterRevisionId)).toEqual([base.revisionId, base.revisionId]);
    expect(new Set(portraitMetadata.map(metadata => metadata.identity)).size).toBe(1);
  } finally {
    if (previousModel === undefined) delete process.env.OPENAI_MODEL;
    else process.env.OPENAI_MODEL = previousModel;
    if (previousEndpoint === undefined) delete process.env.OPENAI_BASE_URL;
    else process.env.OPENAI_BASE_URL = previousEndpoint;
    studio.cleanup();
  }
});

test("preserves intact season digests and renders distinct stages around one root", () => {
  const tree = { key: "oak", name: "Oak", description: "A four-season oak", profile: "environment", production: "tree",
    archetype: "oak", seed: 1492, size: 64 };
  const style = { id: "style", digest: "stable", palette: { name: "Default", policy: "guided" as const, colors: [] } };
  const budget = PlanBrief.parse({ prompt: "Tree", locale: "en" }).budget;
  function compile(variants: unknown[]) {
    return compilePlan({ intent: AssetIntent.parse({ summary: "Tree", assets: [{ ...tree, variants }] }), budget, style, route: routeEngine });
  }
  const first = compile([]);
  const winterChange = first.slots.map(slot => ({
    key: slot.spec.variant.key,
    label: slot.spec.variant.key === "winter" ? "Snowy winter" : slot.spec.variant.label,
    season: slot.spec.variant.season,
  }));
  expect(changedSlots(first, compile(winterChange)).affected).toEqual(["oak:winter"]);
  const images = first.slots.map(slot => renderPpae(preparePpae(slot.spec), slot.spec));
  expect(new Set(images.map(image => Buffer.from(image.png).toString("hex"))).size).toBe(4);
  expect(new Set(images.map(image => image.pivot.join(","))).size).toBe(1);
});

test("extracts transparent furniture and verifies both edges of seamless terrain", () => {
  const base = { key: "table", name: "Table", description: "Wooden table", size: 32,
    palette: { policy: "guided", colors: [] }, variant: { key: "default", label: "Default" } } satisfies Partial<AssetSpec>;
  const furniture: AssetSpec = { ...base, production: "furniture", profile: "environment", form: "still", archetype: "dining_table" };
  const table = renderPpae(preparePpae(furniture), furniture);
  expect(table.foreground).toBeLessThan(32 * 32);
  expect(table.metadata?.footprintTiles).toEqual([2, 1]);
  const terrain: AssetSpec = { ...base, production: "terrain-texture", profile: "tile", form: "tile", archetype: "meadow_grass" };
  expect(renderPpae(preparePpae(terrain), terrain).metadata?.seamReport).toMatchObject({
    x: { seamDelta: 0, passed: true }, y: { seamDelta: 0, passed: true },
  });
});

test("only exposes wolf motion where the raster changes between frames", () => {
  const wolf: AssetSpec = { key: "wolf", name: "Wolf", description: "Timber wolf", size: 32, profile: "character",
    production: "creature", archetype: "timber_wolf", form: "clip", palette: { policy: "guided", colors: [] },
    variant: { key: "s-walk", label: "Walk south", direction: "S", action: "walk" } };
  expect(routeEngine(wolf)).toBeNull();
  const east = { ...wolf, variant: { ...wolf.variant, key: "e-walk", direction: "E" } };
  expect(renderPpae(preparePpae(east), east).preview?.frames).toHaveLength(4);
});
