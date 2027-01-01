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
  return {data,project,base};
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
test("P05 一笔撤销、恢复本地草稿与候选采用",async({page,isMobile},info)=>{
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
  if(!isMobile)await page.locator(".v2-theme").click();
  await click("像素编辑");
  const surface=page.locator(".v2-editor canvas");
  await expect(surface).toBeVisible();
  const b=(await surface.boundingBox())!;
  const swap=page.getByRole("button",{name:"交换主副色"});
  const ink=page.locator(".rt-colors input[type=color]");
  const initial=await ink.inputValue();
  await swap.click();
  await page.keyboard.press("x");
  await expect(ink).toHaveValue(initial);
  await page.mouse.move(b.x+2,b.y+2);
  await expect(page.locator(".rt-scale code")).toHaveText("X 0 Y 0");
  if(!isMobile){
    await page.locator(".rt-colors figcaption button").last().click();
    await expect(page.locator(".rt-colors figure img")).toHaveAttribute("width","64");
    await page.mouse.click(b.x+2,b.y+2,{button:"right"});
    await click("撤销");
  }
  await swap.click();
  await page.keyboard.down("Alt");
  await page.mouse.click(b.x+2,b.y+2);
  await page.keyboard.up("Alt");
  await swap.click();
  await expect(ink).toHaveValue(initial);
  await page.screenshot({scale:"css",path:info.outputPath("retouch.png")});
  await expect(page.getByRole("button",{name:"撤销"})).toBeDisabled();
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

test("像素精修 · 分层动画、撤销和本地恢复",async({page,isMobile},info)=>{
  await canvasFixture(page,1);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const click=(name:string)=>button(name).click();
  await click("像素编辑");
  if(isMobile)await click("图层");
  await expect(button("删除图层")).toBeDisabled();
  await click("新建图层");
  await expect(button("图层 2")).toHaveAttribute("aria-pressed","true");
  if(isMobile)await click("收起图层");
  const canvas=page.locator(".pf-retouch canvas");
  const sample=()=>canvas.evaluate((c:HTMLCanvasElement)=>Array.from(c.getContext("2d")!.getImageData(0,0,1,1).data));
  const initial=await sample();
  await canvas.click({position:{x:3,y:3}});
  await expect.poll(sample).not.toEqual(initial);
  const painted=await sample();
  if(isMobile)await click("图层");
  await page.getByLabel("显示 图层 2").uncheck();
  await expect.poll(sample).toEqual(initial);
  await page.getByLabel("显示 图层 2").check();
  if(isMobile)await click("收起图层");
  await click("复制帧");
  await click("橡皮");
  await canvas.click({position:{x:3,y:3}});
  await expect.poll(sample).toEqual(initial);
  await click("第 1 帧");
  await expect.poll(sample).toEqual(painted);
  await click("新建帧");
  await expect.poll(sample).toEqual([0,0,0,0]);
  await click("撤销");
  await expect(button("第 3 帧")).toHaveCount(0);
  await page.getByLabel("帧率").selectOption("12");
  await click("播放");
  await expect(button("新建帧")).toBeDisabled();
  await click("暂停");
  await expect(button("动画草稿")).toBeDisabled();
  await page.reload();await click("像素编辑");await click("恢复");
  await expect(page.getByLabel("帧率")).toHaveValue("12");
  await expect(button("第 2 帧")).toBeVisible();
  await expect.poll(sample).toEqual(painted);
  await page.screenshot({scale:"css",path:info.outputPath("timeline.png")});
  const download=page.waitForEvent("download");
  await click("导出精灵图");
  expect((await download).suggestedFilename()).toContain("12fps");
  await click("洋葱皮");
  await expect(page.locator(".rt-onion")).toBeVisible();
  const delay=page.getByRole("spinbutton",{name:"当前帧时长（毫秒）"});
  await delay.fill("180");await delay.press("Enter");
  await expect(page.getByLabel("帧率")).toHaveValue("source");
  if(!isMobile)await button("第 1 帧").dragTo(button("第 2 帧"));
  else await click("后移");
  await expect(button("第 2 帧")).toHaveAttribute("aria-pressed","true");
  await expect(delay).toHaveValue("180");
  await expect.poll(sample).toEqual(painted);
  const animation=page.waitForEvent("download");
  await click("动画 PNG");
  expect((await animation).suggestedFilename()).toBe("animation-16x16.png");
  if(isMobile)await click("图层");
  await click("向下合并");
  await expect(button("删除图层")).toBeDisabled();
  await expect.poll(sample).toEqual(painted);
});

test("服务端工程 · 无本地缓存恢复分层时间轴，旧窗口不可覆盖",async({page,isMobile},info)=>{
  await canvasFixture(page,1);
  let version=0,documentText:string|null=null,reads=0;
  await page.route("**/assets/asset_0/pixel-project**",route=>{
    if(route.request().method()==="GET"){
      reads++;
      return route.fulfill({json:{version,document:documentText}});
    }
    const body=route.request().postDataJSON();
    expect(body.sourceRevisionId).toBe("rev_0");
    if(body.expectedVersion!==version)return route.fulfill({status:409,json:{code:"revision_conflict"}});
    documentText=body.document;
    return route.fulfill({json:{version:++version}});
  });
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const click=(name:string)=>button(name).click();
  await click("像素编辑");
  if(isMobile)await click("图层");
  await click("新建图层");
  await click("重命名图层");
  const input=page.getByLabel("图层名称");
  await input.fill("Spark");await input.press("Enter");
  if(isMobile)await click("收起图层");
  const canvas=page.locator(".pf-retouch canvas");
  await canvas.click({position:{x:3,y:3}});
  const readPixel=()=>canvas.evaluate((c:HTMLCanvasElement)=>Array.from(c.getContext("2d")!.getImageData(0,0,1,1).data));
  const first=await readPixel();
  await click("新建帧");
  await page.getByLabel("帧率").selectOption("15");
  // Save after changing selection, without another paint operation.
  await click("第 1 帧");
  await click("第 2 帧");
  await click("保存工程");
  const status=page.locator(".pf-retouch output");
  await expect(status).toContainText("服务端 v1");
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("pf:pixel:")))).toEqual([]);
  await click("关闭");
  await expect(canvas).toHaveCount(0);
  await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("pf:pixel:")).forEach(k=>localStorage.removeItem(k)));
  await page.reload();await click("像素编辑");
  await expect(button("第 2 帧")).toHaveAttribute("aria-pressed","true");
  await expect(page.getByLabel("帧率")).toHaveValue("15");
  if(isMobile)await click("图层");
  await expect(button("Spark")).toHaveAttribute("aria-pressed","true");
  if(isMobile)await click("收起图层");
  await click("第 1 帧");await expect.poll(readPixel).toEqual(first);
  await page.screenshot({scale:"css",path:info.outputPath("server-project.png")});
  await click("复制帧");await click("第 1 帧");
  await page.keyboard.press("Control+s");
  await expect(status).toContainText("服务端 v2");
  expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("pf:pixel:")))).toEqual([]);
  await click("关闭");await click("像素编辑");
  await expect(button("第 3 帧")).toBeVisible();
  await expect(page.locator(".rt-warning")).toHaveCount(0);
  expect(reads).toBeGreaterThanOrEqual(2);
  const persisted=documentText;
  version++;
  await click("新建帧");await click("保存工程");
  await expect(status).toContainText("未覆盖服务端");
  await expect(button("保存工程")).toBeDisabled();
  await expect(button("第 4 帧")).toBeVisible();
  expect(documentText).toBe(persisted);
});

