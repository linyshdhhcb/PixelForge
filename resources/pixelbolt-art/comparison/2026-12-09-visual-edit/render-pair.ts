import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import assert from "node:assert/strict";
import { ArtRecipe } from "@/contracts/pixelbolt-recipe";
import { lockedEngine, routeEngine } from "@/server/generation/engines/registry";

const [source, edit] = process.argv.slice(2);
if (!source || !edit) throw new Error("Usage: bun render-pair.ts SOURCE_DIRECTORY EDIT_DIRECTORY");
const { spec, engine: version } = await Bun.file(path.join(source, "result.json")).json();
const original = await Bun.file(path.join(source, "recipe.json")).json();
const revised = await Bun.file(path.join(edit, "recipe.json")).json();
const before = ArtRecipe.parse(original.drawing), after = ArtRecipe.parse(revised.drawing);
assert.equal(spec.form, "still");
assert.deepEqual(after.anchor, before.anchor);
const palette = new Set(before.ops.map(op => op.color));
assert(after.ops.every(op => palette.has(op.color)));
const choice = routeEngine(spec);
assert(choice);
const engine = lockedEngine({ ...choice, version }, spec);
assert(engine);
const context = { workDir: edit, signal: AbortSignal.timeout(10000), dependencies: [],
  readDependency: async () => { throw new Error("Expected a standalone still"); } };
const baseline = await engine.generate(original, spec, context);
assert(Buffer.from(baseline.png).equals(await readFile(path.join(source, "asset.png"))), "Baseline reproduction mismatch");
const candidate = await engine.generate(revised, spec, context);
assert(!Buffer.from(candidate.png).equals(Buffer.from(baseline.png)), "No visible edit");
await writeFile(path.join(edit, "asset.png"), candidate.png);
