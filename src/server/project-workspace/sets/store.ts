import { canonicalDigest } from "@/domain/canonical-json";
import { type ApplySet, SetInput, type GroundInput } from "@/contracts/revision-sets";
import { activePlannerModel } from "@/agent/pi-session";
import { getProject, getAsset, getRevision, reviewRevision } from "../../catalog/catalog";
import { type WorkerDeps } from "../../jobs/context";
import { DomainFailure } from "../../errors";
import { freezeExecution } from "../../runtime-settings";
import { iso, newId } from "../../util";
import { observe } from "../../observability";
import { conflict, inventory, invariant, type Entry } from "./graph";
import type { Db } from "../../db/connection";

export type Manifest = ReturnType<typeof inventory> & {
  ground: GroundInput;
  style: string | null;
  visible: number;
  activeActions: Record<string, string>;
  plan: Change[];
  packageDigest: string;
};
export type Change = {
  id: string;
  method: "palette" | "costume" | "reuse" | "binding" | "map";
  reason: string;
  dependencies: string[];
  next?: string;
  cacheKey: string;
  fields: string[];
  protected: string[];
  batch?: number;
};
type Row = {
  id: string;
  base_id: string | null;
  base_epoch: number;
  project_id: string;
  digest: string;
  job_id: string;
  execution_id: string;
  input_json: string;
  manifest_json: string | null;
};
export const enabled = () => process.env.PIXELFORGE_REVISION_SETS === "1";
export function head(db: Db, p: string) {
  return (
    db.get<{ id: string; epoch: number }>("SELECT active_id AS id,epoch FROM revision_set_heads WHERE project_id=:p", {
      p,
    }) ?? { id: null, epoch: 0 }
  );
}
export function row(db: Db, p: string, id: string) {
  const r = db.get<Row>("SELECT * FROM revision_sets WHERE project_id=:p AND id=:id", { p, id });
  if (!r) throw new DomainFailure("not_found", "Unknown revision set.");
  return r;
}
export function manifest(r: Row): Manifest {
  invariant(r.manifest_json, "set_not_complete");
  const value: Manifest = JSON.parse(r.manifest_json);
  const { packageDigest, ...data } = value;
  invariant(canonicalDigest(data) === packageDigest, "set_digest");
  return value;
}
export function checkActive(db: Db, p: string, entries: Entry[], style: string | null) {
  if (getProject(db, p).activeStyleRevisionId !== style) conflict();
  for (const e of entries) {
    const a = getAsset(db, p, e.assetId);
    if (a.archivedAt || a.approvedRevisionId !== e.id || getRevision(db, p, e.id).status !== "approved") conflict();
  }
}
export function submit(studio: WorkerDeps, p: string, raw: SetInput) {
  if (!enabled()) throw new DomainFailure("capability_missing", "Revision set creation disabled.");
  const input = SetInput.parse(raw),
    { db, queue } = studio;
  const digest = canonicalDigest({ project: p, input }),
    existing = db.get<{ id: string }>("SELECT id FROM revision_sets WHERE project_id=:p AND digest=:digest", {
      p,
      digest,
    });
  if (existing) return status(studio, p, existing.id);
  const frozen = freezeExecution(studio, "agent", false, "pixelbolt");
  activePlannerModel(frozen.execution);
  return db.transaction(() => {
    const duplicate = db.get<{ id: string }>("SELECT id FROM revision_sets WHERE project_id=:p AND digest=:digest", {
      p,
      digest,
    });
    if (duplicate) return status(studio, p, duplicate.id);
    const base = head(db, p),
      style = getProject(db, p).activeStyleRevisionId;
    if (input.kind === "ground" ? base.id !== null : input.baseId !== base.id || input.epoch !== base.epoch) conflict();
    const prev = base.id ? manifest(row(db, p, base.id)) : null;
    const inv = inventory(db, p, input.kind === "ground" ? input.revisions : prev!.entries.map((e) => e.id));
    if (prev && (prev.source !== inv.source || style !== prev.style)) conflict();
    checkActive(db, p, inv.entries, style);
    if (input.kind === "ground") {
      invariant(
        new Set(input.objects.map((o) => o.revisionId)).size === input.objects.length &&
          input.objects.every((o) => input.revisions.includes(o.revisionId)),
        "missing_binding",
      );
    }
    const id = newId("set"),
      budget = input.kind === "ground" ? 4 : 2;
    queue.enqueue({
      projectId: p,
      kind: "generation",
      maxAttempts: 3,
      idempotencyKey: "set:" + digest,
      request: { type: "revision-set/1", id, digest, budget },
      apply: (job) => {
        db.run(
          `INSERT INTO revision_sets (id,project_id,base_id,base_epoch,digest,input_json,execution_id,job_id,created_at) VALUES (:id,:p,:base,:epoch,:digest,:data,:execution,:job,:now)`,
          {
            id,
            p,
            base: base.id,
            epoch: base.epoch,
            digest,
            data: JSON.stringify({ input, style, inv, budget }),
            execution: frozen.id,
            job,
            now: iso(studio.clock.now()),
          },
        );
      },
    });
    observe("set.requested", { batchId: id, projectId: p, stage: input.kind, slots: inv.entries.length });
    return status(studio, p, id);
  });
}
export function status(studio: WorkerDeps, p: string, id?: string) {
  const { db, queue } = studio;
  getProject(db, p);
  const current = head(db, p),
    last =
      id ??
      db.get<{ id: string }>("SELECT id FROM revision_sets WHERE project_id=:p ORDER BY rowid DESC LIMIT 1", { p })?.id;
  const basic = { enabled: enabled(), current };
  if (!last) return { ...basic, set: undefined };
  const r = row(db, p, last),
    job = queue.getForProject(p, r.job_id),
    parts = queue.parts(job.id);
  const ready = r.manifest_json ? manifest(r) : null;
  const planned = parts.find((x) => x.part_key === "diff")?.processed_json;
  const plan: Change[] = ready?.plan ?? (planned ? JSON.parse(planned).plan : []);
  const work = plan.filter((c) => c.method !== "reuse");
  const done = new Set(parts.filter((t) => t.processed_json).map((t) => t.part_key));
  const snapshot = JSON.parse(r.input_json) as { input: SetInput; inv: ReturnType<typeof inventory>; budget: number };
  const ids = ready?.entries ?? [];
  const total =
    ready?.visible ??
    (snapshot.input.kind === "ground" ? snapshot.inv.entries.length + 2 : manifest(row(db, p, r.base_id!)).visible);
  const visiblePlan = plan.slice(0, total);
  const compared = current.id ? manifest(row(db, p, current.id)).entries : [];
  const changed = ids
    .filter((e) => !compared.some((a) => a.id === e.id))
    .map((e) => ({ slot: e.slot, to: e.id, from: compared.find((a) => a.assetId === e.assetId)?.id ?? null }));
  const previous = db.get<{ previous_id: string | null }>(
    "SELECT previous_id FROM revision_set_actions WHERE project_id=:p AND epoch=:epoch",
    { p, epoch: current.epoch },
  )?.previous_id;
  return {
    ...basic,
    set: {
      id: last,
      jobId: job.id,
      baseId: r.base_id,
      epoch: r.base_epoch,
      previous: previous ?? null,
      stage: job.stage,
      state: job.state,
      conflict:
        last !== current.id && (r.base_id !== current.id || r.base_epoch !== current.epoch) && previous !== last,
      plan,
      changed,
      total,
      batches:[...new Set(work.map(c=>c.batch))].map(batch=>{
        const items=work.filter(c=>c.batch===batch);
        return {batch,expected:items.length,completed:items.filter(c=>done.has(c.id)).length};
      }),
      complete: work.filter((c) => done.has(c.id)).length,
      patches: work.filter((c) => ["palette", "costume"].includes(c.method)).length,
      reused: visiblePlan.filter((c) => c.method === "reuse").length,
      reassembled: visiblePlan.filter((c) => c.method === "map" && done.has(c.id)).length,
      rebuild: work.filter((c) => ["map", "binding"].includes(c.method) && !done.has(c.id)).length,
      calls: parts.reduce((s, t) => s + t.submit_count, 0),
      budget: snapshot.budget,
      ms: job.execution_duration_ms,
      error: job.error_json ? JSON.parse(job.error_json).code : null,
      digest: ready?.packageDigest,
      entries: ready?.entries.slice(0, ready.visible),
    },
  };
}
export async function activate(studio: WorkerDeps, p: string, input: ApplySet) {
  const { db, clock } = studio;
  const selected = manifest(row(db, p, input.id));
  for (const e of selected.entries)
    for (const f of e.files) {
      invariant(await studio.blobs.verify(f.sha256).catch(() => false), "missing_set_file");
    }
  return db.transaction(() => {
    const active = head(db, p),
      target = row(db, p, input.id),
      next = manifest(target);
    if (selected.packageDigest !== next.packageDigest) conflict();
    if (active.id === target.id && active.epoch === input.epoch + 1) return status(studio, p, target.id);
    if (active.id !== input.expected || active.epoch !== input.epoch) conflict();
    const last = db.get<{ previous_id: string | null }>(
      "SELECT previous_id FROM revision_set_actions WHERE project_id=:p AND epoch=:epoch",
      { p, epoch: active.epoch },
    );
    if (!(target.base_id === active.id && target.base_epoch === active.epoch) && last?.previous_id !== target.id)
      conflict();
    const prior = active.id
      ? manifest(row(db, p, active.id)).entries
      : (JSON.parse(target.input_json).inv.entries as Entry[]);
    checkActive(db, p, prior, next.style);
    if (
      inventory(
        db,
        p,
        next.entries.map((e) => e.id),
      ).source !== next.source
    )
      conflict();
    const args = { p, active: target.id, epoch: active.epoch };
    const cas = active.id
      ? db.run(
          "UPDATE revision_set_heads SET active_id=:active,epoch=epoch+1 WHERE project_id=:p AND epoch=:epoch AND active_id=:base",
          { ...args, base: active.id },
        )
      : db.run("INSERT OR IGNORE INTO revision_set_heads VALUES (:p,:active,:epoch+1)", args);
    if (!cas.changes) conflict();
    const byAsset = new Map(prior.map((e) => [e.assetId, e.id]));
    for (const e of next.entries) {
      const expected = byAsset.get(e.assetId) ?? null;
      if (expected === e.id) continue;
      const rev = getRevision(db, p, e.id);
      invariant(rev.status !== "rejected", "set_rejected");
      reviewRevision(
        db,
        clock,
        {
          projectId: p,
          assetId: e.assetId,
          revisionId: e.id,
          expectedActiveRevisionId: expected,
          decision: rev.status === "candidate" ? "approve" : "promote",
          reason: "set:" + target.id,
        },
        true,
      );
    }
    db.run("INSERT INTO revision_set_actions VALUES(:p,:epoch+1,:previous,:active,:now)", {
      ...args,
      previous: active.id,
      now: iso(clock.now()),
    });
    observe("set.activated", { batchId: target.id, projectId: p, slots: next.visible });
    return status(studio, p, target.id);
  });
}
