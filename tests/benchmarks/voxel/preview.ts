import sharp from "sharp";
import { renderPixels } from "@/server/rig-import/raster";

// A trial uses the compiled cells directly. It does not depend on the production model exporter.
export async function pilotPreview(data: Uint8Array, n: number, palette: string[], size: number): Promise<Uint8Array> {
  if (![32, 48].includes(n) || data.length !== n ** 3 || ![64, 128].includes(size)) throw new Error("Invalid pilot dimensions");
  const colors = palette.map(hex => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Invalid pilot color");
    return Array.from(Buffer.from(hex.slice(1), "hex"), v => v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  });
  const indices: number[] = [], points: number[] = [], rgb: number[] = [];
  const strides = [1, n, n * n];
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    const normal = strides[axis]!, across = strides[u]!, down = strides[v]!;
    for (const sign of [-1, 1]) for (let k = 0; k < n; k++) {
      const edge = k + sign < 0 || k + sign >= n;
      const visible = (i: number) => edge || !data[i + sign * normal] ? data[i]! : 0;
      for (let j = 0; j < n; j++) for (let x = 0; x < n; x++) {
        const start = k * normal + j * down + x * across;
        const slot = visible(start);
        if (!slot) continue;
        const color = colors[slot - 1];
        if (!color || indices.length >= 65_536 * 6) throw new Error("Invalid pilot mesh");
        let width = 1;
        while (x + width < n && visible(start + width * across) === slot) width++;
        const a = points.length / 3;
        const p = [0, 0, 0];
        p[axis] = k + Number(sign > 0);
        for (const corner of [0, 1, 2, 3]) {
          p[u] = x + (corner === 1 || corner === 2 ? width : 0);
          p[v] = j + Number(corner >= 2);
          points.push(p[0]! - n / 2, p[1]!, p[2]! - n / 2);
          rgb.push(...color);
        }
        indices.push(a, a + 1, a + 2, a, a + 2, a + 3);
        x += width - 1;
      }
    }
  }
  if (!points.length) throw new Error("Empty pilot mesh");
  const surface = {
    indices: Uint32Array.from(indices), color: [1, 1, 1, 1], colorSize: 3,
    vertexColor: Float32Array.from(rgb), cutoff: -1, wrapS: 10497, wrapT: 10497,
  };
  // Share an integer ground anchor and a single scale across all eight orthographic views.
  let halfWidth = 0, bottom = 0, top = 0;
  const pitch = Math.atan(0.5), c = Math.cos(pitch), s = Math.sin(pitch);
  const views = Array.from({ length: 8 }, (_, column) => {
    const cos = Math.cos(column * Math.PI / 4), sin = Math.sin(column * Math.PI / 4);
    const projected = new Float32Array(points.length);
    for (let i = 0; i < points.length; i += 3) {
      const x = points[i]!, y = points[i + 1]!, z = points[i + 2]!;
      const depth = sin * x + cos * z;
      projected[i] = cos * x - sin * z;
      projected[i + 1] = c * y - s * depth;
      projected[i + 2] = c * depth + s * y;
      halfWidth = Math.max(halfWidth, Math.abs(projected[i]!));
      bottom = Math.min(bottom, projected[i + 1]!);
      top = Math.max(top, projected[i + 1]!);
    }
    return projected;
  });
  const scale = (size - 6) / Math.max(2 * halfWidth, top - bottom);
  const anchor = Math.round((size + (top + bottom) * scale) / 2);
  const screen = { size, scale, top: anchor / scale, left: -size / (2 * scale) };
  const atlas = Buffer.alloc(size * size * 8 * 4);
  const budget = { remaining: 50_000_000 };
  views.forEach((view, column) => {
    const rgba = renderPixels([surface], [view], screen, budget);
    for (let row = 0; row < size; row++) {
      atlas.set(rgba.subarray(row * size * 4, (row + 1) * size * 4), (row * 8 + column) * size * 4);
    }
  });
  return sharp(atlas, { raw: { width: size * 8, height: size, channels: 4 } }).png().toBuffer();
}
