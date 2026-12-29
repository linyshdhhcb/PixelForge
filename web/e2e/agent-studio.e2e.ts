import {test,expect} from "@playwright/test";
import {mockStudioApi,createdProjectId} from "./studio-fixture";
test("W02 studio is opt-in, accessible and never submits while previewing",async({page,isMobile})=>{
 await mockStudioApi(page);
 const writes:string[]=[];
 page.on("request",r=>{if(r.method()==="POST"&&/release\/intake|revision-plans/.test(r.url()))writes.push(r.url())});
 const root="/studio/projects/"+createdProjectId+"/agent?workbench=";
 await page.goto(root+"canvas&layout=studio");
 const shell=page.locator(".pf-studio-lab");
 await expect(shell).toBeVisible();
 await expect(shell.locator("header .ws-primary")).toHaveCSS("background-color","rgb(105, 73, 231)");
 await expect(shell.locator("textarea")).toBeInViewport();
 await shell.locator("header button").filter({hasText:"深色"}).click();
 await expect(shell).toHaveClass(/dark/);
 await page.reload();
 await expect(shell).toHaveClass(/dark/);
 if(isMobile){
   const trigger=shell.locator(".ws-project");
   await trigger.click();
   await expect(shell.locator(".drawer .ws-dismiss")).toBeFocused();
   await page.keyboard.press("Escape");
   await expect(trigger).toBeFocused();
   await shell.getByText("详情",{exact:true}).click();
   await expect(shell.locator(".drawer")).toBeVisible();
   await page.keyboard.press("Escape");
 }
 expect(await shell.evaluate(el=>el.scrollWidth<=el.clientWidth)).toBeTruthy();
 await page.goto(root+"classic&layout=studio");
 await expect(page.locator("#aw-title")).toBeVisible();
 await expect(shell).toHaveCount(0);
 expect(writes).toEqual([]);
});
