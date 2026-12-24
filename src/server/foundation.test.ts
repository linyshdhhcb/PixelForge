import { expect, test } from "bun:test";
import { createImage, encodePng, fillRect } from "@/lib/media/png";
import { readZip } from "@/lib/zip";
import { buildApi } from "./api";
import { createAsset, getRevision, publishRevision, reviewRevision } from "./catalog/catalog";
import { makeTestStudio } from "./testing";
import { reservePlannerSession } from "./trial-quota";
import { JobQueue } from "./jobs/queue";
import { createProject } from "./catalog/projects";

test.each(["portable-v1", "godot-v1"] as const)("queues and downloads a sprite and clip as %s", async (profile) => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const { db, clock } = studio;
    const created = await api.inject({ method: "POST", url: "/api/v1/projects", payload: { name: "PixelForge fixture" } });
    expect(created.statusCode).toBe(201);
    const { project: { id: projectId } } = created.json<{ project: { id: string } }>();
    const image = createImage(16, 16);
    fillRect(image, 3, 3, 7, 7, [225, 90, 35, 255]);
    const png = encodePng(image);
    const stored = await studio.blobs.putBytes(png);
    const blob = { sha256: stored.sha256, bytes: stored.bytes, mime: "image/png", modality: "raster" as const, metadata: { width: 16, height: 16 } };
    const logicalSize = [16, 16];
    const pivot = [8, 12];
    const rect = [0, 0, 16, 16];
    const items = [
      { family: "item" as const, kind: "consumable", name: "Potion", payload: { itemKey: "potion", representations: [{ role: "world", state: "default", fileId: "image", rect, sourceOffset: [0, 0], logicalSize, pivot }] } },
      { family: "character" as const, kind: "clip", name: "Cat Idle", payload: { rigRevisionId: null, motionRevisionId: null, action: "idle", state: null, stance: null, direction: "S", logicalSize, pivot, margins: { left: 0, right: 0, top: 0, bottom: 0 }, playback: "loop", frames: [{ frameId: "idle-1", durationMs: 80, layers: [{ partId: "body", fileId: "image", rect, offset: [0, 0] }], sockets: [], rootOffset: [0, 0] }], events: [] } },
    ];
    const revisionIds = items.map(({ payload, ...input }) => {
      const { id: assetId } = createAsset(db, clock, { projectId, ...input });
      const revision = publishRevision(db, clock, {
        projectId, assetId, payload, origin: "generation", styleRevisionId: null,
        files: [{ fileKey: "image", role: "normalized", idx: 0, blob }],
      });
      return reviewRevision(db, clock, { projectId, assetId, revisionId: revision.id, expectedActiveRevisionId: null, decision: "approve", reason: null }).revision.id;
    });

    const projectUrl = `/api/v1/projects/${projectId}`;
    const exportsUrl = `${projectUrl}/exports`;
    const submission = { method: "POST" as const, url: exportsUrl, headers: { "idempotency-key": profile }, payload: { revisionIds, profile } };
    const queued = await api.inject(submission);
    expect(queued.statusCode).toBe(202);
    const location = queued.headers.location!;
    expect(location).toStartWith(`${exportsUrl}/`);
    expect((await api.inject(submission)).headers.location).toBe(location);
    expect((await api.inject(`${location}/download`)).statusCode).toBe(404);
    expect(await studio.runner().runOnce()).toBe(true);
    expect((await api.inject(location)).json()).toMatchObject({ export: { state: "ready" } });
    const download = await api.inject(`${location}/download`);
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-type"]).toBe("application/zip");
    expect(Number(download.headers["content-length"])).toBe(download.rawPayload.length);
    const archive = readZip(download.rawPayload);
    const manifest = JSON.parse(new TextDecoder().decode(archive.read("manifest.json")));
    expect(manifest.entries).toHaveLength(2);
    for (const file of manifest.files) expect(Buffer.from(archive.read(file.path))).toEqual(Buffer.from(png));
    if (profile === "godot-v1") {
      expect(new TextDecoder().decode(archive.read("godot/project.godot"))).toContain("gallery.tscn");
      expect(archive.paths.some((path) => path.startsWith("godot/scenes/") && path.endsWith(".tscn"))).toBe(true);
    }

    const fileId = getRevision(db, projectId, revisionIds[0]!).files[0]!.id;
    const mediaUrl = `${projectUrl}/media/${fileId}`;
    const media = await api.inject(mediaUrl);
    expect(media.statusCode).toBe(200);
    expect(media.rawPayload).toEqual(Buffer.from(png));
    const cached = await api.inject({ url: mediaUrl, headers: { "if-none-match": media.headers.etag } });
    expect(cached.statusCode).toBe(304);
    expect(cached.rawPayload).toHaveLength(0);

    const other = createProject(db, clock, { name: "Other gallery" });
    const { payload, ...otherInput } = items[0]!;
    const variant = createAsset(db, clock, { ...otherInput, projectId: other.id, name: "Amber potion" });
    publishRevision(db, clock, { projectId: other.id, assetId: variant.id, payload, origin: "generation", styleRevisionId: null,
      files: [{ fileKey: "image", role: "normalized", idx: 0, blob }] });
    createAsset(db, clock, { ...otherInput, projectId: other.id, name: "Unpublished placeholder" });
    const catalog = "/api/v1/assets/search";
    const first = (await api.inject(catalog + "?limit=2")).json();
    const second = (await api.inject(catalog + "?limit=2&page=2")).json();
    expect(first).toMatchObject({ page: 1, total: 3 });
    expect(second).toMatchObject({ page: 2, total: 3 });
    expect([...first.assets, ...second.assets].map(row => row.name).sort()).toEqual(["Amber potion", "Cat Idle", "Potion"]);
    expect((await api.inject(catalog + "?motion=animated")).json()).toMatchObject({ total: 1, assets: [
      { name: "Cat Idle", motion: "animated", projectId, projectName: "PixelForge fixture",
        createdAt: expect.any(String), coverFrame: { width: 16, height: 16, rect } },
    ] });
    expect((await api.inject(catalog + "?motion=static&projectId=" + other.id)).json()).toMatchObject({ total: 1, assets: [
      { id: variant.id, motion: "static", status: "candidate", projectId: other.id, projectName: "Other gallery" },
    ] });
    expect((await api.inject(`/api/v1/projects/${other.id}/assets/search?status=empty`)).json()).toMatchObject({ total: 1 });
  } finally {
    await api.close();
    studio.cleanup();
  }
});

