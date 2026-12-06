import { expect, test } from "bun:test";
import { createProject } from "../catalog/projects";
import { DomainFailure } from "../errors";
import { makeTestStudio } from "../testing";
import { jobView } from "../services";
import { batchExecutionTiming } from "./execution-time";

test("stores elapsed attempts, excluding initial queue time, retry delay and time after lease expiry", () => {
  const studio = makeTestStudio();
  const { db, clock, queue } = studio;
  const { id: projectId } = createProject(db, clock, { name: "Timed project" });
  const { job } = queue.enqueue({ projectId, kind: "generation", request: {}, idempotencyKey: "time" });
  try {
    const read = () => jobView(studio, queue.getForProject(projectId, job.id)).execution;
    expect(read()).toEqual({ durationMs: null, activeSince: null });
    clock.advance(5000);
    const { attempt: first } = queue.claim("worker-a")!;
    expect(read().activeSince).toBe(clock.now().toISOString());
    clock.advance(1042);
    queue.fail(first, new DomainFailure("internal", "Retry fixture"), { retryable: true });
    expect(read()).toEqual({ durationMs: 1042, activeSince: null });
    clock.advance(60000);
    expect(read().durationMs).toBe(1042);
    queue.claim("worker-b");
    clock.advance(queue.options.leaseMs + 60000);
    const { attempt: third } = queue.claim("worker-c")!;
    expect(read().durationMs).toBe(31042);
    clock.advance(257);
    queue.succeed(third, () => ({}));
    expect(read()).toEqual({ durationMs: 31299, activeSince: null });
    expect(db.all("SELECT execution_duration_ms FROM job_attempts WHERE job_id=:job ORDER BY number", { job: job.id }))
      .toEqual([1042, 30000, 257].map(execution_duration_ms => ({ execution_duration_ms })));
  } finally { studio.cleanup(); }
});

test("computes batch wall time from concurrent children without double-counting overlaps", () => {
  const first = { execution_started_at: "2026-12-06T12:00:00.100Z", execution_ended_at: "2026-12-06T12:00:10.000Z",
    execution_duration_ms: 9900, active_since: null, lease_expires_at: null };
  const second = { ...first, execution_started_at: "2026-12-06T12:00:00.500Z", execution_ended_at: "2026-12-06T12:00:12.321Z" };
  expect(batchExecutionTiming([first, second], "succeeded")).toEqual({ durationMs: 12221, activeSince: null });
  expect(batchExecutionTiming([first, second], "running")).toEqual({ durationMs: 0, activeSince: first.execution_started_at });
});
