import sharp from "sharp";
import { createHash } from "node:crypto";

type Frame = { rect: readonly number[] };
const maxPixels = 16_777_216;

// Normalize invisible RGB once. Repeated rectangles still consume the scan budget.
export async function readAtlas(png: Uint8Array) {
  const { data, info } = await sharp(png, { limitInputPixels: maxPixels }).toColourspace("srgb")
    .ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < data.length; i += 4) if (!data[i+3]) data.writeUInt32LE(0, i);
  return { data, width: info.width, height: info.height };
}

export function inspectFrames(atlas: Awaited<ReturnType<typeof readAtlas>>, frames: readonly Frame[]) {
  if (!frames.length || frames.length > 4096) throw Error("invalid_frame_count");
  const { data, width, height } = atlas;
  const palette = new Set<number>();
  let remaining = maxPixels;
  const samples = frames.map(({rect}, index) => {
    const [x=0,y=0,w=0,h=0] = rect;
    if (rect.length !== 4 || !rect.every(Number.isSafeInteger) || x < 0 || y < 0 ||
      w < 1 || h < 1 || x+w > width || y+h > height) throw Error("frame_outside_canvas:" + index);
    remaining -= w*h;
    if (remaining < 0) throw Error("scan_budget_exceeded");
    const hash = createHash("sha256").update(w+"x"+h+"/");
    let pixels = 0, bottom = -1;
    for (let j=0; j<h; j++) {
      const row = ((y+j)*width+x)*4;
      hash.update(data.subarray(row,row+w*4));
      for (let i=row; i<row+w*4; i+=4) {
        if (!data[i+3]) continue;
        pixels++;
        bottom=j;
        if (palette.size<4096) palette.add(data.readUInt32BE(i)>>>8);
      }
    }
    return { index, pixels, bottom, digest: hash.digest("hex") };
  });
  const empty = samples.filter(f=>!f.pixels).map(f=>f.index);
  const repeated = samples.filter((f,i)=>samples[i-1]?.digest===f.digest).map(f=>f.index);
  const unique = new Set(samples.map(f=>f.digest)).size;
  const jumps = samples.flatMap((f,i)=>{
    const prev=samples[i-1];
    if(!prev?.pixels || !f.pixels) return [];
    const delta=Math.abs(prev.bottom-f.bottom);
    return delta>Math.max(2,(frames[i]!.rect[3]??0)/8)?[{index:i,delta}]:[];
  });
  return { samples, palette, summary: { frames:frames.length, unique, empty, repeated, jumps,
    frozen: frames.length>1 && unique===1 && !empty.length } };
}
