import { createProject } from "../../../catalog/catalog";
import { makeTestStudio } from "../../../testing";
import { PlanBrief } from "@/contracts/asset-plan";
import { createAssetPlan, requestPlanRun, readRun } from "../../planning/asset-harness";
import { inspectRun } from "../../execution/run-quality";
import { buildApi } from "../../../api";
import { expect, test } from "bun:test";
import sharp from "sharp";
import type { AssetSpec, EngineChoice } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";
import { canonicalDigest } from "@/domain/canonical-json";
import { lockedEngine, routeEngine } from "../registry";
import { pixelArtwork } from "../still-art/inspect";
import { pinStill, type StillRecipe } from "../still-art/composition";
import { reviewOnce } from "./service";
import { digest, decisionSchema, evidence, checkDecision, type Draft } from "./evidence";
import type { Ask } from "./codex";
import { propose, verifyChange } from "./patch";

const spec: AssetSpec = {
  key: "test",
  name: "test",
  description: "folded metal plate",
  profile: "prop",
  form: "still",
  size: 32,
  palette: { policy: "guided", colors: [] },
  variant: { key: "base", label: "plate" },
};
const draft: StillRecipe = {
  type: "still-art/1",
  engine: "pixelbolt",
  corrections: 0,
  drafts: 1,
  composition: {
    subject: "shell",
    feature: "bolt",
    recognition: "plate with a bolt",
    proportions: "4:3",
    lightFrom: "NW",
    depth: "Bolt is above the plate",
    surface: "hard edge",
  },
  drawing: {
    pivot: { x: 12, y: 12 },
    materials: [
      { name: "tin", base: "#423f51", light: "#423f51", accent: "#423f51" },
      { name: "copper", base: "#cd7232" },
    ],
    parts: [
      {
        name: "shell",
        material: "tin",
        role: "body",
        shapes: [
          { op: "rect", x: 4, y: 5, w: 23, h: 20, tone: "base" },
          { op: "rect", x: 4, y: 5, w: 23, h: 4, tone: "light" },
          { op: "rect", x: 6, y: 5, w: 8, h: 1, tone: "accent" },
        ],
      },
      {
        name: "bolt",
        material: "copper",
        role: "detail",
        shapes: [{ op: "rect", x: 10, y: 12, w: 4, h: 4, tone: "base" }],
      },
    ],
  },
};
const base = pinStill(routeEngine(spec, "pixelbolt"), spec, { lightFrom: "NW", styleDigest: "abc", references: [] })!;
const choice: EngineChoice = {
  ...base,
  modelRuns: 2,
  configurationHash: "sample",
  stillArt: { ...base.stillArt!, version: "still-art/1" },
  version: base.stillArt!.baseVersion + "+structure.1+look.1",
  visualCheck: { baseVersion: base.stillArt!.baseVersion + "+structure.1", version: "visual/1", mode: "codex" },
};
const render = async (d: Draft) => pixelArtwork(d as StillRecipe, spec).graphic;
const vote = {
  proof: "",
  findings: [{ part: "shell", defect: "lost_reflection", frame: 1, endFrame: 1 }],
  patch: { operation: "highlight", finding: 0, index: -1 },
};
const valid: Ask = async (p) => ({ ...vote, proof: p.challenge });
const ctx = { dataDir: ".", signal: new AbortController().signal };
async function run(infer: Ask, trial = render) {
  const first = await render(draft);
  const checkpoints: unknown[] = [];
  const result = await reviewOnce(
    draft,
    first,
    spec,
    choice.version,
    { codexPath: "fixture" },
    ctx,
    { validate: () => {}, render: trial, checkpoint: (r) => checkpoints.push(r) },
    infer,
  );
  expect(checkpoints).toHaveLength(1);
  return { ...result, first, checkpoints };
}

