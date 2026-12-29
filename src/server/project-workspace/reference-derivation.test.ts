import { expect, test } from "bun:test";
import sharp from "sharp";
import type { ReferenceResult, ReferenceState } from "@/contracts/reference-derivation";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { buildApi } from "../api";
import { createAsset, createProject, getAsset, getRevision, publishRevision, reviewRevision } from "../catalog/catalog";
import { countLibraryAssets } from "../catalog/library-membership";
import { previewDelivery } from "../export/workspace-delivery";
import { makeTestStudio } from "../testing";
import { sourceEdges, submitManualRevision } from "./workspace-revisions";

const pose = { direction: "E", handedness: "left", headHeight: 15, feature: "red pin" };
const confirmed = () => ({ consent: "local-only", requestId: crypto.randomUUID() });

async function fixture() {
  const studio = makeTestStudio();
  const { db, clock } = studio;
  const api = buildApi(studio);
  const project = createProject(db, clock, { name: "Pose" });
  const projectId = project.id;
  const assetId = createAsset(db, clock, { projectId, family: "item", kind: "misc", name: "Courier" }).id;
  const img = createImage(64, 64);
  fillRect(img, 22, 6, 20, 15, [246, 180, 56, 255]);
  fillRect(img, 22, 10, 2, 3, [190, 41, 67, 255]);
  fillRect(img, 20, 21, 24, 20, [68, 148, 157, 255]);
  for (const x of [22, 33]) fillRect(img, x, 41, 9, 15, [31, 35, 62, 255]);
  const stored = await studio.blobs.putBytes(encodePng(img));
  const publish = (previous: string | null) => {
    const revision = publishRevision(db, clock, { projectId, assetId, styleRevisionId: project.activeStyleRevisionId,
      origin: "generation", payload: { itemKey: "courier", representations: [{ role: "world", state: "default",
        fileId: "prop", rect: [0, 0, 64, 64], sourceOffset: [0, 0], logicalSize: [64, 64], pivot: [32, 55] }] },
      files: [{ fileKey: "prop", role: "normalized", idx: 0, blob: { ...stored, mime: "image/png", modality: "raster",
        metadata: { width: 64, height: 64 } } }] });
    reviewRevision(db, clock, { projectId, assetId, revisionId: revision.id, decision: "approve", reason: null,
      expectedActiveRevisionId: previous });
    return { revisionId: revision.id, sha256: stored.sha256, assetId };
  };
  const source = publish(null);
  const base = "/api/v1/projects/" + projectId;
  function run(selected: typeof source, data: {action: "inspect"}): Promise<ReferenceState>;
  function run(selected: typeof source, data: object, code?: number, headers?: object): Promise<ReferenceResult>;
  async function run(selected: typeof source, data: object, code = 200, headers = {}): Promise<ReferenceState | ReferenceResult> {
    const { assetId, sha256, revisionId } = selected;
    const res = await api.inject({ method: "POST", url: base + "/assets/" + assetId + "/reference-derivation",
      headers, payload: { revisionId, sha256, ...data } });
    if (code === 0) expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
    else expect(res.statusCode, res.body.slice(0, 300)).toBe(code);
    return res.json<ReferenceState | ReferenceResult>();
  }
  return { source, api, base, run, studio, projectId, publish, async close() { await api.close(); studio.cleanup(); } };
}