test("多帧候选采用后在素材库播放，重新进入分层动画",async({page,isMobile},info)=>{
  const {data,project,base}=await canvasFixture(page,1);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  const click=(name:string)=>button(name).click();
  const asset=base+"/assets/asset_0";
  let document="",adopted=false;
  const preview={kind:"animation" as const,playback:"loop" as const,frames:[0,1].map(i=>({
    name:"frame-"+(i+1),rect:[16*i,0,16,16] as [number,number,number,number],durationMs:125}))};
  const raw=Buffer.alloc(32*16*4);
  for(let y=0;y<16;y++)for(let x=0;x<16;x++)raw.set([246,112,156,255],(32*y+x)*4);
  raw.set([25,70,238,255]);
  const png=Buffer.from(encode({width:32,height:16,channels:4,data:raw}));
  const hash=createHash("sha256").update(png).digest("hex");
  await page.route("**"+asset+"/pixel-project**",route=>route.fulfill({json:adopted?
    {version:1,document}:{version:0,document:null}}));
  await page.route("**"+asset+"/pixel-candidates",route=>{
    const body=route.request().postDataJSON();
    expect(body.expectedVersion).toBe(0);
    expect(body.sourceRevisionId).toBe("rev_0");
    document=body.document;
    expect(JSON.parse(document).layers).toHaveLength(2);
    return route.fulfill({status:201,json:{id:"rev_animated",version:1}});
  });
  await page.route("**"+asset+"/reviews",route=>{
    expect(route.request().postDataJSON()).toMatchObject({decision:"approve",revisionId:"rev_animated",expectedActiveRevisionId:"rev_0"});
    adopted=true;
    Object.assign(data.variants[0]!.artifact!,{revisionId:"rev_animated",fileId:"file_motion",sha256:hash,
      metadataFileId:"meta_motion",width:32,height:16,preview});
    return route.fulfill({json:{}});
  });
  await page.route("**/media/file_motion",r=>r.fulfill({body:png,contentType:"image/png"}));
  await page.route("**/media/meta_motion",r=>r.fulfill({json:{preview}}));
  await click("像素编辑");
  if(isMobile)await click("图层");
  await click("新建图层");
  if(isMobile)await click("收起图层");
  await page.locator(".pf-retouch canvas").click({position:{x:2,y:2}});
  await click("新建帧");await click("保存候选");
  await expect(button("采用候选")).toBeEnabled();
  expect(adopted).toBe(false);
  await click("播放");await click("暂停");await click("采用候选");
  await expect(page.locator(".pf-retouch")).toHaveCount(0);
  expect(adopted).toBe(true);
  const item={id:"asset_0",projectId:project.id,projectName:project.name,name:"Animation demo",family:"item",
    kind:"misc",status:"approved",form:"clip",motion:"animated",coverFileId:"file_motion",coverAnimationFileId:"meta_motion",
    coverFrame:{width:32,height:16,rect:[0,0,16,16]},createdAt:"2026-12-05T09:30:00.000Z"};
  await page.route("**/api/v1/assets/search**",r=>r.fulfill({json:{assets:[item],total:1,page:1,limit:20}}));
  await page.route("**"+asset,r=>r.fulfill({json:{
    asset:{id:item.id,name:item.name,approvedRevisionId:"rev_animated"},tags:[],lineage:{},
    revisions:[{id:"rev_animated",status:"approved",number:2,origin:"edit",payload:{},payloadDigest:"a".repeat(64),
      technicalReport:{workspaceEdit:{strategy:"pixel-animation"}},files:[
        {id:"file_motion",role:"normalized",mime:"image/png",metadata:{width:32,height:16}},
        {id:"meta_motion",role:"metadata",mime:"application/json",metadata:{}}]}]}}));
  await page.emulateMedia({reducedMotion:"no-preference"});
  await page.goto("/library");
  const card=page.getByRole("link",{name:/Animation demo/});
  await card.scrollIntoViewIfNeeded();
  await expect.poll(()=>card.locator(".pf-library-poster img").evaluate(img=>img.getAnimations()[0]?.effect?.getComputedTiming().currentIteration??-1)).toBeGreaterThan(0);
  await card.click();
  const indicator=page.locator(".pf-library-revision [data-frame]").first();
  await expect(indicator).toBeVisible();
  const start=await indicator.getAttribute("data-frame");
  await expect.poll(()=>indicator.getAttribute("data-frame")).not.toBe(start);
  await page.getByRole("link",{name:"继续编辑动画"}).click();
  await expect(button("第 2 帧")).toHaveAttribute("aria-pressed","true");
  await click("第 1 帧");
  if(isMobile)await click("图层");
  await expect(button("图层 2")).toHaveAttribute("aria-pressed","true");
  if(isMobile)await click("收起图层");
  await click("复制帧");
  await expect(button("第 3 帧")).toBeVisible();
  await page.screenshot({scale:"css",path:info.outputPath("animation-reopened.png")});
});

