from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch()
 page=b.new_page(viewport={'width':1440,'height':810})
 errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.goto('http://127.0.0.1:7318/')
 page.wait_for_function('!!floor',timeout=15000)
 ev=page.evaluate
 ev("""()=>{window.requestAnimationFrame=()=>0}""")
 page.wait_for_timeout(100)
 def snap(name):
  ev('world();hud()')
  page.screenshot(path='preview/'+name+'.png')
 print(ev("""()=>{
  reset();mode='play';wave=4
  mobs=[enemy(4,510,365),enemy(5,650,376),enemy(3,1020,435),enemy(2,855,540),enemy(6,1090,595),enemy(1,991,665)]
  for(let e of mobs)e.fire=0
  towers[0].h=30
  invade(.01);invade(.01);mobs[0].x+=51;mobs[0].y+=34;time+=.18
  return [towers.length,wrecks.length,shots.length,!!mobs[3].fuse]
 }"""))
 snap('siege')
 assert ev("""()=>{let h=p.s;time+=1;invade(.01);return p.s<h&&towers.length===1&&wrecks.length===1}""")
 for phase,h in enumerate([1,.6,.28],1):
  print(ev("""h=>{
   reset();mode='play';wave=10;boss=10;left=0
   let e=enemy(14,1030,486);e.h*=h;e.special=0;e.fire=0;mobs=[e]
   for(let i=0;i<25;i++){time+=.02;invade(.02);for(let s of shots){s.x+=Math.cos(s.a)*s.speed*.02;s.y+=Math.sin(s.a)*s.speed*.02}}
   return [e.phase,mobs.length,marks.length,shots.length]
  }""",h))
  assert ev('mobs[0].phase')==phase
  snap('boss'+str(phase))
 assert ev("""()=>{
  reset();mode='play';wave=5;left=2;tick(.02)
  if(!mobs.some(e=>e.type===14))return false
  let t=towers[0];hurt(t,100);p.x=t.x;p.y=t.y;skill(2)
  if(t.h!==165)return false
  shots=[{bad:true,x:t.x,y:t.y,a:0,d:200,speed:10,life:1}];p.x=812;tick(.02)
  return towers.length===1&&wrecks.length===1
 }""")
 assert not errors,errors
 b.close()


