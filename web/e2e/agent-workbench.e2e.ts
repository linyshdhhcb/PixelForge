import { expect, test } from "@playwright/test";
import { encode } from "fast-png";
import { createdProjectId, fixtureSummary, mockStudioApi, plan, recentProject } from "./studio-fixture";

test("Agent 工作台切换期间继续接收真实形状的任务事件并下载同一素材", async ({ page, isMobile }, testInfo) => {
  await mockStudioApi(page);
  const project = { ...recentProject, id: createdProjectId };
  const base = "/api/v1/projects/" + project.id;
  const path = "/studio/projects/" + project.id;
  const runId = "job_browserchest";
  const planId = "plan_browserchest";
  const publishedFile = "file_closed";
  const stat = { planned: 2, generated: 1, passed: 1, pending: 0, failed: 0 };
  const artifact = { assetId: "ast_closed", revisionId: "rev_closed", fileId: publishedFile, sha256: "a".repeat(64),
    bytes: 341, width: 16, height: 16, title: "铜边宝箱 · 关闭状态" };
  let published = false;
  let correction = 0;
  const corrections = ["slot.correcting", "slot.corrected"].map((kind, index) => ({
    jobId: runId, seq: index + 2, kind, slotId: "chest:closed", createdAt: "2026-01-01T12:00:01Z",
    details: { round: 1, reason: "loop", raw: "DO_NOT_DISPLAY_MODEL_PAYLOAD" },
  }));
  let writes = 0;
  let subscriptions = 0;
  const update = () => fixtureSummary(project, {
    latest: { planId, plan, model: null, prompt: plan.intent.summary },
    plan: { planId, plan, locale: "zh-CN" },
    jobs: [{ id: runId, ordinal: 0, state: "running", stage: "submit", error: null }],
    variants: plan.slots.map((slot, index) => ({ id: "prop/" + slot.id, planId, slot, runId, automatic: false,
      status: published && index === 0 ? "passed" : "running",
      artifact: published && index === 0 ? artifact : null,
      originalRevisionId: published && index === 0 ? artifact.revisionId : null, hasCandidate: false, error: null,
    })),
    events: [...(published ? [{ jobId: runId, seq: 4, kind: "slot.published",
      slotId: "chest:closed", createdAt: "2026-01-01T12:00:03Z" }] : []),
      ...corrections.slice(0, correction).reverse(),
      { seq: 1, kind: "slot.started",
      slotId: "chest:closed", createdAt: "2026-01-01T12:00:00Z" }],
    totals: published ? stat : { ...stat, generated: 0, passed: 0 },
    running: true, next: "production",
  });

  await page.route("**" + base + "/generation/workspace-summary**", route => route.fulfill({ json: update() }));
  await page.route("**" + base + "/media/" + publishedFile + "/download?**", route => route.fulfill({
    contentType: "image/png", body: Buffer.from(encode({ width: 16, height: 16, channels: 3, data: new Uint8Array(768) })),
  }));
  await page.route("**" + base + "/generation/workspace-activity**", async route => {
    subscriptions++;
    await route.fulfill({ contentType: "text/event-stream", body: "retry: 250\ndata: " + JSON.stringify(update()) + "\n\n" });
  });
  page.on("request", request => { if (request.method() === "POST" && request.url().includes(base)) writes++; });
  await page.goto(path + "/production?runId=" + runId);
  const tabs = page.getByRole("navigation", { name: "项目导航" });
  await expect(tabs.getByRole("link")).toHaveCount(6);
  const switcher = page.getByRole("navigation", { name: "项目视图" });
  await switcher.getByRole("link", { name: "Agent 工作台" }).click();
  await expect(page).toHaveURL(/\/agent\?runId=job_browserchest/);
  await expect(page.getByRole("region", { name: "Agent 工作台" })).toBeVisible();
  await expect(page.locator(".ws-stage [role=status][data-compact]")).toHaveAccessibleName(/开始生成/);
  const stage = page.locator(".ws-stage [role=status][data-compact]");
  correction = 1;
  await expect(stage).toHaveAccessibleName("Agent 正在自动修正 · 第 1 次 · 循环接缝跳变");
  await expect(page.getByText("DO_NOT_DISPLAY_MODEL_PAYLOAD")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("auto-correction.png"), fullPage: true });
  correction = 2;
  await expect(stage).toHaveAccessibleName("修正已通过校验 · 第 1 次 · 循环接缝跳变");
  await expect(page.getByText(/读取失败，正在尝试恢复连接/)).toHaveCount(0);
  await page.getByRole("textbox", { name: "创作需求" }).fill("后续增加铜矿素材");
  await expect(page.locator(".pf-studio-lab footer .ws-primary")).toBeDisabled();
  const tools = switcher.getByRole("button", { name: "工作流工具" });
  const panel = page.getByRole("dialog", { name: "工作流工具" });
  if (isMobile) await tools.tap();
  else await tools.press("Enter");
  await expect(panel.getByRole("link")).toHaveCount(6);
  await expect(panel.getByRole("link", { name: "生产" })).toHaveAttribute("data-next", "true");
  await expect(panel.getByRole("link", { name: "验收" })).toHaveAttribute("href", /review\?runId=job_browserchest$/);
  await expect.poll(() => panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("workflow-tools.png"), scale: "css" });
  if (isMobile) await panel.getByRole("button", { name: "关闭工作流工具" }).tap();
  else await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  if (!isMobile) await expect(tools).toBeFocused();
  await expect(page.getByRole("textbox", { name: "创作需求" })).toHaveValue("后续增加铜矿素材");
  await tools.click();
  await panel.getByRole("link", { name: "生产" }).click();
  await expect(page).toHaveURL(/\/production\?runId=job_browserchest/);
  await expect(page.locator(".pw-timeline")).toContainText("修正已通过校验 · 第 1 次 · 循环接缝跳变");
  await expect(page.locator(".pw-timeline")).not.toContainText("slot.correct");
  await expect(tabs.getByRole("link")).toHaveCount(6);
  await switcher.getByRole("link", { name: "Agent 工作台" }).click();
  await expect(page.getByRole("textbox", { name: "创作需求" })).toHaveValue("后续增加铜矿素材");
  published = true;
  if(isMobile)await page.getByText("详情",{exact:true}).click();
  await expect(page.locator(".ws-history")).toContainText("质检通过，产物已登记");
  await page.getByText(/较早的生产事件/).click();
  await expect(page.locator(".ws-history details p").filter({ hasText: "循环接缝跳变" })).toHaveCount(2);
  // Keep coverage for legacy bookmarks, including their palette-only request.
  await page.goto(path+"/agent?workbench=classic&runId="+runId);
  if (isMobile) await page.getByRole("link", { name: "产物", exact: true }).click();
  await page.getByRole("button", { name: "已完成", exact: true }).click();
  await expect(page.getByRole("button", { name: /关闭状态/ })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /打开状态/ })).toHaveCount(0);
  await page.getByRole("button", { name: /关闭状态/ }).click();

  const preview = page.getByRole("region", { name: "铜边宝箱 · 关闭状态" });
  const img = preview.getByRole("img", { name: "铜边宝箱 · 关闭状态" });
  await expect(img).toHaveAttribute("src", base + "/media/" + publishedFile);
  await expect.poll(() => img.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const response = page.waitForResponse(item => item.url().includes(base + "/media/" + publishedFile + "/download?format=png"));
  const [file] = await Promise.all([page.waitForEvent("download"), preview.getByRole("button", { name: "下载图片" }).click()]);
  expect((await response).status()).toBe(200);
  expect(file.suggestedFilename()).toMatch(/^铜边宝箱.*-v_closed\.png$/);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(writes).toBe(0);
  expect(subscriptions).toBeGreaterThan(1);
  await page.screenshot({ path: testInfo.outputPath("agent-workbench.png"), fullPage: true });

  await page.route("**" + base + "/assets/ast_closed/revision-plans", route => route.fulfill({
    status: 202, json: { id: "edit_closed", state: "queued", sourceRevisionId: "rev_closed" },
  }));
  await preview.getByRole("button", { name: "仅修改配色" }).click();
  await page.getByRole("textbox", { name: "工作台提示词" }).fill("把宝箱的铜边改成银色");
  const createDraft = page.waitForRequest(request => request.method() === "POST" && request.url().endsWith("/assets/ast_closed/revision-plans"));
  await page.getByRole("button", { name: "发送配色修改", exact: true }).click();
  expect((await createDraft).postDataJSON()).toEqual({ sourceRevisionId: "rev_closed", instruction: "把宝箱的铜边改成银色", autoGenerate: true });
  await expect(page.getByRole("link", { name: "查看修订结果" })).toHaveAttribute("href", /\/review\?.*editId=edit_closed/);
  expect(writes).toBe(1);
});

