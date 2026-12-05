import { expect, test } from "bun:test";
import { Document, NodeIO } from "@gltf-transform/core";
import { createHash } from "node:crypto";
import sharp from "sharp";
import type { RigBakeResult, RigSourceView } from "@/contracts/rig-import";
import { buildApi } from "../api";
import { createProject, getRevision } from "../catalog/catalog";
import { makeTestStudio } from "../testing";

async function fixture() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const accessor = (type: "SCALAR" | "VEC3" | "VEC4", values: number[]) =>
    doc.createAccessor().setType(type).setArray(Float32Array.from(values)).setBuffer(buffer);
  const primitive = doc.createPrimitive()
    .setAttribute("POSITION", accessor("VEC3", [-0.4, 0, 0, 0.4, 0, 0, 0.35, 1, 0, -0.35, 1, 0]))
    .setAttribute("JOINTS_0", doc.createAccessor().setType("VEC4")
      .setArray(Uint8Array.from([0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0])).setBuffer(buffer))
    .setAttribute("WEIGHTS_0", accessor("VEC4", [1, 0, 0, 0, 1, 0, 0, 0, 0.9, 0.1, 0, 0, 0.9, 0.1, 0, 0]))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(Uint16Array.from([0, 1, 2, 2, 3, 0])).setBuffer(buffer))
    .setMaterial(doc.createMaterial().setBaseColorFactor([0.07, 0.5, 0.24, 1]));
  const tip = doc.createNode("Upper joint");
  const root = doc.createNode("Base joint").addChild(tip);
  const body = doc.createNode("Body").setMesh(doc.createMesh().addPrimitive(primitive))
    .setSkin(doc.createSkin().setSkeleton(root).addJoint(root).addJoint(tip));
  doc.createScene().addChild(root).addChild(body);
  const wave = doc.createAnimationSampler().setInput(accessor("SCALAR", [0, 0.5, 1]))
    .setOutput(accessor("VEC4", [0, 0, 0, 1, 0, 0, 0.4, Math.sqrt(0.84), 0, 0, 0, 1]));
  doc.createAnimation("Bend").addSampler(wave).addChannel(doc.createAnimationChannel()
    .setTargetNode(tip).setTargetPath("rotation").setSampler(wave));
  const io = new NodeIO();
  const glb = await io.writeBinary(doc);
  const json = await io.writeJSON(doc);
  const sourceBuffer = json.json.buffers![0]!;
  const resources = json.resources[sourceBuffer.uri!]!;
  sourceBuffer.uri = `data:application/octet-stream;base64,${Buffer.from(resources).toString("base64")}`;
  return { glb, json: json.json };
}

test("imports an animated rig, reuses the queued bake, publishes lineage, and downloads actual sprite frames", async () => {
  const studio = makeTestStudio();
  const app = buildApi(studio);
  try {
    const project = createProject(studio.db, studio.clock, { name: "Imported characters" });
    const other = createProject(studio.db, studio.clock, { name: "Separate project" });
    const base = `/api/v1/projects/${project.id}`;
    const outsider = `/api/v1/projects/${other.id}`;
    const model = await fixture();
    const upload = (name: string, bytes: Uint8Array) => app.inject({
      method: "POST", url: `${base}/rig-sources?${new URLSearchParams({ name, license: "CC0-1.0" })}`,
      headers: { "content-type": "application/octet-stream" }, payload: Buffer.from(bytes),
    });
    const imported = await upload("Bend.glb", model.glb);
    expect(imported.statusCode).toBe(201);
    const { source } = imported.json<{ source: RigSourceView }>();
    expect(source).toMatchObject({ jointCount: 2, triangles: 2, animations: [{ name: "Bend", available: true, durationMs: 1000 }] });
    expect((await upload("Bend.glb", model.glb)).json()).toMatchObject({ source: { id: source.id }, created: false });
    expect((await app.inject(`${outsider}/rig-sources/${source.id}`)).statusCode).toBe(404);
    expect((await upload("Bend.gltf", new TextEncoder().encode(JSON.stringify(model.json)))).statusCode).toBe(201);
    model.json.buffers![0]!.uri = "separate.bin";
    expect((await upload("Bend.gltf", new TextEncoder().encode(JSON.stringify(model.json)))).json()).toMatchObject({
      code: "validation_failed", details: { reason: "external_resource" },
    });
    const request = { sourceId: source.id, animation: 0, direction: "S", size: 64, fps: 8, playback: "once" };
    const submit = (root: string) => app.inject({ method: "POST", url: `${root}/rig-bakes`, payload: request });
    expect((await submit(outsider)).statusCode).toBe(404);
    const { statusUrl, jobId } = (await submit(base)).json();
    expect((await submit(base)).json()).toMatchObject({ jobId, created: false });
    expect(await studio.runner().runOnce()).toBe(true);
    const { job } = (await app.inject(statusUrl)).json<{ job: { state: string; result: RigBakeResult } }>();
    expect(job.state).toBe("succeeded");
    const { output, links, fileStem } = job.result;
    expect(output.preview).toMatchObject({ playback: "once", kind: "animation" });
    expect(output.preview?.frames).toHaveLength(8);
    expect(getRevision(studio.db, project.id, output.revisionId)).toMatchObject({
      origin: "import", status: "approved", payload: { rigRevisionId: links.rigRevisionId, motionRevisionId: links.motionRevisionId },
    });
    expect(getRevision(studio.db, project.id, links.rigRevisionId).payload).toMatchObject({ baseRevisionId: links.baseRevisionId });
    expect(getRevision(studio.db, project.id, links.motionRevisionId).payload).toMatchObject({ skeleton: { joints: expect.any(Array) }, loop: false });
    const image = await app.inject(`${base}/media/${output.fileId}/download?format=png&name=${fileStem}`);
    expect(image.statusCode).toBe(200);
    expect(createHash("sha256").update(image.rawPayload).digest("hex")).toBe(output.sha256);
    const left = (frame: number) => sharp(image.rawPayload).extract({ left: frame * 64, top: 0, width: 64, height: 64 }).raw().toBuffer();
    expect(await left(1)).not.toEqual(await left(4));
    const sidecar = await app.inject(`${base}/media/${output.metadataFileId}/download?format=json`);
    expect(sidecar.json()).toMatchObject({ imageFile: `${fileStem}.png`, source: { sha256: source.sha256 }, totalDurationMs: 1000 });
  } finally {
    await app.close();
    studio.cleanup();
  }
});
