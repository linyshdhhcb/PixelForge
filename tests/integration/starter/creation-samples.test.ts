import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decode } from "fast-png";
import { readZip, writeZip } from "@/lib/zip";
import { hash } from "@/server/starter/official";

const read = (relative: string) => readFileSync(path.resolve(import.meta.dir, "../../..", relative));
const sample = (name: string) => read("web/public/samples/" + name);
const source = read("docs/media/voxel/cottage.zip");
const limits = { maxEntries: 8, maxEntryBytes: 1024 * 1024, maxTotalBytes: 2 * 1024 * 1024 };
const items = ["manifest.json", "cover.png", "views.png", "views.json", "model.vox", "model.glb", "recipe.json", "slices.png"];

function verifyCottage(bytes: Uint8Array) {
  const archive = readZip(bytes, limits);
  if (archive.paths.length !== items.length || items.some(name => !archive.has(name))) throw Error("missing sample entry");
  const manifest = JSON.parse(new TextDecoder().decode(archive.read("manifest.json")));
  for (const name of items.slice(1)) {
    const record = manifest.files.find((entry: { path: string }) => entry.path === name);
    const data = archive.read(name);
    if (record?.bytes !== data.length || record.sha256 !== hash(data)) throw Error("invalid sample entry " + name);
  }
  return archive;
}

test("local animation and voxel samples match the approved sources and the model package", () => {
  const strip = sample("idle.png");
  expect(hash(strip)).toBe("48460c85df09148ad25677bcd887bd9ab4d3236c60fb070c0a26c33b1a35fbc7");
  expect(strip.equals(read("demos/yimu-xiantian/assets/source/motion/idle.png"))).toBeTrue();
  expect(decode(strip)).toMatchObject({ width: 128, height: 32 });
  const zip = sample("cottage.zip");
  expect(hash(zip)).toBe("389b7b87325d2b41b03a860e8f4c58762a2661846141ffe2284d217c27f28e66");
  expect(zip.equals(source)).toBeTrue();
  const archive = verifyCottage(zip);
  const glb = sample("cottage.glb");
  expect(glb.equals(archive.read("model.glb"))).toBeTrue();
  expect(glb.toString("ascii", 0, 4)).toBe("glTF");
  expect(glb.readUInt32LE(4)).toBe(2);
  expect(glb.readUInt32LE(8)).toBe(glb.length);
  expect(new TextDecoder().decode(archive.read("model.vox").subarray(0, 4))).toBe("VOX ");
  const views = sample("cottage.png");
  expect(views.equals(archive.read("views.png"))).toBeTrue();
  expect(views.equals(read("docs/media/voxel/cottage.png"))).toBeTrue();
  expect(decode(views)).toMatchObject({ width: 1024, height: 128 });
  const metadata = JSON.parse(new TextDecoder().decode(archive.read("views.json")));
  expect(metadata.coverColumn).toBe(1);
  expect(metadata.frames).toHaveLength(8);
  for (let i = 0; i < 8; i++) {
    expect(metadata.frames[i]).toMatchObject({ column: i, yaw: 45 * i, rect: [128 * i, 0, 128, 128] });
  }
});

test("missing and altered sample entries fail verification even when the ZIP itself is intact", () => {
  const zip = readZip(source, limits);
  const entries = items.map(path => ({ path, bytes: zip.read(path), compress: false }));
  expect(() => verifyCottage(writeZip(entries.slice(0, -1)))).toThrow("missing sample entry");
  const model = entries.find(entry => entry.path === "model.glb")!;
  model.bytes = model.bytes.slice();
  model.bytes[0] = 0;
  expect(() => verifyCottage(writeZip(entries))).toThrow("invalid sample entry model.glb");
});
