import { expect, spyOn, test } from "bun:test";
import { z } from "zod";
import * as pi from "@/agent/pi-session";
import { commands } from "@/client";
import { AssetIntent, AssetPlanInput, OrdinaryAssetIntent, PlanBrief, PlanBriefFields } from "@/contracts/asset-plan";
import { ProjectLaunchBrief } from "@/contracts/release";
import { VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { compilePlan } from "@/domain/production/compile-plan";
import { isVoxelRampPalette, voxelMaterialPalette } from "@/domain/production/voxel-palette";
import { defaultStyle } from "@/domain/style-presets";
import { createProject } from "../../catalog/catalog";
import { makeTestStudio } from "../../testing";
import { routeEngine } from "../engines/registry";
import { createAssetPlan, lookupAssetPlan, requestPlanRun } from "./asset-harness";
import { enqueueCreation } from "./creation-job";

const ordinary = { prompt: "An ornate chest", locale: "en" };
const voxel = { grid: 48, cellPx: 128 } as const;
const brief = PlanBrief.parse({ ...ordinary, voxel });
const subject = { key: "chest", name: "Oak chest", description: "Brass front lock and paired rear hinges", profile: "prop" };
const asset = { ...subject, production: "voxel-static" };
const intent = { summary: "One chest", assets: [asset] };
const model = { id: "offline", fingerprint: "a".repeat(64) };

test("default bytes depend on explicit voxel mode across API, project launch, MCP shape and SDK", () => {
  expect(PlanBrief.parse(ordinary).budget.maxOutputBytes).toBe(1024 * 1024);
  const input = { ...ordinary, voxel };
  expect(PlanBrief.parse(ProjectLaunchBrief.parse(input)).budget.maxOutputBytes).toBe(VOXEL_SLOT_BYTES);
  expect(AssetPlanInput.parse({ ...input, intent, budget: { maxVariants: 1 } }).budget)
    .toEqual({ maxVariants: 1, maxModelRuns: 8, maxOutputBytes: VOXEL_SLOT_BYTES });
  expect(commands["asset.plan"].parse(input).body).toMatchObject({ voxel, budget: { maxOutputBytes: VOXEL_SLOT_BYTES } });
  expect(z.toJSONSchema(PlanBriefFields, { io: "input" }).properties).toHaveProperty("voxel");
  expect(JSON.stringify(z.toJSONSchema(OrdinaryAssetIntent, { io: "input" }))).not.toContain("voxel-static");
  expect(PlanBrief.safeParse({ ...input, voxel: { grid: 64, cellPx: 128 } }).success).toBe(false);
  expect(PlanBrief.safeParse({ ...input, voxel: { ...voxel, camera: "custom" } }).success).toBe(false);
});

test("compiler freezes one strict still and rejects unsupported combinations before engine selection", () => {
  const style = defaultStyle();
  const input = {
    style: { id: "style", digest: "fixed", palette: style.palette, payload: style },
    budget: brief.budget, route: routeEngine, intent: AssetIntent.parse(intent),
  };
  const plan = compilePlan({ ...input, voxel });
  expect(plan.slots).toHaveLength(1);
  expect(plan.slots[0]).toMatchObject({
    id: "chest:default", blockedBy: [], dependencies: [], requirement: "required",
    engine: { id: "voxel", version: "3.0.0", outputBytes: VOXEL_SLOT_BYTES },
    spec: { form: "still", size: 128, production: "voxel-static", variant: { key: "default" },
      voxel: { grid: 48, camera: "voxel-camera/1", cellsPerMeter: 16, recipe: "voxel-recipe/3", mesh: "voxel-mesh/1" },
      palette: { policy: "strict", colors: style.palette.colors.map(c => c.hex) } },
  });
  expect(plan.intent.assets[0]!.variants).toHaveLength(1);
  expect(compilePlan({ ...input, voxel, intent: plan.intent }).digest).toBe(plan.digest);
  expect(compilePlan({ ...input, voxel: { ...voxel, grid: 32 } }).slots[0]!.digest).not.toBe(plan.slots[0]!.digest);
  expect(() => compilePlan(input)).toThrow("voxel_opt_in");
  expect(() => compilePlan({ ...input, voxel, budget: { ...brief.budget, maxOutputBytes: 1024 } })).toThrow("voxel_budget");
  for (const change of [
    { production: "chest" }, { size: 64 }, { dependsOn: ["other"] }, { actions: ["walk"] },
    { animation: { playback: "loop" } }, { directions: ["N"] }, { variants: [{ key: "default", label: "Gold", color: "#ffbb00" }] },
  ]) {
    const changed = AssetIntent.parse({ ...intent, assets: [{ ...asset, ...change }] });
    expect(() => compilePlan({ ...input, voxel, intent: changed })).toThrow("voxel_delivery");
  }
  const multiple = AssetIntent.parse({ ...intent, assets: [asset, { ...asset, key: "other" }] });
  expect(() => compilePlan({ ...input, voxel, intent: multiple })).toThrow("voxel_delivery");
  const character = AssetIntent.parse({ ...intent, assets:[{ ...asset, profile:"character" }] });
  const characterPlan = compilePlan({ ...input, voxel, intent:character });
  expect(characterPlan.slots).toHaveLength(1);
  expect(characterPlan.slots[0]).toMatchObject({ spec:{profile:"character",form:"still",production:"voxel-static"},
    engine:{id:"voxel",version:"3.0.0"},blockedBy:[] });
});

async function inWorkspace(run: (studio: ReturnType<typeof makeTestStudio>, project: string) => Promise<void>) {
  const prior = process.env.PIXELFORGE_VOXEL;
  const studio = makeTestStudio();
  try {
    process.env.PIXELFORGE_VOXEL = "1";
    const project = createProject(studio.db, studio.clock, { name: "Voxel plan", pixelEnginePreference: "aseprite" });
    await run(studio, project.id);
  } finally {
    if (prior === undefined) delete process.env.PIXELFORGE_VOXEL;
    else process.env.PIXELFORGE_VOXEL = prior;
    studio.cleanup();
  }
}

test("a dedicated planning call bypasses 2D inventory and preferences, frozen structured plans cannot run via proxy", () =>
  inWorkspace(async (studio, project) => {
    const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
      expect(input.toolName).toBe("submit_voxel_intent");
      expect(input.schema.safeParse({ asset: { ...subject, size: 64 } }).success).toBe(false);
      return { value: input.schema.parse({ asset: subject }), model, draftsReviewed: 0 };
    });
    try {
      const free = await createAssetPlan(studio, project, brief);
      const fallback = free.plan.slots[0]!.spec.palette.colors;
      expect(isVoxelRampPalette(fallback)).toBe(true);
      const structured = await createAssetPlan(studio, project, brief, {
        ...intent, assets: [{ ...asset, palette: fallback }],
      });
      expect(planner).toHaveBeenCalledTimes(1);
      expect(free.plan.slots).toEqual(structured.plan.slots);
      expect(free.plan.slots[0]!.engine?.id).toBe("voxel");
      expect(lookupAssetPlan(studio.db, project, structured.planId).executionId).toBeTruthy();
      const submit = (proxy: boolean) => requestPlanRun(studio, project, {
        planId: structured.planId, digest: structured.plan.digest, slotIds: ["chest:default"],
      }, "voxel-run", proxy);
      expect(() => submit(true)).toThrow();
      process.env.PIXELFORGE_VOXEL = "0";
      expect(() => submit(false)).toThrow();
      expect(() => enqueueCreation(studio, project, brief, crypto.randomUUID(), false)).toThrow();
      await expect(createAssetPlan(studio, project, brief, intent)).rejects.toMatchObject({ code: "capability_missing" });
    } finally {
      planner.mockRestore();
    }
  }));

