import { execFileSync } from "node:child_process";
import {encode} from "fast-png";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { recentProject } from "./studio-fixture";

type Fixture = { id:string; fileKey:string; mime:string; sha256:string; data:string };
let files: Fixture[];
test.beforeAll(() => {
  files = JSON.parse(execFileSync("bun", ["--no-env-file", "tests/benchmarks/voxel/browser-fixture.ts"],
    { cwd:resolve(__dirname,"../.."), windowsHide:true, encoding:"utf8" }));
});

async function openVoxel(page: Page, source=files, withHistory=false, slowHistory=false) {
  const asset = {id:"ast_chest", name:"黄铜宝箱", family:"item", kind:"misc", form:"still", motion:"static",
    coverFileId:"fil_cover", status:"approved", projectId:recentProject.id, projectName:recentProject.name,
    createdAt:"2026-12-05T09:30:00.000Z",approvedRevisionId:"rev_voxel"};
  const revision = {id:asset.approvedRevisionId, number:1, status:"approved", origin:"generation", styleRevisionId:null,
    payload:{}, payloadDigest:"a".repeat(64), files:source.map(({data,...file})=>file),
    technicalReport:{spec:{profile:"prop",production:"voxel-static",voxel:{grid:32},size:64},engineVersion:source===files?"1.0.0":"3.0.0",
      voxelDigests:Object.fromEntries(source.map(f=>[f.fileKey,f.sha256]))}};
  const revisions = withHistory ? [revision,
    {...revision,id:"rev_older",number:2},
    {...revision,id:"rev_missing",number:3,files:revision.files.slice(1)},
    ...(slowHistory?[{...revision,id:"rev_late",number:4,files:revision.files.map(f=>f.fileKey==="atlas"?{...f,id:"fil_late"}:f)}]:[])] : [revision];
  const formats: string[] = [];
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/v1/projects") return route.fulfill({json:{projects:[recentProject]}});
    if (path === "/api/v1/assets/search") return route.fulfill({json:{total:1,page:1,limit:20,assets:[asset]}});
    if (path.endsWith("/assets/" + asset.id)) return route.fulfill({json:{asset,revisions,tags:[],lineage:{}}});
    if (path.endsWith("/capabilities")) return route.fulfill({json:{voxel:false,engines:[]}});
    const file = source.find(f => path.endsWith("/media/" + f.id) || path.endsWith("/media/" + f.id + "/download"));
    if (!file) return route.fallback();
    const format = url.searchParams.get("format");
    if (format) formats.push(format);
    return route.fulfill({body:Buffer.from(file.data, "base64"),contentType:file.mime});
  });
  await page.goto(`/library?project=`+recentProject.id+"&asset="+asset.id+"&revision="+revision.id);
  const preview = page.locator(".pf-voxel-preview");
  await expect(preview).toHaveAttribute("data-mode", "atlas");
  await preview.scrollIntoViewIfNeeded();
  return { preview, formats, model: preview.getByRole("button",{name:/3D 模型/}) };
}

test("已批准体素按需加载同一修订的 GLB，支持复位与八向切换", async ({page, isMobile}, info) => {
  test.slow();
  const {preview,formats,model} = await openVoxel(page);
  expect(formats).not.toContain("glb");
  await page.screenshot({path:info.outputPath("voxel-atlas.png")});
  const next = preview.getByRole("button",{name:"下一个方向"});
  await next.focus();
  await next.press("Enter");
  await expect(preview).toContainText("90°");
  await preview.getByRole("button",{name:"浅色背景"}).click();
  await page.screenshot({path:info.outputPath("voxel-light.png"),scale:"css"});
  await preview.getByRole("button",{name:"深色背景"}).click();
  await page.screenshot({path:info.outputPath("voxel-dark.png"),scale:"css"});
  await preview.getByRole("button",{name:"棋盘格背景"}).click();
  await expect(page.locator(".pf-voxel-downloads [data-file=glb]")).toBeVisible();
  await expect(page.locator(".pf-voxel-downloads [data-file=vox]")).toBeVisible();
  await expect(page.locator(".pf-voxel-downloads")).toContainText("ZIP");
  const webgl = await page.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")));
  if (isMobile) await model.tap();
  else await model.click();
  if (webgl) {
    await expect(preview).toHaveAttribute("data-mode", "model", {timeout:15000});
    await expect(preview.locator("canvas")).toBeVisible();
    expect(formats).toContain("glb");
    await preview.locator("canvas").press("ArrowLeft");
    await preview.getByRole("button", {name:"重置视角"}).click();
    await page.screenshot({path:info.outputPath("voxel-model.png")});
    await preview.getByRole("button", {name:"八向图"}).click();
    await expect(preview.locator("canvas")).toHaveCount(0);
  } else await expect(preview.getByRole("status")).toBeVisible();
  expect(await page.evaluate(()=> document.documentElement.scrollWidth <= innerWidth+1)).toBeTruthy();
  await page.screenshot({path:info.outputPath("voxel-detail.png"), fullPage:true});
  const waiting = page.waitForEvent("download");
  await page.locator(".pf-voxel-downloads [data-file=vox]").click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe("rev_voxel-model.vox");
  expect(formats).toContain("vox");
  expect(await download.failure()).toBeNull();
});

