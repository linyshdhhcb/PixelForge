import {expect,test} from "@playwright/test";
import {encode} from "fast-png";
import {recentProject} from "./studio-fixture";

test.use({video:"on"});
for(const animated of [true,false]) test("U05 "+(animated?"动画异帧":"静物")+"同步、返回与显式采用",async({page},info)=>{
  test.slow();
  const id=recentProject.id;
  const asset={id:"ast_pair",name:"试件",projectId:id,projectName:recentProject.name,status:"approved",
    family:"item",form:animated?"clip":"still",motion:animated?"animated":"static",kind:"misc",
    createdAt:recentProject.lastActivityAt,coverFileId:"fil_new",approvedRevisionId:"rev_new"};
  const writes:unknown[]=[];
  const revisions=["new","old","slow","denied"].map((key,i)=>({
    id:"rev_"+key,number:4-i,status:"approved",origin:"generation",payload:{},technicalReport:null,
    files:[{id:"fil_"+key,role:"normalized",mime:"image/png",metadata:{width:48,height:16}},
      ...animated?[{id:"meta_"+key,role:"metadata",mime:"application/json",metadata:{}}]:[]]
  }));
  const gate=Promise.withResolvers<void>();
  const started=Promise.withResolvers<void>();
  await page.route("**/api/v1/**",async r=>{
    const req=r.request(),path=new URL(req.url()).pathname;
    if(req.method()==="POST"){
      writes.push(req.postDataJSON());
      if(path.endsWith("/reviews"))asset.approvedRevisionId=req.postDataJSON().revisionId;
      return r.fulfill({json:{}});
    }
    if(path==="/api/v1/projects")return r.fulfill({json:{projects:[recentProject]}});
    if(path.endsWith("/assets/search"))return r.fulfill({json:{total:1,page:1,limit:20,assets:[asset]}});
    if(path.endsWith("/assets/ast_pair"))return r.fulfill({json:{asset,revisions,tags:[],lineage:{}}});
    if(path.includes("/media/")){
      if(path.endsWith("_slow")){started.resolve();await gate.promise;}
      if(path.endsWith("_denied"))return r.fulfill({status:403,json:{code:"forbidden"}});
      if(path.includes("meta_"))return r.fulfill({json:{preview:{kind:"animation",playback:"loop",
        frames:Array.from({length:path.endsWith("_old")?3:2},(_,i)=>({name:"f"+i,rect:[16*i,0,16,16],durationMs:100}))}}});
      const data=Buffer.alloc(48*16*4,255);
      if(path.endsWith("_old"))data[0]=0;
      return r.fulfill({body:Buffer.from(encode({width:48,height:16,data,channels:4})),contentType:"image/png"});
    }
    return r.fallback();
  });
  const url="/library?project="+id+"&asset=ast_pair";
  await page.emulateMedia({colorScheme:animated?"light":"dark"});
  await page.goto(url);
  await page.getByText("选区换色预览").click();
  const region=page.locator(".pf-region");
  const native=region.locator("canvas");
  await native.press("Shift+ArrowRight");
  await expect(region.locator("output")).toContainText("2 × 1");
  await region.getByText("查看换色").click();
  await expect.poll(()=>native.evaluate(c=>Array.from((c as HTMLCanvasElement).getContext("2d")!.getImageData(0,0,3,1).data))).toEqual([255,144,96,255,255,144,96,255,255,255,255,255]);
  await region.getByText("还原预览").click();
  await page.getByText("选区换色预览").click();
  const compare=page.getByRole("combobox",{name:"对照修订"});
  const select=page.getByRole("combobox",{name:"查看修订"});
  const sync=page.getByRole("button",{name:"同步对照"});
  await compare.selectOption("rev_slow");
  try{
    await started.promise;
    await compare.selectOption("rev_old");
    await expect(page).toHaveURL(/compare=rev_old/);
    await sync.click();
  }finally{gate.resolve();}
  const panel=page.locator(".pf-pair");
  await expect(panel).toContainText("#3");
  await expect(panel).not.toContainText("#2");
  await panel.getByLabel("同步缩放").selectOption("4");
  await expect(panel.locator("canvas").first()).toHaveAttribute("width",animated?"16":"48");
  await panel.getByLabel("查看方式").selectOption("diff");
  await expect.poll(()=>panel.locator("canvas").first().evaluate(c=>Array.from((c as HTMLCanvasElement).getContext("2d")!.getImageData(0,0,1,1).data))).toEqual([255,94,153,255]);
  await panel.getByLabel("查看方式").selectOption("both");
  if(animated){
    await expect(panel).toContainText("帧数不同");
    await panel.getByRole("slider").press("End");
    await expect(panel).toContainText("2/2");
    await expect(panel).toContainText("3/3");
  }
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({path:info.outputPath("pair.png"),scale:"css"});
  await compare.selectOption("rev_denied");
  await expect(page).toHaveURL(/compare=rev_denied/);
  if(animated)await expect(sync).toHaveCount(0);
  else {await sync.click();await expect(page.getByText(/无法读取对照图/)).toBeVisible();}
  await page.goBack();
  await expect(compare).toHaveValue("rev_old");
  await select.selectOption("rev_old");
  await expect(page).toHaveURL(/revision=rev_old/);
  await expect(compare).toHaveValue("");
  expect(writes).toEqual([]);
  page.once("dialog",d=>d.accept());
  const promote=page.getByRole("button",{name:"设为当前修订"});
  await promote.scrollIntoViewIfNeeded();
  if(info.project.name==="mobile-webkit")await promote.tap();
  else await promote.click();
  await expect.poll(()=>writes).toEqual([{decision:"promote",revisionId:"rev_old",expectedActiveRevisionId:"rev_new"}]);
  await page.goto(url);
  await expect(select).toHaveValue("rev_old");
  await page.goto(url+"&revision=rev_unknown");
  await expect(page.getByText("此修订不可用。",{exact:false})).toBeVisible();
  await expect(select).toHaveCount(0);
  expect(writes).toHaveLength(1);
});