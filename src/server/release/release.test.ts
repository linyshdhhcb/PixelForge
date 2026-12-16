import { expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import * as pi from "@/agent/pi-session";
import { requestedAssetCount } from "@/agent/project-inventory";
import { PlanBrief } from "@/contracts/asset-plan";
import { buildApi } from "../api";
import { createProject, getBlob, getRevision, publishRevision, reviewRevision } from "../catalog/catalog";
import { removeProject } from "../catalog/project-removal";
import { DomainFailure } from "../errors";
import { getExport } from "../export/exports";
import { JobRunner } from "../jobs/runner";
import { openStudio } from "../studio";
import { makeTestStudio } from "../testing";
import { isoAfter } from "../util";
import { createAssetPlan } from "../generation/planning/asset-harness";
import * as registry from "../generation/engines/registry";
import { createBatch, readBatch } from "../generation/execution/workspace-batches";
import { processNextReleaseGroup, releaseManifest, releaseOverview, retryReleasePlanning, saveReleaseInventory, startReleaseProduction } from "./release-service";
import { workspaceSummary } from "../project-workspace/workspace-summary";

const reviewScores = { silhouette: 4, readability: 5, style: 4, motion: 4, impact: 5 };

test("P01 rejects a partial dynamic inventory before launch and queues a complete numbered list", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
  const launch = (prompt: string, locale: string) => api.inject({
    method: "POST", url: "/api/v1/projects/launch", headers: { ...headers, "idempotency-key": randomUUID() },
    payload: { name: "Inventory count", brief: { prompt, locale } },
  });
  try {
    const incomplete = await launch("一次性生成 3 个动态技能特效\n雷鸣｜银白闪电\n落星｜星光坠落", "zh-CN");
    const rejected = { code: incomplete.json().code, details: incomplete.json().details,
      projects: studio.db.get<{ n: number }>("SELECT COUNT(*) n FROM projects")!.n };
    const complete = await launch("Create 3 distinct animated sprites.\n1. Fox: Jump\n2. Owl: Fly\n3. Eel: Swim", "en");
    expect(complete.statusCode).toBe(201);
    const inventory = releaseManifest(studio, complete.json().project.id);
    expect({ rejected, auto: complete.json().autoProduction, names: inventory.items.map(row => row.name) }).toEqual({
      rejected: { code: "coverage_incomplete", details: { expected: 3, listed: 2 }, projects: 0 },
      auto: true, names: ["Fox", "Owl", "Eel"],
    });
    expect(inventory.groups.map(group => group.state)).toEqual(["queued"]);
    const event = studio.db.get<{ attributes_json: string }>("SELECT attributes_json FROM observability_events WHERE name='plan.inventory_rejected'");
    expect(JSON.parse(event!.attributes_json)).toEqual({ reason: "checklist", outcome: "blocked", listed: 2, expected: 3 });
  } finally { await api.close(); studio.cleanup(); }
});

test("P01 counts static and animated assets without confusing packs, dimensions, frames or increments", () => {
  for (const prompt of ["生成 1 套动态素材包", "制作 3 个技能特效包", "Create 2 animated sprite packs",
    "Generate 12 frames per sprite", "生成 32×32 像素图标", "再生成 3 个静态图标", "A blue lantern."]) {
    expect(requestedAssetCount(prompt, true)).toBeUndefined();
  }
  expect(requestedAssetCount("制作 ３ 个独立的静态像素图标。\n１、海螺：使用 4 色")).toBe(3);
  expect(requestedAssetCount("Generate 10 seamless looping effects.")).toBe(10);
});

