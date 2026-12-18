import { createAsset, getAsset, publishRevision } from "../../catalog/assets";
import { canonicalDigest } from "@/domain/canonical-json";
import { activate, status } from "./store";
import { inventory } from "./graph";
import { rasterImage } from "../../generation/engines/pixelbolt/pixelbolt";
import { expect, test } from "bun:test";
import { makeTestStudio } from "../../testing";
import { createProject } from "../../catalog/catalog";
import { planSetBatches } from "../../generation/execution/workspace-batches";
import { closure } from "./graph";
import { dispatch, remote } from "./schedule";
import type { Change } from "./store";
import type { HandlerContext } from "../../jobs/context";
import { makeCheckpoint } from "../../jobs/context";
import { commands } from "@/client";
test("set graph traverses 3000 edges once, cycles and unknown types fail closed", () => {
  const edges = Array.from({ length: 3000 }, (_, i) => ({
    from: String(i),
    to: String(i + 1),
    role: "object",
    runtime: 1,
  }));
  expect(closure(["0", "1"], edges).order.length).toBe(3001);
  expect(() => closure(["0"], [...edges, { from: "3000", to: "0", role: "reference", runtime: 0 }])).toThrow();
  expect(() => closure(["0"], [{ ...edges[0]!, role: "custom" }])).toThrow();
});
test("independent branches progress after a failure, only missing slots resume", async () => {
  const plan = Array.from({ length: 19 }, (_, i): Change => ({
    id: String(i),
    method: "palette",
    cacheKey: "key" + i,
    protected: [],
    fields: [],
    reason: "test",
    dependencies: i < 16 ? [] : [String(i - 16)],
  }));
  expect(planSetBatches(plan).map((g) => g.length)).toEqual([8, 8, 3]);
  const out = new Map<string, string>();
  let peak = 0,
    busy = 0;
  await expect(
    dispatch(plan, out, 4, async (c) => {
      busy++;
      peak = Math.max(busy, peak);
      await Bun.sleep(1);
      busy--;
      if (c.id === "1") throw new Error("failure");
      return c.id;
    }),
  ).rejects.toThrow("failure");
  expect(peak).toBe(4);
  expect(out.size).toBe(17);
  expect(out.has("17")).toBeFalse();
  const retried: string[] = [];
  await dispatch(plan, out, 2, async (c) => {
    retried.push(c.id);
    return c.id;
  });
  expect(retried).toEqual(["1", "17"]);
});
test("set queue distinguishes cancellation from remote uncertainty without repeating a charged part", async () => {
  const s = makeTestStudio(),
    q = s.queue;
  try {
    const p = createProject(s.db, s.clock, { name: "workspace" }).id;
    const job = q.enqueue({
      projectId: p,
      kind: "generation",
      request: { type: "revision-set/1" },
      idempotencyKey: "set:1",
    }).job;
    const claim = (): HandlerContext => {
      const { job, attempt } = q.claim("sets")!,
        signal = new AbortController().signal;
      return { ...s, job, attempt, signal, checkpoint: makeCheckpoint(q, attempt, signal), workDir: "" };
    };
    let ctx = claim();
    q.ensureParts(ctx.attempt, [{ partKey: "first" }, { partKey: "second" }]);
    let n = 0;
    await remote(ctx, "first", 3, async () => ++n);
    q.requestCancel(p, job.id);
    q.acknowledgeCancel(ctx.attempt);
    q.retry(p, job.id, { resumeCancelled: true });
    ctx = claim();
    expect(await remote(ctx, "first", 3, async () => ++n)).toBe(1);
    await expect(
      remote(ctx, "second", 3, async () => {
        throw Error("connection lost");
      }),
    ).rejects.toThrow();
    expect(q.get(job.id)?.state).toBe("needs_attention");
    expect(() => q.retry(p, job.id)).toThrow();
    expect(n).toBe(1);
  } finally {
    s.cleanup();
  }
});
test("SDK, CLI and MCP expose the same project-scoped diff and apply contracts", () => {
  const input = { kind: "modify", baseId: "set_a", epoch: 1, instruction: "recolor the jacket" };
  expect(commands["set.submit"].parse({ input })).toEqual({ path: "/revision-sets", body: input });
  expect(() => commands["set.apply"].parse({ id: "set_b", expected: "set_a" })).toThrow();
});