test("one deterministic trial, source preserved and selected changes verifiable in pixel space", async () => {
  let count = 0;
  const { receipt, first, image } = await run(valid, async (v) => {
    count++;
    return render(v);
  });
  expect(count).toBe(1);
  expect(receipt.visualAudit.status).toBe("applied");
  expect(receipt.visualAudit.verification!.protectedPixels).toBeGreaterThan(0);
  expect(receipt.visualAudit.before).toEqual(draft);
  expect(receipt.visualAudit.request.source).toBe(digest(first.png));
  expect(receipt.visualAudit.adopted).toBe(digest(image.png));
  expect(receipt.visualAudit.comparison).toBeTruthy();
  const wrong = await sharp(image.png)
    .composite([{ input: { create: { width: 1, height: 1, channels: 4, background: "red" } }, left: 11, top: 12 }])
    .png()
    .toBuffer();
  expect(
    await verifyChange(first, { ...image, png: wrong }, draft, propose(draft, decisionSchema.parse(vote), spec)!, spec),
  ).toBeUndefined();
});

test("invalid image proof, path, unknown actions, mismatched targets and out-of-range frames are rejected", async () => {
  const proof = await evidence(await render(draft), draft, spec, choice.version);
  for (const change of [
    { proof: "no-image" },
    { path: "../x" },
    { url: "https://example.invalid" },
    { patch: { ...vote.patch, operation: "command" } },
    { findings: [{ ...vote.findings[0], frame: 2 }] },
    { findings: [{ ...vote.findings[0], part: "../shell" }] },
    { patch: { ...vote.patch, operation: "timing" } },
  ]) {
    expect(() => checkDecision({ ...vote, proof: proof.challenge, ...change }, proof, draft)).toThrow();
  }
  expect(propose(draft, decisionSchema.parse({ ...vote, patch: { ...vote.patch, index: 999 } }), spec)).toBeUndefined();
});

test("budget, deadline, missing reviewer, unconfirmed result or interrupted trial preserve first render", async () => {
  for (const [code, reason] of [
    ["budget_exceeded", "quota"],
    ["capability_missing", "no_reviewer"],
    ["provider_unavailable", "timeout"],
    ["provider_unavailable", "unconfirmed"],
  ] as const) {
    const r = await run(async () => {
      throw new DomainFailure(code, "fixture", reason === "timeout" ? { reason: "deadline" } : undefined);
    });
    expect(r.receipt.visualAudit.reason).toBe(reason);
    expect(r.image).toBe(r.first);
  }
  const r = await run(valid, async () => {
    throw Error("interrupted");
  });
  expect(r.receipt.visualAudit.reason).toBe("trial_failed");
  expect(r.image).toBe(r.first);
});

test("cancel during review leaves a replayable checkpoint without invoking a second reviewer", async () => {
  const abort = new AbortController();
  let saved: unknown,
    calls = 0;
  const first = await render(draft);
  await expect(
    reviewOnce(
      draft,
      first,
      spec,
      choice.version,
      { codexPath: "fixture" },
      { ...ctx, signal: abort.signal },
      { checkpoint: (v) => (saved = v), validate: () => {}, render },
      async (...args) => {
        calls++;
        abort.abort();
        return valid(...args);
      },
    ),
  ).rejects.toThrow();
  const engine = lockedEngine(choice, spec)!;
  const context = { ...ctx, workDir: ".", dependencies: [], readDependency: async () => new Uint8Array() };
  const resumed = await engine.generate(saved, spec, context);
  expect(digest(resumed.png)).toBe(digest(first.png));
  expect(calls).toBe(1);
  await expect(engine.generate(saved, { ...spec, description: "stale" }, context)).rejects.toThrow();
  expect(lockedEngine({ ...choice, modelRuns: 1 }, spec)).toBeUndefined();
});

