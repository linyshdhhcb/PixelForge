import type { PlanIR } from "@/contracts/asset-plan";
import type { RetryBudget } from "@/contracts/project-workspace";
import type { Db } from "../db/connection";
import { DomainFailure } from "../errors";
import { parseJson } from "../util";
import type { JobRow } from "./queue";

export function remainingRetryBudget(db: Db, job: Pick<JobRow, "id" | "project_id" | "request_json" | "additional_model_runs">): RetryBudget | null {
  const request = parseJson<{ type: string; planId: string; modelRuns: number; slots: string[] }>(job.request_json);
  if (request?.type !== "asset-plan/1") return null;
  const plan = db.get<{ plan_json: string }>("SELECT plan_json FROM asset_plans WHERE id=:plan AND project_id=:project",
    { plan: request.planId, project: job.project_id });
  if (!plan) return null;
  const selected = new Set(request.slots);
  const parts = db.all<{ part_key: string; submit_count: number; processed_json: string | null }>(
    "SELECT part_key, submit_count, processed_json FROM job_parts WHERE job_id=:job", { job: job.id });
  const checkpoints = new Map(parts.map(part => [part.part_key, parseJson<{ recipe?: unknown; output?: unknown }>(part.processed_json)]));
  let unfinished = 0;
  let needed = 0;
  for (const slot of JSON.parse(plan.plan_json).slots as PlanIR["slots"]) {
    if (!selected.has(slot.id) || checkpoints.get(slot.id)?.output) continue;
    unfinished++;
    if (!checkpoints.get(slot.id)?.recipe) needed += slot.engine?.modelRuns ?? 0;
  }
  const spent = parts.reduce((sum, part) => sum + part.submit_count, 0);
  const limit = request.modelRuns + job.additional_model_runs;
  return { unfinished, spent, limit, additional: Math.max(0, needed - Math.max(0, limit - spent)) };
}

export function assertRetryBudget(additional: number, approved: number) {
  if (additional > approved) {
    throw new DomainFailure("budget_exceeded", "Resuming the unfinished variants requires additional model calls.",
      { reason: "model_run_budget_exhausted", additionalModelRuns: additional });
  }
  if (additional !== approved) {
    throw new DomainFailure("revision_conflict", "The recovery budget changed. Refresh the status before retrying.");
  }
}
