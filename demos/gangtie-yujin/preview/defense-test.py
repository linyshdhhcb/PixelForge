from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch()
 page=b.new_page(viewport={'width':1440,'height':810})
 errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('http://127.0.0.1:7318/')
 page.wait_for_function('!!floor',timeout=12000)
 key=page.keyboard.press
 click=page.mouse.click
 ev=page.evaluate
 key('Enter');key('b');key('3')
 click(450,345)
 assert ev('parts===90 && towers.length===2')
 page.mouse.move(750,236)
 page.screenshot(path='preview/build.png')
 click(750,236)
 print(ev('[parts,towers.length,tip]'))
 assert ev('parts===10 && towers.length===3')
 click(750,236);key('u')
 assert ev('selected.level===1&&parts===10')
 key('b')
 print(ev("""()=>{let old=parts;hit({...p,h:1,type:1},10);salvage(.02);return parts-old}"""))
 assert ev('parts===17')
 ev('parts=550')
 key('b');click(750,236);key('u');page.screenshot(path='preview/level.png');key('u');key('u')
 assert ev('selected.level===3&&parts===406')
 page.screenshot(path='preview/upgrade.png')
 key('2');click(688,518);key('4');click(855,482)
 print(ev('towers.map(t=>[t.x,t.y,t.kind,t.level])'))
 assert ev('towers.length===5')
 key('b');page.wait_for_timeout(55)
 page.screenshot(path='preview/defense.png')
 print(ev('[mode,parts,score,rays.length,scrap.length]'))
 assert not errors,errors
 b.close()
