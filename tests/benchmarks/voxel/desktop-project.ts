// A clean, disposable desktop profile with one independently reproducible, approved revision.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PlanBrief } from "@/contracts/asset-plan";
import { createProject } from "@/server/catalog/catalog";
import { loadConfig } from "@/server/config";
import { migrate } from "@/server/db/migrate";
import { voxelSectionEngine } from "@/server/generation/engines/voxel/engine";
import { createAssetPlan, readRun, requestPlanRun } from "@/server/generation/planning/asset-harness";
import { JobRunner } from "@/server/jobs/runner";
import { openStudio } from "@/server/studio";
import {drawSections} from "@/server/generation/engines/voxel/sections";

const home = mkdtempSync(join(tmpdir(), "pf-desktop-voxel-"));
const config = loadConfig({ PIXELFORGE_DATA_DIR: join(home,"data"), PIXELFORGE_LOG_DIR: join(home,"logs"),
  NODE_ENV:"test", PIXELFORGE_MIN_FREE_BYTES:"0" });
process.env.PIXELFORGE_VOXEL = "1";
process.env.OPENAI_BASE_URL = "http://127.0.0.1:9";
process.env.OPENAI_MODEL = "offline-voxel";
delete process.env.OPENAI_API_KEY;
const studio = openStudio({ config, skipMigrationCheck:true });
const prepare = voxelSectionEngine.prepare;
try {
  migrate(studio.db);
  const project = createProject(studio.db,studio.clock,{name:"Voxel QA"});
  const {recipe} = await drawSections({height:18,code:
    "def section(z):\n    fill(4,7,24,18,0,2)\n    if z in (1,10,16): fill(4,7,24,18,1,2)"},
    32,["#603820","#eead44"]);
  const brief = PlanBrief.parse({prompt:"Oak chest", locale:"en", palette:recipe.palette, voxel:{grid:32,cellPx:64}});
  const {planId,plan} = await createAssetPlan(studio,project.id,brief,{summary:"One chest",
    assets:[{key:"chest",name:"Oak chest",description:"A wooden chest with brass hardware",profile:"prop",production:"voxel-static"}]});
  voxelSectionEngine.prepare = async () => recipe;
  const {job} = requestPlanRun(studio,project.id,{planId,digest:plan.digest,slotIds:[plan.slots[0]!.id]},"desktop-voxel-smoke");
  await new JobRunner(studio,{workerId:"voxel-smoke",heartbeatMs:5_000}).runOnce();
  const result=readRun(studio,project.id,job.id);
  assert.equal(result.job.state,"succeeded");
  const artifact = result.slots[0]!.artifact!;
  console.log(JSON.stringify({home,project:project.id,artifact}));
} finally {
  voxelSectionEngine.prepare = prepare;
  studio.db.close();
}
