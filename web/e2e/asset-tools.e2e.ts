import {test,expect,type Page} from "@playwright/test";
import {mockStudioApi,recentProject} from "./studio-fixture";
import {readFileSync} from "node:fs";
const png=readFileSync("../demos/yimu-xiantian/assets/I001.png");
const result={fileId:"fil_result",revisionId:"rev_result",assetId:"ast_result"};
const sources=[{id:"rev_source",file:"fil_source",width:32,height:32,name:"木柄铁锄",repair:true,engine:"Aseprite"}];
async function setup(page:Page,tool:string,budget:number){
  await mockStudioApi(page);
  const root="/api/v1/projects/"+recentProject.id;
  let count=0;
  const terrain=tool==="terrain";
  const image=terrain?readFileSync("../demos/yimu-xiantian/assets/map.png"):png;
  await page.route("**"+root+"/media/fil_*",r=>r.fulfill({body:image,contentType:"image/png"}));
  await page.route("**"+root+"/generation/tool-sources",r=>r.fulfill({json:{sources:terrain?[{...sources[0],name:"仙田",width:640,height:368}]:sources,reviewer:true,agent:budget===1,colors:["#101929","#c6937a","#f3e8c2","#298777","#88d8b5"],alpha:"binary"}}));
  await page.route("**"+root+"/generation/tool-plans",r=>{
    const input=r.request().postDataJSON();
    expect(input.tool).toBe(tool);
    return r.fulfill({json:{input,digest:"a".repeat(64),budget,version:"test"}});
  });
  await page.route("**"+root+"/generation/tool-runs",r=>{
    count++;
    expect(r.request().postDataJSON().budget).toBe(budget);
    return r.fulfill({json:{jobId:"job_tool"}});
  });
  await page.route("**"+root+"/jobs/job_tool",r=>r.fulfill({json:{job:{state:"succeeded",result:tool==="repair"?
    {key:"b".repeat(64),comparison:png.toString("base64")}:{candidate:result}}}}));
  await page.route("**"+root+"/generation/tool-save",r=>r.fulfill({json:{...result,native:"fil_native",previous:"rev_source"}}));
  await page.route("**"+root+"/assets/ast_result/reviews",r=>{
    expect(r.request().postDataJSON()).toMatchObject({decision:"approve",revisionId:result.revisionId});
    return r.fulfill({json:{}});
  });
  await page.goto("/");
  await expect(page.locator(".pf-brief textarea")).toBeEnabled();
  return ()=>count;
}
test("首页自动识别视觉评审，授权一次，刷新后保存候选",async({page},info)=>{
  const count=await setup(page,"repair",1);
  await page.locator(".pf-brief textarea").fill("视觉评审这个道具");
  await page.locator(".pf-brief-submit").click();
  const queue=page.getByRole("button",{name:"开始评审"});
  await expect(queue).toBeDisabled();
  await page.getByRole("checkbox",{name:/同意发送/}).check();
  await page.locator(".pf-tool-sample img").evaluate((img:HTMLImageElement)=>img.decode());
  await page.locator(".pf-tools").screenshot({path:info.outputPath("reviewtool.png"),scale:"css"});
  await queue.click();
  await expect(page.getByText("保存候选",{exact:true})).toBeVisible();
  await page.reload();
  await page.getByRole("button",{name:"保存候选"}).click();
  await expect(page.getByText("在资产库查看候选")).toHaveAttribute("href",/revision=rev_result/);
  await page.getByText("批准并设为当前版").click();
  await expect(page.getByText("下载 Aseprite 源文件")).toHaveAttribute("href",/fil_native.*aseprite/);
  expect(count()).toBe(1);
});

