'use strict'
const $=id=>document.getElementById(id), body=document.body, board=$('board'),ctx=board.getContext('2d')
const icon=name=>'<svg aria-hidden="true"><use href="/icons.svg#'+name+'"/></svg>'
const el=(tag,parent,text='')=>{let node=document.createElement(tag);node.textContent=text;parent.append(node);return node}
function button(parent,title,action,symbol){
 const b=el('button',parent,title);b.title=title;b.onclick=action
 if(symbol)b.insertAdjacentHTML('afterbegin',icon(symbol))
 return b
}
for(const b of document.querySelectorAll('[data-icon]'))b.insertAdjacentHTML('afterbegin',icon(b.dataset.icon))
const camera={x:0,y:0,z:1}
let drag,space=false
const world=(x,y)=>[(x-board.width/2-camera.x)/camera.z,(y-board.height/2-camera.y)/camera.z]
const point=e=>{const r=board.getBoundingClientRect();return world(e.clientX-r.left,e.clientY-r.top)}
const hooks={paint(){},info(){},focus:()=>[0,0],key(){},down(){},move(){},up(){},save(){}}
function draw(){
 const {width:w,height:h}=board
 ctx.clearRect(0,0,w,h);ctx.save();ctx.translate(w/2+camera.x,h/2+camera.y);ctx.scale(camera.z,camera.z)
 ctx.imageSmoothingEnabled=false;hooks.paint(ctx);ctx.restore()
 $('percent').textContent=Math.round(camera.z*100)+'%'
}
new ResizeObserver(()=>{board.width=board.clientWidth;board.height=board.clientHeight;draw()}).observe(board)
function zoom(k,x=board.width/2,y=board.height/2){
 const [u,v]=world(x,y)
 camera.z=Math.max(.125,Math.min(16,camera.z*k))
 camera.x=x-board.width/2-u*camera.z;camera.y=y-board.height/2-v*camera.z;draw()
}
board.onwheel=e=>{e.preventDefault();zoom(e.deltaY<0?1.25:.8,e.offsetX,e.offsetY)}
$('plus').onclick=()=>zoom(1.25);$('minus').onclick=()=>zoom(.8)
$('percent').onclick=()=>{const [x,y]=hooks.focus();Object.assign(camera,{x:-x,y:-y,z:1});draw()}
board.onpointerdown=e=>{
 if(drag)return
 if(e.pointerType!=='touch')document.activeElement?.blur()
 board.setPointerCapture(e.pointerId)
 drag={pointer:e.pointerId,...(!space&&e.button===0&&hooks.down(e,point(e))||{pan:true,x:e.clientX-camera.x,y:e.clientY-camera.y})}
}
board.onpointermove=e=>{
 if(drag?.pointer!==e.pointerId)return
 if(drag.pan){camera.x=e.clientX-drag.x;camera.y=e.clientY-drag.y}
 else hooks.move(e,point(e))
 draw()
}
board.onlostpointercapture=e=>{if(drag?.pointer===e.pointerId){hooks.up(drag);drag=null;draw()}}
function panel(id,show=!$(id).classList.contains('open')){
 if(show&&innerWidth<=940)$(id==='left'?'right':'left').classList.remove('open')
 $(id).classList.toggle('open',show);hooks.info();hooks.save()
}
$('assets').onclick=()=>panel('left');$('details').onclick=()=>panel('right')
$('mini').onclick=()=>{$('left').classList.toggle('mini');hooks.save()}
for(const b of document.querySelectorAll('[data-close]'))b.onclick=()=>panel(b.dataset.close,false)
for(const grip of document.querySelectorAll('.resize')){
 const a=grip.parentElement
 grip.onpointerdown=e=>grip.setPointerCapture(e.pointerId)
 grip.onpointermove=e=>{
  if(!grip.hasPointerCapture(e.pointerId))return
  const w=a.id==='left'?e.clientX:innerWidth-e.clientX
  if(w<90){panel(a.id,false);return}
  a.classList.remove('mini');a.style.setProperty('--w',Math.min(360,Math.max(180,w))+'px')
 }
 grip.onlostpointercapture=()=>hooks.save()
}
$('theme').onclick=()=>{body.classList.toggle('light');hooks.save();draw()}
$('focusMode').onclick=$('exit').onclick=()=>body.classList.toggle('focus')
window.onkeydown=e=>{
 if(e.target.matches('textarea,input,select,[contenteditable]')||document.querySelector('dialog[open]'))return
 if(e.key==='Tab'&&!e.shiftKey&&(e.target===body||body.classList.contains('focus'))){e.preventDefault();$('focusMode').click()}
 else if(e.key==='Escape'){body.classList.remove('focus');panel('left',false);panel('right',false)}
 else if(e.key==='f')$('percent').click()
 else if(e.code==='Space'&&e.target===body){e.preventDefault();space=true}
 else hooks.key(e)
}
window.onkeyup=e=>{if(e.code==='Space')space=false}
window.onblur=()=>space=false
const image=async src=>{const img=new Image();img.src=src;await img.decode();return img}
let ready

