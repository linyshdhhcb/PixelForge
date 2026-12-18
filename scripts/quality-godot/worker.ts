import path from "node:path";
import { openStudio } from "@/server/studio";
import { JobRunner } from "@/server/jobs/runner";
const s = openStudio();
if (path.resolve(s.config.paths.dataDir) !== path.resolve("artifacts/qa/asset-quality/10/local-data"))
  throw Error("QA only");
const runner = new JobRunner(s, { workerId: "qa-godot", heartbeatMs: 2000 });
while (true) {
  if (!(await runner.runOnce(true))) await Bun.sleep(200);
}