test("stale source, technical failure and missing authority cannot create a paid edit", async () => {
  let paid = 0;
  const src = structuredClone(draft);
  const first = await render(src);
  const trial = { render, validate: () => {}, checkpoint: () => {} };
  const denied = await reviewOnce(src, first, spec, choice.version, undefined, ctx, trial, async () => paid++);
  expect(paid).toBe(0);
  expect(denied.receipt.visualAudit.reason).toBe("no_reviewer");
  await expect(
    reviewOnce(
      src,
      first,
      spec,
      choice.version,
      { codexPath: "fixture" },
      ctx,
      {
        ...trial,
        validate: () => {
          throw Error("invalid_first");
        },
      },
      async () => paid++,
    ),
  ).rejects.toThrow("invalid_first");
  expect(paid).toBe(0);
  const stale = await reviewOnce(
    src,
    first,
    spec,
    choice.version,
    { codexPath: "fixture" },
    ctx,
    trial,
    async (...args) => {
      src.drawing.pivot.x++;
      return valid(...args);
    },
  );
  expect(stale.receipt.visualAudit.reason).toBe("invalid_patch");
  expect(stale.receipt.visualAudit.request.recipe).toBe(canonicalDigest(draft));
});

test.each([true, false])(
  "published receipt is scoped and downloadable without a second charge (applied=%s)",
  async (applied) => {
    const studio = makeTestStudio();
    const flags = {
      PIXELFORGE_STRUCTURED_STILLS: "1",
      PIXELFORGE_VISUAL_REVIEW_ENGINES: "pixelbolt",
      PIXELFORGE_VISUAL_REVIEW_CODEX_PATH: process.execPath,
    };
    const previous = Object.keys(flags).map((k) => [k, process.env[k]] as const);
    Object.assign(process.env, flags);
    try {
      const project = createProject(studio.db, studio.clock, { name: "Reviewer interruption" });
      const { planId, plan } = await createAssetPlan(
        studio,
        project.id,
        PlanBrief.parse({ prompt: "A riveted plate", locale: "en" }),
        {
          summary: "A single plate",
          assets: [
            { key: "plate", name: "Plate", description: "A small metal plate with a rivet", size: 32, profile: "prop" },
          ],
        },
      );
      const slot = plan.slots[0]!;
      expect(slot.engine?.visualCheck?.version).toBe("visual/1");
      const { job } = requestPlanRun(
        studio,
        project.id,
        { planId, digest: plan.digest, slotIds: [slot.id] },
        "test-visual-resume",
      );
      const base = lockedEngine(
        { ...slot.engine!, version: slot.engine!.visualCheck!.baseVersion, visualCheck: undefined },
        slot.spec,
      )!;
      const recipe: StillRecipe = {
        ...draft,
        type: "still-art/5",
        composition: { ...draft.composition, lightFrom: slot.engine!.stillArt!.lightFrom },
        detail: { relation: "integral" },
      };
      const render = async (r: Draft) =>
        base.generate(r, slot.spec, {
          workDir: studio.config.paths.staging,
          signal: ctx.signal,
          dependencies: [],
          readDependency: async () => new Uint8Array(),
        });
      const graphic = await render(recipe);
      let calls = 0;
      const { receipt, image } = await reviewOnce(
        recipe,
        graphic,
        slot.spec,
        slot.engine!.version,
        { codexPath: "fixture" },
        ctx,
        { render, validate: (g) => base.inspect(g), checkpoint: () => {} },
        async (...args) => {
          calls++;
          if (applied) return valid(...args);
          throw new DomainFailure("provider_unavailable", "Timeout", { reason: "deadline" });
        },
      );
      studio.db.run(
        "INSERT INTO job_parts(job_id,part_key,ordinal,processed_json,remote_state,submit_count,dependency_json,updated_at) VALUES (:job,:slot,0,:part,'completed',2,'[]',:now)",
        {
          job: job.id,
          slot: slot.id,
          part: JSON.stringify({ recipe: receipt, engine: slot.engine }),
          now: studio.clock.now().toISOString(),
        },
      );
      await studio.runner().runOnce();
      const run = readRun(studio, project.id, job.id);
      expect(run.job.state).toBe(applied ? "succeeded" : "needs_attention");
      expect(run.slots[0]?.artifact?.sha256).toBe(digest(image.png));
      expect((await inspectRun(studio, project.id, job.id)).slots[0]?.visualReview?.reason).toBe(
        applied ? "replaced" : "timeout",
      );
      if (!applied) {
        expect(() => studio.queue.retry(project.id, job.id)).toThrow();
        studio.queue.retry(project.id, job.id, { acknowledgePossibleCharge: true });
        await studio.runner().runOnce();
      }
      const done = readRun(studio, project.id, job.id);
      expect(done.job.state).toBe("succeeded");
      expect(done.slots[0]?.artifact?.revisionId).toBe(run.slots[0]?.artifact?.revisionId);
      expect(calls).toBe(1);
      const app = buildApi(studio);
      try {
        const id = done.slots[0]!.artifact!.revisionId;
        if (!applied) {
          const {previewRepair}=await import("./repair");
          await expect(previewRepair(studio, project.id,id,0,ctx.signal,valid)).rejects.toThrow();
          const preview=await previewRepair(studio,project.id,id,1,ctx.signal,valid);
          await expect(preview.submit("wrong")).rejects.toThrow();
          const {executeTool}=await import("../../execution/tool-plan");
          const base="/api/v1/projects/"+project.id+"/generation/tool-";
          const input={tool:"repair",revision:id};
          const planned=await app.inject({method:"POST",url:base+"plans",payload:input});
          expect(planned.statusCode).toBe(200);
          const {digest:hash}=planned.json();
          const submit=(budget:number)=>app.inject({method:"POST",url:base+"runs",headers:{"idempotency-key":"test-repair"},
            payload:{input,digest:hash,budget}});
          expect((await submit(0)).statusCode).toBe(422);
          const {jobId}= (await submit(1)).json();
          expect((await submit(1)).json().jobId).toBe(jobId);
          const claimed=studio.queue.claim("review-test")!;
          expect(claimed.job.id).toBe(jobId);
          await executeTool({...studio,...claimed,workDir:studio.config.paths.staging,signal:ctx.signal,checkpoint(){}},valid);
          expect(studio.queue.get(jobId)?.state).toBe("succeeded");
          expect(studio.queue.parts(jobId)[0]?.submit_count).toBe(1);
          const save=()=>app.inject({method:"POST",url:base+"save",payload:{jobId,key:preview.key}});
          const saved=await save();
          expect(saved.statusCode).toBe(200);
          expect((await save()).statusCode).toBe(422);
          expect(saved.json().assetId).toBe(done.slots[0]!.artifact!.assetId);
          await expect(preview.submit(preview.key)).rejects.toThrow();
        }
        const url = "/api/v1/projects/" + project.id + "/generation/reviews/" + id + "/comparison.png";
        const diff = await app.inject({ method: "GET", url });
        expect(diff.statusCode).toBe(applied ? 200 : 404);
        if (applied)
          expect(await sharp(diff.rawPayload).metadata()).toMatchObject({ format: "png", width: 32, height: 67 });
        const file = done.slots[0]!.artifact!.fileId;
        const download = await app.inject("/api/v1/projects/" + project.id + "/media/" + file + "/download?format=png");
        expect(download.statusCode).toBe(200);
        const pixels = async (bytes: Uint8Array) => digest(await sharp(bytes).ensureAlpha().raw().toBuffer());
        expect(await pixels(download.rawPayload)).toBe(await pixels(image.png));
        const other = createProject(studio.db, studio.clock, { name: "Other project" });
        expect((await app.inject({ method: "GET", url: url.replace(project.id, other.id) })).statusCode).toBe(404);
      } finally {
        await app.close();
      }
    } finally {
      for (const [k, v] of previous)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      studio.cleanup();
    }
  },
);
