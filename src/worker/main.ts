import { randomUUID } from "node:crypto";
import { runReleaseProduction } from "@/server/release/release-service";
import { JobRunner, reconcileStaging } from "@/server/jobs/runner";
import { errorCode, newTraceId } from "@/server/observability";
import { openStudio } from "@/server/studio";
import { iso } from "@/server/util";

const studio = openStudio();
const { telemetry } = studio;
telemetry.enableProcessLogging(studio.config.logDirectory, "worker");
const workerId = "worker-" + randomUUID();
const fields = { traceId: newTraceId(), workerId };
const runner = new JobRunner(studio, { workerId, heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3) });

studio.db.run("DELETE FROM worker_heartbeats WHERE last_seen_at < :cutoff", { cutoff: iso(new Date(Date.now() - 86_400_000)) });
runner.registerHeartbeat(process.pid);
const beat = setInterval(() => {
  try {
    runner.beat();
    telemetry.maintain();
  } catch (error) {
    telemetry.write("worker", "worker.loop_failed", fields, { code: errorCode(error), reason: "heartbeat" }, "error");
  }
}, 5_000);
const removed = await reconcileStaging(studio);
telemetry.write("worker", "worker.started", fields, { removed });

const stop = new AbortController();
const shutdown = () => {
  if (stop.signal.aborted) {
    telemetry.write("worker", "worker.shutdown", fields, { reason: "forced" }, "warn");
    process.exit(1);
  }
  telemetry.write("worker", "worker.shutdown", fields, { reason: "shutdown" });
  stop.abort();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await Promise.all([runner.loop(stop.signal), runReleaseProduction(studio, workerId, stop.signal)]);
clearInterval(beat);
studio.db.run("DELETE FROM worker_heartbeats WHERE worker_id = :w", { w: workerId });
telemetry.write("worker", "worker.stopped", fields);
studio.db.close();