test("concurrent sets preserve losing candidates, reject stale epochs and roll back the entire selection", async () => {
  const s = makeTestStudio();
  const { db, clock } = s;
  try {
    const project = createProject(db, clock, { name: "race" }),
      p = project.id;
    const image = new Uint8Array(16 * 16 * 4);
    image.set([200, 100, 0, 255, 80, 100, 10, 255]);
    const blob = {
      ...(await s.blobs.putBytes(rasterImage(image, 16, 16).png)),
      modality: "raster" as const,
      mime: "image/png",
      metadata: { width: 16, height: 16 },
    };
    const assets = ["one", "two"].map((name) =>
      createAsset(db, clock, { name, projectId: p, family: "item", kind: "consumable" }),
    );
    const make = (id: string, base: string | null, epoch: number) => {
      const revs = assets.map(
        (a) =>
          publishRevision(db, clock, {
            assetId: a.id,
            projectId: p,
            styleRevisionId: project.activeStyleRevisionId,
            origin: "edit",
            technicalReport: { revisionSet: id },
            payload: {
              itemKey: a.name,
              representations: [
                {
                  role: "world",
                  state: "default",
                  fileId: "prop",
                  rect: [0, 0, 16, 16],
                  sourceOffset: [0, 0],
                  logicalSize: [16, 16],
                  pivot: [8, 12],
                },
              ],
            },
            files: [{ blob, fileKey: "prop", idx: 0, role: "normalized" }],
          }).id,
      );
      const data = { ...inventory(db, p, revs), visible: 2, style: project.activeStyleRevisionId, plan: [] };
      const job = s.queue.enqueue({
        projectId: p,
        kind: "generation",
        idempotencyKey: id,
        request: { type: "revision-set/1", id },
      }).job;
      db.run("INSERT INTO revision_sets VALUES (:id,:p,:base,:epoch,:id,:input,'test',:job,:output,:now)", {
        id,
        p,
        base,
        epoch,
        job: job.id,
        input: JSON.stringify({ inv: { entries: [] }, budget: 1 }),
        output: JSON.stringify({ ...data, packageDigest: canonicalDigest(data) }),
        now: job.created_at,
      });
      return revs;
    };
    const first = make("set_start", null, 0);
    await activate(s, p, { id: "set_start", expected: null, epoch: 0 });
    const a = make("set_left", "set_start", 1),
      b = make("set_right", "set_start", 1);
    const result = await Promise.allSettled(
      ["set_left", "set_right"].map((id) => activate(s, p, { id, expected: "set_start", epoch: 1 })),
    );
    expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const left = result[0]!.status === "fulfilled",
      loser = left ? "set_right" : "set_left";
    const stored = status(s, p, loser);
    expect(stored.set?.conflict).toBeTrue();
    expect(stored.set?.changed).toHaveLength(2);
    const active = () => assets.map((a) => getAsset(db, p, a.id).approvedRevisionId);
    expect(active()).toEqual(left ? a : b);
    await activate(s, p, { id: "set_start", expected: stored.current.id, epoch: 2 });
    await expect(activate(s, p, { id: loser, expected: "set_start", epoch: 1 })).rejects.toThrow();
    const bad = make("set_invalid", "set_start", 3);
    db.run("UPDATE asset_revisions SET status='rejected' WHERE id=:id", { id: bad[1]! });
    await expect(activate(s, p, { id: "set_invalid", expected: "set_start", epoch: 3 })).rejects.toThrow();
    expect(active()).toEqual(first);
    expect(status(s, p).current.epoch).toBe(3);
  } finally {
    s.cleanup();
  }
});