test("视觉评审超时后，生产与 Agent 工作台均显示该修订的回退原因", async ({ page }, testInfo) => {
  await mockStudioApi(page);
  const project = { ...recentProject, id: createdProjectId };
  const base = "/api/v1/projects/" + project.id;
  const path = "/studio/projects/" + project.id;
  const runId = "job_browserchest";
  const planId = "plan_browserchest";
  const publishedFile = "file_closed";
  const stat = { planned: 2, generated: 1, passed: 1, pending: 0, failed: 0 };
  const artifact = { assetId: "ast_closed", revisionId: "rev_closed", fileId: publishedFile, sha256: "a".repeat(64),
    bytes: 341, width: 16, height: 16, title: "铜边宝箱 · 关闭状态",
    visualReview: { status: "unavailable" as const, reason: "timeout", elapsedMs: 141000 } };
  const published = true;
  const correction = 2;
  const corrections = ["slot.correcting", "slot.corrected"].map((kind, index) => ({
    jobId: runId, seq: index + 2, kind, slotId: "chest:closed", createdAt: "2026-01-01T12:00:01Z",
    details: { round: 1, reason: "loop", raw: "DO_NOT_DISPLAY_MODEL_PAYLOAD" },
  }));
  const update = () => fixtureSummary(project, {
    latest: { planId, plan, model: null, prompt: plan.intent.summary },
    plan: { planId, plan, locale: "zh-CN" },
    jobs: [{ id: runId, ordinal: 0, state: "running", stage: "submit", error: null }],
    variants: plan.slots.map((slot, index) => ({ id: "prop/" + slot.id, planId, slot, runId, automatic: false,
      status: published && index === 0 ? "passed" : "running",
      artifact: published && index === 0 ? artifact : null,
      originalRevisionId: published && index === 0 ? artifact.revisionId : null, hasCandidate: false, error: null,
    })),
    groups: [{ id: plan.slots[0]!.spec.profile, ...stat, generated: Number(published), passed: Number(published),
      fileIds: published ? [publishedFile] : [] }],
    events: [...(published ? [{ jobId: runId, seq: 4, kind: "slot.published",
      slotId: "chest:closed", createdAt: "2026-01-01T12:00:03Z" }] : []),
      ...corrections.slice(0, correction).reverse(),
      { seq: 1, kind: "slot.started",
      slotId: "chest:closed", createdAt: "2026-01-01T12:00:00Z" }],
    totals: published ? stat : { ...stat, generated: 0, passed: 0 },
    running: true, next: "production",
  });

  await page.route("**" + base + "/generation/workspace-summary**", route => route.fulfill({ json: update() }));
  await page.route("**" + base + "/media/" + publishedFile + "/download?**", route => route.fulfill({
    contentType: "image/png", body: Buffer.from(encode({ width: 16, height: 16, channels: 3, data: new Uint8Array(768) })),
  }));
  await page.route("**" + base + "/generation/workspace-activity**", async route => {
    await route.fulfill({ contentType: "text/event-stream", body: "retry: 250\ndata: " + JSON.stringify(update()) + "\n\n" });
  });
  const outcome = "仅完成技术质检 · 评审超时，未重复发送 · 141 秒";
  await page.goto(path + "/agent?runId=" + runId);
  if(testInfo.project.name.includes("mobile"))await page.getByText("详情",{exact:true}).click();
  await expect(page.locator(".pw-review-note")).toHaveText(outcome);
  await page.locator(".pw-review-note").scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("agent-review.png"), scale: "css" });
  await page.goto(path + "/production?runId=" + runId);
  const result = page.locator(".pw-review-note").filter({ hasText: outcome }).first();
  await expect(result).toBeAttached();
  const group = result.locator("xpath=ancestor::details[1]");
  if (await group.count() && !(await result.isVisible())) await group.locator("summary").first().click();
  await expect(result).toBeVisible();
  await result.scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: testInfo.outputPath("production-review.png"), scale: "css" });
});

