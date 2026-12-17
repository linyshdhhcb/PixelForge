import { expect, spyOn, test } from "bun:test";
import sharp from "sharp";
import * as pi from "@/agent/pi-session";
import { PlanBrief } from "@/contracts/asset-plan";
import { readZip } from "@/lib/zip";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { buildApi } from "../api";
import { createProject, getProject, getStyleRevision, publishStyleRevision } from "../catalog/catalog";
import { Db } from "../db/connection";
import { loadMigrations, migrate } from "../db/migrate";
import { makeTestStudio } from "../testing";
import { createAssetPlan } from "../generation/planning/asset-harness";
import { useLegacyEngineFixtures } from "../generation/engines/legacy/legacy-engines.fixture";

const courier = (key: string) => ({
  key, name: key, profile: "character", production: "npc", archetype: "villager_farmer", size: 32,
  description: "Pixel courier", color: "#24613a",
});

test("workspace migrations preserve existing projects, styles and prompts while allowing long prompts", () => {
  const db = new Db(":memory:");
  const clock = { now: () => new Date("2026-12-06T00:00:00Z") };
  try {
    migrate(db, loadMigrations().filter(item => item.version < 14));
    const project = createProject(db, clock, { name: "Existing workspace" });
    db.run(`INSERT INTO asset_plans (id, project_id, style_revision_id, locale, plan_json, created_at, prompt)
      VALUES ('apn_existing', :project, :style, 'en', '{}', :created, 'Existing brief')`,
    { project: project.id, style: project.activeStyleRevisionId, created: clock.now().toISOString() });
    migrate(db);
    expect(getProject(db, project.id)).toEqual(project);
    expect(db.get("SELECT prompt FROM asset_plans WHERE id = 'apn_existing'")).toEqual({ prompt: "Existing brief" });
    const longPrompt = "Plan another asset.\n".repeat(500);
    db.run("UPDATE asset_plans SET prompt = :prompt WHERE id = 'apn_existing'", { prompt: longPrompt });
    expect(db.get("SELECT prompt FROM asset_plans WHERE id = 'apn_existing'")).toEqual({ prompt: longPrompt });
    expect(db.all("SELECT * FROM workspace_batches")).toEqual([]);
    expect(db.all("PRAGMA foreign_key_check")).toEqual([]);
  } finally { db.close(); }
});

