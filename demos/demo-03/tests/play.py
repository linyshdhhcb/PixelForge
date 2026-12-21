from playwright.sync_api import sync_playwright
from PIL import Image
with sync_playwright() as pw:
 b=pw.chromium.launch();page=b.new_page(viewport={'width':1280,'height':720});err=[]
 page.on('pageerror',lambda e:err.append(str(e)))
 page.goto('http://127.0.0.1:7319/')
 ev=page.evaluate
 page.wait_for_timeout(500);print(err[:2]);assert not err
 def snap(n):
  page.screenshot(path='preview/'+n+'.png');Image.open('preview/'+n+'.png').resize((680,383)).save('preview/'+n+'-sm.png')
 snap('start')
 page.keyboard.press('Enter');page.mouse.move(802,313);page.keyboard.press('r');page.wait_for_timeout(130);snap('battle')
 page.keyboard.press('b');assert ev('mode')=='bag';page.keyboard.press('b')
 ev('window.requestAnimationFrame=()=>0');page.wait_for_timeout(120)
 print(ev("""()=>{
 begin(true);muted=true
 let rooms=0,phases=0
 for(let i=0;i<50000&&mode!=='win'&&mode!=='dead';i++){
  if(mode==='reward'){action('Digit2');continue}
  if(!enemies.length){interact();continue}
  let e=enemies.slice().sort((a,b)=>dist(a,p)-dist(b,p))[0]
  mouse.x=e.x;mouse.y=e.y
  if(p.hp<p.max-110)action('Digit2')
  if(p.mp<25)action('Digit3')
  for(let k of [5,6,4,3,7])if(p.cd[k]<=t&&p.mp>=costs[k]){ability(k);break}
  if(dist(p,e)>95)move(p,ang(p,e),208*.03)
  else ability(0)
  if(enemies.some(o=>o.phase===2&&o.boss&&!o.checked)){phases++;enemies[0].checked=true}
  tick(.03)
  if(!enemies.length)rooms++
 }
 return [mode,l,r,p.hp,rooms,phases]
}"""))
 ev('l=9;r=2;enter();enemies[0].hp*=.48;tick(.03);p.x=599;p.y=407;mouse.x=808;mouse.y=315;ability(3);tick(.12);ability(0);tick(.11);world();hud()')
 snap('final-boss');print(err[:3])
 page.reload();page.wait_for_timeout(400);print(ev('[mode,l]'));b.close()
