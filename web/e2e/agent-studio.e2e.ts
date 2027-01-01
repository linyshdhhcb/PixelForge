import {test,expect} from "@playwright/test";
import {mockStudioApi,createdProjectId} from "./studio-fixture";
test("320px 英文画布保留完整的工具和可读的浅色项目导航", async ({ page }) => {
  await mockStudioApi(page);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.goto("/studio/projects/" + createdProjectId + "/agent?workbench=canvas&layout=studio");
  const shell = page.locator(".pf-studio-lab");
  await expect(shell).toBeVisible();
  await page.locator(".pf-theme").click();
  await page.locator(".pf-language-select").selectOption("en");
  await expect(shell.locator(".ws-project")).toHaveText("Assets");
  await expect(shell.locator(".ws-bar .ws-primary")).toHaveText("Export");
  await page.evaluate(() => document.fonts.ready);
  expect(await shell.evaluate(el => [el, ...el.querySelectorAll(".ws-bar button, section > nav, footer")]
    .every(node => node.scrollWidth <= node.clientWidth + 1))).toBe(true);
  const bar = page.locator(".pf-toolbar");
  await expect(bar).toHaveCSS("background-image", "none");
  await expect(bar).toHaveCSS("background-color", await page.locator(".pf-shell").evaluate(el => getComputedStyle(el).backgroundColor));
});

