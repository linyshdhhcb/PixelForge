import { expect, test } from "bun:test";
import sharp from "sharp";
import { decodeFourViewSheet } from "./four-view-sheet";
import { createPly2dAsset } from "./ply2d-views";
import { recipeFromFourViewSheet } from "./four-view-recipe";

async function sheet(empty = false) {
  const width = 128, pixels = Buffer.alloc(width * width * 4, 255);
  if (!empty) for (let n = 0; n < 4; n++) for (let y = 16; y < 48; y++) for (let x = 16; x < 48; x++) {
    const i = (((Math.floor(n / 2) * 64 + y) * width) + (n % 2) * 64 + x) * 4;
    pixels.set([30 + n * 40, 80, 150, 255], i);
  }
  return sharp(pixels, { raw:{ width, height:width, channels:4 } }).png().toBuffer();
}

test("decodes a four-view sheet in order and reconstructs a real VOX model", async () => {
  const views = await decodeFourViewSheet(await sheet(), "grid", 32);
  for (const [index, name] of (["top", "side", "front", "back"] as const).entries()) {
    const v = views[name], center = (16 * 32 + 16) * 4;
    expect(v.data[center]).toBe(30 + index * 40);
    expect(v.data[center + 3]).toBe(255);
  }
  const result = await createPly2dAsset(views);
  expect(result.vox.subarray(0, 4).toString()).toBe("VOX ");
  expect(result.voxels).toBeGreaterThan(0);
});

test("rejects empty, corrupt and oversized sheets", async () => {
  await expect(decodeFourViewSheet(await sheet(true))).rejects.toThrow("empty");
  await expect(recipeFromFourViewSheet(await sheet(true),32,["#000000","#ffffff"]))
    .rejects.toMatchObject({details:{reason:"voxel_view_sheet",issue:"empty"}});
  await expect(decodeFourViewSheet(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  await expect(decodeFourViewSheet(new Uint8Array(8 * 1024 * 1024 + 1))).rejects.toThrow();
});

test("shared scale preserves relative view dimensions", async () => {
  const pixels = Buffer.alloc(128 * 128 * 4);
  for (let n = 0; n < 4; n++) for (let y = 10; y < 10 + (n === 1 ? 20 : 40); y++)
    for (let x = 10; x < 10 + (n === 1 ? 20 : 40); x++) {
      const i = ((Math.floor(n / 2) * 64 + y) * 128 + (n % 2) * 64 + x) * 4;
      pixels.set([50,100,150,255],i);
    }
  const source = await sharp(pixels,{raw:{width:128,height:128,channels:4}}).png().toBuffer();
  const views = await decodeFourViewSheet(source,"grid",32,true);
  const count = (data:Uint8Array | Uint8ClampedArray) => Array.from(data).filter((_,i) => i % 4 === 3 && data[i]! >= 128).length;
  expect(count(views.top.data)).toBe(32 * 32);
  expect(count(views.side.data)).toBe(16 * 16);
});
test("registered views share width, height and depth without copying rear markings", async () => {
  const pixels = Buffer.alloc(128 * 128 * 4);
  for (const [n,w,h] of [[0,30,24],[1,10,20],[2,32,40],[3,38,36]] as const) {
    for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
      const i = ((Math.floor(n/2)*64+10+y)*128+(n%2)*64+10+x)*4;
      pixels.set(n===3 ? [0,255,0,255] : [255,0,0,255],i);
    }
  }
  const sheet = await sharp(pixels,{raw:{width:128,height:128,channels:4}}).png().toBuffer();
  const result = await recipeFromFourViewSheet(sheet,32,["#ff0000","#00ff00"]);
  const op = result.parts[0]!.ops[0]!;
  if (op.op !== "views") throw Error("Expected views");
  const visible = (s:string) => Buffer.from(s,"base64").filter(Boolean);
  expect(visible(op.front).length).toBe(26*32);
  expect(visible(op.back).every(c=>c===2)).toBe(true);
  expect(visible(op.side).length).toBe(16*32);
  expect(visible(op.top).length).toBe(26*16);
});
