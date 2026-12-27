import { expect, test } from "bun:test";
import { AssetIntent, AssetRequest, PlanBrief, ProductionType, type AssetProfileId, type PixelEnginePreference } from "@/contracts/asset-plan";
import { compilePlan, deliveryIssue } from "@/domain/production/compile-plan";
import { dedicatedDelivery } from "@/domain/production/sprite-contract";
import { sharedRecipeKey } from "../production-cache";
import { imageRoute } from "./image-engine";
import { renderAgentCollection } from "./pixelbolt/agent-collections";
import { engineCapabilities, lockedEngine, routeEngine } from "./registry";

const brief = { key: "eclipse", name: "蚀月潮汐仪", archetype: "eclipse-tide-oracle",
  description: "浮空的棱晶仪盘与环形水银刻度" };
const style = { id: "studio", digest: "style", palette: { name: "Night", policy: "guided" as const, colors: [] } };
const budget = PlanBrief.parse({ prompt: brief.name, locale: "zh-CN" }).budget;
const contracts = engineCapabilities("agent", false);
function compile(asset: object, preference: PixelEnginePreference = "aseprite") {
  const intent = AssetIntent.parse({ summary: brief.name, assets: [{ ...brief, ...asset }] });
  return compilePlan({ intent, style, budget, route: spec => routeEngine(spec, preference, true) });
}

const profileByType = {
  "voxel-static": "prop", chest: "prop", equipment: "prop", "vehicle-part": "prop", icon: "ui", decal: "environment", button: "ui", glyphs: "ui",
  autotile: "tile", fence: "tile", background: "environment", "water-loop": "environment", npc: "character", creature: "character",
  portrait: "character", tree: "environment", crop: "environment", building: "environment", interior: "environment",
  furniture: "environment", "terrain-texture": "tile", spritekiln: "character", openbone: "character",
  "skill-effect": "effect", "hit-effect": "effect", "particle-effect": "effect", "weather-effect": "effect",
  "farm-map": "map", "farm-shore": "tile", "map-cottage": "environment", "map-tree": "environment", "map-object": "environment",
} satisfies Record<ProductionType, AssetProfileId>;

test("all production conventions compile to a worker, including legacy map aliases, except retired SpriteKiln", () => {
  for (const production of ProductionType.options) {
    const asset = { profile: profileByType[production], production, ...(production === "glyphs" && { glyphs: "月☽" }) };
    if (production === "voxel-static") {
      // A sprite-only brief cannot implicitly opt in to a local 3D delivery.
      expect(() => compile(asset)).toThrow();
      continue;
    }
    for (const preference of ["auto", "pixelbolt", "aseprite"] as const) {
      const slots = compile(asset, preference).slots.filter(slot => slot.requirement === "required");
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) {
        if (production === "spritekiln") {
          expect(slot.blockedBy).toContain("capability_unavailable");
          continue;
        }
        expect({ production, reasons: slot.blockedBy }).toEqual({ production, reasons: [] });
        const expected = production === "openbone" ? "openbone" : slot.spec.profile === "map" ? "tilemap"
          : preference === "aseprite" && !dedicatedDelivery(slot.spec) ? "aseprite" : "pixelbolt";
        expect(lockedEngine(slot.engine!, slot.spec)?.id).toBe(expected);
      }
    }
  }
});