test("阶段特效 · 编辑、采用、从同一图集分段播放和重开",async({page,isMobile},info)=>{
  const {data,project,base}=await canvasFixture(page,1,true);
  const endpoint=base+"/assets/asset_0";
  const names=["charge","impact"];
  const stages=names.map((stage,i)=>({stage,firstFrame:i*2,frameCount:2,durationMs:300}));
  const frames=Array.from({length:4},(_,i)=>({name:names[i>>1]+"-"+(1+i%2),rect:[4*i,0,4,8],durationMs:i%2?180:120}));
  const preview={kind:"animation",playback:"once",stages,frames};
  const effect={playback:"once",frames:frames.map((f,i)=>({id:f.name,stage:names[i>>1],events:i%2?[]:[names[i>>1]]}))};
  const a=data.variants[0]!.artifact!;
  Object.assign(a,{preview});
  let document:string|null=null,version=0;
  await page.route("**"+endpoint+"/pixel-project**",r=>{
    if(r.request().method()==="GET")return r.fulfill({json:{version,document,effect}});
    document=r.request().postDataJSON().document;
    return r.fulfill({json:{version:++version}});
  });
  await page.route("**"+endpoint+"/pixel-candidates",r=>{
    const b=r.request().postDataJSON();
    expect(b.expectedVersion).toBe(1);
    document=b.document;
    expect(JSON.parse(b.document).effect).toEqual(effect);
    expect(JSON.parse(b.document).durations).toEqual([120,180,225,180]);
    return r.fulfill({status:201,json:{id:"rev_fx",version:++version}});
  });
  await page.route("**"+endpoint+"/reviews",r=>{
    expect(r.request().postDataJSON()).toMatchObject({revisionId:"rev_fx",decision:"approve"});
    a.revisionId="rev_fx";
    stages[1]!.durationMs=405;frames[2]!.durationMs=225;
    return r.fulfill({json:{}});
  });
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  const editor=page.locator(".pf-retouch");
  const phase=(name:string)=>editor.locator(".rt-phases").getByRole("button",{name:new RegExp(name)});
  await page.reload();await click("像素编辑");
  await expect(editor.locator(".rt-time>div button:visible")).toHaveCount(4);
  await phase("命中").click();
  await expect(editor.locator(".rt-time>div button:visible")).toHaveCount(2);
  await expect(editor.locator(".rt-phases")).toContainText("事件 impact");
  await expect(editor.getByRole("button",{name:"删除帧"})).toBeDisabled();
  await expect(editor.getByRole("button",{name:"前移"})).toBeDisabled();
  if(isMobile)await click("图层");
  await click("新建图层");
  if(isMobile)await click("收起图层");
  await editor.locator("canvas").click({position:{x:2,y:2}});
  const hold=editor.getByRole("spinbutton");
  await hold.fill("225");await hold.press("Enter");
  await click("保存工程");
  await expect(editor.locator("output")).toContainText("服务端 v1");
  await click("保存候选");await click("采用候选");
  await expect(editor).toHaveCount(0);
  const card={id:"asset_0",projectId:project.id,projectName:project.name,name:"Pulse",family:"vfx",kind:"burst",
    form:"clip",motion:"animated",status:"approved",coverFileId:"file_0",coverAnimationFileId:"meta_fx",createdAt:project.lastActivityAt};
  await page.route("**/api/v1/assets/search**",r=>r.fulfill({json:{assets:[card],total:1,limit:20,page:1}}));
  await page.route("**/media/meta_fx",r=>r.fulfill({json:{preview}}));
  await page.route("**"+endpoint,r=>r.fulfill({json:{
    asset:{id:card.id,name:card.name,approvedRevisionId:"rev_fx"},tags:[],lineage:{},
    revisions:[{id:"rev_fx",status:"approved",number:2,origin:"edit",payload:{},payloadDigest:"a".repeat(64),
      technicalReport:{workspaceEdit:{strategy:"pixel-animation"}},files:[
        {id:"file_0",role:"normalized",mime:"image/png",metadata:{width:16,height:8}},
        {id:"meta_fx",role:"metadata",mime:"application/json",metadata:{}}]}],
    effectSequences:{rev_fx:{name:card.name,stages:stages.map(s=>({...s,assetId:"old_"+s.stage,revisionId:"old_"+s.stage}))}}
  }}));
  const stale:string[]=[];
  page.on("request",r=>{if(r.url().includes("/assets/old_"))stale.push(r.url())});
  await page.goto("/library");await page.getByRole("link",{name:/Pulse/}).click();
  const nav=page.getByRole("navigation",{name:"动画范围"});
  const clock=page.locator(".pf-library-revision [data-frame]").first();
  await expect(clock).toContainText("705 ms");
  for(const [phaseName,id,total] of [["蓄力","charge","300"],["命中","impact","405"]] as const){
    await nav.getByRole("link",{name:new RegExp(phaseName)}).click();
    await expect(clock).toContainText(total+" ms");
    await expect(clock).toHaveAttribute("data-frame",id+"-2");
  }
  expect(stale).toEqual([]);
  await nav.getByRole("link",{name:"完整序列"}).click();await expect(clock).toContainText("705 ms");
  await page.getByRole("link",{name:"继续编辑动画"}).click();
  await expect(hold).toHaveValue("225");
  await expect(editor.locator(".rt-phases")).toContainText("事件 impact");
  await page.screenshot({scale:"css",path:info.outputPath("effect-timeline.png")});
});