test("W02 studio deep link is accessible and never submits while previewing",async({page,isMobile})=>{
 await mockStudioApi(page);
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST"&&/release\/intake|revision-plans/.test(r.url()))writes.push(r.url())});
 const root="/studio/projects/"+createdProjectId+"/agent?workbench=";
 await page.goto(root+"canvas&layout=studio");
 const shell=page.locator(".pf-studio-lab");
 await expect(shell).toBeVisible();
 await expect(shell.locator(".ws-bar .ws-primary")).toHaveCSS("background-color","rgb(202, 250, 128)");
 await expect(page.locator(".pf-toolbar .pw-view-switch")).toHaveCount(1);
 await expect(page.locator(".pf-sidebar")).toBeVisible();
 await expect(shell).toHaveClass(/dark/);
 await expect(shell.locator("textarea")).toBeInViewport();
 await page.getByRole("button",{name:"切换到浅色"}).click();
 await expect(shell).not.toHaveClass(/dark/);
 await page.reload();
 await expect(page.locator(".pf-shell")).toHaveAttribute("data-theme","light");
 await page.locator(".pf-theme").click();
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
import {createHash} from "node:crypto";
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
  const file={sha256:fileId==="fire"||fileId==="walk"?createHash("sha256").update(files[fileId]!).digest("hex"):"a".repeat(64),bytes:200};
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
   await root.getByLabel("素材类型").selectOption("2");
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
 const wait=root.locator(".ws-stage [role=status][data-compact]");
 await expect(wait).toHaveAccessibleName(/正在准备/);
 await expect(wait).toHaveText("");
 await expect(wait.locator("img")).toBeVisible();
 await page.emulateMedia({reducedMotion:"reduce"});
 await expect(wait.locator("img")).toHaveCSS("animation-name","none");
 state="succeeded";
 await expect(page).toHaveURL(/layout=studio.*batchId=batch_test/);
 await expect(wait).toHaveCount(0);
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
 await dlg.getByLabel("文件格式").selectOption({label:"当前方向 PNG"});
 await dlg.getByLabel("输出倍率").selectOption("4");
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
 await footer.getByLabel("素材类型").selectOption("1");
 for(let i=0;i<30;i++){
   await footer.locator("textarea").fill("sample "+i);
   timing.send.push(await footer.locator(".ws-primary").evaluate(async b=>{
     const start=performance.now();
     (b as HTMLButtonElement).click();
     await new Promise(requestAnimationFrame);
     if(!document.querySelector(".ws-notice,.ws-stage [role=status][data-compact]"))throw Error("missing feedback");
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
 await root.getByLabel("素材类型").selectOption("1");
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

test("Agent defaults to studio and switches to the six workflow tools without submitting",async({page,isMobile})=>{
 await studioSample(page);
 const path="/studio/projects/"+createdProjectId;
 const orders:string[]=[];
 page.on("request",r=>{if(r.method()==="POST")orders.push(r.url())});
 await page.goto(path+"/agent?slotId=item%2F0");
 const root=page.locator(".pf-studio-lab");
 await expect(root.locator(".ws-hero")).toBeVisible();
 await expect(page.locator(".pf-brand img")).toHaveAttribute("src","/home/mark.svg");
 await expect(root.locator(".ws-body aside img[alt=''][src='/home/mark.svg']")).toHaveCount(1);
 await expect(root.getByText("经典版")).toHaveCount(0);
 const field=root.locator("textarea");
 await field.fill("返回时保留");
 const tools=page.locator(".pf-toolbar").getByRole("button",{name:"工作流工具"});
 if(!isMobile){
   await page.getByRole("button",{name:"展开侧边栏"}).click();
   await expect(page.locator(".pf-shell")).toHaveAttribute("data-sidebar-collapsed","false");
 }
 await page.locator(".pf-theme").click();
 await tools.click();
 const panel=page.getByRole("dialog",{name:"工作流工具"});
 await expect(panel.getByRole("link")).toHaveCount(6);
 await panel.getByRole("link",{name:"生产"}).click();
 await expect(page.getByRole("navigation",{name:"项目导航"}).getByRole("link")).toHaveCount(6);
 await expect(page.locator(".pf-shell")).toHaveAttribute("data-theme","light");
 await page.getByRole("link",{name:"Agent 工作台"}).click();
 await expect(root).not.toHaveClass(/dark/);
 if(!isMobile)await expect(page.locator(".pf-shell")).toHaveAttribute("data-sidebar-collapsed","false");
 await expect(field).toHaveValue("返回时保留");
 expect(new URL(page.url()).searchParams.get("slotId")).toBe("item/0");
 if(isMobile)await root.getByText("详情",{exact:true}).click();
 await root.getByText("Agent 指令与风格").click();
 await expect(page.getByRole("dialog",{name:"Agent 指令"})).toBeVisible();
 await page.keyboard.press("Escape");
 expect(orders).toEqual([]);
});

test("R01 approved static retouch, denied write stays local",async({page,isMobile},info)=>{
 await studioSample(page);
 const root=page.locator(".pf-studio-lab");
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST")writes.push(r.url())});
 await page.route("**/assets/asset_2/revisions",r=>r.fulfill({json:{revisions:[{id:"rev_2",number:1,status:"approved"}]}}));
 await page.route("**/assets/asset_2/revision-imports**",r=>r.fulfill({status:403,json:{error:{code:"forbidden"}}}));
 await expect(root.getByText("精修",{exact:true})).toHaveCount(0);
 if(isMobile)await root.locator(".ws-project").click();
 await root.locator(".item").nth(2).click();
 await root.getByText("精修",{exact:true}).click({timeout:6000});
 const dialog=page.locator(".pf-retouch");
 await expect(dialog.locator("canvas")).toBeVisible();
 await expect(dialog.locator("output")).toContainText("不支持写入");
 await dialog.getByRole("button",{name:"直线"}).click();
 await dialog.locator("canvas").click({position:{x:4,y:4}});
 await expect(dialog.getByRole("button",{name:"保存候选"})).toBeDisabled();
 await expect(dialog.locator(".rt-rail button svg")).toHaveCount(7);
 await page.screenshot({path:info.outputPath("retouch.png"),scale:"css"});
 await dialog.getByRole("button",{name:"关闭"}).click();
 await dialog.getByText("放弃更改").click();
 await page.locator(".pf-theme").click();
 await root.getByText("精修",{exact:true}).click();
 await expect(dialog).toHaveAttribute("data-dark","false");
 await expect(dialog.locator("canvas")).toBeVisible();
 await page.screenshot({path:info.outputPath("retouch-light.png"),scale:"css"});
 expect(writes).toEqual([]);
});

test("R02 project canvas separates view, instances and history",async({page},info)=>{
 await studioSample(page);
 const board=page.locator(".pf-board");
 const open=async()=>{
   // Navigation completes before the project summary and its first asset are ready.
   await page.locator(".pf-studio-lab .ws-hero").waitFor();
   await page.getByRole("button",{name:"无限画布",exact:true}).click({timeout:4500});
 };
 const click=(name:string)=>board.getByRole("button",{name,exact:true}).click({timeout:3500});
 await open();
 const art=board.locator("[data-layer] canvas");
 await expect(art).toHaveCount(1);
 await art.first().click({timeout:3000});
 await click("复制");
 await expect(art).toHaveCount(2);
 await click("移除");await expect(art).toHaveCount(1);
 await click("撤销");await expect(art).toHaveCount(2);
 await click("图层");
 await board.getByText("锁",{exact:true}).first().click();
 await board.getByText("隐",{exact:true}).first().click();
 await expect(art).toHaveCount(1);
 await page.reload();await open();await expect(art).toHaveCount(1);
 await click("图层");
 await expect(board.getByText("解",{exact:true})).toBeVisible();
 await board.getByText("显",{exact:true}).click();await click("收起图层 ×");
 await expect(art).toHaveCount(2);
 await click("素材");
 await board.getByText("灵火祭坛",{exact:true}).click();
 await expect(art).toHaveCount(3);
 await page.screenshot({path:info.outputPath("canvas.png"),scale:"css"});
 await click("返回");
 await expect(board).toHaveCount(0);
});

test("R03 scene export enforces current review and media access",async({page},info)=>{
 const files=await studioSample(page);
 let state="candidate",allowed=false,downloads=0;
 await page.route("**/assets/asset_0/revisions",r=>r.fulfill({json:{revisions:[{id:"rev_0",number:1,status:state}]}}));
 await page.route("**/media/atlas/download?format=png",r=>{
  downloads++;return allowed?r.fulfill({body:files.atlas,contentType:"image/png"}):r.fulfill({status:403});
 });
 const scene=page.locator(".pf-board");
 await page.getByRole("button",{name:"无限画布",exact:true}).click();
 const save=scene.getByRole("button",{name:"导出",exact:true});
 await save.click();await expect(scene.locator("output")).toBeVisible();expect(downloads).toBe(0);
 state="approved";await save.click();await expect.poll(()=>downloads).toBe(1);
 await expect(scene.locator("output")).toBeVisible();
 allowed=true;
 const [file]=await Promise.all([page.waitForEvent("download",{timeout:6000}),save.click()]);
 const png=decode(readFileSync(await file.path()));
 expect([png.width,png.height]).toEqual([320,320]);
 await scene.getByText("生成素材").click();
 const input=scene.locator("textarea");
 await expect(input).toBeFocused();
 await input.fill("一座石桥");
 await scene.getByLabel("收起创作").click();
 await scene.getByText("生成素材").click();
 await expect(input).toHaveValue("一座石桥");
});

test("R04 frame retouch isolates a single frame and lasso fill",async({page,isMobile},info)=>{
 await studioSample(page);
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST")writes.push(r.url())});
 await page.route("**/assets/asset_1/revisions",r=>r.fulfill({json:{revisions:[{id:"rev_1",status:"approved",number:1}]}}));
 const shell=page.locator(".pf-studio-lab");
 if(isMobile)await shell.locator(".ws-project").click();
 await shell.locator(".item").nth(1).click();
 await shell.locator(".ws-strip button").nth(1).click();
 await shell.getByText("精修",{exact:true}).click({timeout:5000});
 const editor=page.locator(".pf-retouch");
 await expect(editor.locator("canvas")).toHaveAttribute("width","32");
 await expect(editor.getByText("单帧草稿")).toBeDisabled();
 const canvas=editor.locator("canvas"),rect=(await canvas.boundingBox())!;
 const read=()=>canvas.evaluate((c:HTMLCanvasElement)=>Array.from(c.getContext("2d")!.getImageData(0,0,32,32).data));
 const before=await read();
 await editor.getByRole("button",{name:"套索"}).click();
 const at=(x:number,y:number)=>page.mouse.move(rect.x+x*rect.width/32,rect.y+y*rect.height/32);
 await at(1,1);await page.mouse.down();await at(12,1);await at(1,12);await at(1,1);await page.mouse.up();
 await expect(editor.locator("polygon")).toBeVisible();
 await expect(editor.getByText("AI 选区改色")).toHaveCount(0);
 await editor.getByRole("button",{name:"填充"}).click();
 const box=(await canvas.boundingBox())!;
 await canvas.click({position:{x:box.width/10,y:box.height/10}});
 const after=await read();
 expect(after).not.toEqual(before);
 expect(after.slice(12*32*4)).toEqual(before.slice(12*32*4));
 expect(after.slice(4*(10*32+10),4*(10*32+11))).toEqual(before.slice(4*(10*32+10),4*(10*32+11)));
 await page.screenshot({path:info.outputPath("frame.png"),scale:"css"});
 await editor.getByRole("button",{name:"撤销"}).click();
 await expect.poll(read).toEqual(before);
 expect(writes).toEqual([]);
});

test("R04 canvas local reference and double-click retouch",async({page})=>{
 const files=await studioSample(page);
 const board=page.locator(".pf-board");
 await page.getByRole("button",{name:"无限画布",exact:true}).click();
 await page.route("**/assets/asset_2/revisions",r=>r.fulfill({json:{revisions:[{id:"rev_2",number:1,status:"approved"}]}}));
 const file=board.locator('input[type=file]');
 await file.setInputFiles({name:"ref.png",mimeType:"image/png",buffer:files.atlas});
 await expect(board.locator(".sc-space")).toHaveCSS("background-image",/blob:/);
 await board.getByRole("button",{name:"素材",exact:true}).click();
 await board.getByLabel("切换缩略模式").click();
 await expect(board.locator(".sc-panel")).toHaveAttribute("data-compact","true");
 await board.getByLabel("切换缩略模式").click();
 await board.getByText("灵火祭坛",{exact:true}).click();
 await board.locator("[data-layer][title=灵火祭坛] canvas").dblclick({timeout:4500});
 await expect(page.locator(".pf-retouch canvas")).toBeVisible();
 await expect(board).toBeHidden();
 await page.keyboard.press("Escape");
 await expect(board.locator(".sc-surface")).toBeFocused();
 await expect(board.locator(".sc-space")).toHaveCSS("background-image",/blob:/);
 await expect(board.locator("[data-selected=true]")).toHaveAttribute("title","灵火祭坛");
});

test("W01 工作台精修保留非首帧、视口和焦点，不把状态带到其他素材",async({page,isMobile})=>{
 await studioSample(page);
 const shell=page.locator(".pf-studio-lab");
 const editor=page.locator(".pf-retouch");
 const choose=async(index:number)=>{
  if(isMobile)await shell.locator(".ws-project").click();
  await shell.locator(".item").nth(index).click();
 };
 await page.route("**/assets/asset_1/revisions",r=>r.fulfill({json:{revisions:[{id:"rev_1",number:1,status:"approved"}]}}));
 await choose(1);
 await shell.locator(".ws-strip button").nth(2).click();
 const grid=shell.getByRole("button",{name:"切换网格"});
 await grid.click();
 await shell.locator("nav").getByRole("button",{name:"＋",exact:true}).click();
 const preview=shell.locator(".ws-stage");
 const bounds=(await preview.boundingBox())!;
 await page.mouse.move(bounds.x+40,bounds.y+30);
 await page.mouse.down();
 await page.mouse.move(bounds.x+58,bounds.y+42);
 await page.mouse.up();
 const transform=shell.locator(".ws-transform");
 await expect(transform).toHaveCSS("transform","matrix(1.25, 0, 0, 1.25, 18, 12)");
 const check=async()=>{
  await expect(transform).toHaveCSS("transform","matrix(1.25, 0, 0, 1.25, 18, 12)");
  await expect(shell.locator(".ws-hero")).toHaveAttribute("data-frame","2");
  await expect(grid).toHaveAttribute("aria-pressed","false");
 };
 const trigger=shell.getByRole("button",{name:"精修",exact:true});
 await trigger.press("Enter");
 await expect(editor.locator("header strong")).toContainText("第 3 / 4");
 await expect(editor.locator("canvas")).toBeVisible();
 await editor.getByRole("button",{name:"载入原动画"}).click();
 await expect(editor.getByRole("button",{name:"第 3 帧"})).toHaveAttribute("aria-pressed","true");
 await expect(editor.getByLabel("当前帧时长（毫秒）")).toHaveValue("120");
 await editor.getByRole("button",{name:"撤销"}).click();
 await expect(editor.getByRole("button",{name:"第 3 帧"})).toHaveCount(0);
 await editor.getByRole("button",{name:"关闭"}).click();
 await expect(trigger).toBeFocused();
 await check();
 await choose(0);
 await expect(shell.locator(".ws-hero")).toHaveAttribute("width","128");
 await expect(grid).toHaveAttribute("aria-pressed","true");
 await expect(transform).toHaveCSS("transform","matrix(1, 0, 0, 1, 0, 0)");
 await choose(1);
 await check();
});

test("W01 320px 英文五项工具栏与体素提交说明完整可见",async({page})=>{
 await page.setViewportSize({width:320,height:640});
 await studioSample(page);
 const studio=page.locator(".pf-studio-lab");
 await studio.locator(".ws-hero").waitFor();
 await page.locator(".pf-theme").click();
 await page.locator(".pf-language-select").selectOption("en");
 await studio.locator("footer").getByRole("button",{name:/New/}).click();
 await studio.locator("footer select").first().selectOption("0");
 await expect(studio.locator(".ws-launch-details")).toContainText("VOX / GLB");
 await expect(studio.locator(".ws-bar>button")).toHaveCount(5);
 await page.evaluate(()=>document.fonts.ready);
 expect(await studio.evaluate(root=>[...root.querySelectorAll(".ws-bar, .ws-bar>button, .ws-launch-details, footer")]
   .every(n=>n.scrollWidth<=n.clientWidth+1))).toBe(true);
 await expect(studio.locator("footer .ws-primary")).toBeInViewport({ratio:0.99});
 await expect(studio.locator(".ws-notice")).toHaveCount(0);
});

test("W01 双实例画布精修先核对版本，返回时保留选区、相机和撤销栈",async({page})=>{
 await studioSample(page);
 let approved=false;
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST")writes.push(r.url())});
 await page.route("**/assets/asset_1/revisions",r=>r.fulfill({json:{revisions:[
  {id:"rev_1",number:1,status:approved?"approved":"candidate"}
 ]}}));
 const board=page.locator(".pf-board");
 const editor=page.locator(".pf-retouch");
 const button=(name:string)=>board.getByRole("button",{name,exact:true});
 await page.getByRole("button",{name:"无限画布",exact:true}).click();
 await button("素材").click();
 await button("道士行走").click();
 await button("复制").click();
 const instances=board.locator("[data-layer][title=道士行走]");
 await expect(instances).toHaveCount(2);
 await board.locator(".sc-view").getByText("＋",{exact:true}).click();
 await button("1/4 ›").click();
 await button("2/4 ›").click();
 await expect(instances.last().locator("canvas")).toHaveAttribute("data-frame","2");
 const snapshot=()=>board.locator("[data-layer]").evaluateAll(nodes=>nodes.map(node=>[
  node.getAttribute("data-layer"),node.getAttribute("data-selected"),node.getAttribute("style")
 ]));
 const state=await snapshot();
 const url=page.url();
 const trigger=button("精修");
 await trigger.click();
 await expect(board.locator("output")).toContainText("无法核对图层版本");
 await expect(editor).toHaveCount(0);
 expect(await snapshot()).toEqual(state);
 approved=true;
 await trigger.click();
 await expect(editor.locator("canvas")).toBeVisible();
 await expect(editor.locator("header strong")).toContainText("第 3 帧");
 await expect(board).toBeHidden();
 await expect(page.locator("dialog[open]")).toHaveCount(1);
 await editor.locator("canvas").click({position:{x:4,y:4}});
 await editor.getByRole("button",{name:"关闭"}).click();
 await editor.getByRole("button",{name:"保留本机草稿"}).click();
 await expect(trigger).toBeFocused();
 await expect(board.getByText("125%",{exact:true})).toBeVisible();
 await expect(page).toHaveURL(url);
 expect(await snapshot()).toEqual(state);
 await expect(instances.last()).toHaveAttribute("data-selected","true");
 await expect(instances.first().locator("canvas")).toHaveAttribute("data-frame","0");
 await expect(instances.last().locator("canvas")).toHaveAttribute("data-frame","2");
 await button("撤销").click();
 await expect(instances.last().locator("canvas")).toHaveAttribute("data-frame","1");
 await button("重做").click();
 await expect(instances.last().locator("canvas")).toHaveAttribute("data-frame","2");
 expect(writes).toEqual([]);
});

test("R05 slice changes invalidate proof before explicit approval",async({page},info)=>{
 const files=await studioSample(page);
 const recipe=JSON.parse(execFileSync("tar",["-xOf","../docs/media/voxel/cottage.zip","recipe.json"]).toString());
 await page.route("**/media/voxel-recipe/download?format=json",r=>r.fulfill({json:recipe}));
 const changes:any[]=[],reviews:any[]=[];
 await page.route("**/assets/asset_0/voxel-edits",r=>{
   const body=r.request().postDataJSON();changes.push(body);
   return r.fulfill({json:body.proof?{id:"revision_new"}:{proof:"a".repeat(64),changed:body.operation.cells.length,canAdopt:true,preview:files.atlas.toString("base64")}});
 });
 await page.route("**/assets/asset_0/reviews",r=>{reviews.push(r.request().postDataJSON());return r.fulfill({json:{}})});
 await page.getByRole("button",{name:"切片",exact:true}).click({timeout:5500});
 const dlg=page.locator(".ws-change"),grid=dlg.locator("canvas");
 await expect(grid).toBeVisible();
 const raw=Buffer.from(recipe.slices,"base64");
 const box=(await grid.boundingBox())!;
 const paint=(i:number)=>grid.click({position:{x:(i%32+.5)*box.width/32,y:((i>>5)+.5)*box.height/32}});
 const [first,second]=Array.from({length:1024},(_,i)=>i).filter(i=>raw[i]!==1);
 await paint(first!);
 const preview=dlg.getByText("预览修改"),approve=dlg.getByText("确认采用新版本");
 await preview.click();await expect(approve).toBeVisible();
 expect(changes[0].operation).toEqual({kind:"slice",layer:1,cells:[[first,1]]});
 await page.keyboard.press("Escape");
 await page.getByRole("alertdialog").getByRole("button",{name:"继续编辑"}).click();
 await expect(approve).toBeVisible();
 expect(changes).toHaveLength(1);
 await paint(second!);await expect(approve).toHaveCount(0);
 expect(reviews).toHaveLength(0);
 await page.screenshot({path:info.outputPath("slice.png"),scale:"css"});
 await preview.click();await approve.click();
 await expect.poll(()=>reviews.length).toBe(1);
 expect(changes[2].operation).toEqual(changes[1].operation);
 expect(reviews[0]).toEqual({decision:"approve",revisionId:"revision_new",expectedActiveRevisionId:"rev_0"});
});

async function editableSlices(page:Page,isMobile:boolean){
 await studioSample(page);
 const recipe=JSON.parse(execFileSync("tar",["-xOf","../docs/media/voxel/cottage.zip","recipe.json"]).toString());
 await page.route("**/media/voxel-recipe/download?format=json",r=>r.fulfill({json:recipe}));
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST")writes.push(r.url())});
 const dlg=page.locator(".ws-change");
 const grid=dlg.getByLabel("切片画板");
 const choose=(name:string)=>dlg.getByRole("button",{name,exact:true});
 const open=async()=>{
   const trigger=page.getByRole("button",{name:"切片",exact:true});
   if(isMobile)await trigger.tap();else await trigger.click();
   await expect(grid).toBeVisible();
 };
 const blank=Buffer.from(recipe.slices,"base64").subarray(0,1024).indexOf(0);
 expect(blank).toBeGreaterThanOrEqual(0);
 const paint=async()=>{
   const box=(await grid.boundingBox())!;
   const position={x:(blank%32+.5)*box.width/32,y:((blank>>5)+.5)*box.height/32};
   if(isMobile)await grid.tap({position});else await grid.click({position});
 };
 const alpha=()=>grid.evaluate((canvas:HTMLCanvasElement,i)=>canvas.getContext("2d")!.getImageData(i%32,i>>5,1,1).data[3],blank);
 return {dlg,open,choose,paint,alpha,writes};
}

test("R06 体素切片按 Esc 或点关闭可继续编辑，明确放弃才退出",async({page,isMobile},info)=>{
 const {dlg,open,choose,paint,alpha,writes}=await editableSlices(page,isMobile);
 const confirm=page.getByRole("alertdialog",{name:"放弃这次修改？"});
 const keep=confirm.getByRole("button",{name:"继续编辑"});
 const discard=confirm.getByRole("button",{name:"放弃修改"});
 const warnsOnReload=()=>page.evaluate(()=>!window.dispatchEvent(new Event("beforeunload",{cancelable:true})));
 await open();
 expect(await warnsOnReload()).toBe(false);
 await page.keyboard.press("Escape");
 await expect(dlg).toHaveCount(0);
 await open();
 await paint();
 await expect.poll(alpha).toBe(255);
 await expect.poll(warnsOnReload).toBe(true);
 await page.keyboard.press("Escape");
 await expect(keep).toBeFocused();
 await expect(discard).toBeInViewport({ratio:.99});
 await page.screenshot({path:info.outputPath("voxel-discard.png"),scale:"css"});
 if(isMobile)await keep.tap();else await keep.press("Enter");
 await expect(confirm).toHaveCount(0);
 expect(await alpha()).toBe(255);
 const exit=choose("关闭");
 if(isMobile)await exit.tap();else await exit.click();
 await expect(keep).toBeVisible();
 await page.keyboard.press("Escape");
 await expect(confirm).toHaveCount(0);
 await expect(choose("重置本层")).toBeEnabled();
 await exit.click();
 if(isMobile)await discard.tap();else await discard.click();
 await expect(dlg).toHaveCount(0);
 await expect.poll(warnsOnReload).toBe(false);
 await open();
 expect(await alpha()).toBe(0);
 await expect(choose("重置本层")).toBeDisabled();
 expect(writes).toEqual([]);
});

test("R07 体素切片擦回原样或重置整层后直接关闭",async({page,isMobile},info)=>{
 const {dlg,open,choose,paint,alpha,writes}=await editableSlices(page,isMobile);
 await page.locator(".pf-theme").click();
 await open();
 await paint();
 await expect.poll(alpha).toBe(255);
 await choose("擦除").click();
 await paint();
 await expect.poll(alpha).toBe(0);
 await choose("关闭").click();
 await expect(dlg).toHaveCount(0);
 await open();
 await paint();
 await expect(choose("重置本层")).toBeEnabled();
 await choose("关闭").click();
 await expect(page.getByRole("alertdialog")).toBeVisible();
 await page.screenshot({path:info.outputPath("voxel-discard-light.png"),scale:"css"});
 await page.getByRole("button",{name:"继续编辑"}).click();
 await choose("重置本层").click();
 await expect.poll(alpha).toBe(0);
 await page.keyboard.press("Escape");
 await expect(dlg).toHaveCount(0);
 expect(writes).toEqual([]);
});