test("the two geometry engines render arbitrary subjects by form and honor explicit variants and playback", () => {
  for (const profile of ["other", "prop", "environment", "ui", "character"] as const) {
    for (const animate of [false, true]) {
      const asset = { profile, ...(animate && { animation: { playback: "once" } }),
        ...(profile === "character" && { production: "portrait" }) };
      expect(deliveryIssue(AssetRequest.parse({ ...brief, ...asset }), "en", contracts)).toBeUndefined();
      for (const engine of ["pixelbolt", "aseprite"] as const) {
        const slots = compile(asset, engine).slots;
        expect(slots).toHaveLength(1);
        expect(slots[0]).toMatchObject({ blockedBy: [], engine: { id: engine },
          spec: { profile, form: animate ? "clip" : "still", archetype: brief.archetype } });
      }
    }
  }
  for (const capability of contracts.filter(entry => entry.form === "clip" && !dedicatedDelivery(entry))) {
    const { production, profile } = capability;
    const slots = compile({ profile, production, animation: { playback: "loop" },
      ...(profile === "character" && production !== "portrait" && { directions: ["SE"], actions: ["glide"] }) }).slots;
    expect(slots).toHaveLength(1);
    expect(slots[0]).toMatchObject({ blockedBy: [], engine: { id: "aseprite" },
      spec: { profile, form: "clip", animation: { playback: "loop" } } });
  }
  const views = compile({ profile: "prop", directions: ["SW", "S", "SW", "N"] });
  expect(views.slots.map(row => row.spec.variant.direction)).toEqual(["SW", "S", "N"]);
  const sparse = { profile: "prop", production: "chest", directions: ["S", "E"], actions: ["rise", "fall"], animation: { playback: "once" } };
  expect(compile(sparse).slots[0]?.blockedBy).toContain("unsupported_dimensions");
  const plan = compile({ ...sparse, variants: [
    { key: "s-rise", label: "S rise", direction: "S", action: "rise" },
    { key: "e-fall", label: "E fall", direction: "E", action: "fall" },
  ] });
  expect(plan.slots.map(row => row.id)).toEqual(["eclipse:s-rise", "eclipse:e-fall"]);
  for (const slot of plan.slots) {
    expect(slot.blockedBy).toEqual([]);
    expect(sharedRecipeKey(slot, plan, { planner: { id: "test", fingerprint: "a".repeat(64) }, locale: "en" })).toBeNull();
  }
});

test("unsupported specialized requests cannot be reassigned to plain sprites or published as placeholders", () => {
  for (const asset of [{ profile: "prop", production: "openbone" }, { profile: "ui", production: "glyphs" },
    { profile: "effect" }, { profile: "map" }, { profile: "ui", production: "building" },
    { profile: "character", production: "spritekiln" }]) {
    expect(deliveryIssue(AssetRequest.parse({ ...brief, ...asset }), "en", contracts)).toBeTruthy();
    expect(compile(asset).slots[0]!.engine).toBeNull();
  }
  expect(compile({ profile: "other", variants: [{ key: "unplanned-1", label: "Unplanned" }] }).slots[0])
    .toMatchObject({ engine: null, blockedBy: ["planning_incomplete"] });
  expect(compile({ profile: "other", size: 256 }).slots[0]?.blockedBy).toContain("unsupported_size");
  expect(compile({ profile: "character", production: "npc", variants: [
    { key: "e-walk", label: "walk", direction: "E", action: "walk", outfit: "cloth_tunic" },
  ] }).slots[0]!.engine).toBeNull();
});

test("bitmap-only image mode honors novel stills but cannot mislabel a flattened collection", () => {
  for (const profile of ["prop", "environment", "ui", "other"]) {
    const spec = compile({ profile }).slots[0]!.spec;
    expect(lockedEngine(imageRoute(spec)!, spec)?.id).toBe("image-provider");
    expect(imageRoute({ ...spec, form: "clip", animation: { playback: "loop" } })).toBeNull();
  }
  for (const production of ["glyphs", "background"] as const) {
    const { spec } = compile({ profile: profileByType[production], production }).slots[0]!;
    expect(imageRoute(spec)).toBeNull();
    expect(lockedEngine({ id: "image-provider", version: "image-provider/1", reason: "legacy", modelRuns: 1, outputBytes: 1 }, spec)).toBeDefined();
  }
});