test("rejects invalid hosts, cross-origin mutations and invalid request bodies", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const url = "/api/v1/projects";
    const health = await api.inject("/api/v1/health");
    expect(health.statusCode).toBe(200);
    const healthView = health.json();
    expect(healthView).toMatchObject({ sqlite: { schemaVersion: healthView.sqlite.latest }, worker: { online: false } });

    const host = await api.inject({ url, headers: { host: "example.test" } });
    expect(host.statusCode).toBe(403);
    expect(host.json().code).toBe("forbidden_host");

    const origin = await api.inject({ method: "POST", url, headers: { origin: "https://example.test" }, payload: { name: "Test" } });
    expect(origin.statusCode).toBe(403);
    expect(origin.json().code).toBe("forbidden_origin");

    const malformed = await api.inject({ method: "POST", url, headers: { "content-type": "application/json" }, payload: "{" });
    expect(malformed.statusCode).toBe(422);
    expect(malformed.json().code).toBe("validation_failed");

    const oversized = await api.inject({ method: "POST", url, payload: { name: "x".repeat(1024 * 1024) } });
    expect(oversized.statusCode).toBe(413);
    expect(oversized.json().code).toBe("payload_too_large");

    const emptyRetry = await api.inject({ method: "POST", url: `${url}/missing/jobs/missing/retry`, headers: { "content-type": "application/json" } });
    expect(emptyRetry.statusCode).toBe(404);
    expect(emptyRetry.json().code).toBe("not_found");
  } finally {
    await api.close();
    studio.cleanup();
  }
});

test("enforces optional API credentials and shared trial limits without charging an idempotent replay", async () => {
  const studio = makeTestStudio();
  const priorToken = process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN;
  const priorLimit = process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS;
  const token = "local-trial-test-non-secret-token-42";
  process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN = token;
  process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS = "1";
  const api = buildApi(studio);
  try {
    const url = "/api/v1/projects";
    expect((await api.inject(url)).statusCode).toBe(401);
    expect((await api.inject({ url, headers: { authorization: "Bearer bad" } })).statusCode).toBe(401);
    expect((await api.inject({ url, headers: { authorization: `Bearer ${token}` } })).statusCode).toBe(200);
    reservePlannerSession(studio.config.paths.dataDir);
    expect(() => reservePlannerSession(studio.config.paths.dataDir)).toThrow(/limit is exhausted/);
    const project = createProject(studio.db, studio.clock, { name: "Trial quotas" });
    const queue = new JobQueue(studio.db, studio.clock, { maxActiveJobs: 1 });
    const request = { projectId: project.id, kind: "generation", request: {}, idempotencyKey: "trial-a" } as const;
    const first = queue.enqueue(request);
    expect(queue.enqueue(request)).toMatchObject({ job: { id: first.job.id }, created: false });
    expect(() => queue.enqueue({ ...request, idempotencyKey: "trial-b" })).toThrow(/queue is full/);
    queue.requestCancel(project.id, first.job.id);
    expect(queue.enqueue({ ...request, idempotencyKey: "trial-b" }).created).toBe(true);
  } finally {
    if (priorToken === undefined) delete process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN;
    else process.env.PIXELFORGE_LOCAL_ACCESS_TOKEN = priorToken;
    if (priorLimit === undefined) delete process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS;
    else process.env.PIXELFORGE_TRIAL_MAX_PLANNER_SESSIONS = priorLimit;
    await api.close();
    studio.cleanup();
  }
});

