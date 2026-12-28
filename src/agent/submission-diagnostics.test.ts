import { withDraftEvidence, type DraftTrace } from "./draft-evidence";
import { expect, test } from "bun:test";
import path from "node:path";
import type { AssetSpec } from "@/contracts/asset-plan";
import { DomainFailure } from "@/server/errors";
import { runObserved } from "@/server/observability";
import { withAgentReplyScope } from "@/server/generation/agent-replies";
import { makeTestStudio } from "@/server/testing";
import { planAgentAnimation, renderAgentAnimation } from "@/server/generation/engines/animation/agent-animation";
import { ArtRecipe } from "@/contracts/pixelbolt-recipe";
import { lockedEngine, routeEngine } from "@/server/generation/engines/registry";
import { planArt } from "@/server/generation/engines/pixelbolt/pixelbolt-art";
import type { PrepareContext } from "@/server/generation/engines/registry";

const spec: AssetSpec = { key: "bird", name: "PRIVATE_BRIEF", description: "PRIVATE_DESCRIPTION",
  profile: "character", production: "creature", form: "clip", frameCount: 2, size: 32,
  palette: { policy: "guided", colors: [] }, variant: { key: "one", label: "One" } };

const pixel = { op: "pixel", x: 12, y: 12, color: "#abcdef" };
const invalidFrame = { pivot: { x: 12, y: 12 }, parts: [{ name: "wing", ops: [pixel] }],
  frames: [{ durationMs: 100, changes: [] }, { durationMs: 100, changes: [
    { part: "wing", ops: [pixel, { ...pixel, op: "rect", y: 30, w: 3, h: 4 }] },
  ] }] };

function stream(candidate?: unknown, toolName = "submit_animation_geometry") {
  const chunk = (delta: object, finish_reason: string | null) => "data: " + JSON.stringify({
    id: "mock", object: "chat.completion.chunk", model: "local-test",
    choices: [{ index: 0, delta, finish_reason }],
  }) + "\n\n";
  return new Response(chunk({ role: "assistant" }, null) + (candidate
    ? chunk({ tool_calls: [{ index: 0, id: "result", type: "function", function: {
      name: toolName, arguments: JSON.stringify(candidate) } }] }, null) + chunk({}, "tool_calls")
    : chunk({ content: "PRIVATE_RESPONSE" }, null) + chunk({}, "stop")) + "data: [DONE]\n\n",
    { headers: { "content-type": "text/event-stream" } });
}

for (const transport of ["chat", "acp"] as const) for (const [imageInput, seeded] of [[false,false],[true,false],[true,true]] as const) {
  test(`a saved lantern receives indexed feedback and one revision through ${transport}, image=${imageInput}, seeded=${seeded}`, async () => {
    const dir = path.resolve("tests/fixtures/pixelbolt/lantern-true");
    const spec: AssetSpec = (await Bun.file(path.join(dir, "result.json")).json()).spec;
    const first = ArtRecipe.parse((await Bun.file(path.join(dir, "recipe.json")).json()).drawing);
    const ops = first.ops.map(op => op.op === "polygon" ? { ...op, points: op.points.map(([x,y]) => ({ x,y })) } : op);
    const draft = { ops, ...(first.anchor && { anchor: { role: first.anchor.role, x: first.anchor.at[0], y: first.anchor.at[1] } }) };
    const revision = seeded ? { keepOriginal: true } : { replacements: [{ index: 0, operation: { ...ops[0], color: "#566070" } }] };
    const png = Buffer.from(await Bun.file(path.join(dir, "asset.png")).arrayBuffer()).toString("base64");
    const studio = makeTestStudio();
    let turns = 0, sawReview = false;
    const service = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
      const body = JSON.stringify((await req.json() as { messages: unknown[] }).messages);
      turns++;
      if (!seeded && turns === 1) return stream(draft, "submit_pixel_art");
      sawReview ||= body.includes("visible/painted") && body.includes("#0") &&
        (imageInput ? body.includes(png) : !body.includes("data:image/"));
      return turns === (seeded ? 1 : 2) ? stream(revision, "submit_pixel_art") : stream();
    } });
    try {
      const fixture = path.join(studio.config.paths.dataDir, "review-fixture.json");
      await Bun.write(fixture, JSON.stringify({ draft, revision, png }));
      const choice = routeEngine(spec)!;
      expect(choice.version).toEndWith("+agent-art.3");
      const context: PrepareContext = { dataDir: studio.config.paths.dataDir, dependencies: [],
        locale: "en", signal: AbortSignal.timeout(12000), execution: { production: "agent", agent: transport === "chat"
          ? { mode: "builtin" } : { mode: "local", command: { name: "fixture", command: process.execPath,
            args: ["--no-env-file", path.resolve("src/agent/fixtures/acp-probe.ts"), "--review-fixture", fixture, ...(imageInput ? ["--image-input"] : [])] } },
          chat: { provider: "local", baseUrl: service.url.href + "v1", modelId: "unbranded", imageInput } } };
      const traces: DraftTrace[] = [];
      const recipe = await withDraftEvidence(traces, async () => seeded
        ? await planArt(spec, context, "visual", first)
        : await lockedEngine(choice, spec)!.prepare(spec, context));
      expect(traces).toHaveLength(1);
      const events = traces[0]!.events;
      const drafts = events.filter(e=>e.kind==="valid");
      expect(drafts).toHaveLength(2);
      expect(drafts[0]!.source).toBe(seeded?"seed":"model");
      expect(events.some(e=>e.kind==="image")).toBe(transport==="chat" && imageInput);
      expect(JSON.stringify(events)).not.toContain(png);
      if (transport === "chat") expect(sawReview).toBe(true);
      expect(recipe).toMatchObject({ originalDrawing: first, draftsReviewed: 2,
        drawing: seeded ? first : { ...first, ops: first.ops.map((op, i) => i ? op : { ...op, color: "#566070" }) } });
    } finally { await service.stop(true); studio.cleanup(); }
  }, 15000);
}

