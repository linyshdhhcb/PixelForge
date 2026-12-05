import type { PlanDirection } from "@/contracts/asset-plan";
import { createImage, fillRect, type Rgba } from "@/lib/media/png";
import type { Source } from "./ppae-raster";

type Facing = typeof PlanDirection.options[number];
const outline: Rgba = [52, 41, 53, 255];
const cream: Rgba = [249, 222, 169, 255];
const rose: Rgba = [223, 145, 137, 255];

export function catFrame(size: number, facing: Facing, step: number | null, color?: string): Source {
  const scale = size / 16;
  const image = createImage(size, size);
  const colorValue = /^#[0-9a-f]{6}$/i.test(color ?? "") ? Number.parseInt(color!.slice(1), 16) : 0xd79961;
  const fur: Rgba = [colorValue >> 16, (colorValue >> 8) & 255, colorValue & 255, 255];
  const shade: Rgba = [Math.round(fur[0] * 0.73), Math.round(fur[1] * 0.72), Math.round(fur[2] * 0.83), 255];
  const point = (x: number, y: number, w: number, h: number, value: Rgba) => {
    const left = facing === "W" ? 16 - x - w : x;
    fillRect(image, left * scale, y * scale, w * scale, h * scale, value);
  };
  const stride = step === null ? 0 : [-1, 0, 1, 0][step % 4]!;
  const bob = step === 3 ? 1 : 0;
  function leg(x: number, lift: number) {
    point(x, 11 + lift, 2, 3 - lift, outline);
    point(x, 11 + lift, 1, 2 - lift, shade);
  }
  if (facing === "E" || facing === "W") {
    point(2, 6 + bob, 1, 4, outline);
    point(2, 9 + bob, 4, 2, outline);
    point(3, 9 + bob, 3, 1, shade);
    leg(5 + stride, step === 1 ? 1 : 0);
    leg(10 - stride, step === 3 ? 1 : 0);
    point(4, 8, 9, 4, outline);
    point(5, 8, 7, 3, fur);
    point(6, 8, 1, 2, shade);
    point(9, 4, 5, 6, outline);
    point(9, 3, 2, 3, outline);
    point(10, 5, 3, 4, fur);
    point(12, 6, 1, 1, outline);
    point(13, 8, 2, 1, cream);
  } else {
    point(10 + stride, 9, 2, 4, outline);
    point(11 + stride, 10, 1, 2, shade);
    leg(5, step === 1 ? 1 : 0);
    leg(9, step === 3 ? 1 : 0);
    point(4, 7, 8, 5, outline);
    point(5, 8, 6, 3, fur);
    point(4, 3 + bob, 8, 6, outline);
    point(4, 2 + bob, 2, 3, outline);
    point(10, 2 + bob, 2, 3, outline);
    point(5, 4 + bob, 6, 4, fur);
    if (facing === "S") {
      point(5, 3 + bob, 1, 2, rose);
      point(10, 3 + bob, 1, 2, rose);
      point(5, 6 + bob, 1, 1, outline);
      point(10, 6 + bob, 1, 1, outline);
      point(7, 7 + bob, 2, 1, cream);
    } else {
      point(7, 4 + bob, 2, 3, shade);
      point(6, 8, 4, 1, shade);
    }
  }
  return { buffer: { ...image, data: new Uint8ClampedArray(image.data) }, pivotTexel: [8 * scale, 14 * scale] };
}

export function wolfGait(source: Source, step: number): Source {
  const { width, height, data } = source.buffer;
  const pixels = new Uint8ClampedArray(data);
  const center = Math.floor(source.pivotTexel[0]);
  const left = step % 2 === 0;
  const start = left ? 0 : center;
  const end = left ? center : width;
  let bottom = height - 1;
  while (bottom >= 0) {
    let occupied = false;
    for (let x = start; x < end; x++) occupied ||= Boolean(data[(bottom * width + x) * 4 + 3]);
    if (occupied) break;
    bottom--;
  }
  const lift = step < 2 ? 1 : 2;
  for (let x = start; x < end; x++) {
    const offset = (bottom * width + x) * 4;
    if (bottom < lift || !data[offset + 3]) continue;
    const dest = offset - lift * width * 4;
    pixels.set(data.subarray(offset, offset + 4), dest);
    pixels.fill(0, offset, offset + 4);
  }
  return { ...source, buffer: { width, height, data: pixels } };
}