test("new collections require genuine authored planes and declared Unicode coverage, even on worker replay", () => {
  const scene = compile({ profile: "environment", production: "background" }).slots[0]!.spec;
  const far = [{ op: "rect", x: 0, y: 0, w: 32, h: 32, color: "#071940" }];
  const middle = [{ ...far[0], y: 8, h: 24, color: "#457890" }];
  const near = [{ ...far[0], y: 28, h: 4, color: "#193c20" }];
  const background = { type: "agent-background/1", drawing: { far, middle, near } };
  expect(renderAgentCollection(background, scene).preview?.frames).toHaveLength(4);
  expect(() => renderAgentCollection({ ...background, drawing: { far, middle, near: far } }, scene)).toThrow();
  const glyphs = compile({ profile: "ui", production: "glyphs", glyphs: "月🌙月" }).slots[0]!.spec;
  const font = { type: "agent-glyphs/1", drawing: { color: "#efcc98", glyphs: [
    { character: "月", rows: ["###", "#.#", "###", "#.#", "#.#"] },
    { character: "🌙", rows: [".##", "#..", "#..", "#..", ".##"] },
  ] } };
  expect(renderAgentCollection(font, glyphs).metadata?.declaredCoverage).toEqual([0x6708, 0x1f319]);
  expect(() => renderAgentCollection(font, { ...glyphs, glyphs: "月🌙!" })).toThrow();
  expect(() => renderAgentCollection(font, scene)).toThrow();
});

test("animated map dependencies cannot silently lose motion during map-object conversion", () => {
  const intent = AssetIntent.parse({ summary: "Tides", assets: [
    { ...brief, profile: "environment", animation: { playback: "loop" } },
    { key: "map", profile: "map", production: "farm-map", name: "Map", description: "Tide lake", dependsOn: [brief.key] },
  ] });
  const plan = compilePlan({ intent, style, budget, route: spec => routeEngine(spec, "aseprite", true) });
  expect(plan.slots.find(slot => slot.spec.key === brief.key)?.spec.form).toBe("clip");
  expect(plan.slots.find(slot => slot.spec.key === "map")?.blockedBy).toContain("dependency_unavailable");
});

test("structured inputs cannot bypass planning checks or lose variant-level animation", () => {
  for (const asset of [
    { profile: "prop", frameCount: 12 },
    { profile: "prop", glyphs: "ABC" },
    { profile: "ui", layout: {} },
    { profile: "effect", production: "hit-effect", variants: [{ key: "sustain", label: "Hold", effectStage: "sustain" }] },
    { profile: "prop", variants: [{ key: "sustain", label: "Hold", effectStage: "sustain" }] },
    { profile: "environment", production: "background", animation: { playback: "loop" } },
  ]) {
    const request = AssetRequest.parse({ ...brief, ...asset });
    expect(deliveryIssue(request, "en", contracts)).toBeTruthy();
    expect(compile(asset).slots.filter(row => row.requirement === "required").every(row => row.blockedBy.length)).toBe(true);
  }
  const variant = { key: "pulse", label: "Pulse", playback: "loop" };
  for (const engine of ["pixelbolt", "aseprite"] as const) {
    const asset = { profile: "ui", variants: [variant, { key: "still", label: "Idle" }] };
    const plan = compile(asset, engine);
    expect(deliveryIssue(plan.intent.assets[0]!, "en", contracts)).toBeUndefined();
    expect(plan.slots.map(s => s.spec.form)).toEqual(["clip", "still"]);
    expect(plan.slots[0]?.spec.animation?.playback).toBe("loop");
    expect(plan.slots.every(s => s.engine?.id === engine)).toBe(true);
  }
});

test("rig playback participates in shared recipe identity while local frame edits can reuse the rig", () => {
  const key = (playback: string, frameEdit?: object) => {
    const plan = compile({ profile: "character", production: "openbone", variants: [
      { key: "s-idle", direction: "S", action: "idle", label: "Idle", playback, frameEdit },
    ] });
    return sharedRecipeKey(plan.slots[0]!, plan, { locale: "en", planner: { id: "test", fingerprint: "a".repeat(64) } });
  };
  expect(key("once")).not.toBe(key("loop"));
  expect(key("loop")).toBe(key("loop", { index: 0, durationMs: 120 }));
});