test("a bad loop gets actionable feedback and reports the repair before the next model response", async () => {
  const studio = makeTestStudio();
  const progress: unknown[] = [];
  let calls = 0, sawReason = false, beforeRetry: unknown;
  const sprite = (steps: number[]) => ({
    pivot: { x: 15, y: 24 },
    parts: [{ name: "gear", ops: [{ op: "rect", x: 10, y: 12, w: 5, h: 7, color: "#884433" }, pixel] }],
    frames: steps.map(dx => ({ durationMs: 100, changes: [{ part: "gear", dx }] })),
  });
  const service = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    if (++calls === 1) return stream(sprite([0, 1, 2, 3, 4, 5]));
    if (calls === 2) {
      beforeRetry = structuredClone(progress);
      sawReason = (await req.text()).includes("last-to-first");
      return stream(sprite([0, 1, 2, 3, 2, 1]));
    }
    return stream();
  } });
  try {
    const gear: AssetSpec = { ...spec, profile: "prop", production: undefined, frameCount: 6, animation: { playback: "loop" } };
    const recipe = await withAgentReplyScope({ db: studio.db, clock: studio.clock, projectId: "fixture", planId: "plan",
      report: (slotId, event) => progress.push({ slotId, ...event }) },
      () => runObserved(studio.telemetry, "worker", { slotId: "gear:idle" }, () => planAgentAnimation(gear, {
        dataDir: studio.config.paths.dataDir, locale: "en", signal: AbortSignal.timeout(10000),
        execution: { production: "agent", agent: { mode: "builtin" }, chat: {
          provider: "test", baseUrl: service.url.href + "v1", modelId: "local-test", apiKey: "PRIVATE_KEY" } },
      })));
    const first = { slotId: "gear:idle", kind: "slot.correcting", round: 1, reason: "loop" };
    expect(beforeRetry).toEqual([first]);
    expect(sawReason).toBe(true);
    expect(progress).toEqual([first, { ...first, kind: "slot.corrected" }]);
    expect(renderAgentAnimation(recipe, gear).preview?.playback).toBe("loop");
  } finally {
    await service.stop(true);
    studio.cleanup();
  }
}, 15000);

test("a loopback submission can omit ordinary frame holds and specify one pause", async () => {
  const studio = makeTestStudio();
  const gate: AssetSpec = { ...spec, profile: "prop", production: undefined, frameCount: 3 };
  const draft = { pivot: { x: 15, y: 25 }, parts: [{ name: "gate", ops: [
    { op: "rect", x: 8, y: 10, w: 10, h: 12, color: "#634522" }, { ...pixel, color: "#ffdd88" },
  ] }], frames: [{ changes: [] }, { changes: [{ part: "gate", dy: -2 }], durationMs: 240 },
    { changes: [{ part: "gate", dy: -4 }] }] };
  let replies = 0;
  const service = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => stream(replies++ ? undefined : draft) });
  try {
    const recipe = await planAgentAnimation(gate, { dataDir: studio.config.paths.dataDir, locale: "en",
      signal: AbortSignal.timeout(10000), execution: { production: "agent", agent: { mode: "builtin" },
        chat: { provider: "test", baseUrl: service.url.href + "v1", modelId: "local-test", apiKey: "PRIVATE_KEY" } } });
    expect(renderAgentAnimation(recipe, gate).preview!.frames.map(frame => frame.durationMs)).toEqual([100, 240, 100]);
    const fixed = { ...gate, variant: { ...gate.variant, frameDurationMs: 120 } };
    expect(renderAgentAnimation(recipe, fixed).preview!.frames.map(frame => frame.durationMs)).toEqual([120, 120, 120]);
  } finally {
    await service.stop(true);
    studio.cleanup();
  }
}, 15_000);

