import { expect, test } from "@playwright/test";

test("configures models and a local ACP launcher through the workspace UI", async ({ page }, testInfo) => {
  let state: Record<string, unknown> = { revision: null, chat: null, image: null, agent: { mode: "builtin" } };
  let revision = 0;
  const posts: { path: string; model?: string }[] = [];
  await page.route("**/api/v1/settings**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    if (path === "/api/v1/settings" && method === "GET") return route.fulfill({ json: state });
    if (path === "/api/v1/settings" && method === "PUT") {
      const { revision: expected, ...patch } = request.postDataJSON();
      expect(expected).toBe(state.revision);
      for (const [field, value] of Object.entries(patch)) {
        if (field === "agent" || value === null) state[field] = value;
        else {
          const { apiKey, ...provider } = value as { apiKey?: string };
          state[field] = { ...provider, source: "saved", hasKey: !!apiKey };
        }
      }
      state = { ...state, revision: "rev-" + ++revision };
      return route.fulfill({ json: state });
    }
    if (path.endsWith("/agents/installed")) return route.fulfill({ json: { agents: [] } });
    if (path.endsWith("/agents/registry")) return route.fulfill({ json: { agents: [
      { id: "fixture", name: "Fixture ACP", version: "1.0.0", supported: true },
      { id: "unsupported", name: "Other platform", version: "1.0.0", supported: false },
    ] } });
    if (path.endsWith("/agents/test")) {
      expect(request.postDataJSON()).toEqual({ name: "Local sample", command: "node", args: ["C:\\tools\\acp.js", "--stdio"] });
      return route.fulfill({ json: { protocolVersion: 1, structuredTools: true } });
    }
    if (path.endsWith("/models")) return route.fulfill({ json: { models: ["listed-chat"] } });
    if (path.endsWith("/test")) {
      posts.push({ path, model: request.postDataJSON().provider.modelId });
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });
  const issues: string[] = [];
  page.on("pageerror", error => issues.push(error.message));
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "模型与 Agent 设置" })).toBeVisible();
  const chat = page.getByRole("region", { name: "Chat / Coding 模型" });
  const image = page.getByRole("region", { name: "Image 模型" });

  for (const [section, label] of [[chat, "Chat"], [image, "Image"]] as const) {
    await section.getByLabel("供应商").fill(label);
    await section.getByLabel("Base URL").fill("http://127.0.0.1:6000/v1");
    await section.getByLabel("API Key").fill("client-test-key");
    if (label === "Chat") {
      await section.getByRole("button", { name: "获取模型列表" }).click();
      await section.getByLabel("从列表选择").selectOption("listed-chat");
      await expect(section.getByLabel("Model ID")).toHaveValue("listed-chat");
    } else await section.getByLabel("Model ID").fill("manual-image");
    await section.getByRole("button", { name: "测试连接" }).click();
    await expect(section.getByText("连接成功")).toBeVisible();
    await section.getByRole("button", { name: "保存模型" }).click();
    await expect(section.getByLabel("API Key")).toHaveValue("");
    await expect(section.getByLabel("API Key")).toHaveAttribute("placeholder", "已配置，输入可替换");
  }

  const local = page.getByRole("radio", { name: "本地 Agent" });
  const builtin = page.getByRole("radio", { name: "内置 Agent" });
  await image.getByLabel("Model ID").fill("unsaved-image");
  await local.check();
  await expect(chat).toBeHidden();
  await expect(image).toBeHidden();
  await builtin.check();
  await expect(chat.getByLabel("Model ID")).toHaveValue("listed-chat");
  await expect(image.getByLabel("Model ID")).toHaveValue("unsaved-image");
  await local.check();
  await page.getByRole("button", { name: "检测本机 Agent" }).click();
  await expect(page.getByText(/未找到可直接启动/)).toBeVisible();
  await page.getByRole("button", { name: "打开 ACP Registry" }).click();
  await page.getByRole("searchbox", { name: "搜索注册表" }).fill("Other");
  await expect(page.getByRole("button", { name: "安装 Other platform" })).toBeDisabled();
  await expect(page.getByText("Fixture ACP")).toHaveCount(0);
  await page.getByRole("button", { name: "手动添加命令" }).click();
  await page.getByLabel("Agent 名称").fill("Local sample");
  await page.getByLabel("可执行文件路径或命令").fill("node");
  await page.getByLabel("启动参数（每行一个）").fill("C:\\tools\\acp.js\n--stdio");
  await page.getByRole("button", { name: "测试 ACP 连接" }).click();
  await expect(page.getByText("ACP v1 与结构化工具验证通过")).toBeVisible();
  await page.getByRole("button", { name: "保存 Agent" }).click();
  await expect(page.getByText("Local sample", { exact: true })).toBeVisible();
  await page.reload();
  await expect(local).toBeChecked();
  await expect(chat).toBeHidden();
  await expect(image).toBeHidden();
  await expect(page.getByLabel("Agent 名称")).toHaveValue("Local sample");
  await builtin.check();
  await expect(image.getByLabel("Model ID")).toHaveValue("manual-image");
  await local.check();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(posts).toEqual([{ path: "/api/v1/settings/chat/test", model: "listed-chat" }, { path: "/api/v1/settings/image/test", model: "manual-image" }]);
  expect(JSON.stringify(state)).not.toContain("client-test-key");
  expect(issues).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("settings.png"), fullPage: true });
});