test("partitions more than 24 variants and resolves cross-run dependencies after cancellation, lease recovery, and style change", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const restore = useLegacyEngineFixtures();
  const active = spyOn(pi, "activePlannerModel").mockReturnValue({ id: "fixture", fingerprint: "1".repeat(64) });
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const project = createProject(studio.db, studio.clock, { name: "Many variants" });
  const gen = `/api/v1/projects/${project.id}/generation`;
  const brief = PlanBrief.parse({ prompt: "Multiple units", locale: "en", budget: { maxVariants: 5, maxModelRuns: 0, maxOutputBytes: 1024 * 1024 } });
  try {
    const one = await createAssetPlan(studio, project.id, brief, { summary: "First group", assets: [
      { ...courier("base"), directions: ["S"], actions: ["idle"] },
      ...["alpha", "beta", "gamma", "delta"].map(key => ({ ...courier(key), dependsOn: ["base"] })),
    ] });
    const chosen = one.plan.slots.filter(slot => slot.spec.key !== "base");
    expect(chosen.length).toBe(32);
    const select = { selections: [{ planId: one.planId, digest: one.plan.digest, slotIds: chosen.map(slot => slot.id) }] };
    const draftResult = await app.inject({ method: "POST", url: gen + "/batches", payload: select, headers });
    expect(draftResult.statusCode).toBe(201);
    const draft = draftResult.json();
    expect(draft.snapshot.logical).toHaveLength(33);
    expect(draft.snapshot.chunks.length).toBeGreaterThan(1);
    expect(draft.snapshot.logical.filter((item: { automatic: boolean }) => item.automatic)).toHaveLength(1);
    expect(draft.snapshot.reservedModelRuns).toBe(0);
    const path = gen + "/batches/" + draft.id;
    const send = (suffix: string, payload: object) => app.inject({ method: "POST", url: path + suffix, payload, headers });
    expect((await send("/confirm", { digest: "0".repeat(64) })).statusCode).toBe(409);
    const confirmations = await Promise.all([send("/confirm", { digest: draft.digest }), send("/confirm", { digest: draft.digest })]);
    expect(confirmations.every(response => response.statusCode === 202)).toBe(true);
    const first = confirmations[0]!.json().jobs[0].id;
    expect(confirmations[1]!.json().jobs[0].id).toBe(first);
    expect((await send("/cancel", {})).json().state).toBe("cancelled");
    expect((await send("/retry", {})).json().jobs[0].id).toBe(first);
    expect(studio.queue.claim("lost-worker")?.job.id).toBe(first);
    studio.clock.advance(31_000);
    const style = getStyleRevision(studio.db, project.id, project.activeStyleRevisionId!);
    const newer = publishStyleRevision(studio.db, studio.clock, project.id, { expectedActiveStyleRevisionId: style.id,
      payload: { ...style.payload, outline: { ...style.payload.outline, widthPx: 2 } } });
    expect(newer.id).not.toBe(style.id);
    const runner = studio.runner();
    for (let index = 0; index < draft.snapshot.chunks.length; index++) expect(await runner.runOnce()).toBe(true);
    expect(await runner.runOnce()).toBe(false);
    const summary = (await app.inject({ url: gen + "/workspace-summary?batchId=" + draft.id, headers })).json();
    expect(summary.batch.state).toBe("succeeded");
    expect(summary.jobs).toHaveLength(draft.snapshot.chunks.length);
    expect(summary.totals).toEqual({ planned: 33, generated: 33, passed: 33, pending: 0, failed: 0 });
    expect(summary.plan.plan.styleRevisionId).toBe(style.id);
    const byPlan = (await app.inject({ url: gen + "/workspace-summary?planId=" + one.planId, headers })).json();
    expect(byPlan.totals).toEqual(summary.totals);
    expect(byPlan.batch.id).toBe(draft.id);
    const otherPlan = await createAssetPlan(studio, project.id, brief, { summary: "Separate", assets: [courier("separate")] });
    for (const explicit of ["batchId=" + draft.id, "runId=" + summary.jobs[0].id]) {
      const mismatched = await app.inject({ url: gen + "/workspace-summary?" + explicit + "&planId=" + otherPlan.planId, headers });
      expect(mismatched.statusCode).toBe(404);
    }
    const later = studio.queue.get(summary.jobs.at(-1).id);
    expect(JSON.parse(later!.request_json).upstreamJobs).toEqual({ "base:s-idle": first });
    const another = createProject(studio.db, studio.clock, { name: "Other project" });
    expect((await app.inject({ url: `/api/v1/projects/${another.id}/generation/batches/${draft.id}`, headers })).statusCode).toBe(404);
  } finally { active.mockRestore(); restore(); await app.close(); studio.cleanup(); }
});

