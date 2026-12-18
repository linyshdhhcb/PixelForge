import path from "node:path";
import { openStudio } from "@/server/studio";
import { JobRunner } from "@/server/jobs/runner";
import { DomainFailure } from "@/server/errors";
import { ensure } from "../../benchmarks/bench/base";
const stage = Bun.argv[2],
  dir = path.resolve(process.env.PIXELFORGE_DATA_DIR!);
ensure(
  path.basename(dir) === "local-data" && path.resolve(dir, "../..") === path.resolve("artifacts/qa/asset-quality/08"),
  "isolation",
);
const studio = openStudio({ queue: { leaseMs: 6000 } });
const record = studio.db.get<{ id: string }>("SELECT job_id AS id FROM revision_sets ORDER BY rowid DESC LIMIT 1")!;
const put = studio.blobs.putBytes.bind(studio.blobs);
studio.blobs.putBytes = async (...args) => {
  const count = studio.queue.parts(record.id).filter((t) => t.processed_json && t.part_key.startsWith("rev_")).length;
  if (stage === "interrupt" && count >= 3) {
    console.log("worker interrupted after", count);
    process.exit(86);
  }
  const b = Buffer.from(args[0]);
  if (stage !== "resume" && b.length > 24 && b[0] === 137 && b.readUInt32BE(16) === 64 && b.readUInt32BE(20) === 64)
    throw new DomainFailure("validation_failed", "Injected upstream failure in isolated QA.");
  return put(...args);
};
const runner = new JobRunner(studio, { workerId: "sets-" + stage, heartbeatMs: 1400 });
while (["queued", "running"].includes(studio.queue.get(record.id)!.state)) {
  if (!(await runner.runOnce())) await Bun.sleep(300);
}
console.log(stage, studio.queue.get(record.id)!.state, studio.queue.get(record.id)!.error_json?.slice(0, 300));
studio.db.close();
