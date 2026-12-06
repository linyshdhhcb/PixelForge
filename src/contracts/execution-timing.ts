/** Completed milliseconds plus the start of the current live interval, if any. */
export type ExecutionTiming = { durationMs: number | null; activeSince: string | null; activeUntil?: string };
