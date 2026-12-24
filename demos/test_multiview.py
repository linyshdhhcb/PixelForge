"""Compare original and approved idle poses using actual level renderers."""
from pathlib import Path
from playwright.sync_api import sync_playwright
out=Path(__file__).resolve().parents[1]/"artifacts/multiview"
out.mkdir(parents=True,exist_ok=True)
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    page=browser.new_page(viewport={"width":960,"height":540})
    errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    page.add_init_script("window.requestAnimationFrame=fn=>{window.nextFrame=fn}")
    for slug in ["yimu-xiantian","gangtie-yujin","shenyuan-mojian"]:
        page.goto("http://127.0.0.1:3001/PixelForge/games/"+slug+"/?turns=7")
        page.wait_for_function("!!window.nextFrame",polling=50)
        print(slug,page.evaluate("""async slug=>{
          await turnSheet.decode()
          const farm=slug==='yimu-xiantian',mech=slug==='gangtie-yujin'
          const target=farm?ctx:c, board=document.createElement('canvas')
          board.width=960;board.height=400
          const pen=board.getContext('2d'),hits=[],draw=target.drawImage
          pen.imageSmoothingEnabled=false
          target.drawImage=function(im,...args){
            if(im===turnSheet)hits.push(Math.floor(args[0]*4/im.width))
            return draw.call(this,im,...args)
          }
          if(!farm){mode='play';tick(.016)}
          const src=turnSheet.src
          turnSheet.removeAttribute('src')
          await new Promise(resolve=>setTimeout(resolve,50))
          for(let row=0;row<2;row++){
            if(row){turnSheet.src=src;await turnSheet.decode()}
            for(let k=0;k<4;k++){
              let cx,cy,w
              if(farm){
                walking=false;heading=['right','down','left','up'][k];frame(performance.now())
                cx=x;cy=y-20;w=102
              }else if(mech){
                p.moving=false;p.boost=0;p.gun=0;p.flash=0;aim=k*Math.PI/2
                world();cx=(p.x-cam.x)*2;cy=(p.y-cam.y)*2;w=304
              }else{
                p.a=k*Math.PI/2;p.walk=false;p.act=0;block=false;world()
                cx=p.x;cy=p.y-32;w=204
              }
              pen.drawImage(target.canvas,Math.round(cx-w/2),Math.round(cy-w*5/12),w,Math.round(w*5/6),k*240,row*200,240,200)
            }
          }
          if(hits.join()!=='0,1,2,3')throw Error('unexpected turns '+hits)
          if(farm){walking=true;drawHero(0)}else{if(mech)p.moving=true;else p.walk=true;world()}
          if(hits.length!==4)throw Error('walking pose replaced')
          document.body.replaceChildren(board);board.style='position:fixed;inset:0;width:960px;height:400px;display:block;z-index:9999'
          return hits
        }""",slug))
        page.screenshot(path=out/(slug+"-game.png"),clip={"x":0,"y":0,"width":960,"height":400})
    assert not errors,errors
    browser.close()