test("首页像素化尺寸、比例、抖动和候选链接",async({page},info)=>{
  const count=await setup(page,"convert",0);
  await page.locator(".pf-brief textarea").fill("把木柄铁锄像素化到 16×16");
  await page.locator(".pf-brief-submit").click();
  const box=page.locator(".pf-tools");
  const fields=box.getByRole("spinbutton");
  await expect(fields.first()).toHaveValue("16");
  await fields.first().fill("48");
  const run=box.getByRole("button",{name:/开始像素化/});
  await expect(run).toBeDisabled();
  await fields.first().fill("24");
  await expect(fields.last()).toHaveValue("24");
  await box.getByLabel("有序抖动").check();
  await box.screenshot({path:info.outputPath("gridtool.png"),scale:"css"});
  const request=page.waitForRequest(r=>r.url().endsWith("/tool-plans"));
  await run.click();
  expect((await request).postDataJSON()).toMatchObject({width:24,height:24,dither:true});
  await expect(box.getByRole("link")).toHaveAttribute("href",/rev_result/);
  expect(count()).toBe(1);
});

test("地形拼装可用键盘及触控修改角点",async({page,isMobile},info)=>{
  const count=await setup(page,"terrain",0);
  await page.locator(".pf-brief textarea").fill("地形拼装 3×3 种子 55");
  await page.locator(".pf-brief-submit").click();
  const box=page.locator(".pf-tools");
  const sample=box.getByRole("button",{name:"在原图取样"});
  await sample.locator("img").evaluate((el:HTMLImageElement)=>el.decode());
  if(isMobile)await sample.tap();else await sample.click();
  await expect(box.getByLabel("裁剪 X")).not.toHaveValue("16");
  await box.getByLabel("裁剪 X").fill("309");
  await box.getByLabel("裁剪 Y").fill("149");
  await box.getByRole("button",{name:"纹理 1",exact:true}).click();
  await box.getByLabel("裁剪 X").fill("368");
  await box.getByLabel("裁剪 Y").fill("218");
  const c=box.getByRole("button",{name:/角点 3,0/});
  if(isMobile)await c.tap();else {await c.focus();await page.keyboard.press("Space")}
  await expect(c).toHaveText("1");
  await box.getByLabel("旋转").selectOption("1");
  await expect(box.getByLabel("种子")).toHaveValue("55");
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await box.locator(".pf-corners").evaluate(el=>el.scrollIntoView({block:"center"}));
  await box.locator(".pf-corners").screenshot({path:info.outputPath("terraincorners.png"),scale:"css"});
  await box.locator(".pf-texture-picker").evaluate(el=>el.scrollIntoView({block:"center"}));
  await box.locator(".pf-texture-picker").screenshot({path:info.outputPath("terraintool.png"),scale:"css"});
  const request=page.waitForRequest(r=>r.url().endsWith("/tool-plans"));
  await box.getByRole("button",{name:/开始拼装/}).click();
  const {settings}= (await request).postDataJSON();
  expect(settings.corners[0][3]).toBe(0);
  expect(settings.rotation).toBe(1);
  await expect(box.getByRole("link")).toBeVisible();
  expect(count()).toBe(1);
});

