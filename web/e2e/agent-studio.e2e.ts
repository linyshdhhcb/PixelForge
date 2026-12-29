import {test,expect} from "@playwright/test";
import {mockStudioApi,createdProjectId} from "./studio-fixture";
test("W02 studio is opt-in, accessible and never submits while previewing",async({page,isMobile})=>{
 await mockStudioApi(page);
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST"&&/release\/intake|revision-plans/.test(r.url()))writes.push(r.url())});
 const root="/studio/projects/"+createdProjectId+"/agent?workbench=";
 await page.goto(root+"canvas&layout=studio");
 const shell=page.locator(".pf-studio-lab");
 await expect(shell).toBeVisible();
 await expect(shell.locator("header .ws-primary")).toHaveCSS("background-color","rgb(105, 73, 231)");
 await expect(shell.locator("textarea")).toBeInViewport();
 await shell.locator("header button").filter({hasText:"深色"}).click();
 await expect(shell).toHaveClass(/dark/);
 await page.reload();
 await expect(shell).toHaveClass(/dark/);
 if(isMobile){
   const trigger=shell.locator(".ws-project");
   await trigger.click();
   await expect(shell.locator(".drawer .ws-dismiss")).toBeFocused();
   await page.keyboard.press("Escape");
   await expect(trigger).toBeFocused();
   await shell.getByText("详情",{exact:true}).click();
   await expect(shell.locator(".drawer")).toBeVisible();
   await page.keyboard.press("Escape");
 }
 expect(await shell.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
 await page.goto(root+"classic&layout=studio");
 await expect(page.locator("#aw-title")).toBeVisible();
 await expect(shell).toHaveCount(0);
 expect(writes).toEqual([]);
});

import {fixtureSummary,plan,recentProject} from "./studio-fixture";
import {execFileSync} from "node:child_process";
import {readFileSync} from "node:fs";
import {decode} from "fast-png";
import type {Page} from "@playwright/test";

export async function studioSample(page:Page){
 await mockStudioApi(page);
 const base="/api/v1/projects/"+createdProjectId;
 const project={...recentProject,id:createdProjectId,name:"像素冒险岛"};
 const unpack=(file:string)=>execFileSync("tar",["-xOf","../docs/media/voxel/cottage.zip",file]);
 const files:Record<string,Buffer>={atlas:unpack("views.png"),meta:unpack("views.json"),house:unpack("cover.png"),
 walk:readFileSync("../demos/yimu-xiantian/assets/down.png"),fire:readFileSync("../demos/yimu-xiantian/assets/B021.png")};
 const names=["青瓦暖灯小屋","道士行走","灵火祭坛","缺帧","未授权"];
 const variants=["house","walk","fire","broken","denied"].map((fileId,i)=>{
  const slot=plan.slots[0]!;
  const file={sha256:"a".repeat(64),bytes:200};
  return {id:"item/"+i,planId:"plan_sample",slot:{...slot,id:"slot"+i,spec:{...slot.spec,name:names[i]!}},status:"passed",runId:"job",automatic:false,
    artifact:{assetId:"asset_"+i,revisionId:"rev_"+i,fileId,...file,width:i<2?128:32,height:i===0?128:32,title:names[i]!,
     ...(i===0&&{metadataFileId:"meta",auxiliary:[{...file,key:"atlas" as const,fileId:"atlas",width:1024,height:128}],modelFiles:(["vox","glb","voxel-recipe"] as const).map(format=>({...file,format,fileId:format}))}),
     ...((i===1||i===3)&&{preview:{kind:"animation" as const,playback:"loop" as const,frames:Array.from({length:i===1?4:0},(_,j)=>({name:"f"+j,durationMs:100+j*10,rect:[j*32,0,32,32] as [number,number,number,number]}))}})},
     originalRevisionId:"rev_"+i,hasCandidate:false,error:null};
 });
 const data=fixtureSummary(project,{variants,totals:{planned:5,generated:5,passed:5,pending:0,failed:0}});
 await page.route("**"+base+"/generation/workspace-summary**",route=>route.fulfill({json:data}));
 await page.route("**"+base+"/generation/workspace-activity**",r=>r.fulfill({contentType:"text/event-stream",body:"retry: 5000\ndata: "+JSON.stringify(data)+"\n\n"}));
 await page.route("**"+base+"/media/*",r=>{
 const id=r.request().url().split("/").pop()!;
 return id==="denied"?r.fulfill({status:403}):r.fulfill({body:files[id]??files.fire,contentType:id==="meta"?"application/json":"image/png"});
 });
 await page.goto("/studio/projects/"+createdProjectId+"/agent?workbench=canvas&layout=studio&slotId=item%2F0");
 return files;
}
test("W03 actual atlas, animation and still pixels match source; fail closed",async({page,isMobile},info)=>{
 test.setTimeout(120000);
 const files=await studioSample(page);
 const shell=page.locator(".pf-studio-lab");
 async function choose(i:number){
 if(isMobile)await shell.locator(".ws-project").click();
 await shell.locator(".item").nth(i).click();
 await expect(shell.locator(".item").nth(i)).toHaveAttribute("aria-pressed","true");
 }
 async function check(id:string,index:number){
 const c=shell.locator(".ws-hero");
 await expect(c).toHaveAttribute("data-frame",String(index));
 const img=decode(files[id]!);
 const s=img.height;
 const url=await c.evaluate(n=>(n as HTMLCanvasElement).toDataURL());
 const actual=decode(Buffer.from(url.split(",")[1]!,"base64"));
 expect([actual.width,actual.height]).toEqual([s,s]);
 const mismatch=Array.from(actual.data).findIndex((v,k)=>{
   const p=Math.floor(k/4);
   const off=(Math.floor(p/s)*img.width+index*s+p%s)*img.channels;
   // Fully transparent pixel RGB is lost in a premultiplied canvas.
   return !(k%4!==3&&img.data[off+3]===0)&&v!==img.data[off+k%4];
 });
 expect(mismatch,[id,actual.channels,img.channels,actual.data[mismatch],img.data[mismatch]].join(",")).toBe(-1);
 }
 await expect(shell.locator(".ws-hero")).toBeVisible();
 await page.screenshot({path:info.outputPath("house.png")});
 for(let i=0;i<8;i++){await shell.locator(".ws-strip button").nth(i).click();await check("atlas",i)}
 await choose(1);
 for(let i=0;i<4;i++){await shell.locator(".ws-strip button").nth(i).click();await check("walk",i)}
 await shell.getByText("▶ 播放").click();
 await expect(shell.locator(".ws-hero")).not.toHaveAttribute("data-frame","3");
 await choose(2);await check("fire",0);
 if(!isMobile)for(let i=0;i<30;i++){await choose(i%3);await expect(shell.locator(".ws-hero")).toHaveAttribute("width",i%3===0?"128":"32")}
 for(const i of [3,4]){await choose(i);await expect(shell.getByText("预览不可用，重试")).toBeVisible();await expect(shell.locator(".ws-hero")).toHaveCount(0)}
 await page.reload();await expect(shell.getByText("预览不可用，重试")).toBeVisible();
});
