import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import type { AssetSpec, PlanSlot } from "@/contracts/asset-plan";
import type { Execution } from "@/server/runtime-settings";
import { canonicalDigest } from "@/domain/canonical-json";
import { slotCacheKey, sharedRecipeKey } from "@/server/generation/planning/asset-harness";
import { drawingReference, previousReferencePack, referencePack, selectedReferencePack } from "./pixelbolt-references";

const base: AssetSpec = { key: "test", name: "Test", description: "Original sprite", profile: "prop",
  form: "still", size: 32, palette: { policy: "guided", colors: [] }, variant: { key: "one", label: "One" } };

test("only opted-in DeepSeek Chat jobs freeze the reference edition", () => {
  const original = process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES;
  const chat = { provider: "proxy", modelId: "deepseek/flash", baseUrl: "https://example.org/v1" };
  const execution: Execution = { production: "agent", agent: { mode: "builtin" }, chat };
  try {
    process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES = "true";
    expect(selectedReferencePack(execution)).toBe(referencePack);
    expect(selectedReferencePack({ ...execution, chat: { ...chat, modelId: "alias", baseUrl: "https://api.deepseek.com" } })).toBe(referencePack);
    expect(selectedReferencePack({ ...execution, chat: { ...chat, modelId: "another-model" } })).toBeUndefined();
    expect(selectedReferencePack({ ...execution, production: "image" })).toBeUndefined();
    expect(selectedReferencePack({ ...execution, agent: { mode: "local", command: { name: "ACP", command: "agent", args: [] } } })).toBeUndefined();
    process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES = "false";
    expect(selectedReferencePack(execution)).toBeUndefined();
    // Worker retries use the persisted edition, even after the API's env has changed.
    expect(drawingReference(base, referencePack)?.instruction).toContain("coin.json");
    expect(drawingReference(base)).toBeUndefined();
  } finally {
    if (original === undefined) delete process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES;
    else process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES = original;
  }
});

test("selects existing local sources per asset and adds timing only to animation", () => {
  const cases: [Partial<AssetSpec>, string][] = [
    [{}, "coin.json"], [{ production: "chest" }, "iso-chest.stack.json"],
    [{ profile: "ui", production: "button" }, "shrine.json"],
    [{ profile: "environment", production: "building" }, "shrine.json"],
    [{ profile: "environment", production: "tree" }, "iso-pine.stack.json"],
    [{ profile: "character" }, "hero.poses.json"], [{ profile: "character", production: "creature" }, "fox.poses.json"],
    [{ profile: "tile" }, "shore.autotile.json"], [{ profile: "map" }, "forest-spirit-lit.scene.json"],
    [{ profile: "effect" }, "coin-sparkle.fx.json"], [{ production: "water-loop" }, "waterfall.fluid.json"],
  ];
  for (const [data, example] of cases) {
    const spec = { ...base, ...data };
    const reference = drawingReference(spec, referencePack)!;
    expect(reference.example).toBe(example);
    expect(existsSync(new URL("../../resources/pixelbolt-art/upstream/examples/" + example, import.meta.url))).toBe(true);
    expect(reference.instruction).not.toContain("Motion study:");
    expect(drawingReference({ ...spec, form: "clip" }, referencePack)?.instruction).toContain("Motion study:");
    expect(drawingReference({ ...spec, form: "clip" }, previousReferencePack)?.instruction).toContain("forest-spirit.json");
  }
  expect(drawingReference({ ...base, variant: { ...base.variant, effectStage: "sequence" } }, referencePack)).toBeUndefined();
});

test("output and shared-state caches separate A/B even for the same plan and model", () => {
  const slot: PlanSlot = { id: "box", spec: { ...base, production: "chest" }, engine: null,
    requirement: "required", digest: "slot", dependencies: [], blockedBy: [] };
  const plan = { styleDigest: "style", compilerVersion: "v1" };
  const original = { locale: "zh-CN" as const, planner: { id: "deepseek", fingerprint: "planner" } };
  const guided = { ...original, artReferences: referencePack };
  expect(slotCacheKey(slot, original)).toBe(canonicalDigest({ slot: "slot", planner: "planner", locale: "zh-CN" }));
  expect(slotCacheKey(slot, guided)).not.toBe(slotCacheKey(slot, original));
  expect(sharedRecipeKey(slot, plan, guided)).not.toBe(sharedRecipeKey(slot, plan, original));
});
