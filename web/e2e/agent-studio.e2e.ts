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
 await page.route("**/assets/asset_0/revisions",r=>r.fulfill({json:{revisions:[{id:"rev_0",status:"approved",number:1}]}}));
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

test("W04 new clip retries reuse a key and a refresh only reads the original job", async({page})=>{
 await studioSample(page);
 const root=page.locator(".pf-studio-lab");
 const keys:string[]=[],forms:string[]=[];
 let state="running";
 await page.route("**/release/intake",r=>{
   keys.push(r.request().headers()["idempotency-key"]!);
   forms.push(r.request().postDataJSON().requestedForm);
   return keys.length===1?r.abort():r.fulfill({status:202,json:{creationId:"job_test"}});
 });
 await page.route("**/jobs/job_test",r=>r.fulfill({json:{job:{request:{type:"workspace-creation/1"},state,
   result:state==="succeeded"?{batchId:"batch_test",planId:"plan_test"}:null}}}));
 const submit=async()=>{
   await root.locator("footer").getByText("＋ 新建").click();
   await root.locator("footer select").selectOption("2");
   const field=root.locator("textarea");
   await field.fill("火苗循环");
   await field.press("Shift+Enter");
   await field.press("Enter");
 };
 await expect(root.locator(".ws-hero")).toBeVisible();
 await submit();
 await expect(root.locator(".ws-notice")).toContainText("提交未确认");
 await page.reload();
 await expect(root.locator(".ws-hero")).toBeVisible();
 await submit();
 await expect(page).toHaveURL(/creationId=job_test/);
 await page.reload();
 await expect(root.locator(".ws-notice")).toContainText("正在准备");
 state="succeeded";
 await expect(page).toHaveURL(/layout=studio.*batchId=batch_test/);
 expect(forms).toEqual(["clip","clip"]);
 expect(keys[0]).toBeTruthy();
 expect(keys).toEqual([keys[0],keys[0]]);
});

test("W07 export pauses, rechecks access and keeps the chosen frame on retry",async({page})=>{
 const files=await studioSample(page);
 let denied=true;
 await page.route("**/media/atlas/download?format=png",r=>denied?r.fulfill({status:403}):r.fulfill({body:files.atlas,contentType:"image/png"}));
 await page.locator(".ws-strip button").nth(2).click();
 await page.getByRole("button",{name:"导出",exact:true}).click();
 const dlg=page.locator(".ws-export");
 await expect(dlg).toContainText("V1");
 await dlg.locator("select").last().selectOption("4");
 await dlg.locator("button.full").click();
 await expect(dlg.getByRole("alert")).toBeVisible();
 denied=false;
 const [file]=await Promise.all([page.waitForEvent("download"),dlg.locator("button.full").click()]);
 expect(file.suggestedFilename()).toBe("rev_0-frame-3.png");
 const png=readFileSync(await file.path());
 expect([png.readUInt32BE(16),png.readUInt32BE(20)]).toEqual([512,512]);
});

test("W08 keeps drafts separate and restores focus when leaving mobile details",async({page,isMobile})=>{
 await studioSample(page);
 const root=page.locator(".pf-studio-lab"), field=root.locator("textarea");
 await root.locator(".ws-hero").waitFor();
 await field.fill("木屋草稿");
 async function select(i:number){
   if(isMobile)await root.locator(".ws-project").click();
   await root.locator(".item").nth(i).click();
 }
 await select(1);
 await expect(field).toHaveValue("");
 await field.fill("动作草稿");
 await select(0);
 await expect(field).toHaveValue("木屋草稿");
 if(isMobile)await root.getByText("详情",{exact:true}).click();
 await root.getByRole("button",{name:"暖橙",exact:true}).click();
 await expect(field).toBeFocused();
 await expect(field).toHaveValue("暖橙");
 await select(1);
 await expect(field).toHaveValue("动作草稿");
});

