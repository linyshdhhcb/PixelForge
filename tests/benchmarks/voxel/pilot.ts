// Opt-in paid benchmark. One isolated call per selected subject. Never run during unit tests.
import { mkdir, writeFile } from "node:fs/promises";
import { activePlannerModel } from "@/agent/pi-session";
import { runObserved } from "@/server/observability";
import { makeTestStudio } from "@/server/testing";
import { DomainFailure } from "@/server/errors";
import { designVoxels } from "@/server/generation/engines/voxel/recipe";
import { compileVoxels } from "@/server/generation/engines/voxel/grid";
import { cases, palette } from "./cases";
import { pilotPreview } from "./preview";

const feedback = process.env.VOXEL_FEEDBACK;
const selected = process.argv.slice(2);
if (feedback && selected.length !== 1) throw Error("Only one subject can receive specific review feedback");
if (!selected.length || selected.some(s => !/^(?:[1-9]|10)$/.test(s))) throw Error("Choose a test number 1-10");
const folder = "artifacts/qa/voxel/pilot";
await mkdir(folder, { recursive: true });
for (const id of selected) {
  const i = Number(id) - 1;
  const prefix = folder + "/A" + id + (feedback ? "-r" : "");
  const studio = makeTestStudio();
  const start = performance.now();
  try {
    if (await Bun.file(prefix + ".json").exists()) throw Error("Output exists");
    const recipe = await runObserved(studio.telemetry, "agent", {}, () => designVoxels({
      grid: i < 6 ? 32 : 48, subject: cases[i]![0], palette, ...(feedback && { style: [feedback] }),
    }, {dataDir: studio.config.paths.dataDir, signal: AbortSignal.timeout(90_000)}));
    const { data, occupied, components } = compileVoxels(recipe);
    const png = await pilotPreview(data, recipe.grid, palette, i < 6 ? 64 : 128);
    const usage = studio.db.all("SELECT attributes_json FROM observability_events WHERE name='model.session'");
    const metrics = {id, occupied, components, ms: Math.round(performance.now()-start), model: activePlannerModel().id, usage};
    await writeFile(prefix + ".json", JSON.stringify({metrics, recipe}), {flag:"wx"});
    await writeFile(prefix + ".png", png, {flag:"wx"});
    console.log(metrics);
  } catch (e) {
    console.error(id, e instanceof DomainFailure ? [e.code,e.details?.failureKind,e.details?.providerStatus,e.details?.submissionAttempts,e.details?.reason] : (e as Error).name);
    process.exitCode=1;
    if (!(e instanceof DomainFailure) || !e.details?.submissionAttempts) break;
  } finally { studio.cleanup(); }
}