test("the home project request atomically queues all fourteen named assets and survives a repeated submission", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const planner = spyOn(pi, "runPlanner");
  try {
    const names = ["雷核晶体", "青雷穿刺", "裂地龙卷", "余烬爆裂", "霜环禁区", "遗迹护盾", "暴风余痕",
      "导雷长矛", "雨纹铜钥", "守卫铭牌", "避雷旗", "余电电池", "裂纹石铃", "雷核过载"];
    const entries = names.map(name => name + "｜原创透明像素素材");
    entries[13] += "｜依赖：雷核晶体";
    const header = "制作14项素材，使用俯视角。";
    const payload = { name: "雷雨遗迹", brief: { prompt: [header, ...entries].join("\n"), locale: "zh-CN" } };
    const headers = { "idempotency-key": randomUUID(), ...(process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN
      ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {}) };
    const create = (body: object, extraHeaders = {}) => api.inject({
      method: "POST", url: "/api/v1/projects/launch", payload: body, headers: { ...headers, ...extraHeaders },
    });
    const incomplete = await create({ ...payload, brief: { ...payload.brief, prompt: [header, ...entries.slice(0, 8)].join("\n") } });
    expect(incomplete.json()).toMatchObject({ code: "coverage_incomplete", details: { expected: 14, listed: 8 } });
    const duplicates = await create({ ...payload, brief: { ...payload.brief, prompt: [header, ...entries.slice(0, 13), entries[0]].join("\n") } });
    expect(duplicates.json().code).toBe("validation_failed");
    expect(studio.db.get("SELECT count(*) n FROM projects")).toEqual({ n: 0 });

    const first = await create(payload);
    expect(first.statusCode).toBe(201);
    expect(first.json().autoProduction).toBe(true);
    const project = first.json().project;
    const replay = await create(payload);
    expect(replay.statusCode).toBe(200);
    expect(replay.json().project.id).toBe(project.id);
    expect((await create({ ...payload, name: "A different project" })).json().code).toBe("idempotency_conflict");
    const tracked = releaseOverview(studio, project.id);
    expect(tracked.counts.expected).toBe(14);
    expect(tracked.groups.map(group => [group.expected, group.state])).toEqual([[12, "queued"], [2, "queued"]]);
    expect(releaseManifest(studio, project.id).items.map(item => item.name)).toEqual(names);
    expect(studio.db.get("SELECT name FROM observability_events WHERE project_id=:project AND name='release.home_submitted'",
      { project: project.id })).toEqual({ name: "release.home_submitted" });
    expect(planner).not.toHaveBeenCalled();

    const plain = await create({ name: "A single asset", brief: { prompt: "Draw a blue merchant lantern.", locale: "en" } });
    expect(plain.statusCode).toBe(201);
    expect(releaseOverview(studio, plain.json().project.id).counts.expected).toBe(0);
    const existing = await api.inject({ method: "POST", url: "/api/v1/projects/" + plain.json().project.id + "/release/intake",
      payload: payload.brief, headers });
    expect(existing.statusCode).toBe(202);
    expect(releaseOverview(studio, plain.json().project.id).counts.expected).toBe(14);
    expect((await create(payload, { "x-pixelforge-public-proxy": "1" })).json().code).toBe("capability_missing");
  } finally { planner.mockRestore(); await api.close(); studio.cleanup(); }
});

test("tracks a 3,000-item master inventory across 250 groups without running a model", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Launch inventory capacity" });
    const input = { expectedCount: 3000, locale: "zh-CN" as const, productionMode: "agent" as const,
      brief: Array.from({ length: 3000 }, (_, index) => "第 " + (index + 1) + " 项｜" + "原创像素素材，俯视，透明背景。".repeat(9)).join("\n") };
    expect(() => saveReleaseInventory(studio, project.id, { ...input, expectedCount: 2999 })).toThrow();
    expect(Buffer.byteLength(JSON.stringify(input))).toBeGreaterThan(1024 * 1024);
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const response = await api.inject({ method: "POST", url: "/api/v1/projects/" + project.id + "/release/inventory", payload: input, headers });
    expect(response.statusCode).toBe(201);
    const overview = releaseOverview(studio, project.id);
    expect(overview.autoRun).toBe(true);
    expect(overview.counts).toMatchObject({ expected: 3000, planned: 0, generated: 0, accepted: 0 });
    expect(overview.groups).toHaveLength(250);
    expect(overview.groups.every(group => group.state === "queued")).toBe(true);
    expect(saveReleaseInventory(studio, project.id, input).groups).toHaveLength(250);
    expect(releaseOverview(studio, project.id, 250).detail?.items.at(-1)).toMatchObject({ key: "release-3000", name: "第 3000 项" });
    expect(releaseManifest(studio, project.id).items).toHaveLength(3000);
    await removeProject(studio, project.id, project.name);
    expect(studio.db.get("SELECT 1 FROM release_items LIMIT 1")).toBeUndefined();
  } finally { await api.close(); studio.cleanup(); }
});

