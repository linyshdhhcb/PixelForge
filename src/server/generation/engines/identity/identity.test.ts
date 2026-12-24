import { test, expect } from "bun:test";
import { AssetIntent, PlanBrief, type AssetSpec } from "@/contracts/asset-plan";
import { compilePlan } from "@/domain/production/compile-plan";
import { routeEngine, lockedEngine } from "../registry";
import { drawCharacter, referenceParts } from "./render";
import { assemble } from "./engine";
import { type Designed } from "./contract";
import { digest } from "../review/evidence";
import { sharedRecipeKey, slotCacheKey } from "../../production-cache";

const colors = ["#121233", "#305188", "#e47f44", "#fafaba"];
const variants = ["N", "W", "S", "E"].flatMap((direction) =>
  ["cast", "walk", "idle"].map((action) => ({
    key: direction.toLowerCase() + "-" + action,
    label: direction + " " + action,
    direction,
    action,
    playback: action === "cast" ? "once" : "loop",
  })),
);
const white = { ...variants[10], key: "light", outfit: "palette_swap", color: colors[3] };
function build(group: object[], characterIdentity = true, key = "one") {
  const intent = AssetIntent.parse({
    summary: "test",
    assets: [{ key, name: key, description: "QA", profile: "character", production: "npc", size: 64, variants: group }],
  });
  return compilePlan({
    intent,
    characterIdentity,
    style: {
      id: "sty",
      digest: "version",
      palette: { name: "test", policy: "strict", colors: colors.map((hex, index) => ({ hex, index })) },
    },
    budget: PlanBrief.parse({ locale: "en", prompt: "QA" }).budget,
    route: (s) => routeEngine(s, "auto"),
  });
}
const plan = build([white, ...variants]);
test("a sparse wardrobe is a single child of the original action in a 13-slot graph", () => {
  const { slots } = plan;
  expect(slots.length).toBe(13);
  expect(slots[0]?.id).toBe("one:s-idle");
  expect(slots.filter((s) => s.spec.character?.role === "view")).toHaveLength(3);
  expect(slots.flatMap((s) => s.blockedBy)).toEqual([]);
  const branch = slots.find((s) => s.id === "one:light")!;
  expect(branch.dependencies).toEqual(["one:e-walk"]);
  expect(branch.engine?.modelRuns).toBe(0);
  expect(slots.reduce((n, s) => n + s.engine!.modelRuns, 0)).toBe(14);
  for (const s of slots) {
    expect(lockedEngine(s.engine!, s.spec)?.id).toBe("pixelbolt");
    expect(routeEngine(s.spec, "aseprite", true)).toBeNull();
    for (const d of s.dependencies) expect(slots.findIndex((i) => i.id === d)).toBeLessThan(slots.indexOf(s));
  }
  expect(build([white]).slots[0]!.blockedBy).toContain("unsupported_dimensions");
  expect(build([white, ...variants], false).slots[0]?.engine).toBeNull();
  expect(build([variants[1]!, variants[7]!]).slots).toHaveLength(2);
  const changed = build([white, ...variants.map((v) => (v.key === "n-walk" ? { ...v, frameDurationMs: 125 } : v))]);
  expect(slots.filter((s, i) => s.digest !== changed.slots[i]!.digest).map((s) => s.id)).toEqual(["one:n-walk"]);
  const cfg = { planner: { fingerprint: "test" }, locale: "en" } as Parameters<typeof slotCacheKey>[1];
  expect(slotCacheKey(branch, cfg, ["v1"])).not.toBe(slotCacheKey(branch, cfg, ["v2"]));
  expect(sharedRecipeKey(branch, plan, cfg)).toBeNull();
  expect(slots[0]!.spec.character!.namespace).not.toBe(
    build(variants, true, "another").slots[0]!.spec.character!.namespace,
  );
});
function fixture(): Designed {
  const parts = ["foot", "garment", "head", "mark", "gear"] as const;
  return {
    body: {
      handedness: "right",
      features: parts.map((part) => ({
        part,
        role: part,
        colors: [0, 1, 2],
        side: part === "mark" ? "right" : "center",
        views: ["S", "E", "N", "W"],
        description: part,
      })),
    },
    height: 30,
    headHeight: 10,
    layers: parts.map((part, i) => ({
      part,
      ink: [
        [
          [2, 0, 26, 52, 10, 5],
          [2, 1, 25, 37, 12, 15],
          [2, 2, 25, 27, 12, 10],
          [2, 0, 26, 38, 3, 3],
          [2, 2, 35, 40, 5, 5],
        ][i]!,
      ],
    })),
    poses: [0, -1, -2, -1].map((y) => ({ ms: 90, offsets: [{ part: "head", x: 0, y }] })),
  };
}
test("wardrobe changes only garment ink. Ground, visible markers and anatomy are mandatory", () => {
  const spec = plan.slots[0]!.spec;
  const original = assemble(spec, fixture());
  const uniform: AssetSpec = {
    ...spec,
    character: { ...spec.character!, role: "wardrobe", dye: "garment/2" },
    variant: { ...spec.variant, color: colors[3] },
  };
  const modified = assemble(uniform, {}, { saved: original, revision: "rev" });
  const a = drawCharacter(original, spec),
    b = drawCharacter(modified, uniform);
  const { decode } = require("fast-png");
  expect(Buffer.from(decode(b.png).data).includes(Buffer.from([250, 250, 186, 255]))).toBe(true);
  expect(digest(a.png)).not.toEqual(digest(b.png));
  const read = (x: typeof a) => x.metadata!.registration as { protectedHash: string; garmentHash: string };
  expect(read(a).protectedHash).toBe(read(b).protectedHash);
  expect(read(a).garmentHash).not.toBe(read(b).garmentHash);
  for (const [part, x, y] of [
    ["mark", 9, 0],
    ["foot", 0, -3],
    ["gear", 0, 32],
  ] as const) {
    const bad = structuredClone(original);
    bad.poses[0]!.offsets.push({ part, x, y });
    expect(() => drawCharacter(bad, spec)).toThrow();
  }
});