const sources=[
 ['青瓦暖灯小屋','edb9dee0ff63','3ba69f4a1da4'],['赤焰跑车','dac675224036','ac68bfabdde6'],['星际战机','50391cc04493','b55129eab545'],
 ['灵火祭坛','83ffad10ad6e'],['碧水莲池','d6c5251d4f29'],['伐木斧','0464c2cc061c'],['行走','5c824cafc6fc'],['待机','8b3461ce1c0a']
]
let nodes=[],selection=[],box,marquee=false,commit=()=>{refresh()},snap=n=>Math.round(n)
const selected=()=>nodes.filter(n=>selection.includes(n.id)&&!n.lock&&!n.hide)
const active=()=>selected().at(-1)
function create(src,x,y){
 const img=sources[src].img
 return {id:crypto.randomUUID(),src,x,y,size:img.height===128?320:128,frame:sources[src][2]?1:0,flip:false}
}
function sprite(c,n){
 const img=sources[n.src].img,s=img.height
 c.drawImage(img,n.frame*s,0,s,s,0,0,s,s)
}
function render(c,n){
 const h=n.size/2
 c.save();c.translate(n.x+(n.flip?h:-h),n.y-h);c.scale((n.flip?-1:1)*n.size/sources[n.src].img.height,n.size/sources[n.src].img.height)
 sprite(c,n);c.restore()
}
function outline(c,x,y,w,h){
 const z=camera.z
 c.strokeStyle=body.classList.contains('light')?'#087568':'#65f1de';c.lineWidth=1.5/z
 c.strokeRect(x,y,w,h);c.fillStyle=c.strokeStyle
 for(let a of [x,x+w])for(let b of [y,y+h])c.fillRect(a-3/z,b-3/z,6/z,6/z)
}
function paint(c){
 for(const n of nodes)if(!n.hide)render(c,n)
 for(const n of selected())outline(c,n.x-n.size/2,n.y-n.size/2,n.size,n.size)
 if(box)outline(c,...box)
}
const controls=el('div',$('stage'));controls.className='float';controls.id='actions'
const choose=ids=>{selection=ids;refresh()}
function refresh(){hooks.info();draw()}
function insert(src,[x,y]=world(board.width/2,board.height/2)){
 if(nodes.length>=100){alert('本地原型最多放置 100 个实例');return}
 const n=create(src,snap(x),snap(y));nodes.push(n);selection=[n.id];commit()
 if(innerWidth<=940)panel('left',false)
}
function duplicate(offset=24,save=true){
 if(nodes.length+selected().length>100)return false
 const copies=selected().map(n=>({...structuredClone(n),id:crypto.randomUUID(),x:n.x+offset,y:n.y+offset}))
 nodes.push(...copies);selection=copies.map(n=>n.id);if(save)commit();return true
}
function remove(){const list=selected();nodes=nodes.filter(n=>!list.includes(n));selection=[];commit()}
function flip(){for(const n of selected())n.flip=!n.flip;commit()}
function info(){
 const a=active(),p=$('properties');p.replaceChildren();controls.replaceChildren();controls.hidden=!a
 if(a){
  el('b',p,sources[a.src][0]);el('p',p,'X '+a.x+'   Y '+a.y+' · '+a.size+' px')
  button(controls,'复制',()=>duplicate(),'clipboard');button(controls,'镜像',flip);button(controls,'移除',remove,'trash')
  for(const k of [.5,2])button(p,k===2?'放大一倍':'缩小一半',()=>{a.size=Math.max(16,Math.min(1024,a.size*k));commit()})
 }else el('p',p,'点选素材查看属性')
}
const selectTool=button($('openers'),'框选',()=>{marquee=!marquee;selectTool.classList.toggle('on',marquee)})
Object.assign(hooks,{paint,info,focus:()=>[active()?.x||0,active()?.y||0],
 down(e,[x,y]){
  const n=nodes.findLast(n=>!n.lock&&!n.hide&&Math.abs(x-n.x)<n.size/2&&Math.abs(y-n.y)<n.size/2)
  if(marquee||(!n&&e.shiftKey)){box=[x,y,0,0];return {box:true,x,y}}
  if(!n){choose([]);return}
  if(e.shiftKey)choose(selection.includes(n.id)?selection.filter(id=>id!==n.id):[...selection,n.id])
  else if(!selection.includes(n.id))choose([n.id])
  const copied=e.altKey&&duplicate(0,false)
  return {x,y,copied,orig:selected().map(o=>[o,o.x,o.y])}
 },
 move(e,[x,y]){
  if(drag.box)box=[drag.x,drag.y,x-drag.x,y-drag.y]
  else for(const [o,u,v] of drag.orig){o.x=snap(u+x-drag.x);o.y=snap(v+y-drag.y)}
 },
 up(d){
  if(d.box){const [x,y,w,h]=box;box=null;if(marquee)selectTool.click()
   choose(nodes.filter(n=>!n.hide&&!n.lock&&Math.abs(n.x-x-w/2)<=Math.abs(w/2)&&Math.abs(n.y-y-h/2)<=Math.abs(h/2)).map(n=>n.id))}
  else if(d.copied||d.orig?.some(([n,u,v])=>n.x!==u||n.y!==v))commit()
 },
 key(e){if(e.key==='Delete')remove();if(e.key==='v'&&marquee)selectTool.click()}
})
board.ondragover=e=>e.preventDefault()
board.ondrop=e=>{e.preventDefault();let src=e.dataTransfer.getData('application/x-pf');if(/^[0-7]$/.test(src))insert(+src,point(e))}
ready=Promise.all(sources.map(async s=>s.img=await image('/'+s[1]))).then(()=>{
 sources.forEach(([name,id,vox],i)=>{
  const b=button($('library'),'',()=>insert(i));b.title=name;b.draggable=true
  b.ondragstart=e=>e.dataTransfer.setData('application/x-pf',String(i))
  const thumb=el('canvas',b);thumb.width=thumb.height=sources[i].img.height;sprite(thumb.getContext('2d'),create(i,0,0))
  const text=el('span',b,name);el('div',text,vox?'3D 体素':i>=6?'动画':'2D 精灵')
 })
 nodes=[create(0,0,0)];refresh()
})