test("W08 warm asset, direction and send latency",async({page,isMobile})=>{
 if(isMobile){
   await studioSample(page);
   await page.locator(".ws-hero").waitFor();
   await page.locator(".ws-strip button").last().click();
   await expect(page.locator(".ws-hero")).toHaveAttribute("data-frame","7");
   return;
 }
 await studioSample(page);
 await page.route("**/release/intake",r=>r.fulfill({status:503}));
 await page.locator(".ws-hero").waitFor();
 const timing=await page.locator(".pf-studio-lab").evaluate(async root=>{
   const next=()=>new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
   const items=root.querySelectorAll<HTMLButtonElement>(".item");
   const asset:number[]=[],frame:number[]=[],send:number[]=[];
   for(let i=1;i<=33;i++){
     const start=performance.now();
     items[i%3]!.click();
     do{await next()}while(!root.querySelector(".ws-hero")||items[i%3]!.ariaPressed!=="true");
     if(i>3)asset.push(performance.now()-start);
   }
   for(let i=0;i<30;i++){
     const start=performance.now();
     const button=root.querySelectorAll<HTMLButtonElement>(".ws-strip button")[i%8]!;
     button.click();
     do{await next()}while(button.ariaPressed!=="true");
     frame.push(performance.now()-start);
   }
   return {asset,frame,send};
 });
 const footer=page.locator(".pf-studio-lab footer");
 await footer.getByText("＋ 新建").click();
 await footer.locator("select").selectOption("1");
 for(let i=0;i<30;i++){
   await footer.locator("textarea").fill("sample "+i);
   timing.send.push(await footer.locator(".ws-primary").evaluate(async b=>{
     const start=performance.now();
     (b as HTMLButtonElement).click();
     await new Promise(requestAnimationFrame);
     if(!document.querySelector(".ws-notice"))throw Error("missing feedback");
     return performance.now()-start;
   }));
   await expect(footer.locator(".ws-primary")).toBeEnabled();
 }
 const p95=Object.values(timing).map(a=>a.sort((x,y)=>x-y)[28]!);
 console.log("W08 P95 ms",p95);
 if(process.env.PIXELFORGE_STUDIO_BENCH==="1")p95.forEach((v,i)=>expect(v).toBeLessThanOrEqual([150,50,100][i]!));
});

test("W08 a late plan never replaces another asset draft",async({page,isMobile})=>{
 await studioSample(page);
 const root=page.locator(".pf-studio-lab");
 let complete=false;
 await page.route("**/release/intake",r=>r.fulfill({status:202,json:{creationId:"job_late"}}));
 await page.route("**/jobs/job_late",r=>r.fulfill({json:{job:{request:{type:"workspace-creation/1"},
   state:complete?"succeeded":"running",result:complete?{batchId:"batch_late",planId:"plan_late"}:null}}}));
 await root.locator(".ws-hero").waitFor();
 await root.locator("footer").getByText("＋ 新建").click();
 await root.locator("footer select").selectOption("1");
 const field=root.locator("textarea");
 await field.fill("宝箱");
 await field.press("Enter");
 await expect(page).toHaveURL(/creationId=job_late/);
 if(isMobile)await root.locator(".ws-project").click();
 await root.locator(".item").nth(1).click();
 await field.fill("保留我的动作草稿");
 complete=true;
 await expect(root.locator(".ws-notice")).toContainText("计划已就绪");
 await expect(field).toHaveValue("保留我的动作草稿");
 await root.locator(".ws-notice button").click();
 await expect(page).toHaveURL(/batchId=batch_late/);
});

test("W09 default, studio and classic preserve project and selection",async({page,isMobile})=>{
 await studioSample(page);
 const path="/studio/projects/"+createdProjectId+"/agent?slotId=item%2F0";
 await page.goto(path);
 await expect(page.locator("#aw-title")).toBeVisible();
 await page.getByRole("link",{name:"新版工作台",exact:true}).click();
 const root=page.locator(".pf-studio-lab");
 await expect(root.locator(".ws-hero")).toBeVisible();
 if(isMobile)await root.getByText("详情",{exact:true}).click();
 await root.getByRole("link",{name:"经典版",exact:true}).click();
 await expect(page.locator("#aw-title")).toBeVisible();
 expect(new URL(page.url()).searchParams.get("slotId")).toBe("item/0");
 expect(new URL(page.url()).searchParams.has("layout")).toBe(false);
 await page.getByRole("link",{name:"画布模式",exact:true}).click();
 await expect(page.locator(".pf-v2")).toBeVisible();
 await expect(root).toHaveCount(0);
});