test("a 380-variant plan can preview more than 64 production chunks", async () => {
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Production chunk capacity" });
    const assets = Array.from({ length: 76 }, (_, index) => ({
      key: "skill-" + index, name: "Skill " + index, profile: "effect", production: "skill-effect", size: 128, description: "An original flash",
    }));
    const { plan, planId } = await createAssetPlan(studio, project.id, PlanBrief.parse({ prompt: "Skill inventory", locale: "en" }), { summary: "Skills", assets });
    const ids = plan.slots.filter(slot => slot.requirement === "required").map(slot => slot.id);
    const draft = createBatch(studio, project.id, { entireProject: true, selections: [{ planId, digest: plan.digest, slotIds: ids }] }, false);
    expect(draft.snapshot.chunks.length).toBeGreaterThan(64);
    expect(draft.snapshot.chunks.flatMap(chunk => chunk.slotIds)).toHaveLength(380);
  } finally { studio.cleanup(); }
});

test("release scope, real renderer, revision ratings, export and download use the same inventory", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const identity = { id: "release-fixture", fingerprint: "8".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(identity);
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    if (input.toolName === "submit_project_inventory") {
      const entries = [
        { key: "flash", name: "闪击", unit: "Skill", brief: "锐利闪光" }, { key: "ice", name: "冰击", unit: "Skill", brief: "冷色冲击" },
      ];
      expect(input.schema.safeParse({ entries: entries.slice(1) }).success).toBe(false);
      expect(input.schema.safeParse({ entries: [entries[0], { ...entries[1], name: entries[0]!.name }] }).success).toBe(false);
      return { value: input.schema.parse({ entries }), model: identity, draftsReviewed: 0 };
    }
    if (input.toolName === "submit_asset_intent") {
      const { assigned } = (input.context as { projectScope: { assigned: { key: string; name: string; brief: string }[] } }).projectScope;
      const assets = assigned.map(item => ({ key: item.key, name: item.name, description: item.brief,
        profile: "effect", production: "hit-effect", size: 64 }));
      return { value: input.schema.parse({ summary: "Original hits", assets }), model: identity, draftsReviewed: 0 };
    }
    expect(input.toolName).toBe("submit_animation_geometry");
    const value = input.schema.parse({
      pivot: { x: 32, y: 32 },
      parts: [{ name: "core", ops: [{ op: "ellipse", x: 25, y: 21, w: 12, h: 12, color: "#8ed9ff" }] }],
      frames: [0, 4, 9].map(dx => ({ durationMs: 60, changes: [{ part: "core", dx }] })),
    });
    return { value, model: identity, draftsReviewed: 0 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Release lifecycle" });
    const url = "/api/v1/projects/" + project.id;
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const post = (path: string, payload: object) => api.inject({ method: "POST", url: url + path, headers, payload });
    const candidate = await post("/release/outline", { expectedCount: 2, locale: "zh-CN", brief: "制作闪击和冰击，用于俯视游戏。" });
    expect(candidate.statusCode).toBe(200);
    expect(candidate.json().brief).toContain("闪击｜锐利闪光");
    expect(releaseOverview(studio, project.id).counts.expected).toBe(0);
    const saved = await post("/release/inventory", { expectedCount: 2, locale: "zh-CN", brief: candidate.json().brief });
    expect(saved.statusCode).toBe(201);
    expect(saved.json().groups[0].state).toBe("queued");
    expect(await processNextReleaseGroup(studio)).toBe(true);
    const group = releaseOverview(studio, project.id).groups[0]!;
    expect(group.state).toBe("producing");
    const draft = readBatch(studio.db, project.id, group.batchId!);
    expect(draft.confirmedAt).not.toBeNull();
    const runner = studio.runner();
    await runner.runOnce();
    const summary = workspaceSummary(studio.db, project.id, { batchId: draft.id });
    expect(summary.totals.passed).toBe(2);
    expect(releaseOverview(studio, project.id).counts).toMatchObject({ expected: 2, planned: 2, generated: 2, accepted: 0 });
    expect((await post("/release/groups/1/export", {})).json().code).toBe("coverage_incomplete");
    const revisions = summary.variants.map(row => row.artifact!.revisionId);
    const reviewPath = "/release/reviews/" + revisions[0]!;
    expect((await post(reviewPath, { decision: "approved", scores: { silhouette: 4, readability: 4, style: 4 } })).json().code).toBe("validation_failed");
    expect((await post(reviewPath, { decision: "approved", scores: { ...reviewScores, motion: 3 } })).json().code).toBe("validation_failed");
    expect((await post(reviewPath, { decision: "rework", scores: { ...reviewScores, motion: 3 } })).statusCode).toBe(200);
    expect(releaseOverview(studio, project.id).counts.rework).toBe(1);
    for (const revision of revisions) {
      expect((await post("/release/reviews/" + revision, { decision: "approved", scores: reviewScores })).statusCode).toBe(200);
    }
    expect(releaseOverview(studio, project.id).counts).toMatchObject({ accepted: 2, rework: 0 });
    const zipped = await post("/release/groups/1/export", {});
    expect(zipped.statusCode).toBe(202);
    const exportId = zipped.json().export.id;
    await runner.runOnce();
    expect(getExport(studio.db, project.id, exportId).state).toBe("ready");
    const download = await api.inject({ url: url + "/exports/" + exportId + "/download", headers });
    expect(download.statusCode).toBe(200);
    expect(download.rawPayload.subarray(0, 2).toString()).toBe("PK");
    expect(releaseManifest(studio, project.id).items.flatMap(item => item.approvedRevisions.map(row => row.revisionId)).sort())
      .toEqual([...revisions].sort());
    expect(releaseOverview(studio, project.id, 1).groups[0]?.exportId).toBe(exportId);

    // A historical ZIP is immutable, but only the reviewed selection belongs on the live group.
    const currentPackages = () => [releaseOverview(studio, project.id).groups[0]?.exportId,
      releaseManifest(studio, project.id).groups[0]?.exportId];
    expect((await post(reviewPath, { decision: "rework", scores: { ...reviewScores, motion: 3 } })).statusCode).toBe(200);
    const duringRework = currentPackages();
    expect((await post("/release/groups/1/export", {})).json().code).toBe("coverage_incomplete");
    expect((await post(reviewPath, { decision: "approved", scores: reviewScores })).statusCode).toBe(200);
    expect((await post("/release/groups/1/export", {})).json().export.id).toBe(exportId);
    const original = getRevision(studio.db, project.id, revisions[0]!);
    const replacement = publishRevision(studio.db, studio.clock, {
      projectId: project.id, assetId: original.assetId, origin: "edit", styleRevisionId: original.styleRevisionId,
      payload: original.payload, technicalReport: original.technicalReport as Record<string, unknown>,
      files: original.files.map(file => ({ ...file, blob: getBlob(studio.db, file.sha256)! })),
    });
    expect(currentPackages()).toEqual([exportId, exportId]);
    reviewRevision(studio.db, studio.clock, { projectId: project.id, assetId: original.assetId,
      revisionId: replacement.id, expectedActiveRevisionId: original.id, decision: "approve", reason: null });
    expect((await post("/release/reviews/" + replacement.id, { decision: "approved", scores: reviewScores })).statusCode).toBe(200);
    expect(releaseOverview(studio, project.id).counts.accepted).toBe(2);
    const afterAdoption = currentPackages();
    const reissued = (await post("/release/groups/1/export", {})).json().export;
    expect(reissued.id).not.toBe(exportId);
    expect(reissued.revisionIds).toEqual([replacement.id, revisions[1]!].sort());
    expect(currentPackages()).toEqual([reissued.id, reissued.id]);
    expect(await runner.runOnce()).toBe(true);
    expect(getExport(studio.db, project.id, reissued.id).state).toBe("ready");
    expect(currentPackages()).toEqual([reissued.id, reissued.id]);
    const historical = await api.inject({ url: url + "/exports/" + exportId + "/download", headers });
    expect(historical.statusCode).toBe(200);
    expect(historical.rawPayload.equals(download.rawPayload)).toBe(true);
    expect({ duringRework, afterAdoption }).toEqual({ duringRework: [null, null], afterAdoption: [null, null] });
    const blocked = studio.db.get<{ attributes_json: string }>(
      "SELECT attributes_json FROM observability_events WHERE name='release.export_blocked' ORDER BY id DESC LIMIT 1");
    expect(JSON.parse(blocked!.attributes_json)).toMatchObject({ group: 1, expected: 2, completed: 1, code: "coverage_incomplete" });
  } finally { planner.mockRestore(); active.mockRestore(); await api.close(); studio.cleanup(); }
});

