import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import type { AssetSpec } from "@/contracts/asset-plan";
import { routeEngine, lockedEngine } from "@/server/generation/engines/registry";
import { pinStill, artworkSchema, type Artwork } from "@/server/generation/engines/still-art/composition";
import { asepriteExecutable, checkAseprite } from "@/server/generation/engines/aseprite/runtime";
import { inspectComposition, pixelArtwork } from "@/server/generation/engines/still-art/inspect";

const colors = ["#a5d1e9", "#ced3f1", "#2f4661"];
const spec: AssetSpec = {
  key: "study",
  name: "test",
  description: "two tone",
  profile: "prop",
  size: 32,
  form: "still",
  variant: { key: "default", label: "default" },
  palette: { policy: "strict", colors },
};
const snap = { lightFrom: "E" as const, styleDigest: "a".repeat(64), references: ["ref-0"] };
const a: Artwork = {
  composition: {
    subject: "slab",
    feature: "tab",
    lightFrom: "E",
    recognition: "tab",
    depth: "front",
    proportions: "long",
    surface: "matte",
  },
  drawing: {
    pivot: { x: 6, y: 7 },
    materials: [{ name: "stone", base: colors[0]!, light: colors[1]!, ink: colors[2]! }],
    parts: [
      {
        name: "slab",
        role: "body",
        material: "stone",
        shapes: [
          { op: "rect", x: 3, y: 3, w: 6, h: 24, tone: "ink" },
          { op: "rect", x: 6, y: 3, w: 4, h: 24, tone: "base" },
        ],
      },
      {
        name: "tab",
        role: "detail",
        material: "stone",
        shapes: [{ op: "rect", x: 8, y: 7, w: 12, h: 5, tone: "light" }],
      },
    ],
  },
};
for (const route of ["pixelbolt", "aseprite"] as const) {
  test.skipIf(route === "aseprite" && !asepriteExecutable())(
    "enforces frozen strict palette through real " + route,
    async () => {
      const dir = mkdtempSync(path.join(os.tmpdir(), "pf-still-"));
      try {
        const runtimeVersion = route === "aseprite" ? (await checkAseprite(dir)).version : undefined;
        const choice = pinStill(routeEngine(spec, route, true), spec, snap)!;
        const engine = lockedEngine(choice, spec)!;
        const output = await engine.generate(
          {
            ...a,
            detail: { relation: "integral", marks: [{ part: "tab", x: 12, y: 9, rows: ["b.iii", "l.bl"] }] },
            engine: route,
            runtimeVersion,
            corrections: 0,
            drafts: 1,
            type: choice.stillArt!.version,
          },
          spec,
          {
            signal: AbortSignal.timeout(25000),
            workDir: dir,
            dependencies: [],
            readDependency: async () => new Uint8Array(),
          },
        );
        const raw = await sharp(output.png).ensureAlpha().raw().toBuffer();
        const used = new Set<string>();
        for (let i = 0; i < raw.length; i += 4) if (raw[i + 3]) used.add("#" + raw.subarray(i, i + 3).toString("hex"));
        for (const [x, y, color] of [
          [12, 9, colors[0]],
          [13, 9, colors[1]],
          [15, 9, colors[2]],
          [14, 10, colors[0]],
        ] as const) {
          const at = (y * 32 + x) * 4;
          expect("#" + raw.subarray(at, at + 3).toString("hex")).toBe(color!);
        }
        expect(used).toEqual(new Set(colors));
        expect(output.metadata?.composition).toMatchObject({ lightFrom: "E", subject: "slab", feature: "tab" });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    30000,
  );
}
test("invalid material and unsafe part overlap return localized feedback without filling empty space", () => {
  const schema = artworkSchema(spec, { ...snap, baseVersion: "v", version: "still-art/1" });
  const wrong = structuredClone(a);
  wrong.drawing.parts[1]!.material = "bad";
  expect(schema.safeParse(wrong).error?.issues[0]?.path.slice(0, 3)).toEqual(["drawing", "parts", 1]);
  const hidden = structuredClone(a);
  hidden.drawing.parts[1]!.shapes[0]!.w = 2;
  hidden.drawing.parts.reverse();
  const { pixels, planes } = pixelArtwork(hidden, spec);
  expect(() => inspectComposition(hidden, spec, pixels, planes)).toThrow();
});
