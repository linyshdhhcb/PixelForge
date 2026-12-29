import { expect, test } from "@playwright/test";
import { createdProjectId, mockStudioApi } from "./studio-fixture";
import { canvasEnabled, canvasLink, documentKey } from "../features/project-workspace/agent/canvas/policy";

test("P01 切换布局不改变任务作用域，项目和修订隔离", () => {
  const params = new URLSearchParams("batchId=b1&slotId=item%2F1&revisionId=r1");
  expect(canvasEnabled(params)).toBe(false);
  const next = new URL(canvasLink("/agent",params,true),"http://localhost");
  expect(canvasEnabled(next.searchParams)).toBe(true);
  expect(canvasLink("/agent",next.searchParams,false)).toBe("/agent?"+params+"&workbench=classic");
  expect(canvasEnabled(new URLSearchParams("workbench=classic"),true)).toBe(false);
  const a = {assetId:"a",revisionId:"r"};
  expect(documentKey("p",a)).not.toBe(documentKey("q",a));
  expect(documentKey("p",a)).not.toBe(documentKey("p",{...a,revisionId:"s"}));
});

test("P01 原工作台、范围、生产和素材库可直达，刷新不发单", async ({page}) => {
  await mockStudioApi(page);
  const orders: string[] = [];
  page.on("request", r => {
    if (r.method() === "POST" && /release\/intake|revision-plans|asset-runs|style\/references/.test(r.url())) orders.push(r.url());
  });
  const root = "/studio/projects/"+createdProjectId;
  for (const url of [root+"/agent?workbench=classic",root+"/scope?view=inventory",root+"/production?view=canvas","/library?project="+createdProjectId]) {
    await page.goto(url);
    if (url.includes("inventory")) await expect(page.locator(".pf-studio-lab")).toBeVisible();
    else if (url.includes("agent")) await expect(page.locator("#aw-title")).toBeVisible();
    else await expect(page.locator("main").first()).toBeVisible();
    await expect(page.getByText("404",{exact:true})).toHaveCount(0);
  }
  await page.goto(root+"/agent?workbench=classic");
  await page.reload();
  await expect(page.locator("#aw-title")).toBeVisible();
  expect(orders).toEqual([]);
});

import { fixtureSummary, plan, recentProject } from "./studio-fixture";
import { createHash } from "node:crypto";
import { encode } from "fast-png";
import type { Page } from "@playwright/test";

async function canvasFixture(page:Page, count:number, animation=false){
  await mockStudioApi(page);
  const project = {...recentProject,id:createdProjectId};
  const base="/api/v1/projects/"+project.id;
  const sample=Buffer.from(encode({width:16,height:animation?8:16,channels:3,data:Uint8Array.from({length:animation?384:768},(_,i)=>[246,112,156][i%3]!)}));
  const variants=Array.from({length:count},(_,i)=>{
    const slot=plan.slots[0]!;
    const name="Palette "+i;
    return {id:"item/"+i,planId:"plan_canvas",slot:{...slot,id:"id"+i,spec:{...slot.spec,name}},
      runId:"job_canvas",automatic:false,status:"passed" as const,
      artifact:{...(animation&&{preview:{kind:"animation" as const,playback:"loop" as const,
        frames:Array.from({length:i===0?2:i===1?4:0},(_,j)=>({name:"f"+j,durationMs:120+j*20,rect:[j*4,0,4,8] as [number,number,number,number]}))}}),assetId:"asset_"+i,revisionId:"rev_"+i,fileId:"file_"+i,sha256:createHash("sha256").update(sample).digest("hex"),bytes:200,width:16,height:animation?8:16,title:name},
      originalRevisionId:"rev_"+i,hasCandidate:false,error:null};
  });
  const data=fixtureSummary(project,{variants,totals:{planned:count,generated:count,passed:count,pending:0,failed:0}});
  await page.route("**"+base+"/generation/workspace-summary**",route=>route.fulfill({json:data}));
  await page.route("**"+base+"/generation/workspace-activity**",route=>route.fulfill({
    contentType:"text/event-stream",body:"retry: 5000\ndata: "+JSON.stringify(data)+"\n\n"}));
  await page.route("**"+base+"/media/file_*",route=>route.fulfill({contentType:"image/png",
    body:sample}));
  await page.goto("/studio/projects/"+project.id+"/agent?workbench=canvas");
  await expect(page.locator(".pf-v2")).toBeVisible();
}

test("P02 空项目显示真实空态，可返回 Agent 工作台",async({page})=>{
  await canvasFixture(page,0);
  await expect(page.locator(".v2-empty")).toBeVisible();
  await page.locator(".pf-v2 > header a").click();
  await expect(page.locator(".pf-studio-lab")).toBeVisible({timeout:12000});
});

