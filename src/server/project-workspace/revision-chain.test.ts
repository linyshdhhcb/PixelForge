import { expect, test, spyOn } from "bun:test";
import * as pi from "@/agent/pi-session";
import { PlanBrief } from "@/contracts/asset-plan";
import { buildApi } from "../api";
import { makeTestStudio } from "../testing";
import { createProject } from "../catalog/catalog";
import { createAssetPlan, requestPlanRun, readRun } from "../generation/planning/asset-harness";
import { checkSource, conversationHistory } from "./revision-chain";
import { canonicalDigest } from "@/domain/canonical-json";
import { workspaceSummary } from "./workspace-summary";
import { WorkspaceQuery } from "@/contracts/project-workspace";
import { DomainFailure } from "../errors";
import { applyCommand } from "./revision-art";

test("layered edit branches, contention, fault recovery and audit", async () => {
  const studio = makeTestStudio(),
    app = buildApi(studio),
    runner = studio.runner();
  const flags = {
    PIXELFORGE_STRUCTURED_STILLS: "1",
    PIXELFORGE_CONVERSATION_EDITS: "1",
    PIXELFORGE_VISUAL_REVIEW_ENGINES: "",
  };
  const old = Object.keys(flags).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, flags);
  const model = { id: "fixture", fingerprint: "a".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(model);
  let uncertain = false;
  const call = spyOn(pi, "runPlanner").mockImplementation(async (input) => {
    if (uncertain) throw new DomainFailure("provider_unavailable", "simulated disconnect");
    return {
      model,
      draftsReviewed: 0,
      value: input.schema.parse({ op: "palette", part: "stud", tones: { base: "#118fc2" } }),
    };
  });
  try {
    const p = createProject(studio.db, studio.clock, { name: "Layer chain" }).id;
    const { planId, plan } = await createAssetPlan(
      studio,
      p,
      PlanBrief.parse({ prompt: "Riveted plate", locale: "en" }),
      {
        summary: "Plate",
        assets: [{ key: "plate", name: "Plate", description: "Steel plate", size: 32, profile: "prop" }],
      },
    );
    const s = plan.slots[0]!;
    const { job } = requestPlanRun(studio, p, { planId, digest: plan.digest, slotIds: [s.id] }, "chain-test-recovery");
    const recipe = {
      type: "still-art/5" as const,
      engine: "pixelbolt" as const,
      drafts: 1,
      corrections: 0,
      detail: { relation: "integral" },
      composition: {
        subject: "steel",
        feature: "stud",
        recognition: "Square metal plate",
        proportions: "4:3",
        depth: "stud above plate",
        lightFrom: s.engine!.stillArt!.lightFrom,
        surface: "Hard edge",
      },
      drawing: {
        pivot: { x: 15, y: 15 },
        materials: [
          { name: "gray", base: "#445566", light: "#8998aa" },
          { name: "brass", base: "#ec9250" },
        ],
        parts: [
          {
            name: "steel",
            role: "body",
            material: "gray",
            shapes: [
              { op: "rect", tone: "base", x: 4, y: 5, w: 24, h: 20 },
              { op: "rect", tone: "light", x: 4, y: 5, w: 24, h: 4 },
            ],
          },
          {
            name: "stud",
            role: "detail",
            material: "brass",
            shapes: [{ op: "rect", tone: "base", x: 12, y: 12, w: 6, h: 5 }],
          },
        ],
      },
    };
    studio.db.run(
      "INSERT INTO job_parts(job_id,part_key,ordinal,processed_json,remote_state,submit_count,dependency_json,updated_at) VALUES (:id,:key,0,:data,'completed',1,'[]',:now)",
      {
        id: job.id,
        key: s.id,
        data: JSON.stringify({ recipe, engine: s.engine }),
        now: studio.clock.now().toISOString(),
      },
    );
    await runner.runOnce();
    const run = readRun(studio, p, job.id);
    expect(run.job.state).toBe("succeeded");
    const { assetId: a, revisionId: r } = run.slots[0]!.artifact!;
    const root = "/api/v1/projects/" + p,
      asset = root + "/assets/" + a;
    const send = async (t: string, b: object) => app.inject({ url: asset + t, method: "POST", payload: b });
    const submit = (instruction: string, parent = r, base = r) =>
      send("/revision-plans", {
        sourceRevisionId: parent,
        instruction,
        autoGenerate: true,
        edit: { version: "parts/1", expectedActiveRevisionId: base, lockedParts: ["steel"] },
      });
    const get = () => conversationHistory(studio.db, p, a);
    const review = (id: string, base: string, decision = "approve") =>
      send("/reviews", { revisionId: id, decision, expectedActiveRevisionId: base });
    const { getRevision } = await import("../catalog/catalog");
    const parent = getRevision(studio.db, p, r);
    const valid = {
      sourceRevisionId: r,
      instruction: "Color only the stud",
      protect: "",
      edit: { version: "parts/1" as const, expectedActiveRevisionId: r, lockedParts: [] },
    };
    const source = parent.technicalReport as Record<string, unknown>;
    for (const invalid of [
      { ...source, spec: { ...s.spec, form: "layout" } },
      { ...source, spec: { ...s.spec, production: "openbone" } },
      { ...source, dependencies: ["rev_missing"] },
      { ...source, recipe: undefined },
    ])
      await expect(checkSource(studio, { ...parent, technicalReport: invalid }, valid, false)).rejects.toThrow();
    expect((await send("/revision-plans", { ...valid, frames: [1, 2], autoGenerate: true })).statusCode).not.toBe(202);
    expect(
      (await send("/revision-plans", { ...valid, region: { x: 31, y: 31, width: 2, height: 2 }, autoGenerate: true }))
        .statusCode,
    ).not.toBe(202);
    expect(get().jobs.length).toBe(0);
    expect(call).toHaveBeenCalledTimes(0);
    const original = await submit("Color the stud blue");
    expect(original.statusCode).toBe(202);
    const first = original.json().jobId;
    expect((await submit("Color the stud blue")).json().jobId).toBe(first);
    studio.queue.requestCancel(p, first);
    studio.queue.retry(p, first, { resumeCancelled: true });
    await runner.runOnce();
    const blue = get().jobs[0]!.candidateId!;
    expect(blue).toBeTruthy();
    expect(get().activeId).toBe(r);
    expect(call).toHaveBeenCalledTimes(1);
    const file = get()
      .revisions.find((v) => v.id === blue)!
      .files.find((f) => f.fileKey === "prop")!;
    const url = root + "/media/" + file.id + "/download?format=png";
    expect((await app.inject(url)).statusCode).not.toBe(200);
    expect((await app.inject(url + "&candidate=" + r)).statusCode).not.toBe(200);
    expect((await app.inject(url + "&candidate=" + blue)).statusCode).toBe(200);
    const foreign = createProject(studio.db, studio.clock, { name: "Elsewhere" });
    expect((await app.inject(asset.replace(p, foreign.id) + "/edit-history")).statusCode).toBe(404);
    const next = await submit("Cut the upper edge", blue);
    expect(next.statusCode).toBe(202);
    const id = next.json().jobId;
    const seal = next.json().snapshot.seal;
    const receipt = {
      precondition: canonicalDigest({ seal, plan: next.json().digest }),
      change: { op: "palette", part: "stud", tones: { base: "#27e3e5" } },
    };
    const worker = studio.queue.claim("interrupted-worker")!;
    expect(worker.job.id).toBe(id);
    studio.db.run(
      "INSERT INTO job_parts(job_id,part_key,ordinal,processed_json,remote_state,submit_count,dependency_json,updated_at) VALUES (:id,'layer-edit',0,:data,'completed',1,'[]',:now)",
      { id, data: JSON.stringify(receipt), now: studio.clock.now().toISOString() },
    );
    studio.clock.advance(32000);
    await runner.runOnce();
    const cyan = get().jobs[0]!.candidateId!;
    expect(cyan).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
    await submit("Alternate blue from original");
    await runner.runOnce();
    const branch = get().jobs[0]!.candidateId!;
    expect(branch).toBeTruthy();
    expect(branch).not.toBe(cyan);
    const [left, right] = await Promise.all([review(cyan, r), review(branch, r)]);
    expect(left.statusCode).toBe(200);
    expect(right.statusCode).toBe(409);
    expect((await review(cyan, r)).statusCode).toBe(200);
    expect(studio.db.get<{ n: number }>("SELECT count(*) n FROM reviews WHERE revision_id=:id", { id: cyan })!.n).toBe(
      1,
    );
    expect(get().activeId).toBe(cyan);
    expect(workspaceSummary(studio.db, p, WorkspaceQuery.parse({ planId })).variants[0]!.artifact?.revisionId).toBe(
      cyan,
    );
    expect((await submit("Stale edit", branch)).statusCode).toBe(409);
    expect((await review(r, cyan, "promote")).statusCode).toBe(200);
    expect(get().activeId).toBe(r);
    expect(call).toHaveBeenCalledTimes(2);
    uncertain = true;
    const outage = (await submit("Make it emerald")).json().jobId;
    await runner.runOnce();
    expect(get().jobs[0]!.state).toBe("needs_attention");
    expect(() => studio.queue.retry(p, outage)).toThrow();
    uncertain = false;
    studio.queue.retry(p, outage, { acknowledgePossibleCharge: true });
    await runner.runOnce();
    expect(get().jobs[0]!.state).toBe("succeeded");
    expect(call).toHaveBeenCalledTimes(4);
    process.env.PIXELFORGE_CONVERSATION_EDITS = "0";
    expect((await submit("Disabled request")).statusCode).not.toBe(202);
    expect((await app.inject(url + "&candidate=" + blue)).statusCode).toBe(200);
    expect(() =>
      applyCommand(
        recipe as never,
        { sampling: [], cuts: [] },
        s.spec,
        { op: "palette", part: "steel", tones: { base: "#3279ff" } },
        new Map(),
        ["steel"],
        null,
      ),
    ).toThrow();
  } finally {
    active.mockRestore();
    call.mockRestore();
    await app.close();
    studio.cleanup();
    for (const [k, v] of old)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
}, 20000);
