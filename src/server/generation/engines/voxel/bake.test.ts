import { expect, test } from "bun:test";
import { Document, NodeIO } from "@gltf-transform/core";
import sharp from "sharp";
import { VOXEL_FILES } from "@/contracts/voxel";
import { canonicalJson } from "@/domain/canonical-json";
import { DomainFailure } from "@/server/errors";
import { bakeViews, inspectViews } from "./bake";

const palette = ["#ff0000", "#0000ff"];

// A white horizontal face on the +X,+Z side. Every lit grey is equidistant from red and blue.
async function face() {
  const doc = new Document(), buffer = doc.createBuffer();
  const positions = [0.25, 0, 0.25, 0.25, 0, 1, 0.75, 0, 1, 0.75, 0, 0.25];
  const primitive = doc.createPrimitive()
    .setAttribute("POSITION", doc.createAccessor().setType("VEC3").setArray(Float32Array.from(positions)).setBuffer(buffer))
    .setAttribute("COLOR_0", doc.createAccessor().setType("VEC3").setArray(new Float32Array(12).fill(1)).setBuffer(buffer))
    .setIndices(doc.createAccessor().setType("SCALAR").setArray(Uint16Array.of(0, 1, 2, 0, 2, 3)).setBuffer(buffer));
  doc.getRoot().setDefaultScene(doc.createScene().addChild(doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive))));
  const io = new NodeIO();
  return io.readBinary(await io.writeBinary(doc));
}

for (const size of [64, 128] as const) {
  test(`voxel views share one ground origin, rotate from +Z to +X and resolve palette ties at ${size}px`, async () => {
    const doc = await face(), views = await bakeViews(doc, palette, size);
    await inspectViews({ ...views, metadata: JSON.parse(canonicalJson(views.metadata)) }, palette, size);
    expect(await bakeViews(doc, palette, size)).toEqual(views);
    const { data, info } = await sharp(views.atlas).raw().toBuffer({ resolveWithObject: true });
    expect([info.width, info.height, info.channels]).toEqual([8 * size, size, 4]);
    const centers: number[] = [];
    const pixels = new Set<number>();
    for (let column = 0; column < 8; column++) {
      let total = 0, count = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const offset = ((y * 8 + column) * size + x) * 4;
        if (!data[offset + 3]) continue;
        total += x + 0.5;
        count++;
        pixels.add(data.readUInt32BE(offset));
      }
      centers.push(total / count);
    }
    expect([...pixels]).toEqual([0xff0000ff]);
    expect(centers.map(x => Math.sign(x - size / 2))).toEqual([1, -1, -1, -1, -1, 1, 1, 1]);
    expect(views.metadata.anchor).toEqual([size / 2, size / 2]);
    expect(views.metadata.frames).toEqual(Array.from({ length: 8 }, (_, column) => ({
      column, yaw: column * 45, rect: [column * size, 0, size, size], anchor: views.metadata.anchor, sha256: expect.any(String),
    })));
    const second = await sharp(views.atlas).extract({ left: size, top: 0, width: size, height: size }).raw().toBuffer();
    expect(await sharp(views.cover).raw().toBuffer()).toEqual(second);
  });
}

test("voxel inspection checks all pixels outside the cover and detects reordered directions", async () => {
  const views = await bakeViews(await face(), palette, 64);
  const source = await sharp(views.atlas).raw().toBuffer();
  async function damaged(change: (data: Buffer) => void, reason: string) {
    const data = Buffer.from(source);
    change(data);
    const atlas = await sharp(data, { raw: { width: 512, height: 64, channels: 4 } }).png().toBuffer();
    await expect(inspectViews({ ...views, atlas }, palette, 64)).rejects.toMatchObject({ details: { reason } });
  }
  const last = (512 * 32 + 7 * 64 + 32) * 4;
  await damaged(data => data.writeUInt32BE(0xff00007f, last), "voxel_view_alpha");
  await damaged(data => data.writeUInt32BE(0x00ff00ff, last), "voxel_view_color");
  await damaged(data => data.writeUInt32BE(0xff0000ff, last + 30 * 4), "voxel_view_clipped");
  await damaged(data => {
    for (let y = 0; y < 64; y++) data.fill(0, (512 * y + 448) * 4, (512 * y + 512) * 4);
  }, "voxel_view_empty");
  await damaged(data => {
    for (let y = 0; y < 64; y++) {
      const row = y * 512 * 4;
      source.copy(data, row, row + 1024, row + 1280);
      source.copy(data, row + 1024, row, row + 256);
    }
  }, "voxel_view_metadata");
});

test("voxel inspection rejects drift, mismatched cover, malformed images and oversized inputs", async () => {
  const doc = await face(), views = await bakeViews(doc, palette, 64);
  const other = await bakeViews(doc, [...palette].reverse(), 64);
  const drift = { ...views.metadata, anchor: [32, 34] };
  const shifted = JSON.parse(canonicalJson(views.metadata));
  shifted.frames[7].anchor[0]++;
  const wrong = await sharp(views.cover).webp({ lossless: true }).toBuffer();
  for (const change of [
    { metadata: drift }, { metadata: shifted }, { metadata: { ...views.metadata, camera: {} } }, { cover: other.cover },
    { cover: wrong }, { cover: Buffer.concat([views.cover, Buffer.of(0)]) },
    { atlas: views.cover }, { atlas: views.atlas.subarray(0, 32) }, { cover: Buffer.alloc(VOXEL_FILES.cover.maxBytes + 1) },
  ]) await expect(inspectViews({ ...views, ...change }, palette, 64)).rejects.toBeInstanceOf(DomainFailure);
  await expect(bakeViews(doc, [], 64)).rejects.toBeInstanceOf(DomainFailure);
  await expect(bakeViews(new Document(), palette, 64)).rejects.toBeInstanceOf(DomainFailure);
  doc.createAnimation();
  await expect(bakeViews(doc, palette, 64)).rejects.toBeInstanceOf(DomainFailure);
});

test("voxel rasterization limits total sampled area across directions", async () => {
  const doc = await face();
  const repeated = Uint16Array.from({ length: 30_000 * 3 }, (_, i) => i % 3);
  doc.getRoot().listMeshes()[0]!.listPrimitives()[0]!.getIndices()!.setArray(repeated);
  await expect(bakeViews(doc, palette, 128)).rejects.toMatchObject({ details: { reason: "voxel_view_budget" } });
});

test("voxel rendering yields between directions and honors cancellation", async () => {
  const doc = await face(), control = new AbortController();
  const reason = new Error("cancelled");
  setImmediate(() => control.abort(reason));
  await expect(bakeViews(doc, palette, 64, control.signal)).rejects.toBe(reason);
  await expect(inspectViews(await bakeViews(doc, palette, 64), palette, 64, control.signal)).rejects.toBe(reason);
});