test("P02 大列表按需显示，缩放独立，主题可切换",async({page},info)=>{
  await canvasFixture(page,200);
  const thumbs=page.locator(".v2-dock button[aria-pressed]");
  await expect(thumbs).toHaveCount(5);
  await page.locator(".v2-scale button").last().click();
  for(let i=0;i<20;i++){
    const n=(i+1)%2;
    await thumbs.nth(n).click();
    await expect(page.locator(".v2-art img").last()).toHaveAttribute("src",new RegExp("file_"+n+"$"));
    await expect(page.locator(".v2-scale")).toContainText(n?"100%":"125%");
  }
  await page.locator(".v2-theme").click();
  await expect(page.locator(".pf-v2")).toHaveAttribute("data-dark","false");
  await page.screenshot({scale:"css",path:info.outputPath("dark.png")});
  await page.locator(".v2-theme").click();
  await page.screenshot({scale:"css",path:info.outputPath("light.png")});
  const dock = await page.locator(".v2-dock").boundingBox();
  const scale = await page.locator(".v2-scale").boundingBox();
  expect(dock!.x+dock!.width).toBeLessThan(scale!.x);
  await page.locator(".v2-dock button").last().click();
  await expect(page.locator(".v2-sheet button[aria-pressed]")).toHaveCount(12);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

for (const outcome of ["succeeded","cancelled","failed","inventory"]) {
  test("P03 回执恢复与单次提交 "+outcome, async({page,isMobile})=>{
    await canvasFixture(page,0);
    const keys:string[]=[];
    let state="running";
    await page.route("**/release/intake",route=>{
      keys.push(route.request().headers()["idempotency-key"]!);
      if(keys.length===1) return route.abort();
      return route.fulfill({status:202,json:outcome==="inventory"?{autoProduction:true}:{creationId:"job_canvas"}});
    });
    await page.route("**/jobs/job_canvas",route=>route.fulfill({json:{job:{
      request:{type:"workspace-creation/1",brief:{prompt:"blue potion"}},state,
      result:state==="succeeded"?{batchId:"bat_canvas",planId:"plan_canvas"}:undefined,
    }}}));
    const prompt=page.locator(".v2-prompt textarea");
    if(isMobile)await page.locator(".v2-expand").click();
    await prompt.fill("blue potion");
    await prompt.press("Enter");
    await expect.poll(()=>keys.length).toBe(1);
    await expect(page.locator(".aw-send")).toBeEnabled();
    await page.reload();
    await expect(prompt).toHaveValue("blue potion");
    if(isMobile)await page.locator(".v2-expand").click();
    await expect(prompt).toBeVisible();
    await prompt.press("Enter");
    await expect(page).toHaveURL(outcome==="inventory"?/view=inventory.*workbench=canvas/:/creationId=job_canvas/);
    await page.reload();
    if(outcome!=="inventory"){
      await expect(page.locator(".v2-progress [role=status]")).toBeVisible();
      await expect(page.locator(".v2-progress")).toHaveText("");
      state=outcome;
      if(state==="succeeded")await expect(page).toHaveURL(/agent.*workbench=canvas.*batchId=bat_canvas/);
      else await expect(page.locator(".v2-progress a")).toHaveAttribute("href",/scope.*creationId=job_canvas/);
    }
    await page.goBack();
    await expect(page.locator(".pf-v2")).toBeVisible();
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0],keys[0]]);
  });
}

test("P03 连续提交只创建一个订单，纯计划回执回到画布",async({page,isMobile})=>{
  await canvasFixture(page,0);
  let posts=0;
  await page.route("**/release/intake",async route=>{
    posts++;
    await route.fulfill({status:202,json:{creationId:"job_plan"}});
  });
  await page.route("**/jobs/job_plan",route=>route.fulfill({json:{job:{
    request:{type:"workspace-creation/1",brief:{prompt:"blue potion"}}, state:"succeeded",
    result:{batchId:null,planId:"plan_only"},
  }}}));
  if(isMobile)await page.locator(".v2-expand").click();
  await page.locator(".v2-prompt textarea").fill("blue potion");
  await page.locator(".v2-prompt form").evaluate((form:HTMLFormElement)=>{
    form.requestSubmit();
    form.requestSubmit();
  });
  await expect(page).toHaveURL(/agent.*workbench=canvas.*planId=plan_only/);
  expect(posts).toBe(1);
});

