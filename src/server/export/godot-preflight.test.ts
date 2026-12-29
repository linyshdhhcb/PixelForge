import { expect, test } from "bun:test";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { buildApi } from "../api";
import { createAsset, createProject, publishRevision, reviewRevision } from "../catalog/catalog";
import { makeTestStudio } from "../testing";

test("Godot resource preflight is local and read-only, reports mixed inputs and rechecks active revisions", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const { db, clock } = studio;
    const projectId = createProject(db, clock, { name: "Godot assets" }).id;
    const foreign = createProject(db, clock, { name: "Other" }).id;
    const image = createImage(16, 16);
    fillRect(image, 1, 1, 10, 10, [255, 128, 0, 255]);
    const stored = await studio.blobs.putBytes(encodePng(image));
    const blob = { sha256: stored.sha256, bytes: stored.bytes, mime: "image/png", modality: "raster" as const, metadata: { width: 16, height: 16 } };
    function publish(name: string, options: { texture?: boolean; candidate?: boolean; owner?: string;
      previous?: { id: string; assetId: string }; dependency?: string } = {}) {
      const owner = options.owner ?? projectId;
      const assetId = options.previous?.assetId ?? createAsset(db, clock, {
        projectId: owner, name, family: options.texture ? "texture" : "item", kind: options.texture ? "material" : "misc",
      }).id;
      const region = { fileId: "prop", rect: [0, 0, 16, 16], logicalSize: [16, 16] };
      const revision = publishRevision(db, clock, {
        projectId: owner, assetId, styleRevisionId: null, origin: "generation", predecessorId: options.previous?.id,
        payload: options.texture ? { ...region, material: "stone", repeatAxes: { x: false, y: false },
          requestedAxes: { x: true, y: false }, seamReport: { method: "check", threshold: 1, x: null, y: null } }
          : { itemKey: "lantern", representations: [{ ...region, role: "world", state: "default", sourceOffset: [0, 0], pivot: [8, 12] }] },
        files: [{ fileKey: "prop", role: "normalized", idx: 0, blob }],
        edges: options.dependency ? [{ toRevisionId: options.dependency, role: "texture", runtime: true, ordinal: 0 }] : [],
      });
      if (!options.candidate) reviewRevision(db, clock, { projectId: owner, assetId, revisionId: revision.id,
        expectedActiveRevisionId: options.previous?.id ?? null, decision: "approve", reason: null });
      return revision;
    }
    const dependency = publish("Texture", { texture: true });
    const item = publish("Lamp", { dependency: dependency.id });
    const other = publish("Other", { owner: foreign });
    const draft = publish("Draft", { candidate: true });
    const archived = publish("Archived");
    db.run("UPDATE assets SET archived_at = created_at WHERE id = :id", { id: archived.assetId });
    const url = `/api/v1/projects/${projectId}/exports`;
    const preview = (revisionIds: string[], headers = {}, profile = "godot-v1") =>
      api.inject({ method: "POST", url: url + "/godot-preview", headers, payload: { revisionIds, profile } });
    const submit = (id: string, headers: Record<string, string> = { "x-pixelforge-selection": "active" }) =>
      api.inject({ method: "POST", url, headers, payload: { revisionIds: [id], profile: "godot-v1" } });
    const valid = await preview([item.id, item.id]);
    expect(valid.statusCode).toBe(200);
    expect(valid.json()).toEqual({ revisionIds: [item.id], dependencies: [dependency.id], files: 1, bytes: blob.bytes, problems: [] });
    const rejected = await preview([item.id, dependency.id, other.id, archived.id, draft.id]);
    expect(rejected.json().problems).toEqual(expect.arrayContaining([
      { revisionId: dependency.id, code: "unsupported_asset" }, { revisionId: other.id, code: "not_found" },
      { revisionId: draft.id, code: "not_approved" }, { revisionId: archived.id, code: "not_approved" },
    ]));
    expect((await preview([item.id], { "x-pixelforge-public-proxy": "1" })).json().code).toBe("capability_missing");
    expect((await preview([item.id], {}, "portable-v1")).statusCode).toBe(422);
    expect((await preview(Array(501).fill(item.id))).statusCode).toBe(422);
    expect((await submit(item.id, { "x-pixelforge-selection": "active", "x-pixelforge-public-proxy": "1" })).json().code).toBe("capability_missing");
    const next = publish("New lamp", { previous: item });
    expect((await submit(item.id)).json().code).toBe("revision_conflict");
    expect((await api.inject(url)).json().exports).toEqual([]);
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM jobs")?.n).toBe(0);
    expect((await submit(next.id)).statusCode).toBe(202);
    // The regular endpoint still accepts an explicitly pinned, approved historical revision.
    expect((await submit(item.id, {})).statusCode).toBe(202);
    await studio.blobs.remove(blob.sha256);
    expect((await preview([next.id])).json().problems).toEqual([{ revisionId: next.id, code: "invalid_file" }]);
    expect((await submit(next.id)).json().code).toBe("revision_conflict");
  } finally {
    await api.close();
    studio.cleanup();
  }
});
