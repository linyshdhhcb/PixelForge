import { thumbnailCues, thumbnailFeedback } from "./readability";
import { featureMetrics, focusFeedback, worsensFocus, expandDetails } from "./detail";
import { updateParts } from "./composition";
import sharp from "sharp";
import { stillProof } from "./review-sheet";
import { expect, test } from "bun:test";
import type { AssetSpec, StillArtSnapshot } from "@/contracts/asset-plan";
import { artworkSchema, compositionGuidance, eligible, pinStill, type Artwork } from "./composition";
import { inspectComposition, pixelArtwork } from "./inspect";
import { routeEngine, lockedEngine } from "../registry";
import { slotCacheKey } from "../../production-cache";

const spec: AssetSpec = {
  key: "sample",
  name: "container",
  description: "hollow",
  profile: "prop",
  size: 32,
  form: "still",
  palette: { policy: "strict", colors: ["#232338", "#b2b2d2", "#fefefe"] },
  variant: { key: "default", label: "default" },
};
const original = routeEngine(spec, "pixelbolt")!;
const snapshot: StillArtSnapshot = {
  version: "still-art/1",
  baseVersion: original.version,
  lightFrom: "SE",
  styleDigest: "abc",
  references: ["ref"],
};
const art: Artwork = {
  composition: {
    subject: "base",
    feature: "rivet",
    recognition: "ring with a rivet",
    proportions: "central opening",
    depth: "rivet in front",
    surface: "metal",
    lightFrom: "SE",
    exceptions: ["aperture", "detached"],
  },
  drawing: {
    pivot: { x: 3, y: 3 },
    materials: [{ name: "shell", base: "#232338", light: "#b2b2d2", accent: "#fefefe" }],
    parts: [
      {
        name: "base",
        role: "body",
        material: "shell",
        shapes: [
          { op: "rect", x: 2, y: 2, w: 26, h: 4, tone: "base" },
          { op: "rect", x: 2, y: 26, w: 26, h: 4, tone: "light" },
          { op: "rect", x: 2, y: 2, w: 4, h: 26, tone: "base" },
          { op: "rect", x: 26, y: 2, w: 4, h: 28, tone: "light" },
        ],
      },
      {
        name: "rivet",
        role: "detail",
        material: "shell",
        shapes: [{ op: "rect", x: 3, y: 3, w: 2, h: 2, tone: "accent" }],
      },
    ],
  },
};
const schema = artworkSchema(spec, snapshot);
test("hollow subject, reversed light and strict colors survive a real Pixelbolt composition", () => {
  const item = schema.parse(art);
  expect(compositionGuidance(spec, snapshot)).toContain("SE");
  const { pixels, planes } = pixelArtwork(item, spec);
  expect(pixels[(16 * 32 + 16) * 4 + 3]).toBe(0);
  const d = inspectComposition(item, spec, pixels, planes);
  expect(d.subjectArea).toBeGreaterThan(0);
  expect(d.parts[1]!.visible).toBe(4);
  expect(eligible({ ...spec, size: 16 })).toBeFalse();
  expect(eligible({ ...spec, form: "clip" })).toBeFalse();
  expect(eligible({ ...spec, profile: "ui", production: "button" })).toBeFalse();
});
test("shape errors identify exact fields and reject unapproved colors", () => {
  const broken = structuredClone(art);
  broken.drawing.parts[1]!.shapes[0]!.x = 31;
  broken.drawing.materials[0]!.accent = "#ff0000";
  broken.composition.lightFrom = "NW";
  const issues = schema.safeParse(broken).error!.issues.map((e) => e.path.join("."));
  expect(issues).toContain("drawing.parts.1.shapes.0");
  expect(issues).toContain("drawing.materials.0");
  expect(issues).toContain("composition.lightFrom");
});
test("a buried identifier is rejected locally, detached pixels only warn", () => {
  const a = structuredClone(art);
  a.drawing.parts.reverse();
  const output = pixelArtwork(a, spec);
  try {
    inspectComposition(a, spec, output.pixels, output.planes);
    throw Error("missed occlusion");
  } catch (e) {
    expect(e).toMatchObject({ part: "rivet", codeId: "covered_part" });
  }
  a.drawing.parts[0]!.shapes[0]!.x = 12;
  a.drawing.parts[0]!.shapes[0]!.y = 12;
  const detached = pixelArtwork(a, spec);
  expect(inspectComposition(a, spec, detached.pixels, detached.planes).warnings).toContain("separate_clusters");
});
test("version, reference and lighting snapshots separate cached deliveries", () => {
  const current = pinStill(original, spec, snapshot)!;
  const key = (engine: typeof original) =>
    slotCacheKey({ engine, digest: "shared" } as never, { planner: { id: "test", fingerprint: "a" }, locale: "en" });
  expect(key(original)).not.toEqual(key(current));
  expect(key(current)).not.toEqual(key(pinStill(original, spec, { ...snapshot, lightFrom: "NW" })!));
  expect(key(current)).not.toEqual(key(pinStill(original, spec, { ...snapshot, references: ["other"] })!));
  expect(lockedEngine(original, spec)?.version).toBe(original.version);
  for (const v of ["still-art/2", "still-art/3", "still-art/4"] as const) {
    const previous = {
      ...current,
      version: original.version + "+structure." + v.split("/")[1],
      stillArt: { ...current.stillArt!, version: v },
    };
    expect(lockedEngine(previous, spec)?.version).toBe(previous.version);
    expect(key(current)).not.toEqual(key(previous));
  }
  expect(lockedEngine(current, spec)?.version).toBe(current.version);
});
test("reference colors allow invented ramps while strict palettes and the old edition stay pinned", () => {
  const guided: AssetSpec = { ...spec, palette: { policy: "guided", colors: spec.palette.colors } };
  const current = pinStill(original, guided, snapshot)!;
  expect(current.stillArt?.version).toEqual("still-art/5");
  expect(compositionGuidance(guided, current.stillArt!)).toContain("optional style references");
  expect(compositionGuidance(guided, current.stillArt!)).not.toContain("Strict palette");
  expect(compositionGuidance(spec, current.stillArt!)).not.toContain("optional style references");
  expect(compositionGuidance(guided, snapshot)).toContain("Strict palette:");
  const v1 = { ...current, version: original.version + "+structure.1", stillArt: snapshot };
  expect(lockedEngine(v1, spec)?.version).toEqual(v1.version);
  expect(lockedEngine({ ...v1, version: current.version }, spec)).toBeUndefined();
  const edit = structuredClone(art);
  edit.detail = { relation: "integral" };
  edit.drawing.materials[0]!.light = "#202030";
  expect(artworkSchema(spec, current.stillArt!).safeParse(edit).success).toBeFalse();
  const input = artworkSchema(guided, current.stillArt!).parse(edit);
  const { pixels, planes } = pixelArtwork(input, guided);
  const flags = inspectComposition(input, guided, pixels, planes, true).warnings;
  expect(flags).toContain("light_not_brighter.shell");
  expect(flags).toContain("check_on_dark.base");
  expect(inspectComposition(input, guided, pixels, planes).warnings).not.toContain("light_not_brighter.shell");
});
test("both game scale proofs keep original colors and nearest-neighbor edges against both backgrounds", async () => {
  for (const size of [32, 64]) {
    const data = Buffer.alloc(size * size * 4);
    data.fill(Buffer.from([213, 44, 128, 255]), 0, 4);
    const png = await sharp(data, { raw: { width: size, height: size, channels: 4 } })
      .png()
      .toBuffer();
    const { data: frame, info } = await sharp(await stillProof(png, size))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const at = (x: number, y: number) =>
      frame.subarray((y * info.width + x) * 3, (y * info.width + x + 1) * 3).toString("hex");
    for (const [offset, bg] of [
      [0, "1d2436"],
      [352, "eee9de"],
    ] as const) {
      expect(at(offset + 38 - size / 2, 140 - size / 2)).toBe("d52c80");
      expect(at(offset + 39 - size / 2, 140 - size / 2)).toBe(bg);
      const left = offset + 216 - 2 * size,
        top = 140 - 2 * size;
      expect(at(left + 3, top + 3)).toBe("d52c80");
      expect(at(left + 4, top + 3)).toBe(bg);
    }
  }
});
test("feature occlusion is measured on the final layer stack without penalizing disconnected accents", () => {
  const plane = (...cells: number[]) => {
    const bytes = new Uint8Array(8 * 8 * 4);
    for (const cell of cells) bytes[cell * 4 + 3] = 255;
    return bytes;
  };
  const stack = [plane(0, 9, 18, 27, 36, 45), plane(0, 9, 18, 27, 36, 45, 7)];
  const read = (top: Uint8Array) => featureMetrics([...stack, top], ["support", "cue", "cap"], 1, 8);
  const before = read(plane()),
    after = read(plane(18, 27));
  expect(before).toMatchObject({ fragments: 2, split: 0, shown: 7, supported: 6, largestVisible: 6 });
  expect(after).toMatchObject({ occluder: "cap", split: 1, occluded: 2, fragments: 3, shown: 5 });
  expect(focusFeedback(after, "moving").join(" ")).toContain("cap");
  expect(worsensFocus(before, after, "moving")).toBeTrue();
  expect(worsensFocus(after, before, "moving")).toBeFalse();
  expect(worsensFocus(before, after, "opening")).toBeFalse();
  expect(focusFeedback(before, "coating").join(" ")).toContain("support");
});
test("local grid validation checks the named layer, defined tones, bounds and drawing budget", () => {
  const v = pinStill(original, spec, snapshot)!.stillArt!;
  const grid = { part: "rivet", x: 2, y: 2, rows: ["bl.b", ".ab"] };
  const withMark = (change: Partial<typeof grid>) => ({
    ...art,
    detail: { relation: "integral" as const, marks: [{ ...grid, ...change }] },
  });
  const schema = artworkSchema(spec, v);
  const input = withMark({});
  expect(schema.safeParse(input).success).toBeTrue();
  expect(artworkSchema(spec, snapshot).safeParse(input).success).toBeFalse();
  for (const change of [
    { part: "absent" },
    { x: 31 },
    { y: 31 },
    { rows: ["s"] },
    { rows: [".."] },
    { rows: ["?"] },
    { rows: Array(20).fill("bl".repeat(10)) },
  ]) {
    const r = schema.safeParse(withMark(change));
    expect(r.error?.issues[0]?.path.slice(0, 3)).toEqual(["detail", "marks", 0]);
  }
  const full = expandDetails(input.drawing, input.detail, 32);
  expect(full.parts[1]!.shapes.length).toBeGreaterThan(1);
  expect(art.drawing.parts[1]!.shapes).toHaveLength(1);
  const changed = { ...input.drawing.parts[1]!, role: "body" as const };
  const revised = updateParts(input, [changed])!;
  expect(revised.drawing.parts[0]).toBe(art.drawing.parts[0]!);
  expect(revised.detail).toBe(input.detail);
  expect(updateParts(input, [changed, changed])).toBeUndefined();
  expect(updateParts(input, [{ ...changed, name: "unknown" }])).toBeUndefined();
});
test("thumbnail feedback locates thin supports without filling a gap or reacting to layer seams", () => {
  const n = 32;
  const pixels = Buffer.alloc(4 * n * n);
  const owners = new Int8Array(n * n);
  function paint(width: number) {
    for (let y = 4; y < 20; y++)
      for (let x = 5; x < 5 + width; x++) {
        const k = y * n + x;
        pixels.fill(255, k * 4, k * 4 + 4);
        owners[k] = x === 5 ? 0 : 1;
      }
  }
  paint(2);
  const before = Buffer.from(pixels);
  const report = () => thumbnailCues(pixels, n, owners, ["edge", "brace"]);
  expect(report().narrow).toBe(32);
  expect(thumbnailFeedback(report())).toContain("brace [6,4,6,19]");
  expect(pixels).toEqual(before);
  paint(4);
  expect(report().narrow).toBe(0);
  expect(thumbnailFeedback(report())).toBe("");
});
test("surface checks preserve intentional texture, use diagonal neighbors and respect typed-array offsets", () => {
  const n = 16;
  const buf = Buffer.alloc(n * n * 4 + 32).subarray(16, 16 + n * n * 4);
  const owners = new Int8Array(n * n);
  const report = () => thumbnailCues(buf, n, owners, ["patina"], "patina");
  for (let x = 0; x < 12; x += 2) buf.fill(255, x * 4, x * 4 + 4);
  expect(report().texture?.isolated).toBe(6);
  expect(thumbnailFeedback(report())).toContain("patina");
  for (let x = 0; x < 12; x += 2) buf.fill(255, (n + x + 1) * 4, (n + x + 2) * 4);
  expect(report().texture?.isolated).toBe(0);
  expect(thumbnailFeedback(report())).toBe("");
  expect(thumbnailCues(buf, n, owners, ["patina"]).texture).toBeUndefined();
});
test("thumbnail guidance only affects the new drawing contract", () => {
  const latest = compositionGuidance(spec, { ...snapshot, version: "still-art/5" });
  const old = compositionGuidance(spec, { ...snapshot, version: "still-art/4" });
  expect(latest).toContain("two-pixel midtone");
  expect(old).not.toContain("two-pixel midtone");
  expect(old).toContain("detail.marks");
});
