import { z } from "zod";

export const LogLevel = z.enum(["info", "warn", "error"]);
export const LogSource = z.enum(["api", "agent", "worker", "system"]);
export const tracePattern = /^[0-9a-f]{32}$/;
export const LogFilter = z.strictObject({
  traceId: z.string().regex(tracePattern).optional(),
  requestId: z.string().regex(tracePattern).optional(),
  jobId: z.string().regex(/^job_[A-Za-z0-9]+$/).max(96).optional(),
  level: LogLevel.optional(),
  source: LogSource.optional(),
  before: z.coerce.number().int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type LogFilter = z.infer<typeof LogFilter>;

export type EventFields = {
  traceId: string;
  requestId?: string;
  projectId?: string;
  planId?: string;
  jobId?: string;
  attemptId?: string;
  batchId?: string;
  workerId?: string;
  slotId?: string;
};

export type Observation = EventFields & {
  version: 1;
  occurredAt: string;
  level: z.infer<typeof LogLevel>;
  name: string;
  source: z.infer<typeof LogSource>;
  durationMs?: number;
  attributes: Record<string, string | number | boolean>;
};

export type ObservationPage = { entries: (Observation & { id: number })[]; nextBefore: number | null };
export type Diagnostics = {
  windowMinutes: number;
  queue: { queued: number; running: number; attention: number; oldestWaitMs: number };
  worker: { online: boolean; active: number };
  retention: { days: number; maxEvents: number };
  recent: { errors: number; api: TimingSummary; model: TimingSummary; jobs: TimingSummary };
  signals: Array<"worker_unavailable" | "queue_waiting" | "recent_failures" | "jobs_need_attention">;
};
export type TimingSummary = { count: number; p95Ms: number | null; averageMs: number | null };