for (const mode of ["no_submission", "invalid_submission", "invalid_hold", "inherited", "sdk_rejected", "provider_error", "mixed"] as const) {
  test("records animation submission diagnostics through the production session: " + mode, async () => {
    const studio = makeTestStudio();
    let requests = 0;
    const service = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch() {
      requests++;
      if (mode === "provider_error" || (mode === "mixed" && requests > 1))
        return Response.json({ error: { message: "PRIVATE_PROVIDER_BODY" } }, { status: 403 });
      if (requests > 1 || mode === "no_submission") return stream();
      if (mode === "invalid_hold") return stream({ ...invalidFrame, frames: [{ changes: [] }, { changes: [], durationMs: 0 }] });
      if (mode === "inherited") return stream({ ...invalidFrame,
        parts: [{ name: "wing", ops: [pixel, { ...pixel, x: 30 }] }],
        frames: [invalidFrame.frames[0], { durationMs: 100, changes: [{ part: "wing", dx: 2 }] }] });
      if (mode === "sdk_rejected") {
        const draft = structuredClone(invalidFrame);
        return stream({ ...draft, frames: [draft.frames[0], { durationMs: 100, changes: [
          { part: "wing", ops: [pixel, { ...pixel, x: { secret: "PRIVATE_ARGUMENT" } }] },
        ] }] });
      }
      return stream(invalidFrame);
    } });
    try {
      let failure: DomainFailure | undefined;
      try {
        await runObserved(studio.telemetry, "worker", {}, () => planAgentAnimation(spec, {
          dataDir: studio.config.paths.dataDir, locale: "en", signal: AbortSignal.timeout(10000),
          execution: { production: "agent", agent: { mode: "builtin" }, chat: {
            provider: "test", baseUrl: service.url.href + "v1", modelId: "local-test", apiKey: "PRIVATE_KEY" } },
        }));
      } catch (error) {
        if (!(error instanceof DomainFailure)) throw error;
        failure = error;
      }
      const events = studio.telemetry.list({ source: "agent", limit: 50 }).entries;
      const expectedKind = mode === "mixed" ? "provider_error" :
        mode === "sdk_rejected" || mode === "inherited" || mode === "invalid_hold" ? "invalid_submission" : mode;
      const attempts = mode === "no_submission" || mode === "provider_error" ? 0 : 1;
      const classification = { failureKind: expectedKind, submissionAttempts: attempts };
      expect(failure?.details).toMatchObject(classification);
      expect(events.find(e => e.name === "model.session")?.attributes).toMatchObject({ ...classification, outcome: "failed" });
      if (expectedKind === "provider_error") expect(failure?.details?.providerStatus).toBe(403);
      if (attempts) {
        const sdk = mode === "sdk_rejected";
        const path = mode === "invalid_hold" ? "frames.1.durationMs" :
          mode === "inherited" ? "parts.0.ops.1.x" : "frames.1.changes.0.ops.1." + (sdk ? "x" : "h");
        const issue = { frameIndex: 1, ...(mode !== "invalid_hold" && { operationIndex: 1 }) };
        expect(failure?.details?.issues).toContainEqual(expect.objectContaining({ path, ...issue }));
        expect(events.filter(e => e.name === "model.submission_rejected").map(e => e.attributes)).toContainEqual(
          expect.objectContaining({ issuePath: path, ...issue, ...(sdk || mode === "invalid_hold" ? { issueCode: "tool_schema" } : { drawingReason: "outside_canvas" }) }));
      }
      expect(JSON.stringify([events, failure?.details])).not.toContain("PRIVATE_");
    } finally {
      await service.stop(true);
      studio.cleanup();
    }
  }, 15_000);
}

test("the comparison CLI persists a provider failure at prepare using a loopback fixture", async () => {
  const studio = makeTestStudio();
  const service = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () =>
    Response.json({ error: { message: "PRIVATE_PROVIDER_BODY" } }, { status: 401 }) });
  try {
    const run = Bun.spawn([process.execPath, "--no-env-file", "tests/benchmarks/pixelbolt/run.ts",
      "bird", "curated", studio.config.paths.dataDir], { env: { ...process.env,
        OPENAI_BASE_URL: service.url.href + "v1", OPENAI_MODEL: "deepseek-test", OPENAI_API_KEY: "PRIVATE_KEY",
      }, stdout: "ignore", stderr: "pipe" });
    expect(await run.exited).toBe(1);
    const text = await Bun.file(path.join(studio.config.paths.dataDir, "bird-curated", "result.json")).text();
    expect(JSON.parse(text)).toMatchObject({ stage: "prepare", code: "provider_auth",
      failureKind: "provider_error", providerStatus: 401, submissionAttempts: 0 });
    expect(text).not.toContain("PRIVATE_");
  } finally {
    await service.stop(true);
    studio.cleanup();
  }
}, 15_000);
