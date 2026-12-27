import { setImmediate } from "node:timers/promises";
import { Document, NodeIO } from "@gltf-transform/core";
import { VOXEL_FILES, type VoxelRecipe } from "@/contracts/voxel";
import { DomainFailure } from "../../../errors";
import { compileVoxels } from "./grid";
import { meshVoxels } from "./mesh";

interface Models {
  vox: Uint8Array;
  glb: Uint8Array;
}

function invalid(reason: string): never {
  throw new DomainFailure("validation_failed", "Invalid voxel model", { reason });
}

function checkSize(kind: keyof Models, bytes: Uint8Array) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || bytes.byteLength > VOXEL_FILES[kind].maxBytes) {
    invalid(`voxel_${kind}_size`);
  }
}

function chunk(id: string, content: Buffer, children = Buffer.alloc(0)) {
  const header = Buffer.alloc(12);
  header.write(id, 0, 4, "ascii");
  header.writeUInt32LE(content.length, 4);
  header.writeUInt32LE(children.length, 8);
  return Buffer.concat([header, content, children]);
}

/** Single-model MagicaVoxel v150. Palette index 1 refers to the first RGBA entry. */
function writeVox(recipe: VoxelRecipe, data: Uint8Array, occupied: number) {
  const { grid: n, palette } = recipe;
  const header = Buffer.alloc(8);
  header.write("VOX ");
  header.writeUInt32LE(150, 4);
  const size = Buffer.alloc(12);
  for (const offset of [0, 4, 8]) size.writeUInt32LE(n, offset);
  const cells = Buffer.alloc(4 + 4 * occupied);
  cells.writeUInt32LE(occupied);
  let offset = 4;
  for (let y = 0; y < n; y++) {
    for (let z = 0; z < n; z++) {
      for (let x = 0; x < n; x++) {
        const color = data[x + n * (y + n * z)]!;
        if (!color) continue;
        cells[offset++] = x;
        cells[offset++] = n - 1 - z;
        cells[offset++] = y;
        cells[offset++] = color;
      }
    }
  }
  const rgba = Buffer.alloc(256 * 4);
  palette.forEach((hex, i) => rgba.write(hex.slice(1) + "ff", 4 * i, 4, "hex"));
  const children = Buffer.concat([chunk("SIZE", size), chunk("XYZI", cells), chunk("RGBA", rgba)]);
  return Buffer.concat([header, chunk("MAIN", Buffer.alloc(0), children)]);
}

async function writeGlb(mesh: Awaited<ReturnType<typeof meshVoxels>>) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const attribute = (values: Float32Array<ArrayBuffer>) => doc.createAccessor().setBuffer(buffer).setType("VEC3").setArray(values);
  const primitive = doc.createPrimitive()
    .setAttribute("POSITION", attribute(mesh.positions))
    .setAttribute("NORMAL", attribute(mesh.normals))
    .setAttribute("COLOR_0", attribute(mesh.colors))
    .setIndices(doc.createAccessor().setBuffer(buffer).setType("SCALAR").setArray(mesh.indices))
    .setMaterial(doc.createMaterial().setMetallicFactor(0).setRoughnessFactor(1));
  const node = doc.createNode().setMesh(doc.createMesh().addPrimitive(primitive));
  doc.getRoot().setDefaultScene(doc.createScene().addChild(node));
  try {
    return await new NodeIO().writeBinary(doc);
  } catch {
    invalid("voxel_glb_write");
  }
}

export async function writeModels(
  recipe: VoxelRecipe, data: Uint8Array, signal?: AbortSignal,
): Promise<Models & { triangles: number }> {
  signal?.throwIfAborted();
  const compiled = compileVoxels(recipe);
  if (!(data instanceof Uint8Array) || Buffer.compare(compiled.data, data) !== 0) invalid("voxel_grid_mismatch");
  const vox = writeVox(recipe, compiled.data, compiled.occupied);
  checkSize("vox", vox);
  const mesh = await meshVoxels(recipe.grid, recipe.palette, compiled.data, signal);
  const glb = await writeGlb(mesh);
  signal?.throwIfAborted();
  checkSize("glb", glb);
  return { vox, glb, triangles: mesh.indices.length / 3 };
}

/** Accept only our version's canonical payloads. Never hand a foreign URI or chunk table to the loader. */
export async function readModels(
  recipe: VoxelRecipe, data: Uint8Array, models: Models, signal?: AbortSignal,
): Promise<Document> {
  signal?.throwIfAborted();
  checkSize("vox", models.vox);
  checkSize("glb", models.glb);
  // Keep a bounded, private snapshot across asynchronous validation and parsing.
  const vox = new Uint8Array(models.vox), glb = new Uint8Array(models.glb);
  const expected = await writeModels(recipe, data, signal);
  if (Buffer.compare(vox, expected.vox) !== 0) invalid("voxel_vox_mismatch");
  if (Buffer.compare(glb, expected.glb) !== 0) invalid("voxel_glb_mismatch");
  await setImmediate();
  signal?.throwIfAborted();
  const document = await new NodeIO().readBinary(glb).catch(() => invalid("voxel_glb_read"));
  signal?.throwIfAborted();
  return document;
}