const bg=el('div',$('stage'));bg.className='float';bg.id='bg';bg.hidden=true
const bgToggle=button($('openers'),'背景',()=>bg.hidden=!bg.hidden,'grid')
let grid=false,align=false,refURL
const backgrounds=['','radial-gradient(#343d51 1px,transparent 1px) center/18px 18px #0f1320','radial-gradient(#bcc9db 1px,transparent 1px) center/18px 18px #edf2f8','repeating-conic-gradient(#cdd3dc 0 25%,#eff2f8 0 50%) center/24px 24px','url(/scene.webp) center/cover']
function backdrop(i){$('stage').style.background=backgrounds[i];bg.hidden=true}
;['跟随主题','暗色点阵','浅色点阵','透明棋盘','游戏场景'].forEach((s,i)=>button(bg,s,()=>backdrop(i)))
const color=el('input',el('label',bg,'纯色 '));color.type='color';color.oninput=()=>$('stage').style.background=color.value
const file=el('input',bg);file.type='file';file.accept='image/png,image/jpeg,image/webp';file.title='本地参考图'
const note=el('span',bg)
file.onchange=async()=>{
 const f=file.files[0];if(!f)return
 note.textContent='请选择 5 MB 以内的 PNG、JPEG 或 WebP'
 if(f.size>5242880||!['image/png','image/jpeg','image/webp'].includes(f.type))return
 const url=URL.createObjectURL(f)
 try{let img=await image(url);if(img.width*img.height>16000000)throw Error()
 if(refURL)URL.revokeObjectURL(refURL)
 refURL=url;$('stage').style.background='url("'+url+'") center/contain no-repeat';note.textContent='仅供预览';bg.hidden=true
 }catch{URL.revokeObjectURL(url)}
}
button(bg,'网格',e=>{grid=!grid;e.currentTarget.classList.toggle('on',grid);draw()})
button(bg,'8 px 吸附',e=>{align=!align;e.currentTarget.classList.toggle('on',align)})
snap=n=>align?Math.round(n/8)*8:Math.round(n)
hooks.paint=c=>{
 if(grid){
  let [x,y]=world(0,0),[w,h]=world(board.width,board.height),step=camera.z<.5?64:8
  c.fillStyle='#8595ac66'
  for(let u=Math.ceil(x/step)*step;u<w;u+=step)c.fillRect(u,y,1/camera.z,h-y)
  for(let v=Math.ceil(y/step)*step;v<h;v+=step)c.fillRect(x,v,w-x,1/camera.z)
 }
 paint(c)
}

const demoMode=location.search==='?retouch'
const storage=demoMode?'pf-retouch-demo-v1':'pf-lab-v1',past=[],future=[]
const layers=el('div',$('right')),warning=el('small',$('right'))
const undo=button($('history'),'撤销',()=>travel(past,future))
const redo=button($('history'),'重做',()=>travel(future,past))
const snapshot=()=>JSON.stringify(nodes)
let current
function travel(from,to){
 if(!from.length||drag)return
 to.push(current);current=from.pop();nodes=JSON.parse(current);selection=[];refresh();hooks.save()
}
hooks.save=()=>{
 if(!current)return
 try{localStorage.setItem(storage,JSON.stringify({nodes,light:body.classList.contains('light'),
 panels:['left','right'].map(k=>({width:$(k).style.getPropertyValue('--w'),open:$(k).classList.contains('open')})),mini:$('left').classList.contains('mini')}))
 warning.hidden=true}catch{warning.hidden=false;warning.textContent='本地空间不足，草稿未保存'}
}
commit=()=>{
 const next=snapshot()
 if(current&&next!==current){
 past.push(current);future.length=0
 while(past.length>40||past.length>1&&past.join('').length>4000000)past.shift()
 }
 current=next;refresh();hooks.save()
}
function layerInfo(){
 info();undo.disabled=!past.length;redo.disabled=!future.length
 layers.replaceChildren();el('h4',layers,'图层 · '+nodes.length)
 nodes.forEach((n,i)=>{
  const row=el('div',layers);row.className='row'
  const label=button(row,sources[n.src][0],()=>{choose([n.id]);$('percent').click()})
  label.classList.toggle('on',selected().includes(n))
  button(row,n.hide?'显':'隐',()=>{n.hide=!n.hide;commit()})
  button(row,n.lock?'解':'锁',()=>{n.lock=!n.lock;commit()})
  button(row,'↑',()=>{nodes.splice(i,1);nodes.splice(i+1,0,n);commit()}).disabled=n.lock||i===nodes.length-1
  layers.insertBefore(row,layers.children[1]||null)
 })
}
hooks.info=layerInfo
const oldKey=hooks.key
hooks.key=e=>{
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='z'){e.preventDefault();(e.shiftKey?redo:undo).click()}
 else oldKey(e)
}
function restore(){
 try{
 const stored=JSON.parse(localStorage.getItem(storage))
 if(!stored)return
 if(!Array.isArray(stored.nodes)||stored.nodes.length>100||stored.nodes.some(n=>!Number.isInteger(n.src)||!sources[n.src]||![n.x,n.y,n.size,n.frame].every(Number.isFinite)||n.size<1||n.size>1024||typeof n.id!=='string'))throw Error()
 stored.panels.forEach((p,i)=>{
  const a=i?$('right'):$('left')
  if(/^\d{3}px$/.test(p.width))a.style.setProperty('--w',p.width)
  a.classList.toggle('open',!!p.open&&innerWidth>940)
 })
 $('left').classList.toggle('mini',!!stored.mini);body.classList.toggle('light',!!stored.light)
 nodes=stored.nodes
 }catch{warning.hidden=false;warning.textContent='旧草稿无法打开，已回到示例'}
}
ready=ready.then(()=>{warning.hidden=true;restore();current=snapshot();refresh()})