test("P04 断流后从只读摘要恢复，终态移除中间稿",async({page})=>{
  await mockStudioApi(page);
  const base="/api/v1/projects/"+createdProjectId;
  const project={...recentProject,id:createdProjectId};
  let ended=false, orders=0;
  page.on("request",r=>{if(r.url().endsWith("release/intake"))orders++});
  await page.route("**"+base+"/generation/workspace-activity**",r=>r.abort());
  await page.route("**"+base+"/generation/workspace-summary**",r=>r.fulfill({
    json:{...fixtureSummary(project), running:!ended,previewRef:{previewId:"a".repeat(64),slotId:"slot",jobId:"job",
      expiresAt:new Date(Date.now()+60000).toISOString(),sha256:"b".repeat(64)}}
  }));
  await page.route("**"+base+"/generation/previews/*",r=>r.fulfill({contentType:"image/png",
    body:Buffer.from(encode({width:8,height:8,channels:3,data:new Uint8Array(192)}))}));
  await page.goto("/studio/projects/"+createdProjectId+"/agent?workbench=canvas");
  await expect(page.locator(".v2-draft img")).toBeVisible({timeout:12000});
  ended=true;
  await expect(page.locator(".v2-draft")).toHaveCount(0,{timeout:10000});
  expect(orders).toBe(0);
});

import { point, paint, tint, pixels } from "../features/project-workspace/agent/canvas/pixels";
test("P05 反算边界、四邻域和选区",()=>{
  for(const dpr of [1,2])for(const scale of [.5,1,4]){
    const size=256*scale/dpr;
    const r={left:-17,top:19,width:size,height:size};
    for(let i=0;i<=16;i++)for(let j=0;j<=16;j++)
      expect(point(r.left+i*size/16,r.top+j*size/16,r,16,16)).toEqual([Math.min(15,i),Math.min(15,j)]);
  }
  const data=new Uint8ClampedArray(64);
  paint(data,4,[1,1,3,3],[0,0],[3,3],[10,20,30,255]);
  paint(data,4,[1,1,3,3],[1,2],[1,2],[99,0,0,255],true);
  expect(data[4*6+3]).toBe(0);
  for(const mode of [1,2,3]){
    const result=tint(data,4,[1,1,2,2],mode);
    expect(result.slice(0,20)).toEqual(data.slice(0,20));
    expect(result.slice(24)).toEqual(data.slice(24));
  }
});
test("P05 一笔撤销、恢复本地草稿与候选采用",async({page})=>{
  await canvasFixture(page,1);
  const calls:string[]=[];
  await page.route("**/assets/asset_0/revision-imports**",async r=>{
    if(r.request().method()==="GET"){
      const sample=encode({width:16,height:16,channels:3,data:Uint8Array.from({length:768},(_,i)=>[246,112,156][i%3]!)});
      return r.fulfill({json:{colors:null,binary:true,sha256:createHash("sha256").update(sample).digest("hex")}});
    }
    const {sourceRevisionId,png}=r.request().postDataJSON();
    const data=pixels(Buffer.from(png,"base64"),16,16);
    expect(data.filter((v,i)=>i%4===0&&v===25).length).toBeGreaterThan(4);
    calls.push(sourceRevisionId);
    return r.fulfill({status:201,json:{id:"rev_candidate"}});
  });
  await page.route("**/assets/asset_0/reviews",r=>{
    calls.push(r.request().postDataJSON().revisionId);
    return r.fulfill({json:{}});
  });
  page.on("request",r=>{if(r.url().endsWith("release/intake"))calls.push("order")});
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  await click("像素编辑");
  const surface=page.locator(".v2-editor canvas");
  await expect(surface).toBeVisible();
  const b=(await surface.boundingBox())!;
  await page.mouse.move(b.x+2,b.y+2);await page.mouse.down();
  await page.mouse.move(b.x+b.width-3,b.y+2);await page.mouse.up();
  await click("撤销");
  await expect(page.getByRole("button",{name:"撤销"})).toBeDisabled();
  await click("重做");
  await page.reload();await click("像素编辑");await click("恢复");
  await click("保存候选");
  await expect(page.getByText(/候选已保存/)).toBeVisible();
  expect(calls).toEqual(["rev_0"]);
  await click("采用候选");
  await expect(surface).toHaveCount(0);
  expect(calls).toEqual(["rev_0","rev_candidate"]);
});