test("九宫格手绘路径可渲染并在批准后下载源文件",async({page,isMobile},info)=>{
  const count=await setup(page,"vector",0);
  await page.locator(".pf-brief textarea").fill("九宫格面板 64×32");
  await page.locator(".pf-brief-submit").click();
  const box=page.locator(".pf-tools");
  await expect(box.getByLabel("宽",{exact:true})).toHaveValue("64");
  await box.getByLabel("左边距").fill("6");
  const pad=box.locator(".pf-vector-pad");
  for(const [x,y] of [[10,9],[220,9],[220,94],[10,94]]){
    if(isMobile)await pad.tap({position:{x,y}});else await pad.click({position:{x,y}});
  }
  await expect(pad.locator("circle")).toHaveCount(4);
  await box.getByRole("button",{name:"撤销"}).click();
  await expect(pad.locator("circle")).toHaveCount(3);
  await pad.click({position:{x:10,y:94}});
  await box.getByLabel("宽",{exact:true}).fill("16");
  await expect(box.getByRole("alert")).toContainText("超出画布");
  await expect(box.getByRole("button",{name:"新建路径"})).toBeDisabled();
  await box.getByLabel("宽",{exact:true}).fill("64");
  await pad.evaluate(el=>el.scrollIntoView({block:"center"}));
  await pad.screenshot({path:info.outputPath("vectortool.png"),scale:"css"});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const request=page.waitForRequest(r=>r.url().endsWith("/tool-plans"));
  await box.getByRole("button",{name:/开始渲染/}).click();
  expect((await request).postDataJSON().drawing.nineSlice.left).toBe(6);
  await expect(box.getByText("下载可编辑 SVG")).toHaveCount(0);
  await box.getByText("批准候选并开放下载").click();
  await expect(box.getByText("下载可编辑 SVG")).toHaveAttribute("href",/format=svg/);
  await expect(box.getByText("下载 PNG")).toHaveAttribute("href",/format=png/);
  expect(count()).toBe(1);
});
test("Agent 矢量绘制需明确授权，修改描述后重新确认",async({page},info)=>{
  const count=await setup(page,"vector",1);
  const brief=page.locator(".pf-brief textarea");
  await brief.fill("画一枚 32×32 矢量图标，星辉宝石");
  await page.locator(".pf-brief-submit").click();
  const box=page.locator(".pf-tools");
  const consent=box.getByRole("checkbox");
  await consent.check();
  await page.getByLabel("绘制描述").fill("画一枚 48×48 矢量图标，星辉宝石");
  await expect(consent).not.toBeChecked();
  const run=box.getByText("开始绘制矢量图");
  await expect(run).toBeDisabled();
  await consent.check();
  await box.evaluate(el=>el.scrollIntoView({block:"center"}));
  await box.screenshot({path:info.outputPath("agentvector.png"),scale:"css"});
  await run.click();
  await expect(box.getByText("在资产库查看候选")).toBeVisible();
  expect(count()).toBe(1);
});

test("tools open explicitly and preserve drafts across switches and Escape",async({page})=>{
  await setup(page,"convert",0);
  await page.locator(".pf-brief textarea").fill("像素化");
  const box=page.locator("dialog.pf-tools");
  await expect(box).not.toBeVisible();
  await page.locator(".pf-tool-launch [data-tool=convert]").click();
  await box.getByRole("searchbox").fill("不存在");
  await expect(box.getByText(/没有匹配/)).toBeVisible();
  await box.getByRole("searchbox").fill("铁锄");
  await box.getByRole("button",{name:"木柄铁锄"}).click();
  await box.getByLabel("有序抖动").check();
  await box.locator("[data-tool=repair]").click();
  await page.keyboard.press("Escape");
  await expect(box).not.toBeVisible();
  await page.locator(".pf-tool-launch [data-tool=convert]").click();
  await expect(box.getByLabel("有序抖动")).toBeChecked();
});

test("九宫格标题受上边距保护，内容区随尺寸更新",async({page})=>{
  await setup(page,"vector",1);
  await page.locator(".pf-brief textarea").fill("画 144×96 矢量九宫格面板");
  await page.locator(".pf-brief-submit").click();
  const box=page.locator(".pf-tools");
  await box.getByLabel("上边距").fill("28");
  await box.getByLabel("标题高度").fill("18");
  await expect(box.getByText(/正文区 136 × 64/)).toBeVisible();
  await box.getByRole("checkbox").check();
  await box.getByLabel("标题高度").fill("30");
  await expect(box.getByRole("alert")).toBeVisible();
  await expect(box.getByRole("checkbox")).not.toBeChecked();
  await expect(box.getByText("开始绘制矢量图")).toBeDisabled();
  await box.getByLabel("标题高度").fill("18");
  await expect(box.getByRole("checkbox")).not.toBeChecked();
  await expect(box.getByText("开始绘制矢量图")).toBeDisabled();
});
