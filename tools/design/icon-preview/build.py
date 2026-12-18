from PIL import Image,ImageDraw
from pathlib import Path
import math,re,json,itertools,os
os.chdir(Path(__file__).parent)
web=Path('../../../web')
out=web/'public/icons/pixel';out.mkdir(exist_ok=True)
colors=dict(t='4ee9da',b='639aff',p='bb8aff',r='ff757d',o='ffa351',y='ffdc69',w='e4f6ff',g='93e768',d='36365c',k='191831',m='ff92d1',s='8998c5')
def start():
 global im,D
 im=Image.new('L',(24,24));D=ImageDraw.Draw(im)
def rect(c,*a):D.rectangle(a,ord(c))
def box(c,*a):D.rounded_rectangle(a,2,ord(c))
def dot(c,x,y,r):D.ellipse((x-r,y-r,x+r,y+r),ord(c))
def poly(c,*a):D.polygon(a,ord(c))
def line(c,n,*a):D.line(a,ord(c),n,joint='curve')
def save(name):
 def at(x,y):return chr(im.getpixel((x,y))) if 0<=x<24 and 0<=y<24 else '\0'
 def pixel(x,y):
  c=at(x,y);up=at(x,y-1)
  if c=='\0':
   if up!='\0':c=up;factor=.54
   elif any(at(x+i,y+j)!='\0' for i in (-1,0,1) for j in (-2,-1,0,1)):return '#171633'
   else:return ''
  elif c in 'dk':factor=1
  elif up!=c:factor=1.34
  elif at(x,y+1)!=c or at(x+1,y)!=c:factor=.77
  elif at(x-1,y)!=c:factor=1.13
  else:factor=1
  return '#'+''.join('%02x'%min(255,round(v*factor+max(0,factor-1)*85)) for v in bytes.fromhex(colors[c]))
 paths={}
 for y in range(24):
  x=0
  for c,group in itertools.groupby(pixel(i,y) for i in range(24)):
   n=len(list(group))
   if c:paths[c]=paths.get(c,'')+f'M{x} {y}h{n}v1h-{n}z'
   x+=n
 (out/(name+'.svg')).write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" shape-rendering="crispEdges">\n'+''.join(f'  <path fill="{c}" d="{p}"/>\n' for c,p in paths.items())+'</svg>')
 start()
start()
for y,c in zip([4,10,16],'tby'):box(c,3,y,20,y+2)
save('menu')
line('r',4,5,4,19,18);line('r',4,5,18,19,4);save('close')
for i in [1,-1]:
 box('b',2,4,21,18);rect('d',9,6,19,16);rect('t',4,6,7,16)
 line('y',3,14+i*2,8,14-i*2,11,14+i*2,14);save('sidebar-'+('collapse' if i==1 else 'expand'))
line('t',4,4,8,12,15,20,8);save('chevron-down')
line('t',4,9,4,16,11,9,18);save('chevron-right')
def tick(c):line(c,3,6,11,10,15,18,7)
line('t',4,3,11,9,17,20,5);save('check')
rect('o',5,9,18,19);rect('r',16,4,18,10);poly('r',2,11,11,2,13,2,21,11,18,12,12,7,5,12);rect('d',8,13,12,19);rect('t',14,12,16,15);rect('y',11,16,11,16);save('home')
box('o',2,4,11,13);box('o',2,7,20,18);rect('w',5,8,18,14);poly('y',4,10,21,10,19,19,2,19);rect('o',6,13,11,14);save('folder')
(out/'layers.svg').write_bytes(Path('layers.svg').read_bytes())
for y in [3,12]:
 box('b',3,y,20,y+6);rect('d',5,y+2,18,y+4);rect('t',6,y+2,8,y+4);rect('y',15,y+2,17,y+4)