test("a mixed inventory submitted from home generates every item across restart and an isolated group failure", async () => {
  const original = makeTestStudio();
  const api = buildApi(original);
  let reopened: ReturnType<typeof openStudio> | undefined;
  const identity = { id: "release-restart-fixture", fingerprint: "9".repeat(64) };
  const seen = new Set<string>();
  let groupTwoAvailable = false;
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(identity);
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    if (input.toolName === "submit_asset_intent") {
      const { assigned } = (input.context as { projectScope: { assigned: { key: string; name: string; brief: string; dependsOn: string[] }[] } }).projectScope;
      if (assigned.some(row => /^(release-1[2-9]|release-2[0-3])$/.test(row.key)) && !groupTwoAvailable) {
        throw new DomainFailure("provider_unavailable", "Controlled provider failure", { providerStatus: 503 });
      }
      for (const row of assigned) {
        expect(seen.has(row.key)).toBe(false);
        seen.add(row.key);
      }
      const assets = assigned.map(row => ({ key: row.key, name: row.name, description: row.brief, dependsOn: row.dependsOn,
        ...(row.key === "release-25" ? { profile: "effect", production: "hit-effect", size: 64 } : { profile: "prop", size: 32 }) }));
      if (assets.some(row => row.dependsOn.length)) {
        expect(input.schema.safeParse({ summary: "Gear", assets: assets.map(asset => ({ ...asset, dependsOn: [] })) }).success).toBe(false);
      }
      return { value: input.schema.parse({ summary: "Original gear and effect", assets }), model: identity, draftsReviewed: 0 };
    }
    if (input.toolName === "submit_pixel_art") {
      const value = input.schema.parse({ ops: [
        { op: "rect", x: 6, y: 10, w: 19, h: 14, color: "#183735" },
        { op: "rect", x: 8, y: 11, w: 14, h: 9, color: "#6db6a9" },
        { op: "rect", x: 9, y: 12, w: 5, h: 2, color: "#e5fbdf" },
      ] });
      return { value, model: identity, draftsReviewed: 1 };
    }
    expect(input.toolName).toBe("submit_animation_geometry");
    expect(original.db.get(`SELECT 1 FROM asset_revisions r JOIN assets a ON a.id=r.asset_id
      WHERE a.approved_revision_id=r.id AND r.status='approved'`)).toBeDefined();
    const value = input.schema.parse({ pivot: { x: 32, y: 32 },
      parts: [{ name: "core", ops: [{ op: "ellipse", x: 25, y: 21, w: 12, h: 12, color: "#8ed9ff" }] }],
      frames: [0, 4, 9].map(dx => ({ durationMs: 60, changes: [{ part: "core", dx }] })) });
    return { value, model: identity, draftsReviewed: 0 };
  });
  try {
    const brief = [
      ...Array.from({ length: 24 }, (_, i) => `Tool ${i + 1} | Original sprite ${i + 1}`),
      "Impact | A 64px hit flash | Depends on: Tool 1",
    ].join("\n");
    const headers = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN ? { authorization: "Bearer " + process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN } : {};
    const submission = await api.inject({ method: "POST", url: "/api/v1/projects/launch", headers,
      payload: { name: "Inventory restart", brief: { prompt: brief, locale: "en" } } });
    expect(submission.statusCode).toBe(201);
    const project = submission.json().project;
    const saved = releaseOverview(original, project.id);
    expect(saved.groups.map(group => group.expected)).toEqual([12, 12, 1]);
    expect(releaseOverview(original, project.id, 1).detail?.items.at(-1)?.name).toBe("Impact");
    expect(await processNextReleaseGroup(original)).toBe(true);
    const batch = releaseOverview(original, project.id).groups[0]?.batchId;
    expect(batch).not.toBeNull();
    const queued = readBatch(original.db, project.id, batch!);
    expect(queued.snapshot.logical.find(item => item.slot.spec.key === "release-25")?.slot.dependencies).toEqual(["release-1:default"]);

    // A worker stopped while holding group 2's planning lease. The new process has its own DB connection.
    original.db.run("UPDATE release_groups SET lock_token='interrupted',lock_at=:at WHERE project_id=:project AND number=2",
      { project: project.id, at: isoAfter(original.clock, -120_000) });
    reopened = openStudio({ config: original.config, clock: original.clock });
    expect(await processNextReleaseGroup(reopened)).toBe(true);
    expect(releaseOverview(reopened, project.id).groups[1]).toMatchObject({ state: "blocked", error: "provider_unavailable", canRetryPlanning: true });
    expect(await processNextReleaseGroup(reopened)).toBe(true);
    expect(await processNextReleaseGroup(reopened)).toBe(false);

    const runner = new JobRunner(reopened, { workerId: "release-restarted", heartbeatMs: 5_000 });
    while (await runner.runOnce()) { /* Drain confirmed jobs using the normal Worker. */ }
    expect(releaseOverview(reopened, project.id).groups.map(group => group.state)).toEqual(["generated", "blocked", "generated"]);
    expect(releaseOverview(reopened, project.id).counts).toMatchObject({ generated: 13, blocked: 12 });
    groupTwoAvailable = true;
    retryReleasePlanning(reopened, project.id, 2);
    expect(await processNextReleaseGroup(reopened)).toBe(true);
    while (await runner.runOnce()) { /* Resume the previously failed group. */ }
    const completed = releaseOverview(reopened, project.id);
    expect(completed.counts).toMatchObject({ expected: 25, generated: 25, blocked: 0 });
    expect(completed.groups[0]?.batchId).toBe(batch);
    const overview = workspaceSummary(reopened.db, project.id, {});
    expect(overview).toMatchObject({ wholeProject: true, batch: null, next: "delivery", running: false });
    expect(new Set(overview.variants.map(item => item.batchId))).toEqual(new Set(completed.groups.map(group => group.batchId ?? undefined)));
    expect(new Set(overview.variants.map(item => item.artifact?.revisionId)).size).toBe(25);
    expect(overview.totals).toMatchObject({ planned: 25, generated: 25, passed: 25 });
    const scoped = workspaceSummary(reopened.db, project.id, { batchId: completed.groups[2]!.batchId! });
    expect(scoped).toMatchObject({ wholeProject: false, totals: { planned: 1, passed: 1 } });
    const singleRun = workspaceSummary(reopened.db, project.id, { runId: scoped.jobs[0]!.id });
    expect(singleRun).toMatchObject({ wholeProject: false, totals: { planned: 1, passed: 1 } });
    expect(seen.size).toBe(25);
    expect(await processNextReleaseGroup(reopened)).toBe(false);
  } finally { active.mockRestore(); planner.mockRestore(); reopened?.db.close(); await api.close(); original.cleanup(); }
});

