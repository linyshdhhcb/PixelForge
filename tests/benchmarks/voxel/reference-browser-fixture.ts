// Serve the browser test in memory with the actual local pipeline and an approved sample.
import { readFile } from "node:fs/promises";
import type { ReferenceVolume } from "@/contracts/reference-voxel";
import { sha256Hex } from "@/domain/manifest/verify-files";
import { referenceSlices } from "@/server/generation/engines/voxel/reference-slices";
import { renderReferenceModel } from "@/server/project-workspace/reference-model";
import { inspectReference } from "@/server/project-workspace/style-references";

const source = await readFile(new URL("../../../demos/yimu-xiantian/assets/I003.png", import.meta.url));
const { bounds, facts } = await inspectReference(source);
const volume: ReferenceVolume = { grid: 32, cellPx: 64, depth: 14, finish: "bevel", back: "wrap" };
const { files } = await renderReferenceModel(await referenceSlices(source, volume), volume.cellPx);
console.log(JSON.stringify({
  volume, bounds, colors: facts.colors.map(color => color.hex),
  source: { sha256: sha256Hex(source), bytes: source.length, data: source.toString("base64") },
  files: files.map(({ fileKey, data, blob }) => ({
    fileKey, id: "fil_" + fileKey, sha256: sha256Hex(data), mime: blob.mime, bytes: data.byteLength,
    data: Buffer.from(data).toString("base64"),
  })),
}));
