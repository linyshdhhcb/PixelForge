import { decode, encode } from "fast-png";
import { RecipeManifest, type RecipeItem } from "@/contracts/recipe-pack";
import { readZip, writeZip, type ZipInput } from "@/lib/zip";
import { hash } from "./official";
import { canonicalDigest } from "@/domain/canonical-json";
import { DomainFailure } from "../errors";

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new DomainFailure("validation_failed", "Invalid or incompatible recipe archive.");
}
const maxPixels = 2_097_152;
const limits = { maxEntries: 66, maxEntryBytes: 4 * 1024 * 1024, maxTotalBytes: 12 * 1024 * 1024 };
export function indexed(bytes: Uint8Array) {
  const { width, height, data, channels, depth } = decode(bytes);
  requireValid(width * height <= maxPixels && channels === 4 && depth === 8 && data instanceof Uint8Array);
  // A run is an unsigned 16-bit length and an editable palette slot, row-major.
  const colors: string[] = [],
    palette = new Map<number, number>(),
    parts: number[] = [];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let prev = -1,
    length = 0;
  function flush() {
    if (length) parts.push(length >> 8, length & 255, prev);
  }
  for (let i = 0; i < data.byteLength; i += 4) {
    const c = view.getUint32(i);
    let n = palette.get(c);
    if (n === undefined) {
      n = colors.length;
      requireValid(n < 256);
      palette.set(c, n);
      colors.push("#" + c.toString(16).padStart(8, "0"));
    }
    if (n !== prev || length === 65535) {
      flush();
      prev = n;
      length = 0;
    }
    length++;
  }
  flush();
  const runs = Uint8Array.from(parts);
  return { runs, colors, width, height, pixels: hash(data) };
}
export function replay(item: Pick<RecipeItem, "width" | "height" | "colors" | "pixels">, runs: Uint8Array) {
  const { width, height, colors } = item;
  requireValid(width * height <= maxPixels && runs.length % 3 === 0 && runs.length <= width * height * 3);
  const data = new Uint8Array(width * height * 4),
    view = new DataView(data.buffer);
  const palette = colors.map((c) => parseInt(c.slice(1), 16));
  let offset = 0;
  for (let i = 0; i < runs.length; i += 3) {
    const length = runs[i]! * 256 + runs[i + 1]!,
      c = palette[runs[i + 2]!];
    requireValid(length > 0 && c !== undefined && offset + length * 4 <= data.length);
    for (let j = 0; j < length; j++, offset += 4) view.setUint32(offset, c);
  }
  requireValid(offset === data.length && hash(data) === item.pixels);
  return encode({ width, height, channels: 4, depth: 8, data });
}
export function archive(manifest: RecipeManifest, files: ZipInput[]) {
  const bytes = writeZip([
    { path: "recipe.json", bytes: Buffer.from(JSON.stringify(manifest)), compress: true },
    { path: "sha256.txt", bytes: Buffer.from(canonicalDigest(manifest)), compress: false },
    ...files,
  ]);
  requireValid(bytes.length <= 720000);
  return bytes;
}
export function verify(bytes: Uint8Array) {
  try {
    requireValid(bytes.length <= 720000);
    const z = readZip(bytes, limits);
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(z.read("recipe.json"));
    const manifest = RecipeManifest.parse(JSON.parse(raw));
    const digest = canonicalDigest(manifest);
    requireValid(raw === JSON.stringify(manifest) && Buffer.from(z.read("sha256.txt")).toString() === digest);
    requireValid(z.paths.length === 2 + manifest.items.length * 2 && manifest.items.at(-1)!.key === manifest.root);
    const seen = new Map<string, RecipeItem>(),
      used = new Set<string>();
    let pixels = 0;
    const items = manifest.items.map((item, i) => {
      const { width, height, frames, key, dependencies } = item;
      pixels += width * height;
      requireValid(pixels <= maxPixels && key === "r" + i && (frames.length === 0) === (item.playback === "still"));
      requireValid(new Set(dependencies.map((d) => d.key)).size === dependencies.length);
      for (const d of dependencies) {
        requireValid(seen.get(d.key)?.pixels === d.pixels);
        used.add(d.key);
      }
      for (const {
        rect: [x, y, w, h],
      } of frames)
        requireValid(x + w <= width && y + h <= height && w === frames[0]!.rect[2] && h === frames[0]!.rect[3]);
      const runs = z.read(key + ".rle"),
        png = z.read(key + ".png");
      requireValid(hash(runs) === item.runs && hash(png) === item.preview);
      const rendered = replay(item, runs);
      requireValid(hash(rendered) === item.preview);
      seen.set(key, item);
      return { item, png: rendered };
    });
    requireValid(used.size === items.length - 1);
    return { items, manifest, digest };
  } catch {
    throw new DomainFailure("validation_failed", "Invalid or incompatible recipe archive.");
  }
}
