import { expect, test } from "bun:test";
import { AssetIntent, PlanBrief } from "@/contracts/asset-plan";
import { changedSlots, compilePlan } from "./compile-plan";

const budget = PlanBrief.parse({ prompt: "a pack", locale: "en" }).budget;
const style = { id: "style_1", digest: "style-digest", palette: {
  name: "Night", policy: "strict" as const, colors: [{ hex: "#101820", index: 0 }, { hex: "#c0ffee", index: 1 }],
} };
const makePlan = (assets: unknown[], palette?: string[]) => compilePlan({
  intent: AssetIntent.parse({ summary: "A prop pack", assets }),
  style, budget, palette,
  route: spec => spec.profile === "prop"
    ? { id: "fixture", version: "1", reason: "verified", modelRuns: 1, outputBytes: 1024 }
    : null,
});
const wood = { key: "wood", name: "Wood", profile: "prop", description: "Polished wood" };
const chest = { key: "chest", name: "Chest", profile: "prop", description: "Treasure chest", dependsOn: ["wood"] };
const sign = { key: "sign", name: "Sign", profile: "prop", description: "A sign", dependsOn: ["wood"] };

test("compiles deterministic coverage, overrides and shared dependencies", () => {
  const cat = { key: "cat", name: "Cat", profile: "character", description: "A brown cat",
    variants: [{ key: "n-walk", label: "North walking", requirement: "excluded" },
      { key: "brown", label: "Brown coat", color: "#101820" }] };
  const assets = [cat, chest, sign, wood];
  const plan = makePlan(assets);
  expect(makePlan(assets).digest).toBe(plan.digest);
  expect(plan.slots.filter(slot => slot.spec.profile === "character").map(slot => slot.id)).toEqual([
    "cat:n-idle", "cat:n-walk", "cat:e-idle", "cat:e-walk", "cat:s-idle", "cat:s-walk", "cat:w-idle", "cat:w-walk",
  ]);
  expect(plan.slots[0]?.blockedBy).toEqual(["capability_unavailable"]);
  expect(plan.slots[0]?.spec.variant.color).toBe("#101820");
  expect(plan.slots[1]).toMatchObject({ requirement: "excluded", engine: null, spec: { variant: { label: "North walking" } } });
  expect(plan.slots.slice(8).map(slot => [slot.id, slot.dependencies])).toEqual([
    ["wood:default", []], ["chest:default", ["wood:default"]], ["sign:default", ["wood:default"]],
  ]);
  const next = makePlan([cat, chest, sign, { ...wood, description: "Rough wood" }]);
  expect(changedSlots(plan, next)).toEqual({ affected: ["wood:default", "chest:default", "sign:default"], removed: [] });
  expect(changedSlots(plan, makePlan([cat, chest, wood])).removed).toEqual(["sign:default"]);
});

test("rejects cyclic and foreign references and blocks style conflicts", () => {
  expect(() => makePlan([chest])).toThrow("unknown_dependency");
  expect(() => makePlan([chest, { ...wood, dependsOn: ["chest"] }])).toThrow("dependency_cycle");
  expect(makePlan([chest, wood], ["#ffffff", "#000000"]).slots.map(slot => slot.blockedBy)).toEqual([
    ["style_conflict"], ["style_conflict", "dependency_unavailable"],
  ]);
  expect(makePlan([{ ...chest, dependsOn: [], variants: [{ key: "red", label: "Red", color: "#ff0000" }] }]).slots[0]?.blockedBy)
    .toEqual(["style_conflict"]);
});

test("honors explicit NPC idle playback while preserving the default static idle", () => {
  const npc = { key: "merchant", name: "Merchant", profile: "character", production: "npc", description: "Merchant at the stall" };
  const idle = { key: "s-idle", label: "South idle", action: "idle", direction: "S" };
  expect(makePlan([{ ...npc, variants: [idle] }]).slots[0]?.spec.form).toBe("still");
  expect(makePlan([{ ...npc, variants: [{ ...idle, playback: "loop" }] }]).slots[0]?.spec)
    .toMatchObject({ form: "clip", variant: { action: "idle", playback: "loop" } });
});

test("a named single-stage effect compiles to one stable deliverable", () => {
  for (const [production, key, stage] of [["hit-effect", "harvest", "impact"], ["particle-effect", "pollinate", "sustain"]]) {
    const effect = { key: "farm-action", name: "Farm action", profile: "effect", production, description: "A farm action", size: 64 };
    const original = makePlan([effect]).slots.find(slot => slot.requirement === "required");
    const named = makePlan([{ ...effect, variants: [{ key, label: "Original action" }] }]).slots.filter(slot => slot.requirement === "required");
    expect(named.map(slot => [slot.id, slot.spec.variant.effectStage, slot.digest])).toEqual([[`farm-action:${stage}`, stage, original?.digest]]);
  }
});