function surface(w,h=w){const c=document.createElement('canvas');c.width=w;c.height=h;return c}
function pixels(c){return Array.from(new Uint32Array(c.getContext('2d').getImageData(0,0,c.width,c.height).data.buffer))}
const rasterCache=new WeakMap()
function raster(data,w){
 if(!rasterCache.has(data)){
 const c=surface(w,data.length/w),bytes=new Uint8ClampedArray(Uint32Array.from(data).buffer)
 c.getContext('2d').putImageData(new ImageData(bytes,w),0,0);rasterCache.set(data,c)
 }
 return rasterCache.get(data)
}
const originalSprite=sprite
sprite=(c,n)=>n.edits?.[n.frame]?c.drawImage(raster(n.edits[n.frame],sources[n.src].img.height),0,0):originalSprite(c,n)
function readFrame(n){
 const c=surface(sources[n.src].img.height);sprite(c.getContext('2d'),n);return pixels(c)
}
const dlg=el('dialog',body),bar=el('div',dlg),palette=el('div',dlg),editBox=el('div',dlg),pad=el('canvas',editBox),foot=el('div',dlg)
for(const row of [bar,palette,foot])row.className='row'
editBox.className='pad'
let edit,tool='铅笔',stroke,mirror=false
const ink=el('input',palette);ink.type='color';ink.value='#ffae42';ink.title='画笔颜色'
const pack=hex=>parseInt('ff'+hex.slice(5,7)+hex.slice(3,5)+hex.slice(1,3),16)
const hex=n=>'#'+[0,8,16].map(s=>((n>>>s)&255).toString(16).padStart(2,'0')).join('')
function repaint(data=edit.data){
 const {w,mask}=edit,c=pad.getContext('2d')
 c.clearRect(0,0,w,w);c.drawImage(raster(data,w),0,0)
 miniature.src=pad.toDataURL();updateStudio();if(mask){c.fillStyle='#17213799';for(let i=0;i<data.length;i++)if(!mask.has(i))c.fillRect(i%w,Math.floor(i/w),1,1)}
}
function line([x,y],[u,v],fn){
 const k=Math.max(1,Math.abs(x-u),Math.abs(y-v))
 for(let i=0;i<=k;i++)fn(Math.round(x+(u-x)*i/k),Math.round(y+(v-y)*i/k))
}
function paintStroke(a,b){
 const {data,w,mask}=edit,col=tool==='橡皮'?0:pack(ink.value),target=data[b[1]*w+b[0]]
 const put=(x,y)=>{const i=y*w+x;if(!mask||mask.has(i))data[i]=col}
 if(tool==='填充'&&target!==col){
  const stack=[b]
  while(stack.length){const [x,y]=stack.pop(),i=y*w+x
   if(x<0||x>=w||y<0||y>=w||data[i]!==target||mask&&!mask.has(i))continue
   put(x,y);stack.push([x-1,y],[x+1,y],[x,y-1],[x,y+1])
  }
 }else if(tool!=='填充')line(a,b,(x,y)=>{put(x,y);if(mirror)put(w-1-x,y)})
 rasterCache.delete(data);repaint()
}
function region(points){
 const path=new Path2D(),w=edit.w
 if(tool==='框选'){
 const [x,y]=points[0],[u,v]=points.at(-1)
 path.rect(Math.min(x,u),Math.min(y,v),Math.abs(u-x)+1,Math.abs(v-y)+1)
 }else{for(const [x,y] of points)path.lineTo(x+.5,y+.5);path.closePath()}
 edit.mask=new Set(edit.data.map((_,i)=>i).filter(i=>pad.getContext('2d').isPointInPath(path,i%w+.5,Math.floor(i/w)+.5)))
 repaint()
}
function pixel(e){const r=pad.getBoundingClientRect(),f=n=>Math.max(0,Math.min(edit.w-1,Math.floor(n*edit.w)))
 return [f((e.clientX-r.x)/r.width),f((e.clientY-r.y)/r.height)]}
pad.onpointerdown=e=>{
 if(stroke)return
 const p=pixel(e)
 if(tool==='取色'){setColor(hex(edit.data[p[1]*edit.w+p[0]]));bar.firstChild.click();return}
 pad.setPointerCapture(e.pointerId);stroke={p,points:[p],before:[...edit.data]}
 if(['框选','套索'].includes(tool))region([p]);else paintStroke(p,p)
}
pad.onpointermove=e=>{
 if(!stroke||!pad.hasPointerCapture(e.pointerId))return
 const p=pixel(e)
 if(['框选','套索'].includes(tool)){stroke.points.push(p);region(stroke.points)}
 else if(tool==='直线'){edit.data=stroke.before.slice();paintStroke(stroke.p,p)}
 else if(tool!=='填充'){paintStroke(stroke.p,p);stroke.p=p}
}
pad.onlostpointercapture=()=>{if(stroke){if(stroke.before.some((v,i)=>edit.data[i]!==v))remember(stroke.before);stroke=null;updateStudio()}}
for(const name of ['铅笔','橡皮','取色','填充','直线','框选','套索']){
 const b=button(bar,name,()=>{tool=name;for(const k of bar.children)k.classList.toggle('on',k===b)})
 if(name===tool)b.className='on'
}
button(palette,'镜像',e=>{mirror=!mirror;e.currentTarget.classList.toggle('on',mirror)})
button(palette,'清除选区',()=>{edit.mask=null;repaint()})
button(foot,'撤销笔画',()=>{if(edit.back.length){edit.data=edit.back.pop();repaint()}})
button(foot,'放弃',()=>dlg.close())
button(foot,'应用修改',()=>{
 if(edit.apply){try{edit.apply(edit.data)}catch(err){alert(err.message);return}}
 else (edit.n.edits??={})[edit.n.frame]=edit.data
 dlg.close();commit()
}).className='primary'
function openEdit(n,data=readFrame(n),w=sources[n.src].img.height,apply){
 edit={n,w,data,apply,back:[],forward:[],initial:data.slice()};pad.width=pad.height=w
 prepareStudio();dlg.showModal();repaint();fitPad()
}

