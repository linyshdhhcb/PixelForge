import { test, expect } from "bun:test";
import { createImage, encodePng, fillRect } from "./png";
import { auditPng } from "./raster-audit";
test("edge, alpha and color contracts are independent and reproducible", async () => {
  const image = createImage(3, 3);
  expect((await auditPng(encodePng(image))).issues).toEqual(["empty"]);
  fillRect(image, 0, 0, 1, 1, [40, 80, 100, 128]);
  fillRect(image, 1, 1, 1, 1, [80, 80, 100, 255]);
  const bytes = encodePng(image);
  const report = await auditPng(bytes);
  expect(report.issues).toEqual([]);
  expect(await auditPng(bytes)).toEqual(report);
  expect((await auditPng(bytes, { binaryAlpha: true, maxColors: 1, seamless: true })).issues)
    .toEqual(["palette_limit", "partial_alpha", "edge_mismatch"]);
  await expect(auditPng(new Uint8Array(4))).rejects.toThrow("invalid_png");
});

import {pixelate,convert} from "@/server/generation/engines/converter";
import {digest} from "@/server/generation/engines/review/evidence";
import {fixture} from "@/server/generation/engines/derived-fixture";
import {createProject} from "@/server/catalog/projects";
import {makeTestStudio} from "@/server/testing";
test("grid conversion pins source, alpha and palette and rejects empty input",async()=>{
  const im=createImage(4,4);
  const recipe={width:4,height:4,id:"input",hash:"",colors:["#ff0000"],partial:true,dither:true};
  const run=()=>{const bytes=encodePng(im);return pixelate(bytes,{...recipe,hash:digest(bytes)})};
  await expect(run()).rejects.toThrow("empty");
  fillRect(im,0,0,2,2,[200,30,25,180]);
  expect((await auditPng((await run()).png)).partial).toBeTruthy();
  recipe.partial=false;
  expect((await auditPng((await run()).png,{binaryAlpha:true,maxColors:1})).issues).toEqual([]);
  recipe.width=5;
  await expect(run()).rejects.toThrow();
});
test("converter publishes a separate pinned candidate only for approved project input",async()=>{
  const s=makeTestStudio();
  try{
    const p=createProject(s.db,s.clock,{name:"Grid"}),other=createProject(s.db,s.clock,{name:"Other"});
    const file=await s.blobs.putBytes(await Bun.file("demos/yimu-xiantian/assets/down.png").bytes());
    const id=fixture(s,p.id,file,128,32);
    expect(()=>convert(s,other.id,id,64,16)).toThrow();
    const a=await convert(s,p.id,id,64,16,true);
    const b=await convert(s,p.id,id,64,16,true);
    expect(a.status).toBe("candidate");
    expect(a.files[0]!.sha256).toBe(b.files[0]!.sha256);
    expect(()=>convert(s,p.id,a.id,32,8)).toThrow();
  }finally{s.cleanup()}
});
