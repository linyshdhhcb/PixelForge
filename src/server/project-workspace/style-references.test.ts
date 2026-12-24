import { test, expect } from "bun:test";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { AssetRequest, type AssetSpec } from "@/contracts/asset-plan";
import { selectStyle, swatches, modelStyle } from "@/domain/production/style-guide";
import { compilePlan } from "@/domain/production/compile-plan";
import { defaultStyle } from "@/domain/style-presets";
import { buildApi } from "../api";
import { makeTestStudio } from "../testing";
import { createProject, getStyleRevision, getRevision, publishStyleRevision } from "../catalog/catalog";
import { countLibraryAssets } from "../catalog/library-membership";
import { assertDeliverableFile } from "../catalog/library";
import { inspectStyle } from "../generation/engines/style-inspection";
import { styleImpact, validateStyleReferences } from "./workspace-style";
import { analyzeReference, ReferenceInput, changeReference } from "./style-references";

function chart(value = 180, alpha = 255) {
  const img = createImage(12, 12);
  fillRect(img, 1, 1, 10, 10, [10, 12, 18, 255]);
  fillRect(img, 2, 2, 8, 8, [value, 24, 28, alpha]);
  return encodePng(img);
}
const meta = { name: "sample.png", origin: "studio-owned", license: "local reference", allowExternal: false };
const upload = (n?: number) => ({ type: "upload", ...meta, png: Buffer.from(chart(n)).toString("base64") });
test("project-scoped style uploads freeze approved revisions outside library and never overwrite historical plans", async () => {
  const s = makeTestStudio(),
    api = buildApi(s);
  try {
    const a = createProject(s.db, s.clock, { name: "A" }),
      b = createProject(s.db, s.clock, { name: "B" });
    const request = (payload: object) =>
      api.inject({ method: "POST", url: "/api/v1/projects/" + a.id + "/style/references", payload });
    const base = {
      expected: a.activeStyleRevisionId!,
      source: upload(),
      extract: true,
      strict: true,
      angle: 35,
      height: 40,
      lightFrom: "NE",
    };
    const res = await request(base);
    expect(res.statusCode, res.body.slice(0, 350)).toBe(200);
    const v2 = getStyleRevision(s.db, a.id, res.json().style.id),
      ref = v2.payload.references[0]!;
    expect(ref.proof?.facts.ramp).toEqual(["#0a0c12", "#b4181c"]);
    expect(ref.proof?.facts.border).toBe(1);
    expect(ref.proof?.facts.box).toEqual([10, 10]);
    expect(countLibraryAssets(s.db, a.id)).toBe(0);
    const r = getRevision(s.db, a.id, ref.revisionId);
    expect(r.status).toBe("approved");
    expect(() => assertDeliverableFile(s.db, a.id, r.files[0]!.id)).toThrow();
    expect(() => validateStyleReferences(s.db, b.id, v2.payload)).toThrow();
    const forged = structuredClone(v2.payload);
    forged.references[0]!.proof!.allowExternal = true;
    expect(() =>
      publishStyleRevision(s.db, s.clock, a.id, { payload: forged, expectedActiveStyleRevisionId: v2.id }),
    ).toThrow();
    expect(JSON.stringify(modelStyle(v2.payload))).not.toContain(ref.revisionId);
    expect(JSON.stringify(modelStyle(v2.payload))).not.toContain(meta.license);
    const redo = { ...base, expected: v2.id };
    expect((await request(redo)).json().style.id).toBe(v2.id);
    expect((await request({ ...redo, source: upload(195) })).statusCode).toBeGreaterThanOrEqual(400);
    const v3 = (await request({ ...redo, source: upload(195), replace: ref.revisionId })).json().style;
    expect(v3.payload.references[0].revisionId).not.toBe(ref.revisionId);
    expect((await request(redo)).statusCode).toBe(409);
    const impact = styleImpact(s.db, a.id, { from: v2.id, to: v3.id });
    expect(impact.changes.map((c) => c.key)).toContain("palette");
    const v4 = (
      await request({ expected: v3.id, source: { type: "remove", id: v3.payload.references[0].revisionId } })
    ).json().style;
    expect(v4.payload.references).toHaveLength(0);
    expect(getStyleRevision(s.db, a.id, v2.id).payload).toEqual(v2.payload);
    expect(v4.payload.lighting.lightFrom).toBe("NE");
    expect(v4.payload.palette.policy).toBe("strict");
    s.db.run("INSERT INTO revision_edges VALUES (:r,:r,:p,'source',0,0)", { r: r.id, p: a.id });
    expect(() => validateStyleReferences(s.db, a.id, v2.payload)).toThrow("Circular");
  } finally {
    await api.close();
    s.cleanup();
  }
});
test("invalid PNG, external consent, corruption and extraction rollback preserve existing rules", async () => {
  const s = makeTestStudio(),
    prev = process.env.PIXELFORGE_STYLE_EXTRACTION;
  try {
    const a = createProject(s.db, s.clock, { name: "Privacy" });
    const change = (expected: string, source: unknown, opts = {}) =>
      changeReference(s, a.id, ReferenceInput.parse({ source, expected, ...opts }));
    await expect(change(a.activeStyleRevisionId!, upload(), { askVision: true })).rejects.toThrow();
    await expect(change(a.activeStyleRevisionId!, { ...upload(), png: "a".repeat(80) })).rejects.toThrow();
    await expect(analyzeReference(encodePng(createImage(12, 12)))).rejects.toThrow();
    await expect(analyzeReference(encodePng(createImage(1025, 12)))).rejects.toThrow();
    const { style } = await change(a.activeStyleRevisionId!, upload());
    const ref = style.payload.references[0]!;
    const id = ref.revisionId;
    const { origin, license, allowExternal } = meta;
    const existing = { origin, license, allowExternal, type: "revision", id };
    expect((await change(style.id, existing)).style.id).toBe(style.id);
    process.env.PIXELFORGE_STYLE_EXTRACTION = "0";
    await expect(change(style.id, upload(195))).rejects.toThrow();
    const { style: next } = await change(style.id, { type: "rules" }, { instruction: "Copper edge", lightFrom: "NW" });
    expect(next.payload.references).toEqual(style.payload.references);
    expect(next.payload.guide?.rules).toEqual(["Copper edge"]);
    delete process.env.PIXELFORGE_STYLE_EXTRACTION;
    const file = getRevision(s.db, a.id, id).files[0]!;
    await Bun.write(s.blobs.pathFor(file.sha256), new Uint8Array([1, 2]));
    await expect(change(next.id, existing)).rejects.toThrow();
  } finally {
    if (prev === undefined) delete process.env.PIXELFORGE_STYLE_EXTRACTION;
    else process.env.PIXELFORGE_STYLE_EXTRACTION = prev;
    s.cleanup();
  }
});
test("deterministic role-aware subsets, scoped extensions and full visible pixel validation", () => {
  const colors = Array.from({ length: 256 }, (_, i) => "#" + i.toString(16).padStart(2, "0").repeat(3));
  const chosen = swatches(colors, ["#ededed"], ["#dddddd"]);
  expect(chosen).toHaveLength(12);
  expect(chosen).toContain("#ededed");
  expect(chosen).toContain("#ffffff");
  expect(swatches(colors, ["#ededed"], ["#dddddd"])).toEqual(chosen);
  const payload = defaultStyle();
  payload.palette = { name: "Grey", policy: "strict", colors: colors.map((hex, index) => ({ hex, index })) };
  payload.exceptions.push({ family: "vfx", rule: "palette_extension", colors: ["#0a0c12", "#b4181c"], notes: "glow" });
  const asset = AssetRequest.parse({
    key: "bridge",
    name: "Bridge",
    profile: "prop",
    description: "iron",
    palette: ["#0a0c12", "#b4181c"],
  });
  const compile = (a: AssetRequest) =>
    compilePlan({
      intent: { assets: [a], summary: "test", questions: [] },
      style: { id: "style", digest: "stable", palette: payload.palette, payload },
      budget: { maxModelRuns: 8, maxVariants: 16, maxOutputBytes: 1024 * 1024 },
      route: () => null,
    }).slots[0]!;
  const metal = compile({ ...asset, description: "brass metal and glass", palette: undefined }).spec.styleGuide!;
  expect(metal.drawing?.ramps).toHaveLength(2);
  expect(metal.drawing?.ramps.every((x) => x.tones.every((c) => colors.includes(c)))).toBe(true);
  expect(compile(asset).blockedBy).toContain("style_conflict");
  const effect = compile({ ...asset, profile: "effect", production: "hit-effect" });
  expect(effect.blockedBy).not.toContain("style_conflict");
  expect(inspectStyle(effect.spec, chart(180, 127))?.partial).toBe(64);
  const variant = { key: "default", label: "default" };
  const picked = selectStyle(payload, "stamp", asset, variant, { policy: "strict", colors }, "project");
  expect(picked.guide.colorIndices.map((i) => colors[i])).toEqual(picked.palette.colors);
  const spec: AssetSpec = { ...effect.spec, palette: picked.palette, styleGuide: picked.guide };
  const match = inspectStyle({ ...spec, palette: { policy: "strict", colors: ["#0a0c12", "#b4181c"] } }, chart());
  expect(match).toMatchObject({ distinctColors: 2, paletteCoverage: 1, visible: 100, transparent: 44, partial: 0 });
  expect(() => inspectStyle(spec, chart())).toThrow();
  expect(inspectStyle({ ...spec, palette: { ...spec.palette, policy: "guided" } }, chart())?.outOfPalette).toBe(100);
  expect(() => inspectStyle({ ...spec, palette: { ...spec.palette, policy: "guided" } }, chart(180, 128))).toThrow();
});
