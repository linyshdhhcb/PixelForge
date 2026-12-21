from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch();page=b.new_page(viewport={'width':1440,'height':810});page.on('pageerror',lambda e:print(e))
 page.goto('http://127.0.0.1:7318/');page.wait_for_function('!!floor',timeout=12000)
 page.keyboard.press('Enter')
 print(page.evaluate("""()=>{
 for(let i=0;i<80;i++)tick(.033)
 const first=boxes[0],result=[first.k,mobs.map(e=>e.h),p.h,core.h]
 p.x=first.x;p.y=first.y;tick(.01);result.push(p.gun);cycle(1);result.push(p.gun)
 for(let k=0;k<5;k++){p.gun=k;shoot()}
 for(let k=5;k<9;k++)collect({k})
 time+=22;support();result.push(p.ammo,p.fast<time)
 reset();action('Enter');collect({k:2});collect({k:7});p.fast=20
 boxes.push({x:924,y:680,k:1,land:0});nextDrop=12
 return result
}"""))
 page.mouse.move(1190,364);page.mouse.down();page.wait_for_timeout(130);page.screenshot(path='preview/arsenal.png');page.mouse.up()
 print(page.evaluate('[p.h,core.h,mode,rays.length]'))
 b.close()
