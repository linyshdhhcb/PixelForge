import { canonicalDigest } from "@/domain/canonical-json";
import { type GroundInput, type SetInput, EditSet } from "@/contracts/revision-sets";
import { getRevision } from "../../catalog/assets";
import { executionById } from "../../runtime-settings";
import { planAgentAutotile, renderAgentAutotile } from "../../generation/engines/pixelbolt/agent-autotile";
import type { HandlerContext } from "../../jobs/context";
import { observe } from "../../observability";
import { row, manifest, type Manifest } from "./store";
import { invariant, inventory, type Report } from "./graph";
import { register } from "./publish";
import { binding, world, read, design } from "./world";
import { remote, checkpoint, dispatch } from "./schedule";
import { applyPatch, sources, compile, planPatch } from "./patch";
import { planSetBatches } from "../../generation/execution/workspace-batches";

export async function executeSet(ctx: HandlerContext, input: { id: string; digest: string }) {
  const { db, queue, attempt, job } = ctx,
    p = job.project_id;
  const record = row(db, p, input.id),
    { id } = record;
  const {
    input: req,
    style,
    inv,
    budget,
  } = JSON.parse(record.input_json) as {
    input: SetInput;
    style: string | null;
    inv: ReturnType<typeof inventory>;
    budget: number;
  };
  invariant(
    record.job_id === job.id &&
      input.digest === record.digest &&
      record.digest === canonicalDigest({ project: p, input: req }),
    "invalid_set_job",
  );
  invariant(
    inv.source ===
      inventory(
        db,
        p,
        inv.entries.map((e) => e.id),
      ).source,
    "changed_set_input",
  );
  const config = {
    execution: executionById(ctx, record.execution_id),
    dataDir: ctx.config.paths.dataDir,
    locale: "zh-CN" as const,
    signal: ctx.signal,
    dependencies: [],
  };
  const get = (rev: string) => getRevision(db, p, rev);
  const prepare = (keys: string[]) =>
    queue.ensureParts(
      attempt,
      keys.map((partKey) => ({ partKey })),
    );
  const model = (key: string, f: () => Promise<unknown>) => remote(ctx, key, budget, f);
  async function finish(
    ground: GroundInput,
    ids: string[],
    visible: number,
    plan: Manifest["plan"],
    activeActions: Manifest["activeActions"],
  ) {
    ctx.checkpoint();
    const result = inventory(db, p, ids);
    for (const rev of ids) {
      const r = get(rev);
      for (const f of r.files) await read(ctx, r, f.fileKey);
    }
    const data = { ground, style, visible, plan, activeActions, ...result },
      packageDigest = canonicalDigest(data);
    const payload = { ...data, packageDigest };
    queue.setStage(attempt, "publish");
    queue.succeed(attempt, () => {
      invariant(
        db.run("UPDATE revision_sets SET manifest_json=:data WHERE id=:id AND manifest_json IS NULL", {
          data: JSON.stringify(payload),
          id,
        }).changes === 1,
        "set_sealed",
      );
      observe("set.ready", { batchId: id, slots: visible, outcome: "succeeded" });
      return { setId: id, packageDigest };
    });
  }
  if (req.kind === "ground") {
    const keys = req.objects.map((_, i) => "binding-" + i);
    prepare(["terrain-plan", "terrain", ...keys, "layout-plan", "map"]);
    const first = get(req.objects[0]!.revisionId);
    const spec = design(req, first, false);
    const recipe = await model("terrain-plan", () => planAgentAutotile(spec, config));
    const terrain =
      checkpoint(ctx, "terrain") ??
      (await register(ctx, id, "terrain", style, { graphic: renderAgentAutotile(recipe, spec), recipe, spec }));
    const mapped: string[] = [];
    for (const [i, b] of req.objects.entries()) {
      const key = keys[i]!;
      mapped.push(
        checkpoint(ctx, key) ??
          (await register(
            ctx,
            id,
            key,
            style,
            await binding(ctx, get(b.revisionId), b, i, req.tile),
            undefined,
            b.revisionId,
          )),
      );
    }
    const map =
      checkpoint(ctx, "map") ??
      (await register(
        ctx,
        id,
        "map",
        style,
        await world(ctx, config, design(req, first, true), [terrain, ...mapped], req, (f) => model("layout-plan", f)),
      ));
    return finish(req, [...req.revisions, terrain, map, ...mapped], req.revisions.length + 2, [], {});
  }
  const base = manifest(row(db, p, req.baseId)),
    list = sources(db, p, base);
  prepare(["intent", "diff"]);
  const edit = EditSet.parse(await model("intent", () => planPatch(config, list, req.instruction)));
  const { plan, patches, activeActions } = compile(base, list, edit);
  const work = plan.filter((c) => c.method !== "reuse");
  const groups = planSetBatches(work);
  const parts = prepare(["intent", "diff", ...work.map((c) => c.id)]);
  const diff = { plan, base: base.source, digest: canonicalDigest({ plan, edit, base: base.source }) };
  const last = parts.find((t) => t.part_key === "diff")!.processed_json;
  if (last) invariant(JSON.parse(last).digest === diff.digest, "changed_set_plan");
  else queue.updatePart(attempt, "diff", { processed_json: JSON.stringify(diff) });
  observe("set.planned", { batchId: id, slots: work.length, group: groups.length });
  const available = new Map<string, string>();
  for (const c of plan) {
    if (c.method === "reuse") {
      available.set(c.id, c.id);
      continue;
    }
    const previous = checkpoint(ctx, c.id);
    if (previous) {
      const completed = get(previous);
      invariant(completed.predecessorId === c.id, "incorrect_checkpoint");
      for (const f of completed.files) await read(ctx, completed, f.fileKey);
      available.set(c.id, previous);
    }
  }
  const { ground, visible } = base;
  const next = (r: string) => available.get(r)!;
  await dispatch(groups.flat(), available, ctx.config.generationConcurrency, async (c) => {
    ctx.checkpoint();
    const old = get(c.id);
    if (c.method === "binding") {
      const i = base.entries.findIndex((e) => e.id === c.id) - visible;
      const original = ground.objects[i]!,
        revisionId = next(original.revisionId);
      return register(
        ctx,
        id,
        c.id,
        style,
        await binding(ctx, get(revisionId), { ...original, revisionId }, i, ground.tile),
        old,
        revisionId,
      );
    }
    if (c.method === "map") {
      const spec = (old.technicalReport as Report).spec;
      const dependencies = [base.entries[visible - 2]!, ...base.entries.slice(visible)].map((e) => next(e.id));
      return register(
        ctx,
        id,
        c.id,
        style,
        await world(
          ctx,
          config,
          spec,
          dependencies,
          ground,
          async () => {
            throw Error("Unexpected model request");
          },
          old,
        ),
        old,
      );
    }
    return register(ctx, id, c.id, style, applyPatch(old, patches[c.id]!), old);
  });
  for (const c of plan) c.next = next(c.id);
  const mapped = {
    ...ground,
    revisions: ground.revisions.map(next),
    objects: ground.objects.map((b) => ({ ...b, revisionId: next(b.revisionId) })),
  };
  return finish(
    mapped,
    base.entries.map((e) => next(e.id)),
    visible,
    plan,
    Object.fromEntries(Object.entries(activeActions).map(([k, v]) => [k, next(v)])),
  );
}
