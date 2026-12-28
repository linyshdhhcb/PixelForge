import sharp from "sharp";
import { carveFourViews, type FourViews } from "ply2d/importers/carve";
import { renderSlicePreview } from "./slice-preview";

const MAX_CELLS = 262_144;
function chunk(name: string, content: Buffer, children = Buffer.alloc(0)) {
  const header = Buffer.alloc(12);
  header.write(name, 0, 4, "ascii");
  header.writeUInt32LE(content.length, 4);
  header.writeUInt32LE(children.length, 8);
  return Buffer.concat([header, content, children]);
}

/** Four orthographic RGBA images become editable slices, a VOX model and eight preview frames. */
export async function createPly2dAsset(input: FourViews) {
  const names = ["top", "side", "front", "back"] as const;
  for (const name of names) {
    const image = input?.[name];
    if (!image || !Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) ||
        image.width < 1 || image.width > 128 || image.height < 1 || image.height > 128 ||
        !(image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray) ||
        image.data.length !== image.width * image.height * 4) throw new Error("Invalid orthographic view");
  }
  const width = input.top.width, depth = input.top.height, layers = input.side.height;
  if (width * depth * layers > MAX_CELLS) throw new Error("Volume exceeds limit");
  const warnings: string[] = [];
  for (const [label, left, right] of [
    ["top/front width", width, input.front.width], ["top/back width", width, input.back.width],
    ["top/side depth", depth, input.side.width], ["side/front height", layers, input.front.height],
    ["side/back height", layers, input.back.height],
  ] as const) {
    if (Math.abs(left - right) / Math.max(left, right) > .15) warnings.push(label);
  }
  // Snapshot all inputs before invoking the third-party library or asynchronous encoders.
  const copy = Object.fromEntries(names.map(name => [name, {
    width: input[name].width, height: input[name].height, data: new Uint8Array(input[name].data),
  }])) as unknown as FourViews;
  const volume = carveFourViews(copy, { shade: .15, normals: false });
  if (!volume.occCount || volume.occCount > MAX_CELLS) throw new Error("Empty or invalid volume");
  const occupancy = volume.occ, colors = volume.rgb;
  const raw = Buffer.alloc(width * depth * layers * 4);
  for (let z = 0; z < layers; z++) for (let y = 0; y < depth; y++) for (let x = 0; x < width; x++) {
    const i = x + width * (y + depth * z), j = (y * width * layers + z * width + x) * 4;
    if (!occupancy[i]) continue;
    raw[j] = colors[i * 3]!; raw[j + 1] = colors[i * 3 + 1]!; raw[j + 2] = colors[i * 3 + 2]!; raw[j + 3] = 255;
  }
  const slices = await sharp(raw, { raw: { width: width * layers, height: depth, channels: 4 } })
    .png({ palette: true, colours: 255, dither: 0 }).toBuffer();
  const quantized = await sharp(slices, { limitInputPixels: MAX_CELLS }).toColourspace("srgb").ensureAlpha().raw().toBuffer();
  const palette = new Map<string, number>(), rgba = Buffer.alloc(1024), cells = Buffer.alloc(volume.occCount * 4);
  let count = 0;
  for (let z = 0; z < layers; z++) for (let y = 0; y < depth; y++) for (let x = 0; x < width; x++) {
    const i = (y * width * layers + z * width + x) * 4;
    if (quantized[i + 3]! < 128) continue;
    const color = quantized.subarray(i, i + 3).toString("hex");
    let index = palette.get(color);
    if (!index) {
      index = palette.size + 1;
      if (index > 255) throw new Error("Palette exceeds VOX limit");
      palette.set(color, index); rgba.write(color + "ff", (index - 1) * 4, 4, "hex");
    }
    if (count >= volume.occCount) throw new Error("Quantized occupancy changed");
    cells.set([x, y, z, index], count++ * 4);
  }
  if (count !== volume.occCount) throw new Error("Quantized occupancy changed");
  const size = Buffer.alloc(12); size.writeUInt32LE(width, 0); size.writeUInt32LE(depth, 4); size.writeUInt32LE(layers, 8);
  const countBytes = Buffer.alloc(4); countBytes.writeUInt32LE(count);
  const header = Buffer.alloc(8); header.write("VOX ", 0, 4, "ascii"); header.writeUInt32LE(150, 4);
  const vox = Buffer.concat([header, chunk("MAIN", Buffer.alloc(0), Buffer.concat([
    chunk("SIZE", size), chunk("XYZI", Buffer.concat([countBytes, cells])), chunk("RGBA", rgba),
  ]))]);
  const atlas = renderSlicePreview(quantized, width, depth, layers);
  const preview = await sharp(atlas, { raw: { width: 1024, height: 128, channels: 4 } }).png().toBuffer();
  return { vox, slices, preview, dimensions: [width, depth, layers] as const, voxels: count, colors: palette.size, warnings };
}
