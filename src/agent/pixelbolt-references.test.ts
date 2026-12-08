import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import studies from "../../resources/pixelbolt-art/library/studies.json";
import type { AssetSpec, PlanSlot } from "@/contracts/asset-plan";
import type { Execution } from "@/server/runtime-settings";
import { canonicalDigest } from "@/domain/canonical-json";
import { slotCacheKey, sharedRecipeKey } from "@/server/generation/planning/asset-harness";
import { drawingReference, previousReferencePack, referencePack, selectedReferencePack } from "./pixelbolt-references";
import { curatedReferencePack, validatedReferencePack } from "./reference-edition";
import { searchArtLibrary } from "./art-library-search";
import { runPlanner } from "./pi-session";
import { makeTestStudio } from "@/server/testing";
import { z } from "zod";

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
    const reference = drawingReference(spec, curatedReferencePack)!;
    expect(reference.example).toBe(example);
    expect(existsSync(new URL("../../resources/pixelbolt-art/upstream/examples/" + example, import.meta.url))).toBe(true);
    expect(reference.instruction).not.toContain("Motion study:");
    expect(drawingReference({ ...spec, form: "clip" }, curatedReferencePack)?.instruction).toContain("Motion study:");
    expect(drawingReference({ ...spec, form: "clip" }, previousReferencePack)?.instruction).toContain("forest-spirit.json");
  }
  expect(drawingReference({ ...base, variant: { ...base.variant, effectStage: "sequence" } }, curatedReferencePack)).toBeUndefined();
});

test("the new edition adds a relevant library study and leaves existing drafts frozen", () => {
  const index = readFileSync(new URL("../../resources/pixelbolt-art/library/packs/index.tsv", import.meta.url), "utf8");
  for (const study of Object.values(studies)) {
    const [collection, path] = study.source.split(":");
    expect(index).toContain(collection + "\t" + path + "\t");
  }
  const shrine: AssetSpec = { ...base, profile: "environment", production: "building", name: "林中石龛" };
  const bird: AssetSpec = { ...base, profile: "character", production: "creature", form: "clip",
    variant: { ...base.variant, action: "flap" } };
  expect(drawingReference(shrine, curatedReferencePack)?.instruction).toContain("diorama/art/room.json");
  expect(drawingReference(bird, curatedReferencePack)?.instruction).toContain("tidewatch/art/recipes/gull.json");
  expect(drawingReference({ ...base, profile: "effect", name: "治疗法阵" }, curatedReferencePack)?.instruction)
    .toContain("piexl-fx:assets/Effects/pb-healing-circle-fx.png");
  expect(drawingReference(base, curatedReferencePack)?.instruction).not.toContain("Art library study");
  expect(drawingReference(shrine, validatedReferencePack)?.instruction).not.toContain("Art library study");
  expect(drawingReference(shrine)).toBeUndefined();
});

test("catalog retrieval uses actual archive contents outside the curated studies", () => {
  const windmill = { ...base, name: "旋转风车", form: "clip" as const, variant: { ...base.variant, action: "spin" } };
  const reference = drawingReference(windmill, referencePack)!;
  expect(reference.librarySources?.[0]).toEndWith("/iso-windmill.stack.json");
  expect(reference.instruction).toContain('"sails":"shaft"');
  expect(reference.instruction).not.toContain("rocks.poses");
  expect(drawingReference({ ...base, name: "蜂蜜滴落" }, referencePack)?.librarySources?.[0]).toEndWith("/honey-drop.fluid.json");
  expect(drawingReference({ ...base, name: "紫水晶晶洞" }, referencePack)?.librarySources?.[0]).toEndWith("/geode.crystal.json");
  const unknown = { ...base, name: "zkqxv" };
  expect(drawingReference(unknown, referencePack)?.librarySources).toEqual([]);
  expect(searchArtLibrary(referencePack, unknown, "hourglass")[0]?.source).toEndWith("/hourglass.fluid.json");
  expect(searchArtLibrary(referencePack, windmill, "qzxxyz")).toEqual([]);
  expect(searchArtLibrary(referencePack, unknown, "sails").some(art => art.source.endsWith("/iso-windmill.stack.json"))).toBe(true);
  expect(drawingReference(windmill, curatedReferencePack)?.librarySearch).toBeUndefined();
  expect(drawingReference(windmill)).toBeUndefined();
});

test("a built-in art session can look up a new subject and still must submit a validated result", async () => {
  const studio = makeTestStudio();
  const seen: string[] = [];
  const service = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    const body = await req.json() as { messages: { role: string; content: unknown }[]; tools: { function: { name: string } }[] };
    seen.push(JSON.stringify(body));
    const turn = body.messages.filter(message => message.role === "tool").length;
    const name = turn === 0 ? "search_art_library" : "submit_art";
    const args = turn === 0 ? { keywords: "hourglass" } : { accepted: true };
    const delta = turn < 2 ? { tool_calls: [{ index: 0, id: "art-" + turn, type: "function", function: {
      name, arguments: JSON.stringify(args) } }] } : { content: "Done." };
    const chunk = (data: object, end: string | null) => "data: " + JSON.stringify({
      id: "test", object: "chat.completion.chunk", model: "deepseek-local",
      choices: [{ index: 0, delta: data, finish_reason: end }],
    }) + "\n\n";
    return new Response(chunk({ role: "assistant" }, null) + chunk(delta, null) +
      chunk({}, turn < 2 ? "tool_calls" : "stop") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  } });
  try {
    const result = await runPlanner({ dataDir: studio.config.paths.dataDir, instruction: "Draw", context: {},
      artReference: drawingReference(base, referencePack), toolName: "submit_art", description: "Save the drawing",
      schema: z.object({ accepted: z.boolean() }), execution: { production: "agent", agent: { mode: "builtin" },
        chat: { provider: "test", modelId: "deepseek-local", baseUrl: service.url.href + "v1" } } });
    expect(result.value.accepted).toBe(true);
    expect(seen[1]).toContain("hourglass.fluid.json");
    expect(seen[0]).not.toContain("hourglass.fluid.json");
  } finally {
    await service.stop(true);
    studio.cleanup();
  }
}, 15_000);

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
