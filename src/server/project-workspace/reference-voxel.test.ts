import { expect, spyOn, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import type { ReferenceVoxelResult, ReferenceVoxelState } from "@/contracts/reference-voxel";
import { VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { createImage, encodePng, fillRect, readPngInfo } from "@/lib/media/png";
import { readZip } from "@/lib/zip";
import { buildApi } from "../api";
import { createAsset, createProject, getRevision, publishRevision, reviewRevision } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { sourceEdges } from "./workspace-revisions";

const request = () => ({
  action: "create", requestId: crypto.randomUUID(), consent: "local-only", productionMode: "agent",
  volume: { grid: 32, cellPx: 64, depth: 16, finish: "round", back: "plain" }, maxOutputBytes: VOXEL_SLOT_BYTES,
});

async function fixture() {
  const studio = makeTestStudio();
  const { db, clock } = studio;
  const api = buildApi(studio);
  const project = createProject(db, clock, { name: "Workshop" });
  const other = createProject(db, clock, { name: "Other" });
  const projectId = project.id;
  const assetId = createAsset(db, clock, { projectId, family: "item", kind: "misc", name: "Tea" }).id;
  const img = createImage(32, 32);
  fillRect(img, 6, 9, 17, 18, [48, 126, 161, 255]);
  fillRect(img, 8, 9, 13, 16, [75, 182, 177, 255]);
  fillRect(img, 9, 5, 11, 5, [47, 89, 127, 255]);
  fillRect(img, 12, 2, 5, 3, [232, 179, 76, 255]);
  for (const y of [12, 21]) fillRect(img, 22, y, 6, 2, [232, 179, 76, 255]);
  fillRect(img, 27, 13, 2, 9, [232, 179, 76, 255]);
  const blob = await studio.blobs.putBytes(encodePng(img));
  const publish = (prior: string | null) => {
    const revision = publishRevision(db, clock, { projectId, assetId, styleRevisionId: project.activeStyleRevisionId,
      origin: "generation", payload: { itemKey: "pot", representations: [{ role: "world", state: "default", fileId: "prop",
        rect: [0, 0, 32, 32], sourceOffset: [0, 0], logicalSize: [32, 32], pivot: [15, 26] }] },
      files: [{ fileKey: "prop", role: "normalized", idx: 0, blob: { ...blob, mime: "image/png", modality: "raster",
        metadata: { width: 32, height: 32 } } }] });
    reviewRevision(db, clock, { projectId, assetId, revisionId: revision.id, decision: "approve", reason: null,
      expectedActiveRevisionId: prior });
    return { revisionId: revision.id, sha256: blob.sha256 };
  };
  const source = publish(null);
  const base = "/api/v1/projects/" + projectId;
  const url = base + "/assets/" + assetId + "/reference-voxel";
  const run = async <T = ReferenceVoxelResult>(input: object, code = 200, path = url, headers = {}) => {
    const res = await api.inject({ method: "POST", url: path, payload: { ...source, ...input }, headers });
    expect(res.statusCode, res.body.slice(0, 300)).toBe(code);
    return res.json<T>();
  };
  const inspect = async () => (await run<ReferenceVoxelState>({ action: "inspect" })).results;
  const view = (id: string, kind: string, path = url, headers = {}) => api.inject({ method: "GET", headers, url: path + "/" + id + "/" + kind });
  const download = (result: ReferenceVoxelResult) => {
    const glb = result.artifact.modelFiles!.find(f => f.format === "glb")!;
    return api.inject({ method: "GET", url: base + "/media/" + glb.fileId + "/download?format=voxel-zip" });
  };
  const original = process.env.PIXELFORGE_VOXEL;
  process.env.PIXELFORGE_VOXEL = "1";
  return { studio, db, api, projectId, other, source, publish, url, run, inspect, view, download, async close() {
    if (original === undefined) delete process.env.PIXELFORGE_VOXEL;
    else process.env.PIXELFORGE_VOXEL = original;
    await api.close();
    studio.cleanup();
  } };
}

test("a confirmed single PNG creates one local voxel candidate, previews only two files and packages only after approval", async () => {
  const { api, db, source, projectId, run, inspect, view, url, other, download, close } = await fixture();
  try {
    expect(await inspect()).toEqual([]);
    const data = request();
    const [a, b] = await Promise.all([run(data), run(data)]);
    expect(a).toEqual(b);
    expect(a.status).toBe("candidate");
    expect(await inspect()).toEqual([a]);
    const id = a.artifact.revisionId;
    expect(sourceEdges(db, projectId, id)).toEqual([{ toRevisionId: source.revisionId, role: "reference-volume", ordinal: 0, runtime: false }]);
    expect(getRevision(db, projectId, id).files).toHaveLength(6);
    await run({ ...data, volume: { ...data.volume, finish: "bevel" } }, 409);
    for (const kind of ["recipe", "vox", "zip"]) expect((await view(id, kind)).statusCode).toBe(404);
    expect((await view(id, "atlas", url.replace(projectId, other.id))).statusCode).toBe(404);
    expect((await view(id, "atlas", url, { "x-pixelforge-public-proxy": "1" })).statusCode).toBe(422);
    const atlas = await view(id, "atlas"), model = await view(id, "glb");
    expect(atlas.statusCode).toBe(200);
    expect(readPngInfo(atlas.rawPayload)).toMatchObject({ width: 512, height: 64 });
    expect(model.rawPayload.toString("ascii", 0, 4)).toBe("glTF");
    expect(model.headers["content-disposition"]).toBeUndefined();
    expect(model.headers["cache-control"]).toContain("no-store");
    expect((await download(a)).statusCode).toBeGreaterThanOrEqual(400);
    const reviewed = await run({ action: "adopt", resultId: id });
    expect(reviewed.status).toBe("approved");
    expect((await view(id, "glb")).statusCode).toBe(409);
    expect(await inspect()).toEqual([reviewed]);
    const result = await download(reviewed);
    expect(result.statusCode).toBe(200);
    const zip = readZip(result.rawPayload);
    expect([...zip.paths].sort()).toEqual(["cover.png", "manifest.json", "model.glb", "model.vox", "recipe.json", "slices.png", "views.json", "views.png"]);
    expect(sha256Hex(zip.read("model.glb"))).toBe(sha256Hex(model.rawPayload));
    expect(sha256Hex(zip.read("views.png"))).toBe(sha256Hex(atlas.rawPayload));
    for (const path of zip.paths) {
      const bytes = zip.read(path);
      expect(sha256Hex(bytes)).not.toBe(source.sha256);
      expect(Buffer.from(bytes).includes(data.requestId)).toBe(false);
      expect(Buffer.from(bytes).includes(source.revisionId)).toBe(false);
    }
    const again = await run(request());
    const reads = spyOn(db, "all");
    try {
      expect(await inspect()).toEqual([again, reviewed]);
      // One header page, one revision query and one file query, independent of result count.
      const statements = reads.mock.calls.map(([sql]) => sql);
      expect(statements.filter(sql => sql.includes("json_each(:ids)"))).toHaveLength(2);
    } finally { reads.mockRestore(); }
    const discard = { action: "discard", resultId: again.artifact.revisionId };
    expect((await run(discard)).status).toBe("rejected");
    expect((await view(discard.resultId, "atlas")).statusCode).toBe(409);
    expect(await inspect()).toEqual([reviewed]);
    // A recolored slice is a new version of the model, never a new source or a rewrite of V1.
    const slices = Buffer.from(JSON.parse(Buffer.from(zip.read("recipe.json")).toString()).slices, "base64");
    const pos = slices.findIndex(Boolean);
    const edit = { sourceRevisionId: id, operation: { kind: "slice", layer: Math.floor(pos / 1024) + 1,
      cells: [[pos % 1024, slices[pos] === 1 ? 2 : 1]] } };
    const path = "/api/v1/projects/" + projectId + "/assets/" + a.artifact.assetId;
    const change = (payload: object) => api.inject({ method: "POST", url: path + "/voxel-edits", payload });
    const preview = (await change(edit)).json();
    expect(preview.changed).toBe(1);
    const edited = await change({ ...edit, proof: preview.proof });
    expect(edited.statusCode).toBe(201);
    const revisionId = edited.json().id;
    const decision = await api.inject({ method: "POST", url: path + "/reviews",
      payload: { revisionId, decision: "approve", expectedActiveRevisionId: id } });
    expect(decision.statusCode).toBe(200);
    const [active] = await inspect();
    expect(active?.artifact.revisionId).toBe(revisionId);
    expect(active?.number).toBe(2);
    const changed = readZip((await download(active!)).rawPayload);
    const next = Buffer.from(JSON.parse(Buffer.from(changed.read("recipe.json")).toString()).slices, "base64");
    expect(next.filter((n, i) => n !== slices[i])).toHaveLength(1);
    expect(readZip((await download(reviewed)).rawPayload).read("model.vox")).toEqual(zip.read("model.vox"));
    expect(db.get("SELECT COUNT(*) n FROM jobs")).toEqual({ n: 0 });
    process.env.PIXELFORGE_VOXEL = "0";
    await run(request(), 422);
    expect((await download(reviewed)).statusCode).toBe(200);

  } finally { await close(); }
}, 20000);

test("no model, file or new revision when disabled, stale, unconfirmed, altered or outside the project", async () => {
  const { studio, db, source, projectId, other, url, run, view, publish, close } = await fixture();
  try {
    const data = request();
    process.env.PIXELFORGE_VOXEL = "0";
    await run(data, 422);
    process.env.PIXELFORGE_VOXEL = "1";
    await run(data, 422, url, { "x-pixelforge-public-proxy": "1" });
    await run(data, 404, url.replace(projectId, other.id));
    await run({ ...data, sha256: "0".repeat(64) }, 409);
    for (const delta of [{ consent: "image" }, { consent: undefined }, { productionMode: "image" }, { maxOutputBytes: 1024 },
      { prompt: "make several" }, { characterPreset: "idle-four" }, { reference: "client path" },
      { volume: { ...data.volume, depth: 40 } }]) await run({ ...data, ...delta }, 422);
    expect(db.get("SELECT COUNT(*) n FROM asset_revisions")).toEqual({ n: 1 });
    const item = await run({ ...data, volume: { ...data.volume, grid: 48, cellPx: 128, back: "wrap", finish: "bevel" } });
    const id = item.artifact.revisionId;
    expect(readPngInfo((await view(id, "atlas")).rawPayload)).toMatchObject({ width: 1024, height: 128 });
    const atlas = item.artifact.auxiliary![0]!;
    await writeFile(studio.blobs.pathFor(atlas.sha256), Buffer.alloc(atlas.bytes));
    expect((await view(id, "atlas")).statusCode).toBe(422);
    await run({ action: "adopt", resultId: id }, 409);
    const next = publish(source.revisionId);
    await run(data, 409);
    await run({ ...next, action: "adopt", resultId: id }, 409);
    expect((await view(id, "glb")).statusCode).toBe(409);
    expect(getRevision(db, projectId, id).status).toBe("candidate");
    expect(db.get("SELECT COUNT(*) n FROM jobs")).toEqual({ n: 0 });
  } finally { await close(); }
}, 20000);
