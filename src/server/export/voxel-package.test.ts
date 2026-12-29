import { expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { commands } from "@/client";
import { VOXEL_FILES, type VoxelFileKind, type VoxelRecipe } from "@/contracts/voxel";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { verifyVox } from "../../../tools/voxel/voxel-verify-real";
import { encodeZip, readZip } from "@/lib/zip";
import { buildApi } from "../api";
import {
  createAsset, createProject, insertUpload, publishRevision, reviewRevision, type PublishFile,
} from "../catalog/catalog";
import { renderVoxels } from "../generation/engines/voxel/render";
import { makeTestStudio } from "../testing";
import { requestExport } from "./exports";
import { buildPortablePackage } from "./package";
import { previewDelivery } from "./workspace-delivery";

const kinds = Object.keys(VOXEL_FILES) as VoxelFileKind[];
const recipe: VoxelRecipe = {
  version: "voxel-recipe/1", grid: 32, palette: ["#bf6432", "#ffeab4"],
  parts: [{ id: "body", ops: [
    { op: "box", min: [12,0,12], max: [19,3,19], c: 1 },
    { op: "box", min: [13,4,14], max: [18,4,19], c: 2 },
  ] }],
};

async function fixture(sample?: "roadster" | "fighter" | "cottage") {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  const { db, clock } = studio;
  const projectId = createProject(db, clock, { name: "Models" }).id;
  const root = "/api/v1/projects/" + projectId;
  const archive = sample && readZip(await Bun.file("docs/media/voxel/"+sample+".zip").bytes());
  const source: VoxelRecipe = archive ? JSON.parse(Buffer.from(archive.read("recipe.json")).toString()) : recipe;
  const size = archive ? 128 : 64;
  const contents = archive
    ? Object.fromEntries(kinds.map(kind => [kind, archive.read(VOXEL_FILES[kind].name)])) as Record<VoxelFileKind,Uint8Array>
    : (await renderVoxels(recipe, 64)).files;
  const files: PublishFile[] = await Promise.all(kinds.map(async kind => {
    const f = VOXEL_FILES[kind];
    const stored = await studio.blobs.putBytes(contents[kind]);
    return { fileKey: f.key, role: f.role, idx: 0, blob: {
      ...stored, mime: f.mime, modality: f.mime === "image/png" ? "raster" as const : "data" as const,
      metadata: f.mime === "image/png" ? { width: kind === "cover" ? size : 8 * size, height: size } : {},
    } };
  }));
  function publish(report = {}, assetId = createAsset(db, clock, { projectId, family: "item", kind: "misc", name: "Box" }).id) {
    const rev = publishRevision(db, clock, {
      projectId, assetId, origin: "generation", styleRevisionId: null,
      payload: { itemKey: "box", representations: [{ role: "world", state: "default", fileId: "prop",
        rect: [0, 0, size, size], sourceOffset: [0, 0], logicalSize: [size, size], pivot: [size/2, size-4] }] },
      files, technicalReport: {
        spec: { production: "voxel-static", size, voxel: { grid: source.grid }, palette: { colors: source.palette } },
        engineVersion: sample ? "3.0.0" : "1.0.0", recipe: source, voxelDigests: Object.fromEntries(files.map(f => [f.fileKey, f.blob.sha256])), ...report,
      },
    });
    const file = (kind: VoxelFileKind) => rev.files.find(f => f.fileKey === VOXEL_FILES[kind].key)!;
    const raw = (kind: VoxelFileKind) => root + "/media/" + file(kind).id;
    const url = (kind: VoxelFileKind, format = VOXEL_FILES[kind].name.split(".").at(-1)!) =>
      raw(kind) + "/download?format=" + format;
    const approve = () => reviewRevision(db, clock, {
      projectId, assetId, revisionId: rev.id, decision: "approve", reason: null, expectedActiveRevisionId: rev.predecessorId,
    });
    return { rev, assetId, file, raw, url, approve };
  }
  return { studio, api, root, projectId, files, contents, publish, async close() { await api.close(); studio.cleanup(); } };
}

test("approved downloads share the SDK paths, exact file bytes, MIME, disposition and deterministic seven-entry ZIP", async () => {
  const f = await fixture();
  try {
    const { api, contents } = f;
    const a = f.publish();
    a.approve();
    for (const kind of kinds) {
      const spec = VOXEL_FILES[kind];
      const format = spec.name.split(".").at(-1)!;
      const path = commands["asset.download"].parse({ fileId: a.file(kind).id, format }).path;
      expect(f.root + path).toBe(a.url(kind));
      const response = await api.inject(a.url(kind));
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toStartWith(spec.mime);
      expect(response.headers["content-disposition"]).toContain(spec.name);
      expect(response.headers["x-content-type-options"]).toBe("nosniff");
      expect(response.rawPayload.equals(contents[kind])).toBe(true);
      const raw = await api.inject(a.raw(kind) + "?variant=original");
      expect(raw.statusCode).toBe(["cover", "metadata", "atlas"].includes(kind) ? 200 : 415);
    }
    const url = f.root + commands["asset.download"].parse({ fileId: a.file("glb").id, format: "voxel-zip" }).path;
    expect((await api.inject({ method: "HEAD", url })).statusCode).toBe(200);
    const zip = await api.inject(url);
    expect(zip.statusCode).toBe(200);
    expect(zip.headers["content-type"]).toBe("application/zip");
    expect(zip.rawPayload.equals((await api.inject(url)).rawPayload)).toBe(true);
    const archive = readZip(zip.rawPayload);
    expect(archive.paths.slice().sort()).toEqual(["manifest.json", ...kinds.map(k => VOXEL_FILES[k].name)].sort());
    const manifest = JSON.parse(Buffer.from(archive.read("manifest.json")).toString());
    expect(manifest.engine).toBe("voxel@1.0.0");
    expect(manifest.files).toHaveLength(6);
    for (const kind of kinds) {
      const spec = VOXEL_FILES[kind];
      expect(manifest.files).toContainEqual({ path: spec.name, purpose: kind, role: spec.role, mime: spec.mime,
        bytes: contents[kind].length, sha256: sha256Hex(contents[kind]) });
      expect(Buffer.from(archive.read(spec.name)).equals(contents[kind])).toBe(true);
    }
    f.publish({}, a.assetId).approve();
    expect((await api.inject(a.url("glb"))).statusCode).toBe(200);
  } finally { await f.close(); }
});

test("unapproved, archived, public, wrong-project and unlicensed media cannot deliver voxel files", async () => {
  const f = await fixture();
  try {
    const { api, studio: { db, clock } } = f;
    const a = f.publish({ workspaceEdit: { machinePassed: true, sourceRevisionId: null } });
    expect((await api.inject(a.raw("cover"))).statusCode).toBe(422);
    expect((await api.inject(a.url("glb") + "&candidate=" + a.rev.id)).statusCode).toBe(422);
    expect((await api.inject(a.url("voxel-recipe"))).statusCode).toBe(422);
    const assetPath = f.root + "/assets/" + a.assetId;
    for (const path of [assetPath, assetPath + "/revisions"])
      expect((await api.inject(path)).json().revisions[0].technicalReport.recipe).toBeUndefined();
    a.approve();
    const other = createProject(db, clock, { name: "Other" }).id;
    expect((await api.inject(a.url("glb").replace(f.projectId, other))).statusCode).toBe(404);
    for (const url of [a.url("glb"), a.url("glb", "voxel-zip"), a.raw("metadata")]) {
      const proxy = await api.inject({ url, headers: { "x-pixelforge-public-proxy": "1" } });
      expect(proxy.statusCode).toBeGreaterThanOrEqual(400);
      expect(proxy.json().code).toBe("capability_missing");
    }
    for (const url of [a.url("glb", "json"), a.url("vox", "aseprite"), a.url("cover", "voxel-zip"), a.url("atlas", "glb")])
      expect((await api.inject(url)).statusCode).toBe(415);
    for (const report of [{ license: { status: "blocked" } }, { qa: { license: { status: "missing" } } }, { referenceOnly: true }]) {
      const blocked = f.publish(report);
      blocked.approve();
      expect((await api.inject(blocked.raw("atlas"))).statusCode).toBe(422);
      expect((await api.inject(blocked.url("glb", "voxel-zip"))).statusCode).toBe(422);
    }
    for (const kind of ["glb", "vox", "voxel-recipe"] as const) {
      const blob = f.files.find(file => file.fileKey === VOXEL_FILES[kind].key)!.blob;
      const upload = insertUpload(db, clock, { projectId: f.projectId, originalName: VOXEL_FILES[kind].name, expiresAt: null, blob });
      expect((await api.inject(a.url(kind).replace(a.file(kind).id, upload.id))).statusCode).toBe(404);
      expect((await api.inject(f.root + "/media/" + upload.id)).statusCode).toBe(404);
    }
    db.run("UPDATE assets SET archived_at = :now WHERE id = :id", { now: clock.now().toISOString(), id: a.assetId });
    expect((await api.inject(a.url("vox"))).statusCode).toBe(404);
    expect((await api.inject(a.raw("cover"))).statusCode).toBe(404);
  } finally { await f.close(); }
});

test("a forged inventory or broken file fails closed before sending any ZIP", async () => {
  const f = await fixture();
  try {
    const { api, studio } = f;
    const bad = f.publish({ voxelDigests: {} });
    bad.approve();
    expect((await api.inject(bad.url("glb"))).statusCode).toBe(422);
    const a = f.publish();
    a.approve();
    const broken = a.file("vox");
    await writeFile(studio.blobs.pathFor(broken.sha256), new Uint8Array(broken.bytes));
    expect((await api.inject(a.url("vox"))).statusCode).toBe(422);
    expect((await api.inject(a.url("glb", "voxel-zip"))).statusCode).toBe(422);
    await studio.blobs.remove(broken.sha256);
    expect((await api.inject(a.url("glb", "voxel-zip"))).statusCode).toBe(404);
  } finally { await f.close(); }
});

test("portable-v1 warns about voxel covers, unsupported Godot targets reject models", async () => {
  const f = await fixture();
  try {
    const a = f.publish();
    a.approve();
    const revisionIds = [a.rev.id];
    const delivery = await previewDelivery(f.studio, f.projectId, { revisionIds });
    expect(delivery.partitions[0]?.warnings).toEqual(["voxel_cover_only"]);
    const pkg = await buildPortablePackage(f.studio.db, f.studio.blobs, f.projectId, revisionIds);
    expect(pkg.report.warnings).toEqual(["voxel_cover_only"]);
    expect(pkg.manifest.files).toHaveLength(1);
    expect(pkg.manifest.files[0]?.sha256).toBe(a.file("cover").sha256);
    expect(() => requestExport(f.studio, f.projectId, { revisionIds, profile: "godot-v1" })).toThrow("voxel ZIP");
  } finally { await f.close(); }
});

for (const sample of ["roadster","fighter","cottage"] as const) {
  test("U03 project cover and editable package: "+sample,async()=>{
    const f = await fixture(sample);
    try {
      const item = f.publish();
      item.approve();
      const ids = [item.rev.id];
      const preview = await previewDelivery(f.studio,f.projectId,{revisionIds:ids});
      expect(preview.partitions[0]?.warnings).toContain("voxel_cover_only");
      const pkg = await buildPortablePackage(f.studio.db,f.studio.blobs,f.projectId,ids);
      const project = readZip(encodeZip(pkg.files));
      const part = preview.partitions[0]!;
      expect(part.manifest.profile).toBe("portable-v1");
      expect(part.files).toEqual(pkg.files.map(({ path, bytes }) => ({ path, bytes: bytes.byteLength })));
      expect(part.contentBytes).toBe(project.paths.reduce((sum, path) => sum + project.read(path).length, 0));
      expect(part.manifest.entries.map(e => e.revisionId)).toEqual(ids);
      expect(preview.problems).toEqual([]);
      const cover = pkg.manifest.files[0]!;
      expect(project.paths.slice().sort()).toEqual(["manifest.json",cover.path].sort());
      expect(sha256Hex(project.read(cover.path))).toBe(item.file("cover").sha256);

      const response = await f.api.inject(item.url("glb","voxel-zip"));
      expect(response.statusCode).toBe(200);
      const single = readZip(response.rawPayload);
      expect(single.paths.slice().sort()).toEqual(["manifest.json","slices.png",...kinds.map(k=>VOXEL_FILES[k].name)].sort());
      for(const k of kinds) expect(sha256Hex(single.read(VOXEL_FILES[k].name))).toBe(item.file(k).sha256);
      const original = readZip(await Bun.file("docs/media/voxel/"+sample+".zip").bytes());
      expect(single.read("slices.png")).toEqual(original.read("slices.png"));
      for (const path of single.paths) expect(path).toMatch(/^[a-z0-9_-]+\.[a-z0-9]+$/);
      expect(JSON.stringify(JSON.parse(Buffer.from(single.read("manifest.json")).toString())))
        .not.toMatch(/https?:\/\/|api[_-]?key|authorization|prompt|rawResponse|referenceImage/i);
      const model = JSON.parse(Buffer.from(single.read("recipe.json")).toString());
      verifyVox(model,Buffer.from(single.read("model.vox")));
      const glb = Buffer.from(single.read("model.glb"));
      expect(glb.toString("ascii",0,4)).toBe("glTF");
      expect(glb.readUInt32LE(8)).toBe(glb.length);
      const scene = JSON.parse(glb.toString("utf8",20,20+glb.readUInt32LE(12)));
      expect(scene.meshes[0].primitives[0].attributes.POSITION).toBeDefined();
    } finally { await f.close(); }
  });
}

import {voxelChange} from "../project-workspace/voxel-change";
import {voxelInventory} from "./voxel-package";
import {getRevision} from "../catalog/catalog";
import {voxelRevision} from "../generation/delivery-integrity";

for(const kind of ["mirror","slice"] as const)
test("W06 verified "+kind+" edits become deliverable only after explicit approval",async()=>{
 const f=await fixture("roadster");
 try{
   const a=f.publish();a.approve();
   const raw=Buffer.from((a.rev.technicalReport as {recipe:{slices:string}}).recipe.slices,"base64");
   const offset=raw.findIndex(Boolean);
   const input={sourceRevisionId:a.rev.id,operation:kind==="mirror"?{kind}:{kind,layer:1+Math.floor(offset/1024),cells:[[offset%1024,0]] as [number,number][]}};
   const run=(proof?:string)=>voxelChange(f.studio,f.projectId,a.assetId,{...input,proof});
   const first=await run();
   if(!("proof" in first))throw Error("Expected preview");
   expect(first.proof).toBeTruthy();
   await expect(run("0".repeat(64))).rejects.toThrow();
   const saved=await run(first.proof);
   if(!("id" in saved))throw Error("Expected revision");
   const id=saved.id;
   const get=()=>getRevision(f.studio.db,f.projectId,id);
   const lookup=()=>voxelRevision(f.studio.db,f.projectId,a.assetId,id,"Car");
   expect(lookup()).toBeNull();
   expect(()=>voxelInventory(get())).toThrow();
   const url=(kind:VoxelFileKind)=>f.root+"/media/"+get().files.find(x=>x.fileKey===VOXEL_FILES[kind].key)!.id+
     "/download?format="+VOXEL_FILES[kind].name.split(".").at(-1);
   for(const kind of kinds){
     for(const suffix of ["","&candidate="+id])expect((await f.api.inject(url(kind)+suffix)).statusCode).toBeGreaterThanOrEqual(400);
   }
   a.rev.files.forEach(file=>expect(get().files.map(x=>x.id)).not.toContain(file.id));
   reviewRevision(f.studio.db,f.studio.clock,{projectId:f.projectId,assetId:a.assetId,revisionId:id,decision:"approve",reason:null,expectedActiveRevisionId:a.rev.id});
   expect(lookup()?.revisionId).toBe(id);
   for(const kind of kinds)expect((await f.api.inject(url(kind))).statusCode).toBe(200);
   expect(()=>voxelInventory({...get(),predecessorId:null})).toThrow();
   expect(()=>voxelInventory({...get(),technicalReport:{...get().technicalReport as object,voxelDigests:{}}})).toThrow();
   await expect(run(first.proof)).rejects.toThrow();
 }finally{await f.close()}
});