async function layeredProject(page:import("@playwright/test").Page){
  await mockStudioApi(page);
  const project={...recentProject,id:createdProjectId};
  const base="/api/v1/projects/"+project.id,planId="plan_browserchest",runId="job_browserchest";
  const slots=plan.slots.map(slot=>({...slot,engine:{...slot.engine!,stillArt:{version:"still-art/5" as const,lightFrom:"NW" as const,baseVersion:"test",styleDigest:plan.styleDigest,references:[]}}}));
  const stats={planned:slots.length,generated:slots.length,passed:slots.length,pending:0,failed:0};
  const variants=slots.map((slot,i)=>({id:"prop/"+slot.id,planId,slot,runId,automatic:false,status:"passed",
    artifact:{assetId:"ast_"+i,revisionId:"rev_"+i,fileId:"file_"+i,sha256:"a".repeat(64),bytes:300,width:16,height:16,title:slot.spec.name},
    originalRevisionId:"rev_"+i,hasCandidate:false,error:null}));
  const summary=fixtureSummary(project,{plan:{planId,plan:{...plan,slots},locale:"zh-CN"},variants,
    groups:[{id:"prop",...stats,fileIds:variants.map(v=>v.artifact.fileId)}],totals:stats,running:false});
  let writes=0;
  await page.route("**"+base+"/generation/workspace-activity**",route=>route.fulfill({contentType:"text/event-stream",body:"retry: 5000\ndata: "+JSON.stringify(summary)+"\n\n"}));
  await page.route("**"+base+"/generation/workspace-summary**",route=>route.fulfill({json:summary}));
  await page.route("**"+base+"/media/**",route=>route.fulfill({contentType:"image/png",body:Buffer.from(encode({width:16,height:16,channels:3,data:new Uint8Array(768)}))}));
  await page.route("**"+base+"/assets/*/edit-history",route=>{
    const id=route.request().url().includes("ast_0")?"0":"1";
    const original={id:"rev_"+id,number:1,parentId:null,active:true,parts:["frame","pane"],locked:[],editable:true,status:"approved",files:[{fileKey:"prop",id:"file_"+id}]};
    const done=writes>0&&id==="0";
    return route.fulfill({json:{enabled:true,activeId:original.id,revisions:[original,...(done?[{...original,id:"rev_next",number:2,parentId:original.id,baseId:original.id,active:false,locked:["frame"],status:"candidate",files:[{fileKey:"prop",id:"file_new"}]}]:[])],
      jobs:done?[{id:"edit_next",state:"succeeded",candidateId:"rev_next"}]:[]}});
  });
  await page.route("**"+base+"/assets/ast_0/revision-plans",async route=>{
    expect(route.request().postDataJSON()).toMatchObject({sourceRevisionId:"rev_0",autoGenerate:true,edit:{lockedParts:["frame"],expectedActiveRevisionId:"rev_0"}});
    writes++;
    await route.fulfill({json:{id:"edit_next"}});
  });
  const url="/studio/projects/"+project.id+"/agent?runId="+runId+"&assetId=ast_";
  return {url,count:()=>writes};
}