test("自由阶段与事件 · 增删改名、跨阶段移帧、采用及回读",async({page, isMobile},info)=>{
  const {data,project,base}=await canvasFixture(page,1,true);
  const endpoint=base+"/assets/asset_0",a=data.variants[0]!.artifact!;
  const frames=Array.from({length:4},(_,i)=>({name:"key-"+i,rect:[4*i,0,4,8],durationMs:100+i*20,events:[] as string[]}));
  const stages=[{stage:"charge",firstFrame:0,frameCount:2,durationMs:220,label:""},
    {stage:"impact",firstFrame:2,frameCount:2,durationMs:300,label:""}];
  const preview={kind:"animation",playback:"once",stages,frames};
  let effect={playback:"once",frames:frames.map((f,i)=>({id:f.name,stage:stages[i>>1]!.stage,events:i%2?[]:[stages[i>>1]!.stage]}))};
  Object.assign(a,{preview});
  let document:string|null=null,version=0;
  await page.route("**"+endpoint+"/pixel-project**",r=>{
    if(r.request().method()==="GET")return r.fulfill({json:{version,document,effect}});
    document=r.request().postDataJSON().document;
    return r.fulfill({json:{version:++version}});
  });
  await page.route("**"+endpoint+"/pixel-candidates",r=>{
    const input=r.request().postDataJSON();
    expect(input.document).toBe(document);
    const book=JSON.parse(input.document);
    const custom=book.effect.frames[0].stage;
    expect(book.effect.labels[custom]).toBe("余焰");
    expect(book.effect.frames.map((f:{stage:string})=>f.stage)).toEqual([custom,custom,"impact","impact"]);
    expect(book.effect.frames.map((f:{events:string[]})=>f.events)).toEqual([[],["火花"],["impact"],[]]);
    expect(book.durations).toEqual([125,100,140,160]);
    return r.fulfill({status:201,json:{id:"rev_free",version:++version}});
  });
  await page.route("**"+endpoint+"/reviews",r=>{
    const book=JSON.parse(document!);
    effect=book.effect;
    a.revisionId="rev_free";
    Object.assign(stages[0]!,{stage:effect.frames[0]!.stage,label:"余焰",durationMs:225});
    frames.forEach((f,i)=>Object.assign(f,{durationMs:book.durations[i],events:effect.frames[i]!.events,name:effect.frames[i]!.id}));
    return r.fulfill({json:{}});
  });
  const click=(name:string)=>page.getByRole("button",{name,exact:true}).click();
  await page.reload();
  if(!isMobile)await page.locator(".v2-theme").click();
  await click("像素编辑");await click("阶段与事件");
  const panel=page.locator(".rt-effects");
  await click("新增阶段");
  await panel.getByLabel("阶段名称").fill("余焰");await click("重命名");
  await click("阶段前移");await click("阶段后移");
  await panel.getByRole("button",{name:"蓄力",exact:true}).click();
  await panel.getByLabel("目标阶段").selectOption({label:"余焰"});
  await click("移至末尾");
  await panel.getByRole("button",{name:"蓄力",exact:true}).click();await click("删除阶段");await click("确认删除");
  await click("删除事件 charge");
  await panel.getByLabel("事件名称").fill("火星");
  await panel.getByLabel("触发帧").selectOption("0");await click("新增事件");
  await click("编辑事件 火星");
  await panel.getByLabel("事件名称").fill("火花");
  await panel.getByLabel("触发帧").selectOption("1");await click("更新事件");
  await expect(panel).toContainText("125 ms");
  if(isMobile)await panel.getByLabel("事件名称").scrollIntoViewIfNeeded();
  await page.screenshot({scale:"css",path:info.outputPath("effect-controls.png")});
  await click("完成");
  await click("撤销");
  await expect(page.locator(".rt-phases")).toContainText("事件 火星");
  await click("重做");
  await expect(page.locator(".rt-phases")).toContainText("事件 火花");
  await click("保存工程");
  await expect(page.locator(".pf-retouch output")).toContainText("服务端 v1");
  await click("保存候选");await click("采用候选");
  await expect(page.locator(".pf-retouch")).toHaveCount(0);
  const card={id:"asset_0",projectId:project.id,projectName:project.name,name:"Cinder",family:"vfx",kind:"burst",
    form:"clip",motion:"animated",status:"approved",coverFileId:"file_0",coverAnimationFileId:"meta_free",createdAt:project.lastActivityAt};
  await page.route("**/api/v1/assets/search**",r=>r.fulfill({json:{assets:[card],total:1,limit:20,page:1}}));
  await page.route("**/media/meta_free",r=>r.fulfill({json:{preview}}));
  await page.route("**"+endpoint,r=>r.fulfill({json:{
    asset:{id:card.id,name:card.name,approvedRevisionId:"rev_free"},tags:[],lineage:{},
    revisions:[{id:"rev_free",status:"approved",number:2,origin:"edit",payload:{},payloadDigest:"a".repeat(64),
      technicalReport:{workspaceEdit:{strategy:"pixel-animation"}},files:[
        {id:"file_0",role:"normalized",mime:"image/png",metadata:{width:16,height:8}},
        {id:"meta_free",role:"metadata",mime:"application/json",metadata:{}}]}],
    effectSequences:{rev_free:{name:card.name,stages:stages.map(s=>({...s,assetId:card.id,revisionId:"rev_free"}))}}
  }}));
  await page.goto("/library");await page.getByRole("link",{name:/Cinder/}).click();
  const nav=page.getByRole("navigation",{name:"动画范围"});
  await expect(nav.getByText(/蓄力/)).toHaveCount(0);
  await nav.getByRole("link",{name:/余焰/}).click();
  const clock=page.locator(".pf-library-revision [data-frame]").first();
  await expect(clock).toContainText("火花");await expect(clock).toContainText("225 ms");
  await page.getByRole("link",{name:"继续编辑动画"}).click();
  await expect(page.locator(".rt-phases")).toContainText("事件 火花");
  await click("阶段与事件");
  await expect(panel.getByRole("button",{name:"余焰",exact:true})).toBeVisible();
  await expect(panel.getByRole("button",{name:"编辑事件 火花"})).toBeVisible();
});