test("没有 WebGL 的设备仍能查看八向图和下载模型", async ({page},info) => {
  await page.addInitScript(() => {
    const context = HTMLCanvasElement.prototype.getContext;
    Object.defineProperty(HTMLCanvasElement.prototype,"getContext",{ value:function(kind:string, ...args:unknown[]) {
      return kind.includes("webgl") ? null : Reflect.apply(context,this,[kind,...args]);
    } });
  });
  await page.emulateMedia({colorScheme:"light", reducedMotion:"reduce"});
  const {preview,model} = await openVoxel(page);
  await model.click();
  await expect(preview.getByRole("status")).toBeVisible();
  await expect(preview).toHaveAttribute("data-mode","atlas");
  await expect(preview.locator("canvas")).toHaveCount(0);
  await expect(page.locator(".pf-voxel-downloads [data-file=atlas]")).toBeVisible();
  await page.screenshot({path:info.outputPath("voxel-fallback.png")});
});

test("素材库按需读取切片，失败可重试，旧配方仍可查看", async ({page},info)=>{
  const sections:Fixture[]=JSON.parse(execFileSync("bun",["--no-env-file","tests/benchmarks/voxel/browser-fixture.ts","--sections"],
    {cwd:resolve(__dirname,"../.."),windowsHide:true,encoding:"utf8"}));
  const {formats}=await openVoxel(page,sections);
  const stack=page.locator(".pf-slice-stack"), summary=stack.locator(":scope > summary");
  expect(formats).not.toContain("json");
  await page.route("**/media/*/download?format=json",route=>route.fulfill({status:403}),{times:1});
  await summary.click();
  await expect(stack.getByRole("alert")).toBeVisible();
  await expect(stack.locator("canvas")).toHaveCount(0);
  await summary.click();
  await expect(stack.getByRole("alert")).toBeHidden();
  await summary.click();
  await expect(stack.getByRole("link")).toContainText("16 层");
  const region=stack.getByText("选区换色预览");
  await region.click();
  await stack.getByLabel("起点").selectOption("3");
  await stack.getByLabel("终点").selectOption("6");
  await expect(stack.locator("output")).toContainText("切片 4–7");
  await region.click();
  await stack.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("library-slices.png")});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();
  await openVoxel(page);
  await summary.click();
  await expect(stack).toContainText("旧版模型没有切片数据");
  await expect(stack.locator("canvas")).toHaveCount(0);
});

test("切换体素修订会取消旧下载，断线与拒绝均不保存封面", async ({page},info)=>{
  await openVoxel(page,files,true);
  const panel = page.locator(".pf-voxel-downloads");
  const button = panel.locator("[data-file=vox]");
  await expect(panel).toContainText("黄铜宝箱");
  await expect(panel).toContainText("rev_voxel");
  const downloads:string[]=[];
  page.on("download",d=>downloads.push(d.suggestedFilename()));
  const gate = Promise.withResolvers<void>();
  const started = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  let calls = 0;
  await page.route("**/download?format=vox",async route=>{
    calls++;
    if (calls === 1) {
      started.resolve();
      await gate.promise;
      try { await route.fulfill({body:Buffer.from("old"),contentType:"application/octet-stream"}); }
      finally { finished.resolve(); }
      return;
    }
    if (calls === 2) return route.abort("failed");
    if (calls === 3) return route.fulfill({status:403,json:{code:"forbidden"}});
    return route.fallback();
  });
  const revision = page.getByRole("combobox",{name:"查看修订"});
  try {
    await button.click();
    await started.promise;
    await revision.selectOption("rev_older");
    await expect(panel).toHaveAttribute("data-revision","rev_older");
  } finally { gate.resolve(); }
  await finished.promise;
  for (const count of [2,3]) {
    await button.click();
    await expect(panel.getByRole("alert")).toBeVisible();
    await expect(button).toBeEnabled();
    expect(calls).toBe(count);
  }
  const [saved] = await Promise.all([page.waitForEvent("download"),button.click()]);
  expect(saved.suggestedFilename()).toBe("rev_older-model.vox");
  expect(await saved.failure()).toBeNull();
  await page.screenshot({path:info.outputPath("u03-revision.png"),scale:"css"});
  await revision.selectOption("rev_missing");
  await expect(panel).toHaveCount(0);
  await expect(page.getByText(/此修订的体素文件不可用/).first()).toBeVisible();
  expect(downloads).toEqual(["rev_older-model.vox"]);
});

