"""Run with PixelForge on port 3001. Uses an isolated browser with a controlled game clock."""
from pathlib import Path
from playwright.sync_api import sync_playwright

out = Path(__file__).resolve().parents[1] / "artifacts/qa"
out.mkdir(parents=True, exist_ok=True)

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page()
    errors = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.add_init_script("window.requestAnimationFrame=fn=>{window.nextFrame=fn}")

    def load(slug):
        page.goto("http://127.0.0.1:3001/PixelForge/games/" + slug)
        page.wait_for_function("!!window.nextFrame", polling=50)

    def measure(actor, limit):
        bounds = page.evaluate("""actor=>{
          const sample=document.createElement("canvas")
          sample.width=sample.height=128
          const context=sample.getContext("2d",{willReadFrequently:true})
          context.imageSmoothingEnabled=false
          const rows=[]
          function bottom(){
            const data=context.getImageData(0,0,128,128).data
            for(let i=data.length-1;i>0;i-=4)if(data[i])return Math.floor(i/512)
            throw Error("empty frame")
          }
          if(actor==="mech"){
            const old=c.drawImage
            const state={...p}
            c.drawImage=function(sheet,...args){
              if(sheet===img.M003){
                context.clearRect(0,0,128,128)
                const matrix=c.getTransform()
                const shift=matrix.f/matrix.d+Math.round(cam.y)-Math.round(p.y)-10
                context.drawImage(sheet,...args.slice(0,4),32,32+Math.round(shift*64/69),64,64)
                rows.push(bottom())
              }
              return old.call(this,sheet,...args)
            }
            try{
              p.dir=7
              for(let i=0;i<4;i++){p.boost=.17*(1-(i+.1)/4);world()}
            }finally{c.drawImage=old;Object.assign(p,state)}
          }else{
            const old=g
            try{
              g=context
              for(let i=0;i<frames["58s"][1];i++){
                g.clearRect(0,0,128,128);sp(58,64,64,64,0,"s",i);rows.push(bottom())
              }
            }finally{g=old}
          }
          return rows
        }""", actor)
        print(actor, bounds)
        assert len(bounds)==(4 if actor=="mech" else 6)
        assert max(bounds)-min(bounds)<=limit

    load("gangtie-yujin")
    measure("mech",4)
    assert page.evaluate("""()=>{
      mode='play';delay=90
      for(const [i,input] of ['D','DS','S','AS','A','AW','W','DW'].entries()){
        for(const k of 'WASD')keys['Key'+k]=input.includes(k)
        tick(.016);world()
        if(p.dir!==i)return false
      }
      skill(0);keys.KeyW=false;keys.KeyD=false;keys.KeyA=true
      for(let i=0;i<9;i++){tick(.016);world();if(p.dir!==7)return false}
      if(fx.filter(f=>f.id==='F009').length>5)return false
      tick(.03);p.x=140;tick(.016)
      return !p.moving && !p.stride
    }""")
    page.screenshot(path=out/"mech-play.png")
    load("shenyuan-mojian")
    measure("enemy",5)
    assert page.evaluate("""()=>{
      mode='play';K.KeyA=true;mouse.x=p.x+200;mouse.y=p.y
      ability(2);tick(.02);world()
      if(p.a!==p.da||p.x>=515||!actorFrame(p,9,true)[2])return false
      K.KeyA=false;tick(.4);block=true;tick(.01)
      if(Math.cos(p.a)<.99)return false
      const e=enemies[0]
      e.a=0;e.act=t+.48
      let lastFrame=-1
      for(let i=0;i<48;i++){
        const [,frame]=actorFrame(e,e.id+2,false)
        if(frame<lastFrame)return false
        lastFrame=frame;t+=.01
      }
      e.view='e'
      return lastFrame===frames[(e.id+2)+'e'][1]-1 &&
        [.74,.79,.75,.8].every(a=>{e.a=a;return actorFrame(e,e.id,false)[0]==='e'})
    }""")
    page.screenshot(path=out/"dungeon-play.png")
    assert not errors, errors
    browser.close()
    print("Combat motion checks passed")
