import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { ReferenceVoxelPlan, type ReferenceVolume } from "@/contracts/reference-voxel";
import { VOXEL_FILES, VOXEL_SLOT_BYTES } from "@/contracts/voxel";
import { canonicalDigest } from "@/domain/canonical-json";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { readZip } from "@/lib/zip";
import { buildApi } from "../api";
import { createAsset, createProject, getRevision, publishRevision, reviewRevision, type RevisionView } from "../catalog/catalog";
import { countLibraryAssets } from "../catalog/library-membership";
import { voxelInventory } from "../export/voxel-package";
import { registeredDelivery, voxelRevision } from "../generation/delivery-integrity";
import { referenceSlices } from "../generation/engines/voxel/reference-slices";
import { makeTestStudio } from "../testing";
import { decideReference, publishReferenceFiles, referenceSource } from "./reference-candidates";
import { checkReferenceModel, readReferencePreview, referenceModelOutput, renderReferenceModel } from "./reference-model";
import { readReference } from "./reference-preview";
import { voxelChange } from "./voxel-change";
import { sourceEdges } from "./workspace-revisions";

const volume: ReferenceVolume = { grid: 32, cellPx: 64, depth: 12, finish: "bevel", back: "plain" };
const role = "reference-volume";

function sample() {
  const image = createImage(32, 32);
  fillRect(image, 6, 6, 20, 22, [68, 89, 104, 255]);
  fillRect(image, 9, 3, 14, 8, [245, 196, 78, 255]);
  fillRect(image, 5, 14, 6, 8, [235, 75, 60, 255]);
  return encodePng(image);
}

test("reference renderer keeps the v3 geometry, eight views and byte budgets", async () => {
  const recipe = await referenceSlices(sample(), { ...volume, grid: 48, cellPx: 128 });
  const model = await renderReferenceModel(recipe, 128);
  expect(model.files).toHaveLength(6);
  expect(model.files.reduce((n, f) => n + f.data.length, 0)).toBeLessThanOrEqual(VOXEL_SLOT_BYTES);
  const metadata = model.files.find(f => f.fileKey === "metadata")!;
  const view = JSON.parse(Buffer.from(metadata.data).toString());
  expect(view.frames.map((f: { yaw: number }) => f.yaw)).toEqual([0, 45, 90, 135, 180, 225, 270, 315]);
  expect(view.size).toBe(128);
  expect(model.report.voxelDigests).toEqual(Object.fromEntries(model.files.map(f => [f.fileKey, sha256Hex(f.data)])));
  expect(model.report.recipeKey).toBe(canonicalDigest(recipe));
  await expect(renderReferenceModel({ ...recipe, version: "voxel-recipe/2" }, 64)).rejects.toThrow();
  const disconnected = Buffer.from(recipe.slices!, "base64");
  disconnected[0] = 1;
  await expect(renderReferenceModel({ ...recipe, slices: disconnected.toString("base64") }, 64)).rejects.toThrow();
});

