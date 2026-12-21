import sqlite3,json,base64,io,csv,collections,html
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
db=sqlite3.connect('file:../../data/studio.sqlite?mode=ro',uri=True)
rows=list(csv.reader(open('design/assets.csv',encoding='utf-8-sig')))[1:]
D=collections.defaultdict(list)
for raw, in db.execute("select output_json from asset_plan_outputs where project_id='prj_f263e0bd8a7549eb862a32c144eb491d' order by json_extract(output_json,'$.title')"):
 o=json.loads(raw);h=o['sha256'];k=int(o['title'][1:5])
 data=Path('../../data/blobs/sha256/'+h[:2]+'/'+h).read_bytes()
 im=Image.open(io.BytesIO(data)).convert('RGBA')
 fs=o.get('preview',{}).get('frames',[]) or [dict(rect=[0,0,*im.size],durationMs=100)]
 frames=[]
 for r in fs:
  x,y,w,b=r['rect'];frames.append(im.crop((x,y,x+w,y+b)))
 D[k].append((o['title'],frames,fs,base64.b64encode(data).decode()))
print('frames',sum(len(v[1]) for g in D.values() for v in g))
for i,(k,g,n,w,h,f,d,*_) in enumerate(rows,1):
 if len(D[i])!=int(d) or any(len(v[1])!=int(f) or v[1][0].size!=(int(w),int(h)) for v in D[i]):
  print(i,n,[(len(v[1]),v[1][0].size) for v in D[i]][:4])
print([(i,r[2]) for i,r in enumerate(rows,1) if i in range(93,104) or i>359 and i%6==0])
out=Path('preview')
font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',16)
def grid(ids,cols,file,animated=False):
 sheets=[]
 for tick in range(24 if animated else 1):
  page=Image.new('RGB',(cols*196,(len(ids)+cols-1)//cols*196),'#090c18')
  draw=ImageDraw.Draw(page)
  for j,i in enumerate(ids):
   x=j%cols*196;y=j//cols*196
   draw.rectangle((x+2,y+2,x+193,y+191),fill='#1d2133')
   title,seq,fs,_=max(D[i],key=lambda v:(len(v[1]),"东" in v[0]))
   a=seq[tick%len(seq) if animated else len(seq)//2]
   s=160//max(a.size);a=a.resize((a.width*s,a.height*s),0)
   page.paste(a,(x+98-a.width//2,y+82-a.height//2),a)
   label=rows[i-1][2].replace('深渊之王莫德雷克','莫德雷克')
   if file=='boss':label=str(j+1)+'F  '+label.replace('待机','')
   draw.text((x+98,y+174),label,font=font,fill='#f2d69c',anchor='mm')
  sheets.append(page)
 if animated:sheets[0].save(out/(file+'.gif'),save_all=True,append_images=sheets[1:],duration=105,loop=0,disposal=2)
 else:page.save(out/(file+'.png'))
grid([2,3,5,11,360,372,375,378],4,'motion',True)
grid([93+23*j for j in range(10)],5,'boss')
grid([21+5*j for j in range(12)],4,'foes')
grid([89,90,112,135,158,181,204,227,250,273,296,297,407,414,416,427,450,453,455,456],5,'world')
items=[[i,rows[i-1][1],title,fs,data] for i in sorted(D) for title,_,fs,data in D[i]]
(out/'gallery.html').write_text("""<!doctype html><meta charset=utf-8><title>深渊魔剑 · PixelForge 产物</title>
<style>body{background:#10111d;color:#efdbab;font:16px system-ui;margin:2vw}header{position:sticky;top:0;background:#10111dfc;padding:14px 0}input,select,button{background:#24293e;color:white;font:inherit;padding:9px;border:1px solid #756044}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px}article{background:#1e2235;text-align:center;padding:14px;font-size:14px}canvas{image-rendering:pixelated;width:192px;height:192px}small{display:block;color:#afb7d3;margin:6px}</style>
<header>深渊魔剑　<select id=cat><option value="">全部分类</option></select> <input id=q placeholder="输入编号或名称"> <button id=play>暂停动画</button> <span id=total></span></header><main></main>
<script>const items="""+json.dumps(items,ensure_ascii=False).replace('</','<\\/')+""";
let pause=false,active=new Set(),observer=new IntersectionObserver(es=>{for(let e of es)e.isIntersecting?active.add(e.target):active.delete(e.target)})
for(let g of new Set(items.map(i=>i[1])))cat.add(new Option(g,g))
function render(){let main=document.querySelector('main');main.replaceChildren();observer.disconnect();active.clear()
for(let [i,g,name,frames,data] of items){
 if(cat.value&&cat.value!==g||!name.toLowerCase().includes(q.value.toLowerCase()))continue
 let a=document.createElement('article'),v=document.createElement('canvas'),info=document.createElement('small')
 v.width=frames[0].rect[2];v.height=frames[0].rect[3];v.img=new Image;v.img.src='data:image/png;base64,'+data;v.fs=frames;v.idx=0;v.next=0
 info.textContent=g+' · '+v.width+'×'+v.height+' · '+frames.length+' 帧'
 a.append(v,document.createElement('br'),name,info);main.append(a);observer.observe(v)
}total.textContent=main.children.length+' / '+items.length+' 份'}
q.oninput=cat.onchange=render;play.onclick=()=>{pause=!pause;play.textContent=pause?'播放动画':'暂停动画'};render()
function anim(t){for(let v of active){if(!v.img.complete||v.next>t||pause&&v.next)continue;let f=v.fs[v.idx],c=v.getContext('2d');c.clearRect(0,0,v.width,v.height);c.drawImage(v.img,...f.rect,0,0,v.width,v.height);v.idx=(v.idx+1)%v.fs.length;v.next=v.fs.length===1?Infinity:t+(f.durationMs||100)}requestAnimationFrame(anim)}requestAnimationFrame(anim)</script>""",encoding='utf-8')

