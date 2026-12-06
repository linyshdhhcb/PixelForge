import type { ExecutionTiming } from "@/contracts/execution-timing";
import type { Db } from "../db/connection";

export type JobExecutionRow = {
  execution_duration_ms: number;
  execution_started_at: string | null;
  execution_ended_at: string | null;
  active_since: string | null;
  lease_expires_at: string | null;
};

export const executionColumns = `j.execution_duration_ms, j.execution_started_at, j.execution_ended_at,
  a.started_at AS active_since, a.lease_expires_at`;
export const activeAttempt = `LEFT JOIN job_attempts a ON a.id = j.current_attempt_id
  AND j.state = 'running' AND a.finished_at IS NULL`;

export function jobExecutionTiming(row?: JobExecutionRow): ExecutionTiming {
  return {
    durationMs: row?.execution_started_at ? row.execution_duration_ms : null,
    activeSince: row?.active_since ?? null,
    ...(row?.lease_expires_at && { activeUntil: row.lease_expires_at }),
  };
}

export function readJobExecution(db: Db, id: string): ExecutionTiming {
  return jobExecutionTiming(db.get<JobExecutionRow>(`SELECT ${executionColumns} FROM jobs j ${activeAttempt} WHERE j.id = :id`, { id }));
}

export function batchExecutionTiming(jobs: JobExecutionRow[], state: string): ExecutionTiming {
  let start: string | null = null;
  let end: string | null = null;
  for (const job of jobs) {
    const { execution_started_at, execution_ended_at } = job;
    if (execution_started_at && (!start || execution_started_at < start)) start = execution_started_at;
    if (execution_ended_at && (!end || execution_ended_at > end)) end = execution_ended_at;
  }
  if (!start) return { durationMs: null, activeSince: null };
  if (state === "queued" || state === "running" || jobs.some(job => job.active_since)) {
    return { durationMs: 0, activeSince: start };
  }
  return { durationMs: end ? Math.max(0, Date.parse(end) - Date.parse(start)) : null, activeSince: null };
}