let editActive=()=>{let n=active();if(n&&!sources[n.src][2])openEdit(n)}
board.ondblclick=()=>editActive()
hooks.info=()=>{layerInfo();if(active()&&!sources[active().src][2])button(controls,'精修',editActive,'edit')}


const request=el('div',dlg),cmd=el('input',request),feed=el('details',$('right'))
el('summary',feed,'模拟修改历史')
request.className='row';cmd.placeholder='暖色 / 冷色 / 提亮 / 镜像';cmd.setAttribute('aria-label','模拟指令')
const cat=el('img',request);cat.src='/mark.svg';cat.width=30;cat.alt='模拟处理中';cat.hidden=true
const composer=document.querySelector('#prompt textarea')
composer.placeholder='选中 2D 或动画，试试「暖色」…'
function simulate(text,data,w,mask){
 const out=data.slice(),ids=mask?[...mask]:data.map((_,i)=>i)
 const xs=ids.map(i=>i%w),axis=Math.min(...xs)+Math.max(...xs)
 for(const i of ids){
 const color=data[i],a=color>>>24
 if(text.includes('镜像')){
 const j=i-i%w+axis-i%w
 if(!mask||mask.has(j))out[i]=data[j]
 }else if(a){
 const shift=text.includes('暖')?[36,8,-24]:/[冷冰]/.test(text)?[-28,8,40]:[32,32,32]
 out[i]=shift.reduce((s,d,k)=>s+Math.max(0,Math.min(255,((color>>>(k*8))&255)+d))*256**k,a*16777216)
 }
 }
 return out
}
function cancel(){
 if(!edit)return
 edit.original=false;clearTimeout(edit.timer);edit.pending=null;edit.answer=null;cat.hidden=true
 for(const n of [bar,palette,foot,editBox])n.inert=false
 cmd.disabled=false;go.hidden=false;discard.hidden=accept.hidden=compare.hidden=true
 repaint()
}
function generate(){
 if(!edit||edit.pending||edit.answer)return
 const q=cmd.value.trim()
 if(!/暖|冷|冰|提亮|镜像/.test(q)){cmd.setCustomValidity('原型仅模拟暖色、冷色、提亮和镜像');cmd.reportValidity();return}
 const session=edit
 session.pending=q
 for(const n of [bar,palette,foot,editBox])n.inert=true
 cmd.disabled=true;go.hidden=true;discard.hidden=cat.hidden=false
 session.timer=setTimeout(()=>{
 if(!dlg.open||edit!==session||!session.pending)return
 compare.textContent="看原图";session.answer=simulate(q,session.data,session.w,session.mask);repaint(session.answer)
 cat.hidden=true;accept.hidden=compare.hidden=false
 },900)
}
cmd.oninput=()=>cmd.setCustomValidity('')
const go=button(request,'模拟 AI',generate,'sparkles')
const discard=button(request,'取消',cancel),compare=button(request,'对照',()=>{edit.original=!edit.original;compare.textContent=edit.original?"看效果":"看原图";repaint(edit.original?edit.data:edit.answer)})
const accept=button(request,'采用到草稿',()=>{
 remember(edit.data);edit.data=edit.answer
 el('p',feed,sources[edit.n.src][0]+' · '+edit.pending);cancel()
})
accept.className='primary'
const beginEdit=openEdit
openEdit=(...args)=>{beginEdit(...args);cmd.value=composer.value;cmd.setCustomValidity('');request.hidden=!!edit.apply;cancel()}
dlg.onclose=()=>{if(dlg.open)return;if(edit)clearTimeout(edit.timer);stroke=null;edit=null}
const send=button($('send'),'模拟',()=>{
 if(!active()||sources[active().src][2]){panel('left',true);return}
 editActive();if(composer.value)generate()
},'sparkles')
send.className='primary'
composer.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send.click()}}


const timeline=el('div',$('stage'));timeline.id='timeline';timeline.className='float'
let playing=null,onion=false
const count=n=>n.durations?.length||sources[n.src].img.width/sources[n.src].img.height
function stop(){clearTimeout(playing);playing=null}
function tick(n){
 stop()
 if(document.hidden||active()!==n||dlg.open)return
 playing=setTimeout(()=>{if(n!==active()||dlg.open){stop();return}
 n.frame=(n.frame+1)%count(n);tick(n);strip(n);draw()},n.durations?.[n.frame]||180)
}
function duplicateFrame(n,drop){
 if(drop&&count(n)<=1||!drop&&count(n)>=24)return
 const frames=Array.from({length:count(n)},(_,frame)=>readFrame({...n,frame}))
 const delays=n.durations||frames.map(()=>180)
 if(drop){frames.splice(n.frame,1);delays.splice(n.frame,1);n.frame=Math.min(n.frame,frames.length-1)}
 else{frames.splice(n.frame+1,0,frames[n.frame].slice());delays.splice(n.frame+1,0,delays[n.frame]);n.frame++}
 n.edits=frames;n.durations=delays;commit()
}
function strip(n){
 timeline.replaceChildren();timeline.hidden=!n||n.src<6
 if(timeline.hidden)return
 button(timeline,playing?'暂停':'播放',()=>{if(playing)stop();else tick(n);strip(n)})
 button(timeline,'‹',()=>{stop();n.frame=(n.frame+count(n)-1)%count(n);refresh()})
 el('span',timeline,(n.frame+1)+' / '+count(n))
 button(timeline,'›',()=>{stop();n.frame=(n.frame+1)%count(n);refresh()})
 button(timeline,'洋葱皮',()=>{onion=!onion;refresh()}).classList.toggle('on',onion)
 button(timeline,'复制帧',()=>duplicateFrame(n,false)).disabled=count(n)>=24
 button(timeline,'删帧',()=>duplicateFrame(n,true)).disabled=count(n)<=1
 let duration=el('input',timeline);duration.type='number';duration.title='帧时长 ms';duration.value=n.durations?.[n.frame]||180
 duration.onchange=()=>{(n.durations??=Array(count(n)).fill(180))[n.frame]=Math.min(2000,Math.max(40,Math.round(+duration.value)));commit()}
 el('span',timeline,'ms')
}
const paintScene=hooks.paint,editInfo=hooks.info
hooks.paint=c=>{
 paintScene(c);const n=active()
 if(onion&&n?.src>=6&&count(n)>1&&!playing){c.globalAlpha=.25;render(c,{...n,frame:(n.frame+count(n)-1)%count(n)});c.globalAlpha=1}
}
hooks.info=()=>{stop();editInfo();strip(active())}
document.addEventListener('visibilitychange',()=>{if(document.hidden){stop();strip(active())}})
ready=ready.then(refresh)