test("home passes the explicit still-image mode when an Image model is configured", async ({ page, isMobile }) => {
  let selected: unknown;
  await page.route("**/api/v1/**", async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/settings") return route.fulfill({ json: {
      revision: "image", chat: null, image: { modelId: "image-configured" }, agent: { mode: "builtin" },
    } });
    if (path === "/api/v1/projects" || path === "/api/v1/projects/launch") return route.fulfill({ json: request.method() === "POST" ?
      { project: { id: "prj_imagetest", name: "Pixel sprite" } } : { projects: [] } });
    if (path.endsWith("/generation/asset-plans")) {
      selected = request.postDataJSON();
      return route.fulfill({ status: 201, json: { planId: "apn_image" } });
    }
    return route.fulfill({ status: 404, json: { code: "not_found" } });
  });
  await page.goto("/");
  // WebKit can expose the server-rendered selector before React attaches its handler.
  await expect(page.locator(".pf-brief textarea")).toBeEnabled();
  await page.locator(".pf-language-select").selectOption("en");
  await expect(page.locator("html")).toHaveAttribute("lang","en");
  await page.getByRole("button", { name: "Options" }).click();
  const picker = page.getByRole("combobox", { name: "Production mode" });
  await expect(picker).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const button = page.locator(".pf-brief-submit");
  const pickerBox = (await picker.boundingBox())!;
  const buttonBox = (await button.boundingBox())!;
  expect(pickerBox.y).toBeGreaterThanOrEqual(buttonBox.y + buttonBox.height);
  expect(pickerBox.x + pickerBox.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.locator(".pf-language-select").selectOption("zh-CN");
  const mode = page.getByLabel("生成方式");
  await expect(mode).toBeVisible();
  await mode.selectOption("image");
  const brief = page.getByRole("textbox", { name: "描述你的游戏素材需求" });
  await brief.fill("孤立于透明背景的像素灯笼");
  await expect(brief).toHaveValue("孤立于透明背景的像素灯笼");
  await page.getByRole("button", { name: "创建项目" }).click();
  await expect(page).toHaveURL(/\/studio\/projects\/prj_imagetest\/scope$/);
  await expect.poll(() => selected).toMatchObject({ productionMode: "image", locale: "zh-CN" });
});

test("首页 ACP 接入指引保留原需求，仅手动检测、测试和保存",async({page,isMobile},info)=>{
  const command={name:"OpenCode",command:"opencode",args:["acp"]};
  const calls:string[]=[];
  let saved=false;
  await page.route("**/api/v1/**",async route=>{
    const request=route.request();
    const path=new URL(request.url()).pathname;
    if(path==="/api/v1/settings"&&request.method()==="GET")return route.fulfill({json:{
      revision:saved?"rev-acp":null,chat:null,image:null,agent:saved?{mode:"local",command}:{mode:"builtin"}}});
    if(path==="/api/v1/projects"&&request.method()==="GET")return route.fulfill({json:{projects:[]}});
    if(path.endsWith("/generation/capabilities"))return route.fulfill({json:{voxel:true}});
    if(path.endsWith("/generation/pixel-engines"))return route.fulfill({json:{aseprite:{available:false}}});
    calls.push(request.method()+" "+path);
    if(path.endsWith("/agents/installed"))return route.fulfill({json:{agents:[{id:"opencode",name:"OpenCode",supported:true,command}]}});
    if(path.endsWith("/agents/test")){
      expect(request.postDataJSON()).toEqual(command);
      return route.fulfill({json:{protocolVersion:1,structuredTools:true}});
    }
    if(request.method()==="PUT"&&path==="/api/v1/settings"){
      expect(request.postDataJSON()).toEqual({revision:null,agent:{mode:"local",command}});
      saved=true;
      return route.fulfill({json:{revision:"rev-acp",chat:null,image:null,agent:{mode:"local",command}}});
    }
    return route.fulfill({status:403,json:{code:"capability_missing"}});
  });
  await page.goto("/");
  const entry=page.getByRole("link",{name:"接入本机 Agent",exact:true});
  await expect(entry).toBeInViewport({ratio:1});
  await expect(page.locator(".pf-acp-line")).toContainText(/Codex.*Claude Code.*OpenCode/);
  await page.evaluate(()=>document.fonts.ready);
  await page.screenshot({path:info.outputPath("agent-home.png"),scale:"css",animations:"disabled"});
  const prompt=page.locator(".pf-brief textarea");
  const brief="画一个金色锁扣的像素宝箱";
  await prompt.fill(brief);
  await entry.click();
  await expect(page.getByRole("radio",{name:"本地 Agent"})).toBeChecked();
  await expect(page.locator(".pf-acp-steps")).toContainText("ACP Registry");
  expect(calls).toEqual([]);
  await page.screenshot({path:info.outputPath("agent-guide.png"),scale:"css",animations:"disabled"});
  await page.getByRole("button",{name:"检测本机 Agent"}).click();
  await page.getByRole("button",{name:"使用 OpenCode"}).click();
  expect(calls).toEqual(["GET /api/v1/settings/agents/installed"]);
  await page.getByRole("button",{name:"测试 ACP 连接"}).click();
  await expect(page.getByText("ACP v1 与结构化工具验证通过")).toBeVisible();
  await page.getByRole("button",{name:"保存 Agent"}).click();
  await page.getByRole("link",{name:"回首页创作"}).click();
  await expect(prompt).toHaveValue(brief);
  await expect(page.locator(".pf-acp-current")).toHaveText("OpenCode");
  await expect(page.locator(".pf-brief-submit")).toHaveText("创建项目");
  await expect(page.locator(".pf-brief-submit")).toBeEnabled();
  expect(calls).toEqual(["GET /api/v1/settings/agents/installed","POST /api/v1/settings/agents/test","PUT /api/v1/settings"]);
  if(!isMobile)await page.locator(".pf-theme").click();
  await page.screenshot({path:info.outputPath("agent-selected.png"),scale:"css",animations:"disabled"});
});
