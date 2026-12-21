from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch();p=b.new_page(viewport={'width':1440,'height':810});p.on('pageerror',lambda e: print(e));p.goto('http://127.0.0.1:7318/');p.wait_for_function('!!floor',timeout=10000)
 p.screenshot(path='preview/start.png');p.mouse.click(990,422);p.keyboard.down('d');p.mouse.down();p.wait_for_timeout(410);p.keyboard.up('d');p.keyboard.press('f');p.wait_for_timeout(220);p.screenshot(path='preview/battle.png');print(p.evaluate('[mode,p.x,p.cd,score]'))
 p.keyboard.press('p');print(p.evaluate('mode'))
 print(p.evaluate('''()=>{mode="play";left=0;mobs=[];tick(.02);let m=mode;action("Digit1");let a=[m,wave,p.damage];core.h=0;tick(.02);a.push(mode);action("Enter");a.push(wave,core.h);wave=10;left=0;mobs=[];tick(.02);return [...a,mode]}'''))
 b.close()