test("voxel material shades preserve contrast, ordered indices and uniqueness at both ends of the gamut", () => {
  for (const colors of [
    { main:"#010101", secondary:"#ffffff", trim:"#6b7b82", accent:"#ffd600" },
    { main:"#b37933", secondary:"#b37933", trim:"#b37933", accent:"#b37933" },
    { main:"#246fb3", secondary:"#509F50", trim:"#FFD600", accent:"#fff6db" },
  ]) {
    const palette = voxelMaterialPalette(colors);
    expect(isVoxelRampPalette(palette)).toBe(true);
    expect(new Set(palette).size).toBe(12);
    const luma = palette.map(c => [1,3,5].reduce((s,i,j) =>
      s + [0.299,0.587,0.114][j]! * parseInt(c.slice(i,i+2),16),0));
    for (const middle of [2,5,8]) {
      expect(luma[middle]! - luma[middle-1]!).toBeGreaterThan(22);
      expect(luma[middle+1]! - luma[middle]!).toBeGreaterThan(22);
    }
  }
});

test("voxel planner freezes material ramps only for stock guided projects and rejects unauthorized palette overrides", () =>
  inWorkspace(async (studio, project) => {
    const materials = { main:"#915134", secondary:"#53617e", trim:"#d89a37", accent:"#26d7d2" };
    let adaptive = true;
    const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
      expect(input.schema.safeParse({ asset: subject, materials }).success).toBe(adaptive);
      expect(input.schema.safeParse({ asset: subject, materials: {...materials, trim:"#ffff"} }).success).toBe(false);
      return { value: input.schema.parse({ asset: subject, ...(adaptive && { materials }) }), model, draftsReviewed:0 };
    });
    try {
      const { plan, planId } = await createAssetPlan(studio, project, brief);
      const colors = plan.slots[0]!.spec.palette.colors;
      expect(colors).toEqual(voxelMaterialPalette(materials));
      expect(colors[2]).toBe(materials.main);
      expect(colors[10]).toBe(materials.accent);
      expect(lookupAssetPlan(studio.db, project, planId).plan.slots[0]!.spec.palette.colors).toEqual(colors);
      adaptive = false;
      const custom = ["#663e1a","#dcb359"];
      const explicit = await createAssetPlan(studio,project,{...brief,palette:custom});
      expect(explicit.plan.slots[0]!.spec.palette.colors).toEqual(custom);
      const style = defaultStyle();
      for (const payload of [
        {...style, locks:["palette"] as ["palette"]},
        {...style, palette:{...style.palette,policy:"strict" as const}},
        {...style, palette:{...style.palette,colors:style.palette.colors.slice(0,4)}},
      ]) {
        const other = createProject(studio.db,studio.clock,{name:"Custom colors", style:payload});
        const { plan } = await createAssetPlan(studio,other.id,brief);
        expect(plan.slots[0]!.spec.palette.colors).toEqual(payload.palette.colors.map(c=>c.hex));
      }
    } finally { planner.mockRestore(); }
  }));