function parseVox(buffer){
 const v=new DataView(buffer),num=i=>v.getUint32(i,true)
 if(num(0)!==0x20584f56||num(20)!==0x455a4953||[32,36,40].some(i=>num(i)!==48)||num(44)!==0x495a5958)throw Error('仅支持原型内置 VOX')
 const count=num(56),p=60+count*4
 if(num(p)!==0x41424752)throw Error('缺少调色板')
 const vox={}
 for(let i=60;i<p;i+=4){
 const [x,y,z,k]=new Uint8Array(buffer,i,4)
 vox[x+y*48+z*2304]=num(p+12+(k-1)*4)
 }
 return vox
}
function encodeVox(vox){
 const list=Object.entries(vox).filter(([,col])=>col),colors=[...new Set(list.map(([,c])=>c))]
 if(!list.length||colors.length>255)throw Error('需要非空模型，最多 255 色')
 const size=list.length*4,buf=new ArrayBuffer(60+size+1036),v=new DataView(buf)
 function write(offset,...values){values.forEach((val,i)=>v.setUint32(offset+i*4,val,true))}
 write(0,0x20584f56,150,0x4e49414d,0,buf.byteLength-20,0x455a4953,12,0,48,48,48,0x495a5958,size+4,0,list.length)
 list.forEach(([key,col],i)=>write(60+i*4,key%48+(Math.floor(key/48)%48)*256+Math.floor(key/2304)*65536+(colors.indexOf(col)+1)*16777216))
 write(60+size,0x41424752,1024,0,...colors)
 return buf
}
const model=n=>({...sources[n.src].volume,...n.delta})
const projection=new WeakMap()
function project(n){
 let cache=projection.get(n.delta)
 if(!cache)projection.set(n.delta,cache=[])
 if(cache[n.frame])return cache[n.frame]
 const angle=(n.frame-1)*Math.PI/4,cs=Math.cos(angle),sn=Math.sin(angle),c=surface(128),g=c.getContext('2d')
 const points=[]
 for(let [k,col] of Object.entries(model(n))){
 if(!col)continue
 const x=k%48-24,y=Math.floor(k/48)%48-24,z=Math.floor(k/2304),depth=x*sn+y*cs
 points.push([depth+z*.5,Math.round(64+1.8*(x*cs-y*sn)),Math.round(99+.8*depth-1.6*z),col])
 }
 points.sort((a,b)=>a[0]-b[0])
 for(let [,x,y,col] of points){g.fillStyle=hex(col);g.fillRect(x,y,3,3);g.fillStyle='#090e2344';g.fillRect(x,y+2,3,1)}
 return cache[n.frame]=c
}
const flatSprite=sprite
sprite=(c,n)=>n.delta?c.drawImage(project(n),0,0):flatSprite(c,n)
function slice(n,z){const m=model(n);return Array.from({length:2304},(_,i)=>m[i+z*2304]||0)}
function editSlice(n,z){
 openEdit(n,slice(n,z),48,data=>{
 const delta={...n.delta}
 data.forEach((color,i)=>{const k=i+2304*z;if((sources[n.src].volume[k]||0)===color)delete delta[k];else delta[k]=color})
 encodeVox({...sources[n.src].volume,...delta})
 n.delta=delta
 })
}
let level=12
const updateStrip=strip
strip=n=>{
 updateStrip(n)
 if(!n||n.src>2)return
 timeline.hidden=false
 for(let i=0;i<8;i++)button(timeline,i*45+'°',()=>{n.frame=i;commit()}).classList.toggle('on',i===n.frame)
}
editActive=()=>{const n=active();if(n)n.src<3?editSlice(n,level):openEdit(n)}
const priorInfo=hooks.info
hooks.info=()=>{
 priorInfo();const n=active();if(!n||n.src>2)return
 const z=el('label',$('properties'),'切片 Z ')
 const slider=el('input',z);slider.type='range';slider.min=0;slider.max=47;slider.value=level
 const b=button(controls,'切片 '+level,editActive)
 slider.oninput=()=>{level=+slider.value;b.textContent='切片 '+level}
 el('p',$('properties'),'48³ · 修改后使用软件投影预览')
}
ready=Promise.all([ready,...sources.slice(0,3).map(async s=>{s.volume=parseVox(await (await fetch('/'+s[2])).arrayBuffer())})]).then(refresh)

