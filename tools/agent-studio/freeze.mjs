import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {readFileSync,writeFileSync,mkdirSync,copyFileSync,chmodSync,readdirSync} from "node:fs";
const { chromium } = createRequire(new URL("../../web/package.json",import.meta.url))("@playwright/test");
const root=".pixelforge/studio-ref",source=".pixelforge/agent-lab";
mkdirSync(root,{recursive:true});
const hash=b=>createHash("sha256").update(b).digest("hex");
const files={};
for(const name of readdirSync(source)){
 const src=source+"/"+name,dest=root+"/"+name;
 files[name]=hash(readFileSync(src));
 if(!readdirSync(root).includes(name)){copyFileSync(src,dest);chmodSync(dest,0o444)}
 if(hash(readFileSync(dest))!==files[name])throw Error("Reference drift: "+name);
}
const browser=await chromium.launch();
try{
 const manifest={files,browser:browser.version(),cases:{}};
 for(const [width,height] of [[1280,720],[1440,900],[1920,1080],[1024,768],[390,844]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,locale:"zh-CN"});
 await page.route("**/agent-lab/*",route=>{
   const file=new URL(route.request().url()).pathname.split("/").pop();
   if(!file||!/^[a-zA-Z0-9_-]+\.(png|html|js)$/.test(file))return route.abort();
   return route.fulfill({path:".pixelforge/studio-ref/"+file});
 });
 await page.goto("http://127.0.0.1:3001/agent-lab/index.html");
 await page.locator("#assets button").first().waitFor({state:"attached"});
 for(const mode of ["light","dark"]){
 if(mode==="dark")await page.click("#theme");
 for(const [idx,type] of ["voxel","animation","sprite"].entries()){
 if(width<=780)await page.click("#library");
 await page.locator("#assets button").nth(idx).click();
 await page.mouse.move(0,0);
 const key=[width,height,mode,type].join("-");
 const boxes=await page.evaluate(async()=>{
 await document.fonts.ready;
 return Object.fromEntries(["header","#left","#right","#stage","#hero","footer","#send","#promptBox"].map(s=>[s,document.querySelector(s).getBoundingClientRect().toJSON()]));
 });
 if(!boxes["#hero"].width||boxes["#send"].bottom>height)throw Error(key);
 manifest.cases[key]={boxes,sha256:hash(await page.screenshot({path:root+"/"+key+".png",animations:"disabled"}))};
 }
 }
 await page.close();
 }
 writeFileSync(root+"/manifest.json",JSON.stringify(manifest,null,2));
 console.log(manifest.browser,Object.keys(manifest.cases).length);
}finally{await browser.close()}
