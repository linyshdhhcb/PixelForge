// Compare different authors on exactly the same saved first drawing.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { activePlannerModel } from "@/agent/pi-session";
import { ArtRecipe } from "@/contracts/pixelbolt-recipe";
import { planArt, renderArt } from "@/server/generation/engines/pixelbolt/pixelbolt-art";
import { routeEngine } from "@/server/generation/engines/registry";
import { draftProvider, freezeExecution, readSettings, type Execution } from "@/server/runtime-settings";
import { acpTimeouts } from "@/server/config";
import { DomainFailure } from "@/server/errors";
import { openStudio } from "@/server/studio";

const [source, destination, author] = process.argv.slice(2);
if (!source || !destination || (author && !["--chat", "--acp"].includes(author))) {
  throw Error("Usage: bun review-existing.ts SOURCE_DIRECTORY --check|NEW_OUTPUT_DIRECTORY [--chat|--acp]");
}
const { spec } = await Bun.file(path.join(source, "result.json")).json();
const original = await Bun.file(path.join(source, "recipe.json")).json();
const seed = ArtRecipe.parse(original.drawing);
const choice = routeEngine(spec);
assert(choice && choice.version.endsWith("+agent-art.3") && seed.ops.length <= 24, "Expected a standalone still with at most 24 operations");
const originalPng = Buffer.from(renderArt(original, spec).png);
assert(originalPng.equals(Buffer.from(await Bun.file(path.join(source, "asset.png")).arrayBuffer())), "Baseline mismatch");
const baseline = createHash("sha256").update(originalPng).digest("hex");
if (destination === "--check") {
  console.log(spec.name, baseline);
} else {
  await mkdir(destination); // Never overwrite a previous trial.
  const studio = openStudio();
  try {
    const execution: Execution = author === "--chat"
      ? { production: "agent", agent: { mode: "builtin" }, chat: draftProvider(studio, "chat") }
      : author === "--acp" ? { production: "agent", agent: readSettings(studio).agent } : freezeExecution(studio).execution;
    if (author === "--acp") assert(execution.agent.mode === "local", "Select an ACP agent first");
    const model = activePlannerModel(execution);
    const recipe = await planArt(spec, { execution, dataDir: studio.config.paths.dataDir, locale: "zh-CN",
      signal: AbortSignal.timeout(execution.agent.mode === "local" ? acpTimeouts().maxMs + 10000 : 150000) }, "visual", seed);
    assert("originalDrawing" in recipe);
    assert.deepEqual(JSON.parse(JSON.stringify(recipe.originalDrawing)), seed);
    if (recipe.draftsReviewed !== 2) {
      await Bun.write(path.join(destination, "result.json"), JSON.stringify({ spec, engine: choice.version, model, baseline,
        status: "no_valid_review", draftsReviewed: recipe.draftsReviewed }, null, 2));
      process.exitCode = 1;
    } else {
      const art = renderArt(recipe, spec);
      await Bun.write(path.join(destination, "asset.png"), art.png);
      await Bun.write(path.join(destination, "recipe.json"), JSON.stringify(recipe));
      await Bun.write(path.join(destination, "result.json"), JSON.stringify({ spec, engine: choice.version, model,
        baseline, draftsReviewed: recipe.draftsReviewed, samePixels: originalPng.equals(Buffer.from(art.png)) }, null, 2));
    }
  } catch (error) {
    await Bun.write(path.join(destination, "result.json"), JSON.stringify({ spec, baseline, status: "failed",
      code: error instanceof DomainFailure ? error.code : "review_error",
      failureKind: error instanceof DomainFailure ? error.details?.failureKind : undefined }, null, 2));
    process.exitCode = 1;
  } finally { studio.db.close(); }
}