function composite(list){
 const visible=list.filter(n=>!n.hide)
 if(!visible.length)throw Error('没有可见素材')
 function bounds(axis){return [Math.floor(Math.min(...visible.map(n=>n[axis]-n.size/2))),Math.ceil(Math.max(...visible.map(n=>n[axis]+n.size/2)))]}
 const [x,x1]=bounds('x'),[y,y1]=bounds('y'),w=x1-x,h=y1-y
 if(!Number.isSafeInteger(w*h)||Math.max(w,h)>8192||w*h>16000000||w*h<1)throw Error('画布范围过大，请靠拢素材或分组导出')
 const c=surface(w,h),g=c.getContext('2d')
 g.imageSmoothingEnabled=false;g.translate(-x,-y);for(const n of visible)render(g,n)
 return c
}
function download(data,name){
 const url=URL.createObjectURL(data),a=el('a',body)
 a.download=name;a.href=url;a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function exportStrip(n){
 const s=sources[n.src].img.height,c=surface(s*count(n),s),g=c.getContext('2d')
 for(let frame=0;frame<count(n);frame++){sprite(g,{...n,frame});g.translate(s,0)}
 return c
}
const menu=el('dialog',body)
function showDelivery(){
 menu.replaceChildren();el('h3',menu,'导出作品')
 const hint=el('p',menu,'排除背景和辅助线，动画取当前帧。')
 const choice=(name,file,fn)=>button(menu,name,()=>{
 try{
 const result=fn()
 if(result instanceof ArrayBuffer)download(new Blob([result]),file)
 else result.toBlob(blob=>{if(blob)download(blob,file)})
 menu.close()
 }catch(e){hint.textContent=e.message}
 },'download')
 choice('全部可见图层 · PNG','scene.png',()=>composite(nodes))
 const list=selected(),n=active()
 if(n)choice('选中区域 · PNG','selection.png',()=>composite(list))
 if(list.length===1){
  if(n.src<=2)choice('原尺寸模型 · VOX','asset.vox',()=>encodeVox(model(n)))
  if(n.src>=6)choice('原尺寸帧带 · PNG','strip.png',()=>exportStrip(n))
  choice('原尺寸当前帧 · PNG','frame.png',()=>{const c=surface(sources[n.src].img.height);sprite(c.getContext('2d'),n);return c})
  el('p',menu,'原尺寸保留素材本身，不含场景缩放或翻转。')
 }
 button(menu,'返回画布',()=>menu.close());menu.showModal()
}
button($('delivery'),'导出',showDelivery,'download').className='primary'

// Compact screens keep tools reachable without fixed side columns.
selectTool.insertAdjacentHTML('afterbegin',icon('scan'))
$('assets').title='素材'
$('details').title='图层与属性'
composer.placeholder='局部修改，如「暖色」'
for(const b of document.querySelectorAll('button[title]'))b.setAttribute('aria-label',b.title)
const intro=el('div',$('stage'),'拖动素材移动 · 双击编辑 · 滚轮缩放')
intro.id='intro';intro.className='float'
const starting=hooks.info
hooks.info=()=>{
 starting()
 intro.hidden=!!active()||nodes.length!==1
 const a=active()
 if(a){
 const pos=el('span',controls,sources[a.src][0]);controls.prepend(pos)
 if(a.src<=2){
  const change=el('input',controls);change.type='number';change.min=0;change.max=47;change.title='切片高度 Z';change.value=level
  change.onchange=()=>{level=Math.max(0,Math.min(47,Math.round(+change.value)));refresh()}
 }
 }
}
const oldPanel=panel
panel=(id,show)=>{bg.hidden=true;oldPanel(id,show)}
document.addEventListener('pointerdown',e=>{if(!bg.contains(e.target)&&!bgToggle.contains(e.target))bg.hidden=true})
const collapse=button($('prompt'),'收起',()=>{$('prompt').classList.add('small')},'chevron-down')
collapse.className='collapse'
$('prompt').onclick=e=>{if($('prompt').classList.contains('small')&&!collapse.contains(e.target)){$('prompt').classList.remove('small');composer.focus()}}
const reopen=button($('prompt'),'指令',()=>{},'sparkles');reopen.className='reopen'
const keyboard=hooks.key
hooks.key=e=>{
 if(e.key==='Escape'){choose([]);bg.hidden=true;if(marquee)selectTool.click()}
 else keyboard(e)
}
window.addEventListener('resize',()=>{if(innerWidth<=940&&$('right').classList.contains('open'))panel('left',false)})
ready=ready.then(refresh)


// Focus mode keeps the entire composition visible, without changing the document.
const ordinaryView=$('focusMode').onclick
$('focusMode').onclick=$('exit').onclick=()=>{
 ordinaryView()
 if(body.classList.contains('focus'))$('exit').focus()
}
board.addEventListener('pointercancel',()=>{
 if(drag?.orig){
  for(const [node,x,y] of drag.orig)Object.assign(node,{x,y})
  if(drag.copied){nodes=JSON.parse(current);selection=[]}
 }
 drag=null;box=null;refresh()
})

// Focused pixel workspace. Keep the document isolated until Apply.
dlg.className='retouch'
dlg.setAttribute('aria-label','像素精修')
const head=el('div',dlg), title=el('div',head), titleText=el('b',title), meta=el('span',title)
head.className='rt-head'
title.insertAdjacentHTML('afterbegin','<img width="28" src="/mark.svg" alt="">')
const [backBtn,leave,applyBtn]=foot.children
head.append(foot)
const stage=el('div',dlg),desk=el('div',stage),zoomTools=el('div',stage),readout=el('div',stage)
stage.className='rt-stage';desk.className='rt-desk';zoomTools.className='rt-zoom';readout.className='rt-readout'
desk.append(editBox)
const inspector=el('div',dlg),heading=el('b',inspector,'画笔颜色'),colorRow=el('div',inspector)
inspector.className='rt-panel';colorRow.className='rt-color';heading.insertAdjacentHTML('afterbegin',icon('palette'))
colorRow.append(ink)
const value=el('input',colorRow)
value.maxLength=7;value.setAttribute('aria-label','十六进制颜色')
const paletteTitle=el('b',inspector,'素材色板'),chips=el('div',inspector)
chips.className='rt-chips'
inspector.append(palette)
bar.classList.add('rt-tools');palette.classList.add('rt-options')
request.classList.add('rt-request')
const keys='beiglmq'
Array.from(bar.children).forEach((b,i)=>{
 b.setAttribute('aria-label',b.textContent)
 el('kbd',b,keys[i].toUpperCase())
 b.addEventListener('click',()=>{updateStudio()})
})
const redoStroke=button(foot,'重做',()=>travelStroke(edit.forward,edit.back))
foot.insertBefore(redoStroke,leave)
backBtn.textContent='撤销';backBtn.onclick=()=>travelStroke(edit.back,edit.forward)
function remember(data){
 edit.forward.length=0;edit.back.push(data)
 if(edit.back.length>32)edit.back.shift()
}
function travelStroke(from,to){
 if(!from.length||stroke)return
 to.push(edit.data);edit.data=from.pop();repaint()
}
function updateStudio(){
 if(!edit)return
 backBtn.disabled=!edit.back.length;redoStroke.disabled=!edit.forward.length
 palette.lastChild.disabled=!edit.mask
 readout.textContent=tool+'   ·   '+(edit.mask?'已选 '+edit.mask.size+' px':edit.w+' × '+edit.w+' px')+(edit.initial.some((v,i)=>edit.data[i]!==v)?'   ·   未应用':'')
}
function setColor(color){
 ink.value=color;colorRow.style.setProperty("--ink-color",ink.value);value.value=ink.value.toUpperCase()
 for(const chip of chips.children)chip.classList.toggle('picked',chip.title===ink.value)
}
ink.oninput=()=>setColor(ink.value)
value.onchange=()=>setColor(/^#?[0-9a-f]{6}$/i.test(value.value)?'#'+value.value.slice(-6):ink.value)
let magnification=1
function fitPad(){
 if(!edit||!dlg.open)return
 const side=Math.max(1,Math.floor((Math.min(desk.clientWidth,desk.clientHeight)-24)/edit.w*magnification))*edit.w
 editBox.style.width=side+'px'
 editBox.style.setProperty('--step',side/edit.w+'px')
 scaleText.textContent=Math.round(magnification*100)+'%'
 desk.scrollLeft=(desk.scrollWidth-desk.clientWidth)/2
 desk.scrollTop=(desk.scrollHeight-desk.clientHeight)/2
}
const gridBtn=button(zoomTools,'网格',()=>{gridBtn.classList.toggle('on',editBox.classList.toggle('pixel-grid'))},'grid')
button(zoomTools,'−',()=>{magnification=Math.max(.5,magnification/1.5);fitPad()})
const scaleText=button(zoomTools,'100%',()=>{magnification=1;fitPad()})
scaleText.title='适应窗口'
button(zoomTools,'＋',()=>{magnification=Math.min(4,magnification*1.5);fitPad()})
new ResizeObserver(fitPad).observe(desk)
function prepareStudio(){
 const {n,w,apply,initial}=edit
 titleText.textContent=sources[n.src][0]
 meta.textContent=apply?'切片 Z '+level:n.src>=6?'第 '+(n.frame+1)+' 帧':'像素精修'
 magnification=1;request.hidden=!!apply
 chips.replaceChildren()
 const freq=new Map()
 for(const pixel of initial)if(pixel>>>24)freq.set(pixel,(freq.get(pixel)||0)+1)
 for(const [pixel] of [...freq].sort((a,b)=>b[1]-a[1]).slice(0,24)){
  const color=hex(pixel)
  const b=button(chips,'',()=>{setColor(color);if(['取色','橡皮'].includes(tool))bar.firstChild.click()})
  b.title=color;b.setAttribute('aria-label',color);b.style.background=color
 }
 paletteTitle.textContent='素材色板 · '+chips.childElementCount
 setColor(ink.value);bar.firstChild.click()
}
dlg.addEventListener('keydown',e=>{
 if(!edit||edit.pending||e.target.matches('input')||stroke)return
 const k=e.key.toLowerCase()
 if((e.metaKey||e.ctrlKey)&&k==='z'){e.preventDefault();(e.shiftKey?redoStroke:backBtn).click()}
 else if(!e.metaKey&&!e.ctrlKey&&keys.includes(k))bar.children[keys.indexOf(k)].click()
})
function leaveEdit(){
 if(edit.pending){cancel();return}
 if(!edit.initial.some((v,i)=>v!==edit.data[i])||confirm('放弃这次精修，返回画布？'))dlg.close()
}
leave.onclick=leaveEdit
dlg.oncancel=e=>{e.preventDefault();leaveEdit()}

const navigatorBox=el('div',inspector),miniature=el('img',navigatorBox)
navigatorBox.className='rt-preview'
miniature.alt='原始像素预览'
const nativeSize=el('span',navigatorBox,'原尺寸')
ink.setAttribute('aria-label','画笔颜色')
ink.tabIndex=-1
const swatchButton=button(colorRow,'',()=>ink.click())
swatchButton.title='自定义画笔颜色'
swatchButton.setAttribute('aria-label',swatchButton.title)
if(ink.type!=='color'){
 swatchButton.onclick=()=>{
  const c=prompt('输入六位十六进制颜色',ink.value)
  if(c&&/^#?[0-9a-f]{6}$/i.test(c))setColor('#'+c.slice(-6).toLowerCase())
 }
}

if(demoMode)ready=ready.then(()=>{
 let sample=nodes.find(n=>n.src===3&&!n.hide&&!n.lock)
 if(!sample){
  sample=create(3,0,0);sample.size=256;nodes=[sample];current=snapshot()
 }
 choose([sample.id]);editActive()
})
