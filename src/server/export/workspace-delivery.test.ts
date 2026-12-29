import { expect, spyOn, test } from "bun:test";
import { createProject, createAsset, publishRevision, reviewRevision } from "../catalog/catalog";
import { makeTestStudio } from "../testing";
import { listExports } from "./exports";
import { DeliveryConfirmation, DeliverySelection, previewDelivery, submitDelivery } from "./workspace-delivery";

async function inventory() {
  const studio = makeTestStudio();
  const { db, clock } = studio;
  const projectId = createProject(db, clock, { name: "Selection" }).id;
  const image = await studio.blobs.putBytes(await Bun.file("demos/yimu-xiantian/assets/I003.png").bytes());
  const contents = { ...image, mime: "image/png", modality: "raster" as const, metadata: { width: 32, height: 32 } };
  function item(index: number, source?: { id: string; assetId: string }) {
    const assetId = source?.assetId ?? createAsset(db, clock,
      { projectId, family: "item", kind: "misc", name: "Item " + index }).id;
    const rev = publishRevision(db, clock, {
      projectId, assetId, origin: "generation", styleRevisionId: null, predecessorId: source?.id,
      payload: { itemKey: "item-" + index, representations: [{ role: "world", state: "default", fileId: "prop",
        rect: [0, 0, 32, 32], sourceOffset: [0, 0], logicalSize: [32, 32], pivot: [16, 28] }] },
      files: [{ fileKey: "prop", role: "normalized", idx: 0, blob: contents }],
    });
    reviewRevision(db, clock, { projectId, assetId, revisionId: rev.id, decision: "approve", reason: null,
      expectedActiveRevisionId: source?.id ?? null });
    return rev;
  }
  return { studio, projectId, item };
}

test("D01 portable preview partitions 500/501 unique revisions, checks shared bytes once and enqueues nothing", async () => {
  const { studio, projectId, item } = await inventory();
  try {
    const ids = studio.db.transaction(() => Array.from({ length: 501 }, (_, i) => item(i).id));
    const verify = spyOn(studio.blobs, "verify");
    const preview = await previewDelivery(studio, projectId, { revisionIds: [...ids, ids[0]!] });
    expect(preview.problems).toEqual([]);
    expect(preview.partitions.map(p => p.revisionIds.length)).toEqual([500, 1]);
    expect(preview.partitions.flatMap(p => p.revisionIds)).toEqual([...ids].sort());
    expect(verify).toHaveBeenCalledTimes(1);
    verify.mockRestore();
    for (const p of preview.partitions) {
      expect(p.manifest.entries).toHaveLength(p.revisionIds.length);
      expect(p.files.map(f => f.path)).toContain("manifest.json");
      expect(p.files.reduce((n, f) => n + f.bytes, 0)).toBe(p.contentBytes);
    }
    const exact = await previewDelivery(studio, projectId, { revisionIds: ids.slice(0, 500) });
    expect(exact.partitions).toHaveLength(1);
    expect(listExports(studio.db, projectId)).toHaveLength(0);
    expect(DeliverySelection.safeParse({ revisionIds: Array(2001).fill(ids[0]) }).success).toBe(false);
    expect(DeliveryConfirmation.safeParse({ revisionIds: ids, digest: exact.digest, partition: 4 }).success).toBe(false);
  } finally { studio.cleanup(); }
}, 30000);

test("D01 portable confirmation rejects changed adoption, digest, partition, archive and project. Retries reuse the export.", async () => {
  const { studio, projectId, item } = await inventory();
  try {
    const original = item(1);
    const selection = { revisionIds: [original.id] };
    const draft = await previewDelivery(studio, projectId, selection);
    const input = { ...selection, digest: draft.digest!, partition: 0 };
    const send = (data = input) => submitDelivery(studio, projectId, data);
    await expect(send({ ...input, digest: "0".repeat(64) })).rejects.toMatchObject({ code: "revision_conflict" });
    await expect(send({ ...input, partition: 1 })).rejects.toMatchObject({ code: "revision_conflict" });
    const other = createProject(studio.db, studio.clock, { name: "Other" }).id;
    expect((await previewDelivery(studio, other, selection)).digest).toBeNull();
    const next = item(1, original);
    await expect(send()).rejects.toMatchObject({ code: "revision_conflict" });
    expect(listExports(studio.db, projectId)).toHaveLength(0);
    const latest = await previewDelivery(studio, projectId, { revisionIds: [next.id] });
    const valid = { revisionIds: latest.revisionIds, digest: latest.digest!, partition: 0 };
    const first = await send(valid);
    const repeat = await send(valid);
    expect(repeat.export.id).toBe(first.export.id);
    expect(repeat.created).toBe(false);
    studio.db.run("UPDATE assets SET archived_at = :now WHERE id = :id", {
      now: studio.clock.now().toISOString(), id: original.assetId,
    });
    await expect(send(valid)).rejects.toMatchObject({ code: "revision_conflict" });
    expect(listExports(studio.db, projectId)).toHaveLength(1);
  } finally { studio.cleanup(); }
});
