exec(open('preview/review.py',encoding='utf-8-sig').read().split("print('frames'")[0])
for i in range(1,19):print(i,[t[0].split('·')[-1] for t in D[i]])
im=Image.new('RGB',(640,512),'#333344')
for j,i in enumerate([*range(1,20),*range(81,94),*range(311,359)]):
 a=D[i][0][1][0];im.paste(a,(j%10*64,j//10*64),a)
im.save('preview/tiles.png')
atlas=Image.new('RGBA',(4096,4096))
meta={}
idx=0
for i in range(1,542):
 variants=D[{123:389,127:128}.get(i,i)]
 groups={'e':max(variants,key=lambda v:len(v[1]))}
 if i<=18 or 21<=i<=80:
  for symbol,d in [('东','e'),('北','n'),('南','s')]:
   for v in variants:
    if symbol in v[0].split('·')[-1]:groups[d]=v
 if i in (1,7):
  v=next(v for v in D[2 if i==1 else 12] if '南' in v[0])
  groups['s']=(None,[v[1][0]])
 for d,v in groups.items():
  frames=v[1];meta[str(i)+d]=[idx,len(frames),frames[0].width]
  for a in frames:
   atlas.paste(a,(idx%64*64,idx//64*64));idx+=1
assert idx<4096
atlas.crop((0,0,4096,64*((idx+63)//64))).save('assets/atlas.png')
Path('src/atlas.js').write_text('const frames='+json.dumps(meta))
print(idx)