save('pipeline')
poly('t',3,5,12,2,20,5,19,14,16,17,12,20,7,17,4,13);poly('b',12,4,18,6,17,13,12,18);tick('w');save('shield')
for x,y,c in [(12,4,'t'),(4,12,'p')]:
 box(c,x-2,y-2,x+7,y+7);box('d',x+1,y+1,x+4,y+4)
line('y',3,8,15,15,8);save('link')
for down in [True,False]:
 box('b',3,15,20,19);rect('d',6,15,17,16);rect('t',10,3,13,14)
 poly('t',5,9,18,9,12,15,11,15) if down else poly('t',5,9,18,9,12,3,11,3)
 save('download' if down else 'upload')
line('o',5,13,13,19,19);dot('t',9,9,7);dot('d',9,9,4);line('w',2,6,9,8,6);save('search')
rect('t',3,9,16,12);poly('t',12,4,20,10,20,11,12,17);save('arrow')
for i,c in enumerate('ttbbppss'):
 a=i*math.pi/4;dot(c,round(11.5+8*math.cos(a)),round(11+8*math.sin(a)),2 if i<5 else 1)
save('loader')
def star(c,x,y,r):
 a=r//3;poly(c,x,y-r,x+a,y-a,x+r,y,x+a,y+a,x,y+r,x-a,y+a,x-r,y,x-a,y-a)
star('y',12,11,9);dot('w',12,11,2);save('sparkle')
star('p',9,12,7);star('y',17,6,4);star('t',17,17,3);save('sparkles')
line('s',2,5,16,12,5,19,16,5,16)
for x,y,c in [(5,16,'t'),(12,5,'y'),(18,16,'p')]:dot(c,x,y,3)
save('network')
rect('g',11,9,12,18);box('o',6,17,17,19);poly('g',2,5,8,6,11,9,11,13,6,12,3,9);poly('t',12,12,13,6,17,3,21,3,20,9,16,12);save('sprout')
rect('s',3,10,20,19);rect('p',8,7,15,18)
for x,y in [(5,7),(12,4),(18,7)]:
 rect('w',x-2,y+2,x+2,16);poly('r',x-3,y+2,x,y-2,x+3,y+2);rect('d',x,y+4,x,y+6)
box('d',10,14,14,19);save('castle')
for f,c in [(lambda x:x,'t'),(lambda x:23-x,'w')]:
 line('o',3,f(4),18,f(9),13);poly(c,f(7),13,f(17),3,f(21),2,f(20),6,f(10),16);line('y',3,f(5),11,f(12),18)
save('swords')
poly('g',4,16,4,10,9,5,20,2,19,11,16,16,11,18,6,18);line('t',2,3,20,16,7);save('leaf')
poly('p',2,16,4,7,7,5,17,5,20,7,21,17,18,19,14,15,9,15,5,19,2,18);rect('d',5,9,10,10);rect('d',7,7,8,12);dot('y',15,11,1);dot('t',18,8,1);save('gamepad')
poly('r',2,16,2,11,5,10,8,5,15,5,19,10,21,11,21,16);poly('t',7,10,9,7,14,7,16,10);rect('y',18,12,21,13)
for x in [6,17]:dot('d',x,16,3);dot('w',x,16,1)
save('car')
dot('y',12,11,9);dot('d',12,11,6);line('t',2,12,6,12,11,16,13);save('clock')
box('w',3,5,20,19);rect('r',3,5,20,9)
for x in [7,16]:rect('b',x-1,3,x+1,6)
for x in [6,11,16]:
 for y in [11,15]:rect('p' if x==11 else 's',x,y,x+1,y+1)