test("reviewed references deliver v3 models and retain the original non-runtime edge across two slice edits", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const { db, clock } = studio;
    const { id: projectId, activeStyleRevisionId: styleRevisionId } = createProject(db, clock, { name: "Voxel" });
    const source = createAsset(db, clock, { projectId, family: "item", kind: "misc", name: "Reference" });
    const stored = await studio.blobs.putBytes(sample());
    const original = publishRevision(db, clock, { projectId, assetId: source.id, styleRevisionId, origin: "generation",
      payload: { itemKey: "lamp", representations: [{ role: "world", state: "default", fileId: "prop",
        rect: [0, 0, 32, 32], logicalSize: [32, 32], sourceOffset: [0, 0], pivot: [16, 27] }] },
      files: [{ fileKey: "prop", role: "normalized", idx: 0, blob: { ...stored, mime: "image/png",
        modality: "raster", metadata: { width: 32, height: 32 } } }] });
    reviewRevision(db, clock, { projectId, assetId: source.id, revisionId: original.id,
      decision: "approve", expectedActiveRevisionId: null, reason: null });
    const { preview, png } = await readReference(studio, projectId, source.id, original.id);
    const recipe = await referenceSlices(png, volume);
    const model = await renderReferenceModel(recipe, volume.cellPx);
    const input = { mode: "voxel", version: "reference-voxel/1", consent: "local-only", source: referenceSource(preview),
      productionMode: "agent", maxOutputBytes: VOXEL_SLOT_BYTES, volume };
    const plan = ReferenceVoxelPlan.parse({ ...input, key: "1".repeat(64), digest: canonicalDigest(input) });
    const edges = [{ toRevisionId: original.id, role, runtime: false, ordinal: 0 }];
    const title = "Lamp";
    const candidate = await publishReferenceFiles(studio, preview, model.files, files => {
      const asset = createAsset(db, clock, { projectId, family: model.family, kind: model.kind, name: title });
      return publishRevision(db, clock, { projectId, assetId: asset.id, styleRevisionId, files, edges,
        payload: model.payload, origin: "local_process", technicalReport: { ...model.report, referencePlan: plan } });
    });
    const { assetId } = candidate;
    const output = referenceModelOutput(candidate, title);
    const glb = output.modelFiles!.find(f => f.format === "glb")!;
    const zipUrl = `/api/v1/projects/${projectId}/media/${glb.fileId}/download?format=voxel-zip`;
    expect(checkReferenceModel(candidate)).toHaveLength(6);
    expect(countLibraryAssets(db, projectId)).toBe(1);
    expect(() => voxelInventory(candidate)).toThrow();
    expect(registeredDelivery(db, projectId, output)).toBe(false);
    expect((await api.inject(zipUrl)).statusCode).toBeGreaterThanOrEqual(400);
    expect(sha256Hex(await readReferencePreview(studio, candidate, "atlas"))).toBe(output.auxiliary![0]!.sha256);
    expect(sha256Hex(await readReferencePreview(studio, candidate, "glb"))).toBe(glb.sha256);
    for (const referencePlan of [undefined, { ...plan, consent: "external" }, { ...plan, digest: "0".repeat(64) },
      { ...plan, volume: { ...volume, depth: volume.depth + 1 } }]) {
      expect(() => checkReferenceModel({ ...candidate, technicalReport: { ...model.report, referencePlan } })).toThrow();
    }
    expect(() => checkReferenceModel({ ...candidate, projectId: "other" })).toThrow();
    expect(() => checkReferenceModel({ ...candidate, files: candidate.files.slice(1) })).toThrow();
    expect(() => checkReferenceModel({ ...candidate, status: "rejected" })).toThrow();
    expect(referenceModelOutput({ ...candidate, status: "rejected" }, title)).toEqual(output);
    const approved = await decideReference(studio, preview, role, candidate.id, "adopt", checkReferenceModel);
    await expect(readReferencePreview(studio, approved, "glb")).rejects.toThrow();
    expect(countLibraryAssets(db, projectId)).toBe(2);
    expect(registeredDelivery(db, projectId, output)).toBe(true);
    expect(voxelRevision(db, projectId, assetId, approved.id, title)).toEqual(output);
    const zip = await api.inject(zipUrl);
    expect(zip.statusCode).toBe(200);
    const archive = readZip(zip.rawPayload);
    expect(archive.paths.slice().sort()).toEqual(["manifest.json", "slices.png", ...Object.values(VOXEL_FILES).map(f => f.name)].sort());
    expect(Buffer.from(archive.read("manifest.json")).toString()).not.toContain(original.id);
    expect(sha256Hex(archive.read("model.glb"))).toBe(glb.sha256);

    async function edit(previous: RevisionView, operation: { kind: "mirror" } | { kind: "slice"; layer: number; cells: [number, number][] }) {
      const run = (proof?: string) => voxelChange(studio, projectId, assetId, { sourceRevisionId: previous.id, proof, operation });
      const draft = await run();
      if (!("proof" in draft)) throw Error("Preview missing");
      const saved = await run(draft.proof);
      if (!("id" in saved)) throw Error("Candidate missing");
      const edited = reviewRevision(db, clock, { projectId, assetId, revisionId: saved.id,
        expectedActiveRevisionId: previous.id, decision: "approve", reason: null }).revision;
      expect(edited.technicalReport).not.toHaveProperty("referencePlan");
      expect(edited.technicalReport).toHaveProperty("referenceRootId", approved.id);
      expect(sourceEdges(db, projectId, edited.id)).toEqual(edges);
      expect(checkReferenceModel(edited)).toHaveLength(6);
      const next = referenceModelOutput(edited, title);
      expect(voxelRevision(db, projectId, assetId, edited.id, title)).toEqual(next);
      const metadata = JSON.parse(Buffer.from(await studio.blobs.read(next.metadataSha256!)).toString());
      expect(edited.technicalReport).toMatchObject({ raster: { sha256: next.sha256, pivot: metadata.anchor } });
      expect(edited.payload).toMatchObject({ representations: [{ pivot: metadata.anchor }] });
      return edited;
    }
    const data = Buffer.from(recipe.slices!, "base64");
    const i = data.findIndex(Boolean);
    const edited = await edit(approved, { kind: "slice", layer: 1 + Math.floor(i / 1024), cells: [[i % 1024, data[i] === 1 ? 2 : 1]] });
    await edit(edited, { kind: "mirror" });
    expect(referenceModelOutput(getRevision(db, projectId, approved.id), title)).toEqual(output);
    expect((await api.inject(zipUrl)).rawPayload.equals(zip.rawPayload)).toBe(true);
    await writeFile(studio.blobs.pathFor(glb.sha256), Buffer.alloc(glb.bytes));
    await expect(readReferencePreview(studio, candidate, "glb")).rejects.toThrow();
    expect((await api.inject(zipUrl)).statusCode).toBe(422);
  } finally {
    await api.close();
    studio.cleanup();
  }
}, 20_000);