test("P06 非方形图集变速、暂停、单步、切换和缺帧",async({page})=>{
  await canvasFixture(page,3,true);
  const dock=page.locator(".v2-dock button[aria-pressed]");
  await expect(dock).toHaveCount(3);
  for(const i of [0,1]){
    await dock.nth(i).click();
    const frames=page.locator(".v2-motion .pf-detail-frames button");
    await expect(frames).toHaveCount(i?4:2);
    await frames.first().click();
    await page.locator(".v2-motion .pf-preview-speed").selectOption({index:0});
    await frames.first().press("ArrowRight");
    await expect(frames.nth(1)).toHaveAttribute("aria-pressed","true");
    await page.waitForTimeout(420);
    await expect(frames.nth(1)).toHaveAttribute("aria-pressed","true");
    await frames.nth(1).press("End");
    await expect(frames.last()).toHaveAttribute("aria-pressed","true");
  }
  await dock.nth(2).click();
  await expect(page.locator(".v2-motion")).toContainText("帧数据不完整");
  await expect(page.locator(".pf-detail-frames")).toHaveCount(0);
});

for(const kind of ["2D","动画","3D"])test("P08 首页选择画布启动 "+kind,async({page,isMobile})=>{
  await mockStudioApi(page,{ready:true});
  await page.route("**/api/v1/generation/capabilities",r=>r.fulfill({json:{voxel:true}}));
  await page.goto("/");
  await page.getByRole("button", { name: "生成设置" }).click();
  await page.getByRole("button",{name:"画布模式",exact:true}).click();
  if(kind==="3D"){
    const radio=page.getByRole("radio",{name:"3D 体素"});
    if(isMobile)await radio.tap();else await radio.check();
  }
  const prompt=kind==="动画"?"骑士待机四帧动画":kind==="3D"?"红屋顶石头小屋":"蓝色药水瓶";
  await page.getByRole("textbox",{name:"描述你的游戏素材需求"}).fill(prompt);
  const sent=page.waitForRequest("**/api/v1/projects/launch");
  await page.getByRole("button",{name:"创建项目"}).click();
  const body=(await sent).postDataJSON();
  expect(body.brief.prompt).toBe(prompt);
  expect(!!body.brief.voxel).toBe(kind==="3D");
  await expect(page).toHaveURL(/agent.*workbench=canvas.*batchId=bat_browserchest/,{timeout:12000});
  await expect(page.locator(".pf-v2")).toBeVisible();
});

