from pathlib import Path
from playwright.sync_api import sync_playwright
import sys
out = Path(__file__).resolve().parents[1] / "artifacts/qa"
out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch()
    page = browser.new_page(viewport={"width":960,"height":600})
    page.add_init_script("window.requestAnimationFrame=fn=>{window.nextFrame=fn}")
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    for slug in ["yimu-xiantian","gangtie-yujin","shenyuan-mojian"]:
        page.goto("http://127.0.0.1:3001/PixelForge/games/"+slug+"/")
        page.wait_for_function("!!window.nextFrame",polling=50)
        print(slug,page.evaluate("""slug=>{
          const farm=slug==='yimu-xiantian', mech=slug==='gangtie-yujin'
          const surface=document.createElement('canvas'), cols=mech?8:4,w=960/cols,h=160
          surface.width=960;surface.height=h*2
          const pen=surface.getContext('2d')
          pen.imageSmoothingEnabled=false
          const stats=[],gear=[]
          if(mech){
            const draw=c.drawImage
            c.drawImage=function(sheet,...args){
              if(sheet===img['W00'+(p.gun+1)])gear.push(args.slice(-2).join(','))
              if(sheet===img.M001||sheet===img.M002){
                if(args[1]!==64*p.dir)throw Error('wrong leg strip')
                const m=c.getTransform()
                stats.push(Math.round(Math.hypot(m.a,m.b)*args[6]))
              }
              return draw.call(this,sheet,...args)
            }
          }
          for(let row=0;row<2;row++)for(let k=0;k<cols;k++){
            const target=farm?ctx:c
            target.setTransform(1,0,0,1,0,0)
            target.clearRect(0,0,target.canvas.width,target.canvas.height)
            let left,top,size
            if(farm){
              heading=['right','down','left','up'][k];walking=!!row;restTime=0;stride=0
              drawHero(0);left=x-32;top=y-54;size=64
            }else if(mech){
              mode='play';delay=90
              for(const key of 'WASD')keys['Key'+key]=['D','DS','S','AS','A','AW','W','DW'][k].includes(key)
              tick(.016);if(p.dir!==k)throw Error('direction')
              p.moving=!!row;p.stride=p.idle=0;world()
              left=(p.x-cam.x)*2-95;top=(p.y-cam.y)*2-95;size=190
            }else{
              p.a=k*Math.PI/2;p.walk=!!row;p.stride=0
              const id=row+1, args=actorFrame(p,id,true)
              if(args[0]!==['e','s','e','n'][k]||args[2]!== (k===2))throw Error('view')
              sp(id,100,100,111,0,...args);left=36;top=36;size=128
            }
            const s=Math.min(h,w)
            pen.fillStyle=k%2?'#263247':'#1c283a';pen.fillRect(k*w,row*h,w,h)
            pen.drawImage(target.canvas,Math.round(left),Math.round(top),size,size,k*w+(w-s)/2,row*h,s,s)
            if(!mech){
              const data=target.getImageData(Math.round(left),Math.round(top),size,size).data
              let ymin=size,ymax=-1
              for(let i=3;i<data.length;i+=4)if(data[i]>160){
                const y=Math.floor(i/(size*4))
                ymin=Math.min(ymin,y);ymax=Math.max(ymax,y)
              }
              if(ymax<0)throw Error('empty actor')
              stats.push([ymax-ymin+1,ymax])
            }
          }
          document.body.replaceChildren(surface);surface.style='position:fixed;inset:0;width:960px;height:320px;display:block;z-index:9999'
          if(stats.length!==cols*2)throw Error('missing pose')
          if(mech&&(gear.length!==16||new Set(gear).size!==1))throw Error('weapon scale')
          const spread=v=>Math.max(...v)-Math.min(...v)
          if(farm&&spread(stats.map(v=>v[0]))>2)throw Error('farm height')
          if(mech&&stats[6]!==119)throw Error('rear idle chassis')
          if(!farm&&!mech&&spread(stats.slice(0,4).map(v=>v[1]))>2)throw Error('idle feet')
          return stats
        }""",slug))
        page.screenshot(path=out/(slug+"-"+(sys.argv[1] if len(sys.argv)>1 else 'after')+".png"),clip={"x":0,"y":0,"width":960,"height":320})
    assert not errors,errors
    browser.close()
