"""Render verified PixelForge revisions in the three existing scenes without writing into any demo."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import hashlib,json,base64,sys

root=Path(__file__).resolve().parents[1]/"artifacts/pipeline"
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for arg in sys.argv[1:]:
        folder=root/arg
        slug={"farm":"yimu-xiantian","knight":"shenyuan-mojian","mech":"gangtie-yujin"}[arg.split("-")[0]]
        result=json.loads((folder/"result.json").read_text(encoding="utf8"))
        assert result["job"]["state"]=="succeeded"
        actions={}
        library=json.loads((folder/"characters.json").read_text(encoding="utf8"))
        clips_by_id={c["fileId"]:c for c in library["clips"]}
        layers={}
        poses=set()
        for slot in result["slots"]:
            assert slot["executionState"]=="published"
            file=slot["id"].split(":")[-1]
            asset=slot["artifact"]
            blob=(folder/(file+".png")).read_bytes()
            assert hashlib.sha256(blob).hexdigest()==asset["sha256"]
            recipe=json.loads((folder/(file+".json")).read_text(encoding="utf8"))["character"]
            entry=clips_by_id[asset["fileId"]]
            clip=entry["clip"]
            assert clip["playback"]==("once" if recipe["action"]=="attack" else "loop")
            assert clip["duration"]==sum(p["ms"] for p in recipe["poses"])
            assert layers.setdefault(recipe["direction"],recipe["layers"])==recipe["layers"]
            pose=(recipe["direction"],json.dumps([p["offsets"] for p in recipe["poses"]],sort_keys=True))
            assert pose not in poses
            poses.add(pose)
            actions.setdefault(file.split("-")[1],{})[file.split("-")[0]]={"src":"data:image/png;base64,"+base64.b64encode(blob).decode(),"frames":asset["preview"]["frames"]}
        for action,clips in actions.items():
            assert set(clips)==set("eswn") or (slug=="gangtie-yujin" and set(clips)==set("e se s sw w nw n ne".split()))
            page=browser.new_page(viewport={"width":960,"height":540})
            page.add_init_script("window.requestAnimationFrame=fn=>{window.nextFrame=fn}")
            # Replace the optional test texture in memory before any network request.
            page.route("**/turns-v7.png",lambda route:route.fulfill(path=folder/"s-idle.png",content_type="image/png"))
            page.goto("http://127.0.0.1:3001/PixelForge/games/"+slug+"/?turns=7")
            page.wait_for_function("!!window.nextFrame",polling=50)
            print(slug,action,page.evaluate("""async ({slug,clips})=>{
              await turnSheet.decode()
              for(const clip of Object.values(clips)){
                const image=new Image();image.src=clip.src;await image.decode();clip.image=image
              }
              const farm=slug==='yimu-xiantian',mech=slug==='gangtie-yujin'
              const target=farm?ctx:c,board=document.createElement('canvas')
              const dirs=clips.ne?"e se s sw w nw n ne".split(" "):[..."eswn"]
              board.width=960;board.height=dirs.length*50
              const pen=board.getContext('2d'),draw=target.drawImage
              pen.imageSmoothingEnabled=false
              let selected,frameIndex,hits=0
              target.drawImage=function(im,...args){
                if(im!==turnSheet)return draw.call(this,im,...args)
                const dir='eswn'[(farm?[120,466,820,1186]:mech?[79,591,1145,1670]:[78,617,1147,1700]).indexOf(args[0])]
                if(!dir||!selected.includes(dir))throw Error('wrong direction')
                const clip=clips[selected],f=clip.frames[frameIndex],size=farm?56:mech?82:112
                if(!f.durationMs)throw Error('missing timing')
                hits++
                this.save();this.imageSmoothingEnabled=false
                draw.call(this,clip.image,...f.rect,Math.round(args[4]+args[6]/2-size/2),Math.round(args[5]+args[7]-size*56/64),size,size)
                this.restore()
              }
              if(!farm){mode='play';tick(.016)}
              for(let k=0;k<dirs.length;k++){
                selected=dirs[k]
                for(frameIndex=0;frameIndex<clips[selected].frames.length;frameIndex++){
                  let cx,cy,w
                  if(farm){
                    walking=false;heading=['right','down','left','up'][k];frame(performance.now())
                    cx=x;cy=y-20;w=100
                  }else if(mech){
                    p.moving=false;p.boost=0;p.gun=0;p.flash=0;aim=k*2*Math.PI/dirs.length
                    world();cx=(p.x-cam.x)*2;cy=(p.y-cam.y)*2;w=300
                  }else{
                    p.a=k*Math.PI/2;p.walk=false;p.act=0;block=false;world()
                    cx=p.x;cy=p.y-32;w=200
                  }
                  if(!frameIndex)pen.drawImage(target.canvas,Math.round(cx-w/2),Math.round(cy-w*5/12),w,Math.round(w*5/6),(k%4)*240,Math.floor(k/4)*200,240,200)
                }
              }
              if(hits!==Object.values(clips).reduce((n,c)=>n+c.frames.length,0))throw Error('missing frame')
              document.body.replaceChildren(board);board.style='position:fixed;inset:0;width:960px;height:auto;display:block;z-index:9999'
              return hits
            }""",dict(slug=slug,clips=clips)))
            page.screenshot(path=folder/("scene.png" if action=="idle" else action+".png"),clip={"x":0,"y":0,"width":960,"height":len(clips)*50})
            page.close()
    browser.close()