save('calendar')
for x,y,c in [(3,3,'t'),(13,3,'p'),(3,12,'b'),(13,12,'o')]:box(c,x,y,x+7,y+6)
save('grid')
for y,c in zip([4,10,16],'tpy'):rect(c,3,y,6,y+2);rect('w',9,y,20,y+2)
save('list')
line('b',3,2,17,6,17,11,12,14,15,12,20);line('t',4,10,13,14,8);line('o',2,6,11,10,7,14,8,17,12,21,10);dot('y',16,4,2);save('run')
dot('y',17,6,3);poly('p',2,18,8,7,16,18);poly('t',7,18,14,5,21,18);poly('w',11,11,14,5,17,11,14,10,13,12);save('mountains')
box('o',4,4,19,20);rect('w',6,6,17,18);box('b',8,2,15,6)
for y in [9,12,15]:rect('s',8,y,15,y)
save('clipboard')
for x,i in [(3,1),(20,-1)]:
 for y,j in [(3,1),(19,-1)]:line('t',3,x+i*5,y,x,y,x,y+j*5)
rect('r',4,10,19,12);save('scan')
poly('y',12,2,19,2,13,9,19,9,7,21,10,13,4,13);save('bolt')
for x,c in [(7,'t'),(16,'p')]:dot(c,x,11,5);dot('d',x,11,2)
line('t',3,9,9,14,13);save('infinity')
for i in range(8):
 a=i*math.pi/4;x=round(12+8*math.cos(a));y=round(11+8*math.sin(a));rect('b',x-1,y-1,x+1,y+1)
dot('b',12,11,7);dot('t',12,11,5);dot('d',12,11,3);save('settings')
box('p',5,13,18,19);rect('t',10,13,13,16);dot('o',12,8,5);box('d',7,3,16,7);rect('d',9,9,9,10);rect('d',14,9,14,10);save('person')
rect('o',10,13,13,20)
for y,r,c in [(16,9,'t'),(12,7,'g'),(8,5,'g')]:poly(c,12-r,y,12,y-7,12+r,y)
save('tree')
for x,h,c in [(2,-3,'g'),(8,3,'y'),(14,-3,'t')]:
 y=6 if h<0 else 3;poly(c,x,y,x+6,y+h,x+6,y+h+13,x,y+13)
line('w',2,4,15,9,10,14,13,19,9);dot('r',15,9,3);dot('w',15,9,1);save('map')
dot('b',12,11,9);rect('w',11,10,13,16);rect('w',11,5,13,7);save('info')
box('w',2,4,21,18);rect('b',4,6,19,16);dot('y',7,9,2);poly('g',4,16,9,11,12,14,16,9,19,13,19,16);save('image')
dot('o',11,11,9);D.ellipse((13,13,23,23),0)
for x,y,c in [(6,10,'r'),(10,6,'y'),(16,8,'t'),(8,15,'p')]:dot(c,x,y,2)
dot('d',13,12,1);save('palette')
poly('w',3,19,4,13,16,2,21,7,9,18);line('y',6,7,15,17,5);line('r',6,16,6,18,4);line('b',6,14,8,15,7);rect('d',3,17,5,19);save('edit')
poly('o',2,18,11,3,13,3,21,18);rect('d',11,8,13,12);rect('d',11,15,13,16);save('alert')
dot('t',12,11,9);tick('d');save('check-round')
poly('t',6,3,8,3,20,11,8,19,6,19);save('play')
for y in [5,11,17]:line('t',2,2,y,5,y+2,8,y-2);rect('w',11,y-1,20,y+1)
save('list-check')
poly('o',3,6,12,2,20,6,20,16,12,20,3,16);poly('r',12,10,20,6,20,16,12,20);poly('y',3,6,12,2,20,6,12,10);line('p',3,7,4,16,8,16,12);rect('w',5,12,8,13);save('package')
for a,c in [(0,'t'),(180,'b')]:D.arc((3,3,20,19),a+5,a+155,ord(c),3)
poly('b',14,9,21,9,21,2);poly('t',2,13,9,13,2,20);save('refresh')
box('r',5,7,18,19);rect('o',3,5,20,7);rect('r',9,2,14,4)
for x in [8,12,16]:rect('d',x,10,x,16)
save('trash')
names=re.findall('symbol id="([^"]+)"',(Path('original.svg')).read_text(encoding='utf8'))
labels='菜单 关闭 收起侧栏 展开侧栏 下拉 确认 首页 项目文件夹 图层 任务管线 安全校验 连接 下载 上传 搜索 前往 加载 星光 智能生成 网络 幼苗 城堡 双剑 绿叶 手柄 汽车 时间 日期 网格 列表 奔跑 山景 剪贴板 扫描 闪电 无限 设置 角色 树木 地图 信息 图片 调色板 编辑 警告 已通过 展开 播放 验收清单 资源包 刷新 删除'.split()
assert len(names)==len(labels)==len(list(out.glob('*.svg')))