test("P07 画布锁定、候选对比与差异不重新下单",async({page,isMobile})=>{
  const {url,count}=await layeredProject(page);
  await page.goto(url+"0&workbench=canvas");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("部件与版本").click();
  await page.locator(".aw-version-lock summary").click();
  await page.getByRole("checkbox",{name:"frame"}).check();
  await page.locator(".v2-sheet>button").first().click();
  if(isMobile)await page.locator(".v2-expand").click();
  const field=page.getByRole("textbox",{name:"工作台提示词"});
  await field.fill("只修改玻璃颜色");
  await field.press("Enter");
  await expect(page.locator(".v2-tabs")).toContainText("候选");
  await button("对比").click();
  await expect(page.locator(".v2-art img")).toHaveCount(2);
  await button("差异").click();
  await expect(page.locator(".v2-art")).toHaveAttribute("data-diff","true");
  await expect(page.locator(".v2-art img").last()).toHaveAttribute("src",/file_new/);
  expect(count()).toBe(1);
});

test("连续修订按资产隔离草稿，锁定部件只提交给选中候选，撤销重做不重发", async ({page})=>{
  const {url,count}=await layeredProject(page);
  await page.goto(url+"0&workbench=classic");
  const field=page.getByRole("textbox",{name:"工作台提示词"});
  await page.locator(".aw-version-picture").waitFor();
  await field.fill("只修改玻璃颜色");
  await page.goto(url+"1&workbench=classic");
  await page.locator(".aw-version-picture").waitFor();
  await expect(field).toHaveValue("");
  await page.goto(url+"0&workbench=classic");
  await expect(field).toHaveValue("只修改玻璃颜色");
  await page.locator(".aw-version-lock summary").click();
  await page.getByRole("checkbox",{name:"frame"}).check();
  await field.press("Enter");
  const candidate=page.locator('.aw-version[data-revision="rev_next"]');
  await expect(candidate).toBeVisible();
  await expect(candidate.locator('[data-format="png"]')).toHaveAttribute("href",/candidate=rev_next/);
  await page.screenshot({ path: test.info().outputPath("ux-02-edit.png"), scale: "css" });
  await page.getByRole("button",{name:"撤销本轮"}).click();
  await expect(candidate).toHaveCount(0);
  await page.getByRole("button",{name:"重做"}).click();
  await expect(candidate).toBeVisible();
  expect(count()).toBe(1);
});

