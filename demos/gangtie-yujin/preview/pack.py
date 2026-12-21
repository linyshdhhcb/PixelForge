exec(open('preview/check.py',encoding='utf-8-sig').read().split('print(len(D)')[0])
Path('assets').mkdir(exist_ok=True)
dirs='东 东南 南 西南 西 西北 北 东北'.split()
meta={}
for k,n,w,h,f,d,*_ in rows:
 w,h,f,d=map(int,(w,h,f,d))
 a=D[k]
 if k=='M002' and len(a)==7:
  nw=next(v for t,v in a if '西北行走' in t)
  a.append(('东北行走',[im.transpose(Image.Transpose.FLIP_LEFT_RIGHT) for im in nw]))
 if d==8:a.sort(key=lambda v:dirs.index(v[0].split(' · ')[-1][:-2]))
 elif k=='F025':a=[next(v for v in a if '释放' in v[0])]
 assert len(a)==d and all(len(v)==f for _,v in a)
 sheet=Image.new('RGBA',(w*f,h*d))
 for j,(_,v) in enumerate(a):
  for i,im in enumerate(v):sheet.paste(im,(i*w,j*h))
 sheet.save('assets/'+k+'.png')
 meta[k]=[w,h,f,d]
Path('src').mkdir(exist_ok=True)
Path('src/assets.js').write_text('const atlas='+json.dumps(meta))
print(len(meta),sum(f*d for w,h,f,d in meta.values()),len({i.tobytes() for i in D['M002'][-1][1]}))
