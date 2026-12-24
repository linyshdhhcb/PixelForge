import { expect, test } from "bun:test";
import sharp from "sharp";
import { readAtlas, inspectFrames } from "./frame-quality";

test("scan visible pixels across rows and normalize transparent colors", async()=>{
  const data=Buffer.alloc(4*4*4);
  data[0]=170;
  data[3]=data[11]=255;
  data[7]=data[15]=0;
  data[4]=50;
  data[8]=170;
  const atlas=await readAtlas(await sharp(data,{raw:{width:4,height:4,channels:4}}).png().toBuffer());
  const a={rect:[0,0,2,2]},b={rect:[2,0,2,2]},c={rect:[0,2,2,2]};
  expect(inspectFrames(atlas,[a]).summary.frozen).toBe(false);
  expect(inspectFrames(atlas,[a,b]).summary.frozen).toBe(true);
  expect(inspectFrames(atlas,[a,b,c]).summary).toMatchObject({empty:[2],repeated:[1],unique:2,frozen:false});
  expect(()=>inspectFrames(atlas,[{rect:[3,2,2,2]}])).toThrow("frame_outside_canvas");
  expect(()=>inspectFrames(atlas,[])).toThrow("invalid_frame_count");
});
test("bottom jumps are evidence, not rejection",async()=>{
  const data=Buffer.alloc(2*16*4);
  data[3]=data[data.length-1]=255;
  const result=inspectFrames({data,width:2,height:16},[{rect:[0,0,1,16]},{rect:[1,0,1,16]}]);
  expect(result.summary.jumps).toEqual([{index:1,delta:15}]);
  expect(result.summary.empty).toEqual([]);
});