from functools import cache
@cache
def read(f):return f.read_text(encoding='utf-8-sig')
def scan(f,seen,hits):
 f=f.resolve()
 if f in seen or not f.is_file() or not f.is_relative_to(web.resolve()):return
 seen.add(f);s=read(f)
 for rel in re.findall(r'(?:\bfrom\s*|import\s*(?:\(\s*)?)["\'](\.[^"\']+)',s):
  p=f.parent/rel
  for file in [p,Path(str(p)+'.tsx'),Path(str(p)+'.ts'),p/'index.ts',p/'index.tsx']:
   if file.is_file():scan(file,seen,hits);break
 keys=set()
 for fragment in re.findall(r'(?:<\w*Icon\s+name=|\bicon(?:=|: ))("[\w-]+"|\{[^}]+\})',s):
  keys.update(re.findall('"([a-z-]+)"',fragment))
 if f.name=='home-dashboard.tsx':keys.update('sprout castle swords leaf layers run mountains shield link clipboard scan download'.split())
 if 'name={mode}' in s:keys.update(['grid','list'])
 if 'projectSections.map' in s:keys.update('grid layers palette play list-check package'.split())
 if 'profileIcon(' in s:keys.update('package person tree layers sparkles grid map'.split())
 if 'profileIcons[' in s:keys.update('sparkle person tree grid bolt layers map folder'.split())
 if 'select-chevron.svg' in s:keys.add('chevron-down')
 if '{tag} ×' in s:keys.add('close')
 if f.name=='stage-navigation.tsx':keys.update(re.findall('"([a-z-]+)"',s.split('const steps =')[1].split('as const')[0]))
 if f.name=='workspace-ui.tsx':keys.update(['check-round','alert','clock','layers'])
 for k in keys.intersection(names):hits.setdefault(k,[]).append(f.relative_to(web.resolve()).as_posix())
routes={}
titles={'app':'首页','studio':'项目列表','library':'素材库','import':'素材导入','settings':'设置','integrations':'MCP 集成','logs':'运行日志','agent':'Agent 工作台','overview':'项目概览','scope':'制作范围','style':'风格','production':'生产','review':'验收','delivery':'交付'}
for f in (web/'app').rglob('page.tsx'):
 if f.parent.name=='[projectId]':continue
 seen=set();hits={}
 scan(f,seen,hits)
 for p in f.parents:
  scan(p/'layout.tsx',seen,hits)
  if p==web/'app':break
 route='/'+f.parent.relative_to(web/'app').as_posix().strip('.')
 routes[titles[f.parent.name]]=[route,hits]
routes={v:routes[v] for v in titles.values()}
data=[dict(id=k,title=l,svg=read(out/(k+'.svg')),pages=[p for p,(_,h) in routes.items() if k in h]) for k,l in zip(names,labels)]
print([(k,len(h)) for k,(_,h) in routes.items()], [i['id'] for i in data if not i['pages']])
old=read(Path('original.svg'))
html=read(Path('catalog.template')).replace('DATA_ICONS',json.dumps(data,ensure_ascii=False)).replace('DATA_ROUTES',json.dumps(routes,ensure_ascii=False)).replace('SPRITE',old[old.index('<symbol'):old.rindex('</symbol>')+9].replace('symbol id="', 'symbol id="original-'))
Path('index.html').write_text(html,encoding='utf8')
