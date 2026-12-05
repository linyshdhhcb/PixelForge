import { Database } from "bun:sqlite";
import { z } from "zod";
import { resolvePaths } from "../src/server/config";

const duration = z.number().finite().nonnegative();
const evidence = z.strictObject({
  participants: z.array(z.strictObject({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/),
    locale: z.enum(["zh-CN", "en"]),
    completed: z.boolean(),
    stoppedAt: z.enum(["brief", "plan", "generation", "quality", "preview", "download", "opened"]),
    elapsedMs: duration,
  })).default([]),
  requests: z.array(z.strictObject({
    planId: z.string().regex(/^apn_[a-z0-9]+$/).nullable(),
    group: z.enum(["static_prop", "character_animation", "effect", "tile", "scene", "other"]),
    planningMs: duration,
    downloadMs: duration.nullable(),
    modelCost: z.strictObject({ currency: z.string().regex(/^[A-Z]{3}$/), amount: duration }).nullable(),
  })).default([]),
});

type Sample = z.infer<typeof evidence>["requests"][number] & {
  state: string;
  valid: boolean;
  firstPreviewMs: number | null;
  generationMs: number | null;
};

function p90(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(values.length * 0.9) - 1] ?? null;
}

const [evidencePath, ...dataDirs] = process.argv.slice(2);
if (!evidencePath || !dataDirs.length) {
  throw new Error("Usage: bun run pilot:report <evidence.json> <isolated-data-directory> [other-data-directories...]");
}
const input = evidence.parse(await Bun.file(evidencePath).json());
const savedPlanIds = input.requests.flatMap(item => item.planId ? [item.planId] : []);
if (new Set(input.participants.map(item => item.id)).size !== input.participants.length ||
    new Set(savedPlanIds).size !== savedPlanIds.length) {
  throw new Error("Participant and plan IDs must be unique");
}
const plans = new Map<string, { state: string; submitted: string | null; finished: string | null; preview: string | null }>();
for (const dataDir of new Set(dataDirs)) {
  const db = new Database(resolvePaths(dataDir).database, { readonly: true });
  try {
    const rows = db.query<{ id: string; state: string; submitted: string | null; finished: string | null; preview: string | null }, []>(`
      SELECT p.id, COALESCE(j.state, 'draft') AS state, j.created_at AS submitted, j.finished_at AS finished,
        (SELECT MIN(created_at) FROM asset_plan_events WHERE job_id = j.id
         AND kind IN ('slot.published', 'slot.reused')) AS preview
      FROM asset_plans p LEFT JOIN jobs j ON j.id = (
        SELECT id FROM jobs WHERE project_id = p.project_id AND kind = 'generation'
          AND json_extract(request_json, '$.planId') = p.id ORDER BY rowid ASC LIMIT 1
      ) WHERE p.model_id IS NOT NULL`).all();
    for (const row of rows) plans.set(row.id, row);
  } finally { db.close(); }
}
const elapsed = (end: string | null, start: string | null) => end && start ? Math.max(0, Date.parse(end) - Date.parse(start)) : null;
const samples: Sample[] = input.requests.map(sample => {
  const plan = sample.planId ? plans.get(sample.planId) : undefined;
  const previewMs = plan ? elapsed(plan.preview, plan.submitted) : null;
  return { ...sample, state: plan?.state ?? "unverified", valid: plan?.state === "succeeded" && previewMs !== null && sample.downloadMs !== null,
    firstPreviewMs: previewMs === null ? null : sample.planningMs + previewMs,
    generationMs: plan ? elapsed(plan.finished, plan.submitted) : null };
});
const participantsCompleted = input.participants.filter(item => item.completed && item.stoppedAt === "opened").length;
const groups = [...new Set(samples.map(item => item.group))].map(group => {
  const applicable = samples.filter(item => item.group === group && item.valid);
  const durations = applicable.flatMap(({ firstPreviewMs }) => firstPreviewMs === null ? [] : [firstPreviewMs]);
  return { group, samples: applicable.length, firstPreviewP90Ms: p90(durations) };
});
const successful = samples.filter(item => item.valid).length;
console.log(JSON.stringify({
  participantTrial: { total: input.participants.length, completed: participantsCompleted,
    locales: [...new Set(input.participants.map(item => item.locale))], detailed: input.participants },
  textRequests: { total: samples.length, successful, unverified: samples.filter(item => item.state === "unverified").length },
  latency: groups,
  requests: samples,
}, null, 2));
