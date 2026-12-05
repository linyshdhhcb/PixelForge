import type { StudioConfig } from "../config";
import type { Db } from "../db/connection";
import type { Telemetry } from "../observability";
import type { BlobStore } from "../storage/blob-store";
import type { Clock } from "../util";
import { type Attempt, CancelRequestedError, type JobQueue, type JobRow } from "./queue";

export interface WorkerDeps {
  db: Db;
  clock: Clock;
  queue: JobQueue;
  blobs: BlobStore;
  config: StudioConfig;
  telemetry: Telemetry;
}

export interface HandlerContext extends WorkerDeps {
  job: JobRow;
  attempt: Attempt;
  /** Abortado quando a posse da tentativa é perdida. */
  signal: AbortSignal;
  /** Pasta exclusiva da tentativa em `staging/<job>/<attempt>/`. */
  workDir: string;
  /** Lança se a posse foi perdida ou se o artista pediu cancelamento. */
  checkpoint(): void;
}

export type JobHandler = (ctx: HandlerContext) => Promise<void>;

export function makeCheckpoint(queue: JobQueue, attempt: Attempt, signal: AbortSignal) {
  return () => {
    if (signal.aborted) throw signal.reason;
    if (queue.isCancelRequested(attempt.jobId)) throw new CancelRequestedError(attempt.jobId);
  };
}