test.describe("U05 voxel",()=>{
  test("八向联动只读，对照缺件时退出",async({page})=>{
    test.slow();
    const writes:string[]=[];
    page.on("request",r=>{if(r.method()==="POST")writes.push(r.url());});
    await openVoxel(page,files,true,true);
    const gate=Promise.withResolvers<void>();
    const started=Promise.withResolvers<void>();
    await page.route("**/media/fil_late",async route=>{
      started.resolve();
      await gate.promise;
      await route.fulfill({body:Buffer.from(files.find(f=>f.fileKey==="atlas")!.data,"base64"),contentType:"image/png"});
    });
    const compare=page.getByRole("combobox",{name:"对照修订"});
    try{
      await compare.selectOption("rev_late");
      await started.promise;
      await compare.selectOption("rev_older");
      await expect(page).toHaveURL(/compare=rev_older/);
    }finally{gate.resolve();}
    const sync=page.getByRole("button",{name:"同步对照"});
    await sync.click();
    const range=page.getByRole("slider",{name:/同步方向/});
    await range.press("ArrowRight");
    await expect(range).toHaveValue("1");
    await expect(page.locator(".pf-pair")).not.toContainText("#4");
    await expect(page.locator(".pf-pair canvas")).toHaveCount(2);
    await expect.poll(()=>page.locator(".pf-pair canvas").first().getAttribute("width")).toBe("64");
    await compare.selectOption("rev_missing");
    await expect(page.locator(".pf-pair")).toHaveCount(0);
    await expect(sync).toHaveCount(0);
    await page.goBack();
    await expect(compare).toHaveValue("rev_older");
    await expect(sync).toBeVisible();
    expect(writes).toEqual([]);
  });
});

for(const scale of [1,2])test("U06 原生坐标 DPR "+scale,async({browser,baseURL,isMobile},info)=>{
  test.slow();
  const page=await browser.newPage({baseURL,deviceScaleFactor:scale,hasTouch:isMobile,viewport:{width:isMobile?390:1280,height:844}});
  const writes:string[]=[];
  page.on("request",r=>{if(r.method()==="POST")writes.push(r.url());});
  try{
    const sections=JSON.parse(execFileSync("bun",["--no-env-file","tests/benchmarks/voxel/browser-fixture.ts","--sections"],
      {cwd:resolve(__dirname,"../.."),windowsHide:true,encoding:"utf8"}));
    await openVoxel(page,sections);
    const url=page.url().split("&revision=")[0]!;
    await page.goto(url);
    await page.locator(".pf-slice-stack > summary").click();
    for(const kind of ["voxel","pixel","animation","tiles"]){
      if(kind!=="voxel"){
        await page.route("**/assets/ast_chest",r=>r.fulfill({json:{
          asset:{id:"ast_chest",name:"样本",approvedRevisionId:"rev_voxel"},tags:[],lineage:{},
          revisions:[{id:"rev_voxel",number:1,status:"approved",files:[
            {id:"pic",role:"normalized",mime:"image/png",metadata:{width:32,height:32}},
            ...kind==="pixel"?[]:[{id:"meta",mime:"application/json",role:"metadata",metadata:{}}]
          ]}]
        }}));
        await page.route("**/media/pic",r=>r.fulfill({contentType:"image/png",body:Buffer.from(encode({width:32,height:32,channels:4,data:Buffer.alloc(4096,255)}))}));
        await page.route("**/media/meta",r=>r.fulfill({json:{preview:{kind,frames:[{name:"a",rect:[0,0,16,16],durationMs:100},{name:"b",rect:[16,0,16,16],durationMs:100}]}}}));
        await page.goto(url);
      }
      await page.getByText("选区换色预览").click();
      const c=page.locator(".pf-region canvas");
      await c.scrollIntoViewIfNeeded();
      const rect=(await c.boundingBox())!;
      const size=kind==="animation"||kind==="tiles"?16:32;
      const options={position:{x:rect.width*5.5/size,y:rect.height*7.5/size}};
      if(isMobile)await c.tap(options);else await c.click(options);
      await expect(page.locator(".pf-region output")).toContainText("X 5 · Y 7");
      await page.screenshot({path:info.outputPath(kind+".png"),scale:"css"});
      await page.getByText(/复用此修订/).click();
      const pinned=page.getByRole("link",{name:/固定版本链接/});
      const href=await pinned.getAttribute("href");
      expect(href).toContain("revision=rev_voxel");
      await page.goto(href!);
      await expect(page.getByRole("combobox",{name:"查看修订"})).toHaveValue("rev_voxel");
      await page.goBack();
      await expect(page.getByRole("combobox",{name:"查看修订"})).toHaveValue("rev_voxel");
    }
    expect(writes).toEqual([]);
  }finally{await page.close();}
});

test("P06 连续切换 30 次，保留八向位置并释放旧场景",async({page,isMobile})=>{
  test.skip(isMobile,"Repeated WebGL context stress in Chromium");
  test.setTimeout(90000);
  const {preview,model}=await openVoxel(page);
  await preview.getByRole("button",{name:"下一个方向"}).click();
  for(let i=0;i<30;i++){
    await model.click();
    await expect(preview).toHaveAttribute("data-mode","model",{timeout:12000});
    await expect(preview.locator("canvas")).toHaveCount(1);
    await preview.getByRole("button",{name:"八向图"}).click();
    await expect(preview.locator("canvas")).toHaveCount(0);
    await expect(preview).toContainText("90°");
  }
});