test("local reference requires two separate confirmations, preserves the selected direction, timing and source", async () => {
  const { source, api, base, run, studio, projectId, close } = await fixture();
  try {
    const { db } = studio;
    const request = { action: "design", pose, ...confirmed() };
    const [design, duplicate] = await Promise.all([run(source, request), run(source, request)]);
    expect(design).toEqual(duplicate!);
    expect(design).toMatchObject({ status: "candidate", sha256: source.sha256, pose });
    expect(design.assetId).not.toBe(source.assetId);
    expect(countLibraryAssets(db, projectId)).toBe(1);
    const restored = await run(source, { action: "inspect" });
    expect(restored).toEqual({ pose: null, results: [design] });
    await run(source, { ...request, pose: { ...pose, direction: "S" } }, 409);
    const idleRequest = { action: "idle", ...confirmed() };
    await run(source, idleRequest, 409);
    await run(design, idleRequest, 409);
    const adopt = { action: "adopt", resultId: design.revisionId };
    expect((await run(source, adopt)).status).toBe("approved");
    expect((await run(source, adopt)).status).toBe("approved");
    expect(await run(design, { action: "inspect" })).toMatchObject({ pose, results: [] });
    await run(design, { ...idleRequest, pose }, 422);
    const idle = await run(design, idleRequest);
    expect(idle).toMatchObject({ status: "candidate", mode: "idle", pose, durations: [330, 250, 380, 250] });
    const gif = () => api.inject({ method: "GET", url: base + "/media/" + idle.fileId + "/download?format=gif" });
    expect((await gif()).statusCode).toBeGreaterThanOrEqual(400);
    await run(source, { action: "adopt", resultId: idle.revisionId }, 409);
    await run(design, { action: "adopt", resultId: idle.revisionId });
    const response = await gif();
    expect(response.statusCode).toBe(200);
    const meta = await sharp(response.rawPayload, { animated: true }).metadata();
    expect(meta).toMatchObject({ width: 64, pageHeight: 64, pages: 4, delay: idle.durations });
    const preview = await previewDelivery(studio, projectId, { revisionIds: [idle.revisionId] });
    expect(preview.problems).toEqual([]);
    expect(preview.partitions[0]?.revisionIds).toEqual([idle.revisionId]);
    expect(JSON.stringify(preview.partitions[0]?.manifest)).not.toContain(pose.feature);
    expect(sourceEdges(db, projectId, idle.revisionId)).toMatchObject([{ toRevisionId: design.revisionId, runtime: false }]);
    const retry = await run(design, { ...idleRequest, ...confirmed() });
    expect(retry.revisionId).not.toBe(idle.revisionId);
    expect((await run(design, { action: "discard", resultId: retry.revisionId })).status).toBe("rejected");
    await run(design, { action: "adopt", resultId: retry.revisionId }, 409);
    expect(countLibraryAssets(db, projectId)).toBe(3);
    expect(getAsset(db, projectId, source.assetId).approvedRevisionId).toBe(source.revisionId);
    expect(getRevision(db, projectId, idle.revisionId).status).toBe("approved");
    const changed = await sharp(await studio.blobs.read(design.sha256)).flop().png().toBuffer();
    const edit = await submitManualRevision(studio, projectId, design.assetId, design.revisionId, changed.toString("base64"));
    reviewRevision(db, studio.clock, { projectId, assetId: design.assetId, revisionId: edit.id,
      decision: "approve", expectedActiveRevisionId: design.revisionId, reason: null });
    const replacement = { ...design, revisionId: edit.id, sha256: edit.files[0]!.sha256 };
    expect(await run(replacement, { action: "inspect" })).toEqual({ pose: null, results: [] });
    await run(replacement, idleRequest, 409);
    expect(await run(source, { action: "inspect" })).toMatchObject({ results: [] });
    expect(db.get("SELECT COUNT(*) n FROM jobs")).toEqual({ n: 0 });
  } finally { await close(); }
});

test("reference consent, stale source, foreign decision and public proxy fail before publication", async () => {
  const { source, api, base, run, studio, projectId, publish, close } = await fixture();
  try {
    const request = { action: "design", pose, ...confirmed() };
    for (const delta of [{ consent: undefined }, { consent: "image" }, { url: "untrusted" }, { requestId: "invalid" },
      { pose: { ...pose, handedness: "unknown" } }]) await run(source, { ...request, ...delta }, 422);
    await run(source, request, 0, { "x-pixelforge-public-proxy": "1" });
    await run({ ...source, sha256: "0".repeat(64) }, request, 409);
    expect(studio.db.get("SELECT COUNT(*) n FROM assets")).toEqual({ n: 1 });
    const candidate = await run(source, request);
    const newer = publish(source.revisionId);
    await run(source, request, 409);
    for (const current of [newer, source]) await run(current, { action: "adopt", resultId: candidate.revisionId }, 409);
    const generic = await api.inject({ method: "POST", url: base + "/assets/" + candidate.assetId + "/reviews",
      payload: { revisionId: candidate.revisionId, decision: "approve", expectedActiveRevisionId: null } });
    expect(generic.statusCode).toBe(409);
    expect(getRevision(studio.db, projectId, candidate.revisionId).status).toBe("candidate");
    expect(sourceEdges(studio.db, projectId, candidate.revisionId)[0]?.toRevisionId).toBe(source.revisionId);
    expect(studio.db.get("SELECT COUNT(*) n FROM jobs")).toEqual({ n: 0 });
  } finally { await close(); }
});