test("a partial release queues valid work and replans only the missing specs with published dependencies", async () => {
  const studio = makeTestStudio();
  const identity = { id: "partial-release-fixture", fingerprint: "8".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(identity);
  const planned: string[][] = [];
  let repair = false;
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    if (input.toolName === "submit_asset_intent") {
      const { assigned } = (input.context as { projectScope: { assigned: { key: string; name: string; brief: string; dependsOn: string[] }[] } }).projectScope;
      planned.push(assigned.map(row => row.key));
      if (!repair && assigned.some(row => row.key === "release-2")) {
        throw new DomainFailure("provider_rejected", "Controlled invalid specification");
      }
      const assets = assigned.map(row => ({ key: row.key, name: row.name, description: row.brief, dependsOn: row.dependsOn,
        profile: "prop", size: 32 }));
      if (repair) {
        const inconsistent = assets.map(asset => ({ ...asset, color: "#3e7c7a", palette: ["#243640", "#61945f"] }));
        const validation = input.schema.safeParse({ summary: "Original props", assets: inconsistent });
        expect(validation.error?.issues[0]?.path).toEqual(["assets", 0, "palette"]);
      }
      return { value: input.schema.parse({ summary: "Original props", assets }), model: identity, draftsReviewed: 0 };
    }
    expect(input.toolName).toBe("submit_pixel_art");
    const value = input.schema.parse({ ops: [
      { op: "rect", x: 6, y: 10, w: 19, h: 14, color: "#183735" },
      { op: "rect", x: 8, y: 11, w: 14, h: 9, color: "#6db6a9" },
      { op: "rect", x: 9, y: 12, w: 5, h: 2, color: "#e5fbdf" },
    ] });
    return { value, model: identity, draftsReviewed: 1 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Partial release" });
    saveReleaseInventory(studio, project.id, { expectedCount: 4, locale: "en", productionMode: "agent",
      brief: "Handle | An original handle\nBlade | An original blade\nSword | An assembled original sword | Depends on: Handle; Blade\nShield | An original shield" });
    const runner = new JobRunner(studio, { workerId: "partial-release", heartbeatMs: 5_000 });
    expect(await processNextReleaseGroup(studio)).toBe(true);
    const first = releaseOverview(studio, project.id);
    expect(first.groups[0]).toMatchObject({ state: "producing", blocked: 2, canRetryPlanning: false });
    const batchId = first.groups[0]!.batchId!;
    while (await runner.runOnce()) { /* Generate the independent assets. */ }
    expect(releaseOverview(studio, project.id).groups[0]).toMatchObject({ state: "blocked", generated: 2, blocked: 2, canRetryPlanning: true });
    const revisions = () => studio.db.all<{ id: string }>("SELECT id FROM asset_revisions WHERE project_id=:p ORDER BY id", { p: project.id });
    const originalRevisions = revisions();
    expect(originalRevisions).toHaveLength(2);
    const before = readBatch(studio.db, project.id, batchId);
    expect(before.jobs.every(job => job.state === "succeeded")).toBe(true);

    repair = true;
    planned.length = 0;
    expect(retryReleasePlanning(studio, project.id, 1).groups[0]?.state).toBe("queued");
    expect(await processNextReleaseGroup(studio)).toBe(true);
    expect(planned).toEqual([["release-2"]]);
    const next = releaseOverview(studio, project.id).groups[0]!;
    expect(next.batchId).not.toBe(batchId);
    const recovered = readBatch(studio.db, project.id, next.batchId!);
    expect(recovered.snapshot.logical.map(item => item.slot.spec.key)).toEqual(["release-2", "release-3"]);
    expect(recovered.snapshot.chunks[0]?.upstreamJobs?.["release-1:default"]).toBe(before.jobs[0]?.id);
    while (await runner.runOnce()) { /* Resume production for the missing assets. */ }
    expect(releaseOverview(studio, project.id).counts).toMatchObject({ expected: 4, planned: 4, generated: 4, blocked: 0 });
    const finished = workspaceSummary(studio.db, project.id, {});
    expect(finished.variants.map(item => item.slot.spec.key)).toEqual(["release-1", "release-2", "release-3", "release-4"]);
    expect(finished.variants.map(item => item.batchId)).toEqual([batchId, next.batchId!, next.batchId!, batchId]);
    expect(finished.variants.map(item => item.status)).toEqual(["passed", "passed", "passed", "passed"]);
    expect(revisions()).toHaveLength(4);
    expect(revisions()).toEqual(expect.arrayContaining(originalRevisions));
    expect(await processNextReleaseGroup(studio)).toBe(false);
  } finally { active.mockRestore(); planner.mockRestore(); studio.cleanup(); }
});

test("a release blocked by an older engine can recompile saved specs without replanning or redrawing published assets", async () => {
  const studio = makeTestStudio();
  const identity = { id: "recompile-fixture", fingerprint: "d".repeat(64) };
  const active = spyOn(pi, "activePlannerModel").mockReturnValue(identity);
  const originalRoute = registry.routeEngine;
  const route = spyOn(registry, "routeEngine").mockImplementation(spec => spec.production === "fence" ? null : originalRoute(spec));
  const calls: string[] = [];
  const planner = spyOn(pi, "runPlanner").mockImplementation(async input => {
    calls.push(input.toolName);
    if (input.toolName === "submit_asset_intent") {
      const assets = [{ key: "release-1", name: "Marker", profile: "prop", size: 32, description: "An original marker" },
        { key: "release-2", name: "Fence", profile: "tile", production: "fence", size: 32, description: "An original bamboo fence" }];
      return { value: input.schema.parse({ summary: "Farm", assets }), model: identity, draftsReviewed: 0 };
    }
    const fence = (input.context as { spec: { production?: string } }).spec.production === "fence";
    const value = input.schema.parse({ ops: [
      { op: "rect", x: fence ? 0 : 6, y: 12, w: fence ? 32 : 20, h: 4, color: "#283141" },
      { op: "rect", x: 13, y: 7, w: 6, h: 17, color: "#826c30" },
      { op: "rect", x: 15, y: 8, w: 2, h: 14, color: "#ffab2d" },
    ] });
    return { value, model: identity, draftsReviewed: 1 };
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Saved fence plan" });
    saveReleaseInventory(studio, project.id, { expectedCount: 2, locale: "en", productionMode: "agent",
      brief: "Marker | Original marker\nFence | Original repeating bamboo fence" });
    await processNextReleaseGroup(studio);
    const runner = new JobRunner(studio, { workerId: "saved-plan", heartbeatMs: 5_000 });
    while (await runner.runOnce()) { /* Finish the original plan's runnable part. */ }
    const before = workspaceSummary(studio.db, project.id, {});
    expect(before.variants.map(row => row.status)).toEqual(["passed", "blocked"]);
    const published = before.variants[0]!.artifact!.revisionId;

    route.mockRestore();
    calls.length = 0;
    retryReleasePlanning(studio, project.id, 1);
    await processNextReleaseGroup(studio);
    expect(calls).toEqual([]);
    while (await runner.runOnce()) { /* Generate only the fence under the new engine. */ }
    expect(calls).toEqual(["submit_pixel_art"]);
    const after = workspaceSummary(studio.db, project.id, {});
    expect(after.variants.map(row => row.status)).toEqual(["passed", "passed"]);
    expect(after.variants[0]!.artifact!.revisionId).toBe(published);
    expect(after.projectInventory).toMatchObject({ generated: 2, blocked: 0 });
  } finally { route.mockRestore(); active.mockRestore(); planner.mockRestore(); studio.cleanup(); }
});

test("legacy inventories keep waiting until a single whole-inventory start", async () => {
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Saved legacy release" });
    const args = { project: project.id, style: project.activeStyleRevisionId };
    studio.db.run(`INSERT INTO release_inventories (project_id,style_revision_id,shared_brief,locale,production_mode,expected_count)
      VALUES (:project,:style,'','en','agent',1)`, args);
    studio.db.run("INSERT INTO release_groups (project_id,number) VALUES (:project,1)", { project: project.id });
    studio.db.run(`INSERT INTO release_items (project_id,group_number,ordinal,key,name,brief)
      VALUES (:project,1,1,'release-1','Sword','Original sword')`, { project: project.id });
    expect(releaseOverview(studio, project.id).groups[0]?.state).toBe("pending");
    expect(await processNextReleaseGroup(studio)).toBe(false);
    expect(startReleaseProduction(studio, project.id).groups[0]?.state).toBe("queued");
    expect(startReleaseProduction(studio, project.id).autoRun).toBe(true);
  } finally { studio.cleanup(); }
});

test("a rejected rate limit persists a cooldown and does not send the next group early", async () => {
  const studio = makeTestStudio();
  const planner = spyOn(pi, "runPlanner").mockImplementation(async () => {
    throw new DomainFailure("provider_unavailable", "Rate limit rejected the submission", {
      providerStatus: 429, submissionRejected: true, retryAfterMs: 40_000,
    });
  });
  try {
    const project = createProject(studio.db, studio.clock, { name: "Cooldown" });
    const brief = Array.from({ length: 13 }, (_, i) => `Item ${i + 1} | Original icon`).join("\n");
    saveReleaseInventory(studio, project.id, { expectedCount: 13, locale: "en", productionMode: "agent", brief });
    expect(await processNextReleaseGroup(studio)).toBe(true);
    expect(releaseOverview(studio, project.id).groups[0]).toMatchObject({ state: "queued", canRetryPlanning: false });
    const calls = planner.mock.calls.length;
    studio.clock.advance(39_999);
    expect(await processNextReleaseGroup(studio)).toBe(false);
    expect(planner.mock.calls.length).toBe(calls);
    studio.clock.advance(1);
    expect(await processNextReleaseGroup(studio)).toBe(true);
    expect(planner.mock.calls.length).toBeGreaterThan(calls);
  } finally { planner.mockRestore(); studio.cleanup(); }
});