test("P08 中等宽度、抽屉焦点与缓存操作耗时",async({page,isMobile},info)=>{
  test.skip(isMobile,"Desktop viewport sweep");
  test.setTimeout(60000);
  await canvasFixture(page,2);
  const open=page.locator('.v2-tools button[aria-label="素材库"]');
  for(const width of [1024,660,1440]){
    await page.setViewportSize({width,height:width===1024?768:900});
    await open.focus();await open.press("Enter");
    await expect(page.locator(".v2-sheet > button").first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await page.screenshot({path:info.outputPath("canvas-"+width+".png")});
  }
  const timing=await page.evaluate(async()=>{
    const frame=()=>new Promise(requestAnimationFrame);
    const switches:number[]=[],images:number[]=[];
    const buttons=document.querySelectorAll<HTMLButtonElement>(".v2-dock button[aria-pressed]");
    for(let i=0;i<32;i++){
      const start=performance.now();
      buttons[i%2].click();
      let image:HTMLImageElement|null;
      do{
        await frame();
        image=document.querySelector<HTMLImageElement>(".v2-art img");
        if(performance.now()-start>1000)throw Error("wrong revision or switch timeout");
      }while(!image?.src.endsWith("file_"+i%2));
      if(buttons[i%2].getAttribute("aria-pressed")!=="true")throw Error("preview and selection differ");
      if(i>=2)switches.push(performance.now()-start);
      await image.decode();await frame();
      if(i>=2)images.push(performance.now()-start);
    }
    return {switches,images};
  });
  await page.getByRole("button",{name:"像素编辑"}).click();
  const surface=page.locator(".v2-editor canvas");
  await surface.evaluate((canvas:HTMLCanvasElement)=>{
    const values:number[]=[];
    canvas.addEventListener("pointerdown",()=>{
      const start=performance.now();
      requestAnimationFrame(()=>{
        values.push(performance.now()-start);
        canvas.dataset.strokes=JSON.stringify(values);
      });
    });
  });
  const bounds=(await surface.boundingBox())!;
  for(let i=0;i<32;i++){
    await page.mouse.click(bounds.x+bounds.width*(i%16+.5)/16,bounds.y+bounds.height*(Math.floor(i/16)+.5)/16);
  }
  await expect.poll(async()=>JSON.parse(await surface.getAttribute("data-strokes")??"[]").length).toBe(32);
  const strokes=JSON.parse((await surface.getAttribute("data-strokes"))!).slice(2);
  await expect(page.getByRole("button",{name:"撤销"})).toBeEnabled();
  const p95=(list:number[])=>list.sort((a,b)=>a-b)[28]!;
  console.log("canvas p95",p95(timing.switches),p95(timing.images),p95(strokes));
  expect(p95(timing.switches)).toBeLessThanOrEqual(200);
  expect(p95(timing.images)).toBeLessThanOrEqual(1000);
  expect(p95(strokes)).toBeLessThanOrEqual(50);
});

test("P08 失效链接不会修改其他素材，选区配色不调用模型，切换保留历史",async({page})=>{
  await canvasFixture(page,2);
  const orders:string[]=[];
  page.on("request",r=>{if(r.method()==="POST")orders.push(r.url())});
  await page.goto(page.url()+"&assetId=ast_unknown");
  await expect(page.locator(".v2-empty")).toContainText("未找到指定素材");
  await expect(page.locator(".v2-prompt textarea")).toHaveCount(0);
  const dock=page.locator(".v2-dock button[aria-pressed]");
  await dock.first().click();
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  await click("像素编辑");
  await click("框选");
  const canvas=page.locator(".v2-editor canvas");
  const r=(await canvas.boundingBox())!;
  await page.mouse.move(r.x+r.width*.25,r.y+r.height*.25);
  await page.mouse.down();
  await page.mouse.move(r.x+r.width*.4,r.y+r.height*.4);
  await page.mouse.up();
  await expect(page.locator(".v2-picks img")).toHaveCount(3);
  await click("冷调");await click("应用配色");
  await click("关闭");await click("保留本机草稿");
  await dock.last().click();
  await expect(dock.last()).toHaveAttribute("aria-pressed","true");
  await click("像素编辑");
  await expect(page.locator(".v2-picks")).toHaveCount(0);
  await click("关闭");
  await dock.first().click();await expect(dock.first()).toHaveAttribute("aria-pressed","true");await click("像素编辑");
  await expect(page.locator(".v2-picks img")).toHaveCount(3);
  await click("撤销");
  await expect(page.getByRole("button",{name:"重做"})).toBeEnabled();
  expect(orders).toEqual([]);
});

test("R03 AI palette checks region, original and explicit approval",async({page})=>{
 await canvasFixture(page,1);
 const source=Uint8Array.from({length:768},(_,i)=>[246,112,156][i%3]!);
 const png=()=>Buffer.from(encode({width:16,height:16,channels:3,data:source}));
 const hash=()=>createHash("sha256").update(png()).digest("hex");
 const original=hash();
 let submissions=0,reviews=0;
 await page.route("**/assets/asset_0/revision-imports**",r=>r.fulfill({json:{colors:null,binary:true,sha256:original}}));
 await page.route("**/assets/asset_0/revision-plans",r=>{
  if(r.request().method()==="POST"){
   submissions++;
   expect(r.request().postDataJSON()).toMatchObject({sourceRevisionId:"rev_0",autoGenerate:true,region:{x:0,y:0,width:5,height:5}});
   source[0]=9;source[765]=submissions===1?0:246;
   return r.fulfill({json:{id:"plan1"}});
  }
  return r.fulfill({json:{plans:[{id:"plan1",state:"succeeded",sourceRevisionId:"rev_0",candidate:{status:"candidate",id:"candidate",predecessorId:"rev_0",files:[{id:"new_png",mime:"image/png",sha256:hash()}]}}]}});
 });
 await page.route("**/media/new_png",r=>r.fulfill({body:png(),contentType:"image/png"}));
 await page.route("**/assets/asset_0/reviews",r=>{reviews++;return r.fulfill({json:{}})});
 const click=(name:string)=>page.getByRole("button",{name,exact:true}).click({timeout:10000});
 await click("像素编辑");await click("框选");
 const c=page.locator(".pf-retouch canvas"),r=(await c.boundingBox())!;
 await page.mouse.move(r.x+2,r.y+2);await page.mouse.down();
 await page.mouse.move(r.x+r.width*.27,r.y+r.height*.27);await page.mouse.up();
 await page.getByLabel("选区改色指令").fill("高光改为蓝色");
 await click("AI 选区改色");
 await expect(page.getByText(/未能验证候选/)).toBeVisible();
 await expect(page.getByText("采用候选")).toHaveCount(0);
 await page.getByLabel("选区改色指令").fill("高光改成墨绿");
 await click("AI 选区改色");
 await expect(page.getByText("采用候选")).toBeEnabled();
 expect(reviews).toBe(0);
 await expect(page.locator(".pf-retouch a[download]")).toHaveCount(0);
 await click("采用候选");await expect.poll(()=>reviews).toBe(1);
 expect(submissions).toBe(2);
});
