import csv,json,sqlite3,base64,io,math
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
db=sqlite3.connect('file:../../data/studio.sqlite?mode=ro',uri=True)
rows=list(csv.reader(open('design/assets.csv',encoding='utf-8-sig')))[1:]
D={}
for raw, in db.execute("select output_json from asset_plan_outputs where project_id='prj_ca89ebc66d44438b9a58123702420545'"):
 o=json.loads(raw);h=o['sha256'];k=o['title'][:4]
 im=Image.open('../../data/blobs/sha256/'+h[:2]+'/'+h).convert('RGBA')
 frames=o.get('preview',{}).get('frames',[])
 ims=[]
 for r in frames:
  x,y,w,b=r['rect'];ims.append(im.crop((x,y,x+w,y+b)))
 D.setdefault(k,[]).append((o['title'],ims or [im]))
print(len(D),sum(len(f) for group in D.values() for _,f in group))
for k,n,w,h,f,d,*_ in rows:
 if len(D.get(k,[]))!=int(d) or any(len(a)!=int(f) or a[0].size!=(int(w),int(h)) for _,a in D.get(k,[])):print(k,len(D.get(k,[])),[(len(a),a[0].size) for _,a in D.get(k,[])][:2])
font=ImageFont.truetype('C:/Windows/Fonts/msyh.ttc',15)
def sheet(items,cols,file,size):
 out=Image.new('RGB',(cols*size,math.ceil(len(items)/cols)*(size+26)),'#0b101b');dr=ImageDraw.Draw(out)
 for i,(name,a) in enumerate(items):
  x=i%cols*size;y=i//cols*(size+26);dr.rectangle((x+3,y+3,x+size-4,y+size-4),'#202e40')
  im=a[len(a)//3];w,h=im.size;s=min((size-16)/max(w,h),5);s=int(s) if s>=1 else s
  im=im.resize((round(w*s),round(h*s)),0);out.paste(im,(x+(size-im.width)//2,y+(size-im.height)//2),im);name=name.split(' · ')[0] if len(D[name[:4]])==1 else name[:4]+' '+name.split(' · ')[-1];dr.text((x+6,y+size),name,font=font,fill='#d5e8ff')
 out.save('preview/'+file+'.png')
sheet([D[k][0] for k in 'M004 W001 E001 E014 T001 T027 B003 B020 F011 F019 H001 U001'.split() if k in D],4,'sample',204)
for g in ['MW','E','TB','PF','HU']:
 sheet([v for k,*_ in rows if k[0] in g for v in sorted(D.get(k,[]),key=lambda z:z[0])],6,g,208)