test("a static character is planned as one voxel asset without an Image model", () =>
  inWorkspace(async (studio, project) => {
    const planner = spyOn(pi, "runPlanner").mockImplementation(async input => ({
      value:input.schema.parse({asset:{...subject,profile:"character"}}), model, draftsReviewed:0,
    }));
    try {
      const result = await createAssetPlan(studio, project, PlanBrief.parse({prompt:"A static voxel character",locale:"en",voxel}));
      expect(result.plan.slots).toHaveLength(1);
      expect(result.plan.slots[0]).toMatchObject({spec:{profile:"character",form:"still"},engine:{version:"3.0.0",modelRuns:1}});
    } finally { planner.mockRestore(); }
  }));

test("low budgets, conflicts, missing opt-in, public creation and hard style locks fail before a planning call", () =>
  inWorkspace(async (studio, project) => {
    const planner = spyOn(pi, "runPlanner").mockImplementation(async () => { throw new Error("unexpected model request"); });
    try {
      const small = PlanBrief.parse({ ...brief, budget: { maxOutputBytes: VOXEL_SLOT_BYTES - 1 } });
      await expect(createAssetPlan(studio, project, small)).rejects.toMatchObject({ code: "budget_exceeded" });
      for (const change of [
        { productionMode: "image" }, { characterPreset: "idle-four" }, { prompt: "Create 2 distinct assets" },
        { prompt: "A seamless looping animation" }, { voxel: undefined, prompt: "Export a voxel model as GLB" },
      ]) {
        await expect(createAssetPlan(studio, project, PlanBrief.parse({ ...brief, ...change })))
          .rejects.toMatchObject({ code: "validation_failed" });
      }
      await expect(createAssetPlan(studio, project, PlanBrief.parse(ordinary), intent))
        .rejects.toMatchObject({ details: { reason: "voxel_opt_in" } });
      await expect(createAssetPlan(studio, project, brief, undefined, true)).rejects.toThrow();
      const style = defaultStyle();
      const locked = createProject(studio.db, studio.clock, { name: "Locked", style: { ...style, locks: ["camera"] } });
      const single = createProject(studio.db, studio.clock, { name: "Single",
        style: { ...style, palette: { ...style.palette, colors: style.palette.colors.slice(0, 1) } } });
      for (const id of [locked.id, single.id]) {
        await expect(createAssetPlan(studio, id, brief)).rejects.toMatchObject({ details: { reason: "voxel_style" } });
      }
      expect(planner).not.toHaveBeenCalled();
    } finally {
      planner.mockRestore();
    }
  }));
