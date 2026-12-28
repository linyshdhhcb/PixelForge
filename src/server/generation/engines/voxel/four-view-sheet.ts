import sharp from "sharp";
import type { FourViews } from "ply2d/importers/carve";

/** Decode a model sheet ordered top, side, front, back into transparent orthographic views. */
export async function decodeFourViewSheet(source: Uint8Array, layout: "row" | "grid" = "grid", size = 48, sharedScale: boolean | "registered" = false): Promise<FourViews> {
  if (!(source instanceof Uint8Array) || !source.length || source.length > 8 * 1024 * 1024 ||
      !Number.isInteger(size) || size < 8 || size > 128 || !["row", "grid"].includes(layout)) throw new Error("Invalid model sheet");
  const image = sharp(Buffer.from(source), { limitInputPixels: 4_194_304, failOn: "error" });
  const meta = await image.metadata();
  const columns = layout === "row" ? 4 : 2, rows = layout === "row" ? 1 : 2;
  if (!meta.format || !["png", "jpeg", "webp"].includes(meta.format) || (meta.pages ?? 1) !== 1 ||
      !meta.width || !meta.height || meta.width < columns * 16 || meta.height < rows * 16)
    throw new Error("Invalid model sheet dimensions");
  const width = Math.floor(meta.width / columns), height = Math.floor(meta.height / rows);
  for (const strip of [
    meta.width > width * columns ? { left:width * columns, top:0, width:meta.width - width * columns, height:meta.height } : undefined,
    meta.height > height * rows ? { left:0, top:height * rows, width:meta.width, height:meta.height - height * rows } : undefined,
  ]) {
    if (!strip) continue;
    const edge = await image.clone().extract(strip).toColourspace("srgb").ensureAlpha().raw().toBuffer();
    for (let i = 0; i < edge.length; i += 4) {
      if (edge[i + 3]! >= 128 && Math.min(edge[i]!, edge[i + 1]!, edge[i + 2]!) < 220)
        throw new Error("A view is clipped at the sheet edge");
    }
  }
  const cropped: {pixels: Buffer; x0:number; y0:number; width:number; height:number}[] = [];
  for (let frame = 0; frame < 4; frame++) {
    const pixels = await image.clone().extract({ left:(frame % columns) * width, top:Math.floor(frame / columns) * height,
      width, height }).toColourspace("srgb").ensureAlpha().raw().toBuffer();
    const corners = [0, width - 1, (height - 1) * width, height * width - 1].map(index => index * 4);
    const transparent = corners.every(i => pixels[i + 3]! < 128);
    if (!transparent) {
      const bg = [0, 1, 2].map(channel => Math.round(corners.reduce((sum, i) => sum + pixels[i + channel]!, 0) / 4));
      if (bg.some(value => value < 220) || corners.some(i => [0, 1, 2].some(c => Math.abs(pixels[i + c]! - bg[c]!) > 20)))
        throw new Error("View background must be transparent or uniformly light");
      const seen = new Uint8Array(width * height), queue = new Uint32Array(width * height);
      let head = 0, tail = 0;
      function push(index: number) {
        if (seen[index]) return;
        seen[index] = 1;
        const j = index * 4;
        if ([0, 1, 2].some(c => Math.abs(pixels[j + c]! - bg[c]!) > 20)) return;
        pixels[j + 3] = 0; queue[tail++] = index;
      }
      for (let x = 0; x < width; x++) { push(x); push((height - 1) * width + x); }
      for (let y = 1; y < height - 1; y++) { push(y * width); push(y * width + width - 1); }
      while (head < tail) {
        const i = queue[head++]!, x = i % width, y = Math.floor(i / width);
        if (x) push(i - 1); if (x + 1 < width) push(i + 1);
        if (y) push(i - width); if (y + 1 < height) push(i + width);
      }
    }
    let x0 = width, y0 = height, x1 = -1, y1 = -1;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 4 + 3]! >= 128) {
      x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
    }
    if (x1 < x0 || y1 < y0) throw new Error("A view is empty");
    if (x0 === 0 || y0 === 0 || x1 === width - 1 || y1 === height - 1) throw new Error("A view is clipped");
    cropped.push({pixels,x0,y0,width:x1-x0+1,height:y1-y0+1});
  }
  const registered = sharedScale === "registered";
  const front = cropped[2]!, side = cropped[1]!;
  // Recover depth from the profile aspect ratio, using the front as the ruler.
  const depth = Math.max(1, Math.min(Math.max(front.width, front.height) * 2,
    side.width * front.height / side.height));
  const commonExtent = registered ? Math.max(front.width, front.height, depth) : Math.max(...cropped.flatMap(view => [view.width, view.height]));
  const views = [];
  for (let frame = 0; frame < cropped.length; frame++) {
    const view = cropped[frame]!;
    let pipeline = sharp(view.pixels, { raw:{ width, height, channels:4 } })
      .extract({left:view.x0,top:view.y0,width:view.width,height:view.height});
    if (sharedScale) {
      const w = Math.max(1, Math.round((registered ? (frame === 1 ? depth : front.width) : view.width) * size / commonExtent));
      const h = Math.max(1, Math.round((registered ? (frame === 0 ? depth : front.height) : view.height) * size / commonExtent));
      const left = Math.floor((size - w) / 2), top = frame === 0 ? Math.floor((size - h) / 2) : size - h;
      pipeline = pipeline.resize(w,h,{fit:"fill",kernel:"nearest"}).extend({left,right:size-w-left,top,bottom:size-h-top,background:"#00000000"});
    } else pipeline = pipeline.resize(size, size, { fit:"contain", position:frame === 0 ? "centre" : "south", kernel:"nearest", background:"#00000000" });
    const data = await pipeline.toColourspace("srgb").ensureAlpha().raw().toBuffer();
    views.push({ width:size, height:size, data });
  }
  return { top:views[0]!, side:views[1]!, front:views[2]!, back:views[3]! };
}
