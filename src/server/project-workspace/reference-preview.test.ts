import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { buildApi } from "../api";
import { createAsset, createProject, getProject, publishRevision, reviewRevision, type RevisionView } from "../catalog/catalog";
import { recordGeneratedProp } from "../generation/execution/publish-artifact";
import { makeTestStudio } from "../testing";
import { readReference } from "./reference-preview";

function sample() {
  const image = createImage(16, 16);
  fillRect(image, 2, 3, 10, 9, [255, 128, 0, 255]);
  fillRect(image, 5, 6, 1, 1, [10, 40, 70, 128]);
  return encodePng(image);
}

test("the workspace still publisher produces a selectable reference without exposing private metadata", async () => {
  const studio = makeTestStudio();
  try {
    const project = createProject(studio.db, studio.clock, { name: "Production" });
    const projectId = project.id;
    studio.queue.enqueue({ projectId, kind: "generation", request: {}, idempotencyKey: "fixture" });
    const worker = studio.queue.claim("fixture")!;
    const png = sample();
    const output = recordGeneratedProp({
      ...studio, ...worker, workDir: studio.config.paths.staging, signal: new AbortController().signal, checkpoint() {},
    }, {
      name: "Lamp", kind: "misc", size: 16, itemKey: "lamp", styleRevisionId: project.activeStyleRevisionId!,
      image: { png, pivot: [8, 12], foreground: 90, paletteColors: 2 },
      provenance: { spec: { form: "still", profile: "prop" }, recipe: { private: "omit" } }, result: {},
    }, await studio.blobs.putBytes(png), await studio.blobs.putBytes(new TextEncoder().encode('{"pivot":[8,12]}')));
    const writes = () => studio.db.get("SELECT total_changes() AS n");
    const before = writes();
    const { preview, png: bytes, revision } = await readReference(studio, projectId, output.assetId, output.revisionId);
    expect(writes()).toEqual(before);
    expect(Buffer.from(bytes).equals(png)).toBe(true);
    expect(revision.status).toBe("approved");
    expect(preview).toEqual({
      projectId, assetId: output.assetId, revisionId: output.revisionId, fileId: output.fileId, sha256: output.sha256,
      number: 1, title: "Lamp", origin: "generation", width: 16, height: 16, styleRevisionId: project.activeStyleRevisionId,
      bounds: [2, 3, 10, 9], colors: ["#FF8000", "#0A2846"],
    });
  } finally { studio.cleanup(); }
});

