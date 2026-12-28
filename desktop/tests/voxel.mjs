// From the repository root, pass the runtime directory unpacked from the NSIS installer.
// Run the bundled web, API and worker together with the original desktop launch handshake.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

const { chromium } = createRequire(resolve("web/package.json"))("@playwright/test");
const root = resolve(process.argv[2]);
const {home,project,artifact} = JSON.parse(execFileSync("bun", ["--no-env-file","tests/benchmarks/voxel/desktop-project.ts"],
  { encoding: "utf8", windowsHide:true, env:{...process.env,PIXELFORGE_SECTION_PYTHON:join(root,"python","python.exe")} }));
const env = { ...process.env, PF_HOME:home, PATH:process.env.SystemRoot+"\\System32" };
for(const key of Object.keys(env))if(/^(OPENAI_|PIXELFORGE_|NODE_OPTIONS|NODE_PATH)/i.test(key))delete env[key];
env.PIXELFORGE_VOXEL="1";
const child = spawn(join(root,"node.exe"),["host.mjs"],{env,cwd:root,windowsHide:true,stdio:["pipe","pipe","inherit"]});
const done=once(child,"exit");
const output="artifacts/qa/voxel/web";
mkdirSync(output,{recursive:true});
let browser, completed=false;
try {
  for await (const line of createInterface({input:child.stdout})) {
    if (!line.startsWith("READY ")) continue;
    browser=await chromium.launch({headless:true});
    const page=await browser.newPage({viewport:{width:1440,height:900},locale:"zh-CN",acceptDownloads:true});
    page.setDefaultTimeout(20000);
    const launch = new URL(line.slice(6));
    await page.goto(launch.toString(),{waitUntil:"commit"});
    await page.waitForURL(launch.origin+"/");
    await page.getByRole("radio",{name:"3D 体素"}).waitFor({state:"attached"});
    await page.goto(launch.origin+"/library?"+new URLSearchParams({project,asset:artifact.assetId,revision:artifact.revisionId}));
    await page.locator(".pf-slice-stack > summary").click();
    await page.locator(".pf-slice-stack canvas").waitFor();
    await page.locator(".pf-slice-stack > summary").click();
    await page.getByRole("button",{name:"3D 模型"}).click();
    await page.locator('.pf-voxel-preview[data-mode="model"] canvas').waitFor();
    await page.screenshot({path:output+"/packaged-model.png"});
    for(const format of ["glb","vox","voxel-zip"]) {
      const next=page.waitForEvent("download");
      await page.locator('.pf-voxel-downloads [data-file="'+format+'"]').click();
      const download=await next;
      assert.equal(await download.failure(),null);
      const path=await download.path();
      const file=readFileSync(path);
      if(format!=="voxel-zip") {
        assert.equal(createHash("sha256").update(file).digest("hex"),artifact.modelFiles.find(f=>f.format===format).sha256);
      } else {
        assert.equal(file.readUInt32LE(),0x04034b50);
        await download.saveAs(output+"/chest.zip");
      }
      console.log(format,file.length,"verified");
    }
    await page.screenshot({path:output+"/packaged-downloads.png"});
    completed=true;
    break;
  }
} finally {
  await browser?.close();
  child.stdin.end();
  assert.equal((await done)[0],0);
}
assert(completed);