for(const sameAsset of [true,false])test(sameAsset?"同一素材跨批次保留版本，支持后退与对照":"追加后保留旧批次的产物和需求，同名槽位仍能回到各自批次", async ({ page }) => {
  await mockStudioApi(page);
  const project = { ...recentProject, id: createdProjectId };
  const base = "**/api/v1/projects/" + project.id + "/generation/";
  const batches = ["bat_new", "bat_old"].map(id => ({
    id, createdAt: project.lastActivityAt, state: "succeeded", count: 1, planIds: ["plan_" + id],
  }));
  function snapshot(url: string) {
    const id = new URL(url).searchParams.get("batchId")!;
    const ref = batches.find(batch => batch.id === id)!;
    const planId = ref.planIds[0];
    const name = id === "bat_old" ? "首批草地" : "追加灵花";
    const source = plan.slots[0];
    const slot = { ...source, spec: { ...source.spec, name } };
    return fixtureSummary(project, {
      batches, batch: { ...ref, traceId: id, error: null, chunkCount: 1, reservedBytes: 1024, reservedModelRuns: 1 },
      plan: { planId, plan, locale: "zh-CN" },
      variants: [{ id: "same-slot", slot, planId, status: "passed", automatic: false, runId: "job_" + id,
        artifact: { assetId: sameAsset?"ast_shared":"ast_" + id, revisionId: "rev_" + id, fileId: "fil_" + id,
          title: name, width: 16, height: 16, bytes: 100, sha256: "a".repeat(64) },
        originalRevisionId: "rev_" + id, hasCandidate: false, error: null },
        ...(id === "bat_old" ? [{ id: "blocked", slot, planId, status: "blocked", automatic: false,
          runId: null, artifact: null, originalRevisionId: null, hasCandidate: false, error: null }] : [])],
      totals: { planned: 1, generated: 1, passed: 1, failed: 0, pending: 0 },
    });
  }
  await page.route(base + "plans", route => route.fulfill({ json: {
    plans: [{ id: "plan_bat_old", prompt: "第一批原始需求" }],
  } }));
  await page.route(base + "workspace-summary**", route => route.fulfill({ json: snapshot(route.request().url()) }));
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await page.route(base + "workspace-activity**", async route => {
    if (route.request().url().includes("bat_old")) await delayed;
    await route.fulfill({ contentType: "text/event-stream", body: "data: " + JSON.stringify(snapshot(route.request().url())) + "\n\n" });
  });
  await page.goto("/studio/projects/" + project.id + "/production?batchId=bat_new&view=canvas&workbench=classic");
  if(sameAsset){
    release();
    await expect(page.locator(".aw-versions button")).toHaveCount(2);
    await expect(page.locator(".aw-asset")).toHaveCount(1);
    await page.locator(".aw-compare summary").click();
    await expect(page.locator(".aw-compare img")).toHaveCount(2);
    await page.getByRole("button",{name:"v1",exact:true}).click();
    await expect(page).toHaveURL(/batchId=bat_old/);
    await page.goBack();
    await expect(page.locator(".aw-versions button[aria-pressed=true]")).toContainText("v2");
    await page.evaluate(key=>sessionStorage.setItem(key,"fil_bat_old"),"pf:source:"+project.id+":bat_new");
    await page.route(base+"workspace-activity**",async route=>{
      const data=snapshot(route.request().url());
      if(route.request().url().includes("bat_new")){
        data.running=true;
        data.variants[0]!.status="running";
        data.variants[0]!.artifact=null;
      }
      await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify(data)+"\n\n"});
    });
    await page.goto("/studio/projects/"+project.id+"/production?batchId=bat_new&view=canvas&workbench=classic&targetKey="+plan.slots[0].spec.key);
    await expect(page.getByRole("button",{name:"查看原版"})).toBeVisible();
    await expect(page.locator(".aw-asset")).toHaveCount(1);
    return;
  }
  await expect(page.getByText("2 / 2 通过")).toBeVisible();
  await page.reload();
  await page.getByText(/项目批次记录/).click();
  await expect(page.getByText("第一批原始需求", { exact: true })).toBeVisible();
  const list = await page.locator(".aw-assets").elementHandle();
  const order = await page.locator(".aw-asset-name strong").allTextContents();
  try {
    await page.getByRole("button", { name: /首批草地/ }).click();
    await expect(page).toHaveURL(/batchId=bat_old.*slotId=same-slot/);
    await expect(page.getByRole("heading", { name: /首批草地/ })).toBeVisible();
    expect(await list!.evaluate(node => node.isConnected)).toBe(true);
    await expect(page.locator(".aw-asset-name strong")).toHaveText(order);
  } finally { release(); }
  await expect(page.getByRole("button", { name: /追加灵花/ })).toBeVisible();
});