test("facing compares actual garment and gear pixels, not just declared palette slots",()=>{
  const spec=plan.slots[0]!.spec;
  const original=assemble(spec,fixture());
  const reference=referenceParts(original,spec);
  const east=structuredClone(original);
  east.direction="E";
  for(const part of ["garment","gear"]){
    const changed=structuredClone(east);
    changed.layers.find(l=>l.part===part)!.ink[0]![1]=0;
    expect(()=>drawCharacter(changed,spec,undefined,reference)).toThrow(part+" lost all reference colors");
  }
  east.layers.find(l=>l.part==="gear")!.ink=[[2,2,35,40,2,2]];
  const graphic=drawCharacter(east,spec,undefined,reference);
  expect(graphic.metadata!.registration).toMatchObject({
    facing:expect.arrayContaining([expect.objectContaining({part:"gear",flags:["equipment_length","area"]})]),
  });
});
test("joint bank enumerates only required directions and reuses approved layer geometry",async()=>{
 const {bankPixels}=await import("./engine");
 const spec=plan.slots[0]!.spec;
 expect(spec.character?.turns).toEqual(["E","N","W"]);
 const f=fixture();
 const turns=spec.character!.turns!.map(direction=>{
   const layers=structuredClone(f.layers);
   if(direction==="N")layers.find(l=>l.part==="mark")!.ink[0]![2]=34;
   return {direction,layers};
 });
 const r=assemble(spec,{...f,turns});
 expect(bankPixels(r,spec)).toHaveLength(3);
 expect(()=>bankPixels({...r,turns:turns.slice(1)},spec)).toThrow();
 const east=plan.slots.find(s=>s.id==="one:e-idle")!.spec;
 expect(assemble(east,{poses:f.poses},{saved:r,revision:"rev"}).layers).toEqual(turns[0]!.layers);
});
