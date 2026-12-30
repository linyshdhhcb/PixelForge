import { expect, test } from "bun:test";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { buildApi } from "../api";
import { makeTestStudio } from "../testing";
import { createAsset, getAsset, publishRevision, reviewRevision } from "./assets";
import { countLibraryAssets } from "./library-membership";
import { createProject } from "./projects";

function setup() {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const { db, clock } = studio;
  const projectId = createProject(db, clock, { name: "Library" }).id;
  const asset = (name: string, project = projectId) =>
    createAsset(db, clock, { projectId: project, family: "item", kind: "misc", name });
  let color = 0;
  async function publish(item: ReturnType<typeof asset>, technicalReport?: Record<string, unknown>) {
    const image = createImage(16, 16);
    fillRect(image, 2, 2, 10, 10, [++color, 80, 45, 255]);
    const blob = await studio.blobs.putBytes(encodePng(image));
    return publishRevision(db, clock, {
      assetId: item.id, projectId: item.projectId, origin: "edit", styleRevisionId: null, technicalReport,
      payload: { itemKey: "potion", representations: [{ role: "world", state: "default", fileId: "prop",
        rect: [0, 0, 16, 16], sourceOffset: [0, 0], logicalSize: [16, 16], pivot: [8, 12] }] },
      files: [{ fileKey: "prop", role: "normalized", idx: 0,
        blob: { ...blob, mime: "image/png", modality: "raster", metadata: { width: 16, height: 16 } } }],
    });
  }
  async function approved(item: ReturnType<typeof asset>) {
    const revision = await publish(item);
    return reviewRevision(db, clock, { projectId: item.projectId, assetId: item.id, revisionId: revision.id,
      expectedActiveRevisionId: null, decision: "approve", reason: null }).revision;
  }
  const search = "/api/v1/assets/search?groupSkills=1&projectId=" + projectId;
  const pending = search + "&status=candidate";
  const read = async (path: string) => {
    const response = await api.inject(path);
    expect(response.statusCode).toBe(200);
    return response.json();
  };
  async function close() { await api.close(); studio.cleanup(); }
  return { db, clock, api, projectId, asset, publish, approved, search, pending, read, close };
}

test("candidate search previews the pending revision without changing adoption or permitting delivery", async () => {
  const { db, projectId, asset, approved, publish, api, read, search, pending, close } = setup();
  try {
    const item = asset("Potion");
    const active = await approved(item);
    expect((await read(pending)).total).toBe(0);
    const edit = await publish(item, { spec: { form: "tile" } });
    const base = "/api/v1/projects/" + projectId;
    const candidate = { id: item.id, revisionId: edit.id, status: "candidate", coverFileId: edit.files[0]!.id, form: "tile" };
    for (const url of [pending, pending + "&q=Potion&form=tile", base + "/assets/search?status=candidate"]) {
      expect(await read(url)).toMatchObject({ total: 1, assets: [candidate] });
    }
    expect((await read(pending + "&form=still")).total).toBe(0);
    for (const url of [search, search + "&status=approved"]) {
      expect(await read(url)).toMatchObject({ total: 1, assets: [{
        id: item.id, revisionId: active.id, status: "approved", coverFileId: active.files[0]!.id, form: "still",
      }] });
    }
    expect(await read(base + "/assets/" + item.id)).toMatchObject({
      asset: { approvedRevisionId: active.id },
      revisions: [{ id: edit.id, status: "candidate" }, { id: active.id, status: "approved" }],
    });
    expect(countLibraryAssets(db, projectId)).toBe(1);
    const download = (id: string) => api.inject(base + "/media/" + id + "/download?format=png");
    expect((await download(active.files[0]!.id)).statusCode).toBe(200);
    expect((await download(edit.files[0]!.id)).statusCode).toBe(422);
    const rejectEdit = (reason: string) => api.inject({
      method: "POST", url: base + "/assets/" + item.id + "/reviews",
      payload: { decision: "reject", revisionId: edit.id, expectedActiveRevisionId: active.id, reason },
    });
    expect((await rejectEdit("  ")).statusCode).toBe(422);
    expect((await read(pending)).total).toBe(1);
    expect((await rejectEdit("Stray white pixels")).statusCode).toBe(200);
    expect((await read(pending)).total).toBe(0);
    expect((await read(search)).assets[0].revisionId).toBe(active.id);
  } finally { await close(); }
});

test("candidate pages use one latest independent revision per visible asset and keep project and release scope", async () => {
  const { db, clock, projectId, asset, approved, publish, api, read, search, pending, close } = setup();
  try {
    const item = asset("Potion");
    const active = await approved(item);
    const earlier = await publish(item);
    const latest = await publish(item);
    const other = createProject(db, clock, { name: "Other" }).id;
    await publish(asset("Potion", other));
    const archived = asset("Archived");
    await publish(archived);
    db.run("UPDATE assets SET archived_at=created_at WHERE id=:id", { id: archived.id });
    const restricted = asset("Set only");
    await approved(restricted);
    for (const report of [{ bindingOnly: true }, { revisionSet: "set_pending" }, { referencePlan: { key: "reference" } }]) {
      await publish(item, report);
      await publish(restricted, report);
    }
    expect(await read(pending + "&page=7&limit=1")).toMatchObject({
      total: 1, page: 1, assets: [{ id: item.id, projectId, revisionId: latest.id }],
    });
    expect((await read("/api/v1/assets/search?status=candidate&groupSkills=1")).total).toBe(2);
    reviewRevision(db, clock, { projectId, assetId: item.id, decision: "reject", revisionId: latest.id,
      expectedActiveRevisionId: active.id, reason: "Use a warmer hue" });
    expect(await read(pending)).toMatchObject({ total: 1, assets: [{ revisionId: earlier.id }] });
    expect(getAsset(db, projectId, item.id).approvedRevisionId).toBe(active.id);

    db.run(`INSERT INTO revision_sets (id,project_id,base_epoch,digest,input_json,execution_id,job_id,manifest_json,created_at)
      VALUES ('set_active',:project,0,'example','{}','example','job_example',:manifest,:now)`,
      { project: projectId, manifest: JSON.stringify({ visible: 1, entries: [{ id: active.id }] }), now: clock.now().toISOString() });
    db.run("INSERT INTO revision_set_heads (project_id,active_id,epoch) VALUES (:project,'set_active',1)", { project: projectId });
    expect(await read(search + "&deliverySet=set_active")).toMatchObject({ total: 1, assets: [{ revisionId: active.id }] });
    expect((await read(pending + "&deliverySet=set_active")).total).toBe(0);
    expect((await api.inject(pending + "&deliverySet=set_stale")).statusCode).toBe(409);
  } finally { await close(); }
});