test("revision dependencies are project-scoped, historical and unique across paths", async () => {
  const studio = makeTestStudio();
  const api = buildApi(studio);
  try {
    const { db, clock } = studio;
    const projectId = createProject(db, clock, { name: "Graph" }).id;
    const other = createProject(db, clock, { name: "Other" }).id;
    const assetId = createAsset(db, clock, { projectId, family: "item", kind: "consumable", name: "Potion" }).id;
    const stored = await studio.blobs.putBytes(encodePng(createImage(16, 16)));
    const publish = (...ids: string[]) => publishRevision(db, clock, {
      assetId, projectId, origin: "generation", styleRevisionId: null,
      payload: { itemKey: "potion", representations: [{ role: "world", state: "default", fileId: "image",
        rect: [0,0,16,16], sourceOffset: [0,0], logicalSize: [16,16], pivot: [8,12] }] },
      files: [{ fileKey: "image", role: "normalized", idx: 0, blob: { sha256: stored.sha256,
        bytes: stored.bytes, mime: "image/png", modality: "raster", metadata: { width: 16, height: 16 } } }],
      edges: ids.map((toRevisionId, ordinal) => ({ toRevisionId, role: "production-input", ordinal, runtime: false })),
    }).id;
    const base = publish(), left = publish(base), right = publish(base), root = publish(left, right);
    publish(root);
    reviewRevision(db,clock,{ projectId,assetId,revisionId:right,expectedActiveRevisionId:null,decision:"approve",reason:null });
    const url = (id: string) => `/api/v1/projects/${id}/revisions/${root}/dependencies`;
    const res = await api.inject(url(projectId));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().dependencies.map((r: { revisionId: string }) => r.revisionId)).toEqual([base,left,right]);
    expect(res.json().dependencies).toMatchObject([
      { assetName:"Potion", direct:false, active:false, activeRevisionId:right, activeNumber:3 },
      { direct:true, active:false }, { direct:true, active:true },
    ]);
    expect((await api.inject(url(other))).statusCode).toBe(404);
    expect((await api.inject(url(projectId).replace(root,base))).json().dependencies).toEqual([]);
    expect((await api.inject(url(projectId))).json()).toEqual(res.json());
  } finally {
    await api.close();
    studio.cleanup();
  }
});

import {createVector,editable,renderVector,resizePanel} from "./generation/engines/vector";
import sharp from "sharp";
test("vector paths reject active content, preserve editable download and match panel raster",async()=>{
  const s=makeTestStudio(),app=buildApi(s);
  try{
    const p=createProject(s.db,s.clock,{name:"Vector"}).id;
    const path={points:[[8,1],[15,8],[8,15],[1,8]],fill:"#469632",stroke:"#14141c"};
    const geometry={width:16,height:16,paths:[path]};
    for(const item of [{svg:"<script/>"},{fill:"url(https://example.org)"},{onload:"alert(1)"},{points:[["<",0],[0,1]]}])
      expect(()=>createVector(s,p,{...geometry,paths:[{...path,...item}]})).toThrow();
    expect(()=>editable({geometry,colors:["#14141c"]})).toThrow();
    const recipe={geometry,colors:["#14141c","#469632"]};
    const {svg}=editable(recipe);
    const g=await renderVector(recipe);
    const rgba=await sharp(g.png).ensureAlpha().raw().toBuffer();
    expect(rgba[3]).toBe(0);
    expect(rgba).toEqual(await sharp(svg).ensureAlpha().raw().toBuffer());
    const icon=await createVector(s,p,geometry);
    reviewRevision(s.db,s.clock,{projectId:p,assetId:icon.assetId,revisionId:icon.id,decision:"approve",reason:null,expectedActiveRevisionId:null});
    const url="/api/v1/projects/"+p+"/media/"+icon.files.find(f=>f.fileKey==="prop")!.id+"/download?format=svg";
    for(let i=0;i<2;i++){
      const result=await app.inject({method:"GET",url});
      expect(result.statusCode).toBe(200);
      expect(result.body).toBe(svg.toString());
    }
    const nineSlice={left:4,right:4,top:4,bottom:4};
    expect(()=>createVector(s,p,{...geometry,width:8,nineSlice})).toThrow();
    for(const width of [12,64,128]){
      const resized=resizePanel({width:32,height:24,nineSlice,paths:[{...path,points:[[1,1],[31,1],[31,23],[1,23]]}]},width,24);
      expect(resized.paths[0]!.points).toEqual([[1,1],[width-1,1],[width-1,23],[1,23]]);
      const panel=await createVector(s,p,resized);
      expect(panel.payload).toMatchObject({logicalSize:[width,24],nineSlice});
    }
  }finally{await app.close();s.cleanup()}
});