test("adopts the frame-scoped candidate and exports exactly its registered bytes", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  const restore = useLegacyEngineFixtures();
  const active = spyOn(pi, "activePlannerModel").mockReturnValue({ id: "fixture", fingerprint: "2".repeat(64) });
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const appCall = (url: string, payload?: object) => app.inject({ method: payload ? "POST" : "GET", url, payload, headers });
  const project = createProject(studio.db, studio.clock, { name: "Candidate workflow" });
  const base = "/api/v1/projects/" + project.id;
  const gen = base + "/generation";
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    return { value: input.schema.parse({ outcome: "apply", changes: [{ swatch: 1, color: "#2156da" }], summary: "Recolored the selected pixels" }),
      model: { id: "fixture", fingerprint: "2".repeat(64) }, draftsReviewed: 0 };
  });
  try {
    const plan = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Southern walk", locale: "en", budget: { maxModelRuns: 0 } }),
      { summary: "One courier", assets: [{ ...courier("walker"), directions: ["S"], actions: ["walk"] }] });
    const draft = (await appCall(gen + "/batches", { selections: [{ planId: plan.planId, digest: plan.plan.digest,
      slotIds: [plan.plan.slots[0]!.id] }] })).json();
    await appCall(gen + "/batches/" + draft.id + "/confirm", { digest: draft.digest });
    const runner = studio.runner();
    expect(await runner.runOnce()).toBe(true);
    const scope = gen + "/workspace-summary?batchId=" + draft.id;
    const { artifact: original } = (await appCall(scope)).json().variants[0];
    const asset = base + "/assets/" + original.assetId;
    const edit = await appCall(asset + "/revision-plans", { sourceRevisionId: original.revisionId, instruction: "Change a shade to blue",
      protect: "Preserve alpha and unselected frames", frames: [1, 1] });
    expect(edit.statusCode).toBe(201);
    const { id, digest } = edit.json();
    const confirmed = await appCall(asset + "/revision-plans/" + id + "/confirm", { digest });
    expect(confirmed.statusCode).toBe(202);
    const replay = await appCall(asset + "/revision-plans/" + id + "/confirm", { digest });
    expect(replay.json().jobId).toBe(confirmed.json().jobId);
    expect(await runner.runOnce()).toBe(true);
    expect(planner).toHaveBeenCalledTimes(1);
    const { candidate } = (await appCall(asset + "/revision-plans")).json().plans[0];
    expect(candidate.status).toBe("candidate");
    expect((await appCall(base + "/exports/preview", { revisionIds: [candidate.id] })).json().digest).toBeNull();
    const file = candidate.files.find((item: { fileKey: string }) => item.fileKey === "prop");
    const before = await studio.blobs.read(original.sha256);
    const after = await studio.blobs.read(file.sha256);
    const [a, b] = await Promise.all([sharp(before).ensureAlpha().raw().toBuffer(), sharp(after).ensureAlpha().raw().toBuffer()]);
    const [x, y, w, h] = original.preview.frames[0].rect;
    expect(a.equals(b)).toBe(false);
    for (let offset = 0; offset < a.length; offset++) {
      const pixel = Math.floor(offset / 4);
      const col = pixel % original.width;
      const row = Math.floor(pixel / original.width);
      if (offset % 4 === 3 || col < x || row < y || col >= x + w || row >= y + h) expect(a[offset]).toBe(b[offset]);
    }
    const adopt = { revisionId: candidate.id, expectedActiveRevisionId: original.revisionId, decision: "approve" };
    const approvals = await Promise.all([appCall(asset + "/reviews", adopt), appCall(asset + "/reviews", adopt)]);
    expect(approvals.map(result => result.statusCode).sort()).toEqual([200, 409]);
    expect((await appCall(scope)).json().variants[0].artifact.revisionId).toBe(candidate.id);
    const preview = await appCall(base + "/exports/preview", { revisionIds: [candidate.id] });
    const submitted = await appCall(base + "/exports/confirm", { revisionIds: [candidate.id], digest: preview.json().digest });
    expect(submitted.statusCode).toBe(202);
    const exportId = submitted.json().export.id;
    expect(await runner.runOnce()).toBe(true);
    const download = await appCall(base + "/exports/" + exportId + "/download");
    expect(download.statusCode).toBe(200);
    const zip = readZip(download.rawPayload);
    const manifest = JSON.parse(new TextDecoder().decode(zip.read("manifest.json")));
    expect(manifest.entries[0].revisionId).toBe(candidate.id);
    expect(manifest.files[0].sha256).toBe(file.sha256);
    expect(download.headers.etag).toBe('"' + sha256Hex(download.rawPayload) + '"');
    // The active revision can move backwards even when a higher revision number remains approved.
    expect((await appCall(asset + "/reviews", { revisionId: original.revisionId, expectedActiveRevisionId: candidate.id,
      decision: "promote" })).statusCode).toBe(200);
    const restored = (await appCall(scope)).json().variants[0].artifact;
    expect(restored.revisionId).toBe(original.revisionId);
    expect(restored.fileId).toBe(original.fileId);
    expect((await appCall(asset + "/reviews", { revisionId: candidate.id, expectedActiveRevisionId: original.revisionId,
      decision: "promote" })).statusCode).toBe(200);
    const direct = await appCall(asset + "/revision-plans", { sourceRevisionId: candidate.id,
      instruction: "Change another shade", autoGenerate: true });
    expect(direct.statusCode).toBe(202);
    expect(direct.json().state).toBe("queued");
    expect(direct.json().jobId).toBeTruthy();
  } finally { planner.mockRestore(); active.mockRestore(); restore(); await app.close(); studio.cleanup(); }
});