test("local PNG preflight rejects unapproved, inaccessible and incompatible sources without creating work or editing style", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const { db, clock } = studio;
    const project = createProject(db, clock, { name: "Here" });
    const foreign = createProject(db, clock, { name: "Other" });
    const png = sample();
    const stored = await studio.blobs.putBytes(png);
    function publish(options: {
      owner?: string; candidate?: boolean; role?: string; report?: Record<string, unknown>; prior?: RevisionView;
      dependency?: string; runtime?: boolean; file?: typeof stored; sidecar?: typeof stored;
    } = {}) {
      const projectId = options.owner ?? project.id;
      const assetId = options.prior?.assetId ?? createAsset(db, clock, { projectId, name: "Lamp", family: "item", kind: "misc" }).id;
      const { sha256, bytes } = options.file ?? stored;
      const revision = publishRevision(db, clock, {
        projectId, assetId, styleRevisionId: null, origin: "local_process",
        technicalReport: options.report ?? { spec: { form: "still", profile: "character" } },
        payload: { itemKey: "lamp", representations: [{ role: "world", state: "default", fileId: "prop",
          rect: [0, 0, 16, 16], logicalSize: [16, 16], sourceOffset: [0, 0], pivot: [8, 12] }] },
        files: [{ fileKey: "prop", role: options.role ?? "normalized", idx: 0, blob: {
          sha256, bytes, mime: "image/png", modality: "raster", metadata: { width: 16, height: 16 },
        } }, ...(options.sidecar ? [{ fileKey: "metadata", role: "metadata", idx: 0, blob: {
          ...options.sidecar, mime: "application/json", modality: "data" as const, metadata: {},
        } }] : [])],
        edges: options.dependency ? [{ toRevisionId: options.dependency, role: "source", runtime: options.runtime ?? false, ordinal: 0 }] : [],
      });
      if (!options.candidate) reviewRevision(db, clock, { projectId, assetId, revisionId: revision.id,
        expectedActiveRevisionId: options.prior?.id ?? null, decision: "approve", reason: null });
      return revision;
    }
    const original = publish();
    const selected = publish({ dependency: original.id });
    const elsewhere = publish({ owner: foreign.id });
    const candidate = publish({ candidate: true });
    const archived = publish();
    db.run("UPDATE assets SET archived_at = created_at WHERE id = :id", { id: archived.assetId });
    const animated = Buffer.concat([png.subarray(0, 33), Buffer.from("000000006163544C00000000", "hex"), png.subarray(33)]);
    const invalid = [
      publish({ role: "raw" }), publish({ report: { license: { status: "blocked" } } }),
      publish({ report: { qa: { license: { status: "missing" } } } }),
      publish({ report: { referenceOnly: true } }), publish({ report: { spec: { form: "clip" } } }),
      publish({ report: { recipe: { type: "identity/1" } } }), publish({ report: { spec: { character: {} } } }),
      publish({ report: { spec: { production: "voxel-static" } } }), publish({ report: { raster: { preview: { kind: "animation" } } } }),
      publish({ dependency: original.id, runtime: true }), publish({ file: await studio.blobs.putBytes(animated) }),
      publish({ sidecar: await studio.blobs.putBytes(new TextEncoder().encode('{"preview":{"kind":"animation"}}')) }),
      publish({ file: await studio.blobs.putBytes(encodePng(createImage(16, 16))) }),
    ];
    const request = (asset: RevisionView, data = {}, headers = {}) => api.inject({
      method: "POST", url: `/api/v1/projects/${project.id}/assets/${asset.assetId}/reference-preview`,
      payload: { revisionId: asset.id, ...data }, headers,
    });
    // HTTP request telemetry is independent of project state.
    const state = () => db.get(`SELECT
      (SELECT count(*) FROM asset_revisions) AS revisions, (SELECT count(*) FROM reviews) AS reviews,
      (SELECT count(*) FROM revision_files) AS files, (SELECT count(*) FROM uploads) AS uploads,
      (SELECT count(*) FROM style_revisions) AS styles`);
    const before = state();
    const result = await request(selected);
    expect(result.statusCode).toBe(200);
    expect(result.headers["cache-control"]).toBe("private, no-store");
    expect(result.json()).toMatchObject({ number: 1, origin: "local_process", styleRevisionId: null, bounds: [2, 3, 10, 9] });
    expect(result.json()).not.toHaveProperty("png");
    expect(result.json()).not.toHaveProperty("revision");
    const denied = await request(selected, {}, { "x-pixelforge-public-proxy": "1" });
    expect(denied.json().code).toBe("capability_missing");
    const derive = (data: object) => api.inject({
      method: "POST", url: `/api/v1/projects/${project.id}/assets/${selected.assetId}/reference-derivation`,
      payload: { revisionId: selected.id, sha256: stored.sha256, ...data },
    });
    const inspected = await derive({ action: "inspect" });
    expect(inspected.statusCode).toBe(200);
    const requestId = crypto.randomUUID();
    const rejected = await derive({ action: "design", requestId, consent: "external", pose: { feature: "private fixture" } });
    expect(rejected.statusCode).toBe(422);
    const { entries } = studio.telemetry.list({ limit: 15, source: "api" }, project.id);
    for (const [response, name, outcome] of [[result, "reference.preview", "ok"], [denied, "reference.preview", "failed"],
      [inspected, "reference.derive", "ok"], [rejected, "reference.derive", "failed"]] as const) {
      const record = entries.find(e => e.requestId === response.headers["x-pixelforge-request-id"] && e.name === name);
      expect(record?.traceId).toBe(String(response.headers["x-pixelforge-trace-id"]));
      expect(record?.attributes.outcome).toBe(outcome);
      expect(record?.durationMs).toBeGreaterThanOrEqual(0);
    }
    for (const secret of [stored.sha256, "private fixture", requestId, stored.path, Buffer.from(png).toString("base64")])
      expect(JSON.stringify(entries)).not.toContain(secret);
    for (const data of [{ fileId: original.files[0]!.id }, { sha256: stored.sha256 }, { allowExternal: true }, { path: "local" }])
      expect((await request(selected, data)).statusCode).toBe(422);
    expect((await request(selected, { revisionId: original.id })).statusCode).toBe(404);
    expect((await request(selected, { revisionId: elsewhere.id })).statusCode).toBe(404);
    expect((await request(elsewhere)).statusCode).toBe(404);
    for (const revision of [candidate, archived]) expect((await request(revision)).statusCode).toBe(409);
    for (const revision of invalid) expect((await request(revision)).statusCode).toBe(422);
    expect(state()).toEqual(before);

    const inProgress = readReference(studio, project.id, original.assetId, original.id);
    const replaced = publish({ prior: original });
    await expect(inProgress).rejects.toMatchObject({ code: "revision_conflict" });
    expect((await request(original)).statusCode).toBe(409);
    expect((await request(replaced)).json().number).toBe(2);
    db.run("UPDATE blobs SET metadata_json = json_set(metadata_json, '$.width', 17) WHERE sha256 = :hash", { hash: stored.sha256 });
    expect((await request(selected)).json().details.reason).toBe("reference_size");
    await writeFile(stored.path, Buffer.alloc(png.length));
    expect((await request(selected)).json().details.reason).toBe("reference_file");
    await studio.blobs.remove(stored.sha256);
    expect((await request(selected)).json().details.reason).toBe("reference_file");
    expect(getProject(db, project.id)).toEqual(project);
    expect(db.get("SELECT COUNT(*) AS n FROM jobs")).toEqual({ n: 0 });
    expect(db.get("SELECT COUNT(*) AS n FROM asset_plans")).toEqual({ n: 0 });
    expect(db.get("SELECT COUNT(*) AS n FROM style_revisions")).toEqual({ n: 2 });
  } finally {
    await api.close();
    studio.cleanup();
  }
});
