import {createRequire} from "node:module";
import {readFileSync} from "node:fs";
import {decode} from "fast-png";
const {chromium}=createRequire(new URL("../../web/package.json",import.meta.url))("@playwright/test");
const base=".pixelforge/studio-ref/";
const manifest=JSON.parse(readFileSync(base+"manifest.json"));
const browser=await chromium.launch();
try{
 const page=await browser.newPage({locale:"zh-CN"});
 page.on("pageerror",console.error);
 await page.route("**/studio-test",r=>r.fulfill({contentType:"text/html",body:"<!doctype html><meta charset=utf-8><body>"}));
 await page.route("**/agent-lab/*",route=>{
   const file=new URL(route.request().url()).pathname.split("/").pop();
   if(!file||!/^[a-zA-Z0-9_-]+\.(png|html|js)$/.test(file))return route.abort();
   return route.fulfill({path:".pixelforge/studio-ref/"+file});
 });
 await page.goto("http://127.0.0.1:3001/studio-test");
 await page.addStyleTag({path:base+"studio-layout.fixture.css"});
 await page.addScriptTag({path:base+"studio-layout.fixture.js"});
 let errors=0,maxFull=0,maxDock=0;
 for(const [key,{boxes}] of Object.entries(manifest.cases)){
 const [w,h,mode,type]=key.split("-");
 const width=+w,height=+h;
 await page.setViewportSize({width,height});
 if((await page.locator(".pf-studio-lab.dark").count()>0)!==(mode==="dark"))await page.locator("header button").filter({hasText:/深色|浅色/}).click();
 if(width<=780)await page.click(".ws-project");
 await page.locator(".item").nth(["voxel","animation","sprite"].indexOf(type)).click();
 await page.mouse.move(0,0);
 await page.waitForFunction(()=>document.querySelector(".ws-hero")?.width!==300&&document.querySelector(".ws-hero")?.style.width);
 const diff=await page.evaluate(ref=>Object.entries(ref).map(([id,b],i)=>{
 const r=document.querySelector(["header","aside:first-child","aside:last-child",".ws-stage",".ws-hero","footer","footer .ws-primary","textarea"][i]).getBoundingClientRect();
 return [id,Math.max(...["x","y","width","height"].map(k=>Math.abs(r[k]-b[k])))];
 }).filter(d=>d[1]>4),boxes);
 const before=decode(readFileSync(base+key+".png"));
 const after=decode(await page.screenshot({path:base+"actual-"+key+".png"}));
 function ratio(rect){
 let count=0,total=0;
 for(let y=Math.ceil(rect.y);y<rect.bottom;y++)for(let x=Math.ceil(rect.x);x<rect.right;x++){
 // Only the simulated status label changes between the two views.
 if(x>=boxes["#send"].x-62&&x<boxes["#send"].x&&y>boxes["#send"].y&&y<boxes["#send"].bottom)continue;
 total++;
 for(let c=0;c<3;c++)if(Math.abs(before.data[(y*width+x)*before.channels+c]-after.data[(y*width+x)*after.channels+c])>38){count++;break}
 }
 return +(100*count/total).toFixed(2);
 }
 const full=ratio({x:0,y:0,bottom:height,right:width}),dock=ratio(boxes.footer);
 maxFull=Math.max(maxFull,full);maxDock=Math.max(maxDock,dock);
 if(diff.length||full>2||dock>2){console.log(key,full,dock,JSON.stringify(diff));errors++}
 }
 for (const width of [390,1024,1280]) {
   await page.setViewportSize({width,height:844});
   const overflow=await page.evaluate(()=>{
     const shell=document.querySelector(".pf-studio-lab");
     for(const title of shell.querySelectorAll(".ws-project,.item span,.ws-target,.ws-body aside:last-child b")){
       title.textContent="VeryLongTitle".repeat(16);
     }
     return shell.scrollWidth>innerWidth || shell.querySelector("footer").scrollWidth>shell.querySelector("footer").clientWidth;
   });
   if(overflow)throw Error("Title overflow "+width);
 }
 console.log("Failed:",errors,"max full/dock %",maxFull,maxDock);if(errors)process.exitCode=1;
}finally{await browser.close()}
