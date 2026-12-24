const cv=document.querySelector('canvas'),c=cv.getContext('2d'),atlas=new Image(),K={},mouse={x:880,y:360}
const floors='遗忘地窖 白骨回廊 腐毒水道 熔炉要塞 霜封礼拜堂 沉默书库 血月庭院 悬空钟楼 虚空王座 终焉圣殿'.split(' ')
const bosses='狱卒格伦 骸骨公爵 腐沼蛛后 铸火巨像 寒霜修女 盲眼贤者 血月伯爵 断翼骑士 虚无先知 深渊之王·莫德雷克'.split(' ')
const attacks='锁链拉拽 骨牢 毒网 岩浆锤击 冰环 符文禁锢 蝠群 俯冲 重力井 晶簇重劈'.split(' ')
const ults='回旋斧 亡灵召集 酸雨 火浪 暴雪 星陨 血刃风暴 雷枪阵 虚空射线 灭世雷暴'.split(' ')
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),ang=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x),tau=2*Math.PI,cap=(v,a,b)=>Math.min(b,Math.max(a,v))
const checkpoint='abyssBlade.v1',cold='#5fe4ff',gold='#ffd580',pink='#ff588d'
let p,l,r,base,t,mode,enemies,shots,fx,marks,trap,held,block,combo,lastSwing,chestOpen,toast,until,audio,shake,muted=false,stage,clock=0
const names=['剑击','格挡','闪避','火球','冰锥','雷击','圣剑','黑洞'],bindings=['LMB','RMB','空格','Q','E','R','F','1'],cool=[.31,0,1.25,1.4,3,4,6,9],costs=[0,0,0,10,18,22,28,35]
function tone(freq,d=.12){
 if(!audio||muted)return
 let o=audio.createOscillator(),g=audio.createGain(),s=audio.currentTime
 o.type='triangle';o.frequency.value=freq;o.frequency.exponentialRampToValueAtTime(freq*.2,s+d);g.gain.value=.105;g.gain.exponentialRampToValueAtTime(.001,s+d);o.connect(g).connect(audio.destination);o.start();o.stop(s+d)
}
function notice(s){toast=s;until=t+2.1}
function save(){try{localStorage.setItem(checkpoint,JSON.stringify({l,p}))}catch{}}
function begin(fresh=false){
 let data
 try{if(!fresh)data=JSON.parse(localStorage.getItem(checkpoint))}catch{}
 p=data?.p||{hp:240,max:240,mp:110,st:100,atk:31,mag:40,lv:1,xp:0,g:0,red:3,blue:2,sword:0,book:0}
 l=data?.l||0;r=0;enter();save()
}
function addEnemy(i,x,y,boss=false){
 let hp=boss?580+190*l:65+13*l+12*(i%3)
 enemies.push({x,y,id:boss?base+12:21+i%12*5,boss,hp,max:hp,cd:.9+Math.random(),a:Math.PI,phase:1,round:0,range:!boss&&[2,4,8,11].includes(i%12)})
}
function enter(){
 base=81+23*l;t=0;mode='play';shake=0;combo=0;lastSwing=-1;held=block=chestOpen=false
 Object.assign(p,{x:515,y:444,a:0,walk:false,stride:0,side:1,view:"e",cd:Array(8).fill(0),inv:0,dash:0,act:0,slow:0})
 enemies=[];marks=[];fx=[];shots=[]
 if(r===2)addEnemy(0,815,320,true)
 else for(let i=0;i<3+r+Math.floor(l/4);i++){
  let [x,y]=[[805,335],[324,299],[962,460],[664,248],[220,455],[1050,325]][i]
  addEnemy(l+r*2+i,x,y)
 }
 trap={x:685+Math.round(Math.sin(l+r)*140),y:355+r*40,next:3}
 notice(r===2?bosses[l]:'清除守卫，开启北门')
 makeStage()
}
function change(next){mode=next;held=block=false}
function bound(o){
 o.y=cap(o.y,205,573)
 let margin=134+Math.max(0,Math.abs(o.y-390)-105)*1.25
 o.x=cap(o.x,margin,1280-margin)
}
function move(o,a,d){o.x+=Math.cos(a)*d;o.y+=Math.sin(a)*d;bound(o)}
function effect(id,o,size=94,color=cold,life=.44,extra={}){
 fx.push({id,x:o.x,y:o.y,size,color,life,start:t,...extra})
}
function hurt(e,d){
 if(e.hp<=0)return
 d=Math.round(d);e.hp-=d;e.hit=t+.1
 effect(383,e,46,gold,.2);effect(0,e,0,gold,.56,{label:d})
 if(e.hp>0)return
 effect(e.id+(e.boss?7:4),e,e.boss?190:84,pink,.58)
 p.g+=e.boss?110:10+l*2;p.xp+=e.boss?65:18;p.mp=Math.min(110,p.mp+6)
 if(p.xp>=100){p.lv++;p.xp-=100;p.atk+=3;p.mag+=4;p.max+=15;p.hp=Math.min(p.hp+50,p.max);effect(388,p,140,gold);notice('等级提升  Lv.'+p.lv)}
 if(e.boss){p.red++;p.blue++}
}
function damage(n){
 if(p.inv>t)return
 if(block&&p.st>=12){p.st-=12;effect(364,p);tone(860);return}
 p.hp=Math.max(0,p.hp-n);p.inv=t+.46;shake=6;effect(382,p,80,pink);tone(85,.21)
 if(!p.hp)change('dead')
}
function ball(o,a,s,id,d,bad=false){
 shots.push({x:o.x,y:o.y,a,s,id,d,bad,end:t+2.4})
}
function area(o,rad,d,freeze=0){
 for(let e of enemies)if(dist(e,o)<rad+(e.boss?48:20)){
  hurt(e,d);if(freeze)e.ice=t+freeze
 }
}
function aim(){return ang(p,mouse)}
function ability(i){
 if(mode!=='play'||p.cd[i]>t||p.dash>t||block)return
 if(p.mp<costs[i]){notice('魔力不足 · 按 3 补充');return}
 if(i===2&&p.st<28)return
 p.mp-=costs[i];p.a=aim();p.cd[i]=t+cool[i];p.act=t+.32;p.action=11
 let a=p.a,spot={x:mouse.x,y:mouse.y}
 if(i===0){
  combo=t-lastSwing<.72?(combo+1)%3:0;lastSwing=t;p.action=3+combo
  effect(360+combo,p,209,cold,.26,{a,slash:true})
  for(let e of enemies)if(dist(p,e)<135+(e.boss?50:0)&&Math.cos(ang(p,e)-a)>-.2){hurt(e,p.atk*(combo===2?1.8:1));p.mp=Math.min(110,p.mp+9);shake=3}
  tone(270+combo*50);return
 }
 if(i===2){
  let x=+!!K.KeyD-!!K.KeyA,y=+!!K.KeyS-!!K.KeyW
  p.da=x||y?Math.atan2(y,x):a;p.a=p.da;p.dash=t+.18;p.inv=t+.32;p.st-=28;p.action=9;effect(368,p);return
 }
 tone(510+i*55,.32);effect(369,p,115,gold)
 if(i===3)ball(p,a,560,371,p.mag*1.6)
 if(i===4)for(let j=-2;j<=2;j++)ball(p,a+j*.2,520,373,p.mag)
 if(i===5){
  let prev=p
  for(let e of [...enemies].sort((a,b)=>dist(spot,a)-dist(spot,b)).slice(0,4)){
   effect(375,e,110,'#c79aff',.45,{from:{x:prev.x,y:prev.y}});hurt(e,p.mag*1.65);prev=e
  }
 }
 if(i===6){p.action=13;effect(376,spot,250,gold,.78);area(spot,154,p.mag*3+p.atk);shake=8}
 if(i===7)effect(377,spot,276,'#b77aff',3,{well:true})
}
function telegraph(o,rad,delay,id,n,kind=''){
 marks.push({x:o.x,y:o.y,rad,start:t,end:t+delay,id,n,kind})
}
function guard(e,dt){
 let boss=e.boss,d=dist(e,p),a=ang(e,p)
 if(e.ice>t){e.walk=false;return}
 if(!(e.act>t))e.a=a
 e.cd-=dt
 if(boss&&e.phase===1&&e.hp<=e.max*.5){
  e.phase=2;effect(393,e,275,pink);notice('守护者狂暴 · '+ults[l]);e.cd=.5
  addEnemy(l,320,295);addEnemy(l+2,955,470)
 }
 let reach=boss?215:e.range?310:60
 const ox=e.x,oy=e.y
 if(d>reach)move(e,a,dt*(boss?80:65+l*3))
 gait(e,ox,oy,boss?22:12)
 for(let m of enemies)if(m!==e&&dist(m,e)<(boss||m.boss?94:45))move(e,ang(m,e),dt*40)
 if(e.cd>0||d>(boss?650:reach+12))return
 e.act=t+.48;e.cd=boss?(e.phase===2?1.65:2.25):1.6
 if(!boss){
  if(e.range)ball(e,a,235,399,11+l,true)
  else telegraph(e,82,.54,382,15+l)
  return
 }
 let special=e.round++%2===0
 e.skill=special?3:4
 let id=base+(special?20:21),n=24+l*2
 notice(special?attacks[l]:ults[l])
 if(special){
  telegraph(p,100,.9,id,n,['pull','slow','poison','fire','slow','slow','blood','dash','pull','fire'][l])
  if(l===7)e.land={x:p.x,y:p.y,end:t+.9}
 }else{
  const count=[6,3,4,8,5,6,10,5,7,9][l]
  for(let j=0;j<count;j++){
   let b=j*tau/count+a
   if(l%3===0)ball(e,b,190+l*9,397+l%8,n,true)
   else telegraph({x:p.x+(j?Math.cos(b)*148:0),y:p.y+(j?Math.sin(b)*110:0)},75,.88+j*.09,id,n)
  }
  if(l===1&&enemies.length<6)addEnemy(0,630,250)
 }
 if(e.phase===2)for(let i=-1;i<=1;i++)ball(e,a+i*.24,255,399,17+l,true)
}
function gait(o,ox,oy,pixels){
 const distance=Math.hypot(o.x-ox,o.y-oy)
 o.walk=distance>.01
 o.stride=o.walk?(o.stride||0)+distance/pixels:0
}
function tick(dt){
 if(mode!=='play')return
 t+=dt;shake=Math.max(0,shake-dt*30)
 let x=+!!K.KeyD-!!K.KeyA,y=+!!K.KeyS-!!K.KeyW
 const ox=p.x,oy=p.y
 if(!block)p.st=Math.min(100,p.st+dt*18)
 p.mp=Math.min(110,p.mp+dt*4)
 if(p.dash>t)move(p,p.da,dt*830)
 else if(x||y)move(p,Math.atan2(y,x),dt*(block?93:p.slow>t?105:208))
 gait(p,ox,oy,16)
 if(block)p.a=aim()
 else if(p.act<=t&&p.walk)p.a=Math.atan2(p.y-oy,p.x-ox)
 if(held)ability(0)
 for(let e of enemies.slice())if(e.hp>0){
  if(e.land&&e.land.end<=t){e.x=e.land.x;e.y=e.land.y;e.land=null}
  guard(e,dt)
 }
 if(enemies.length&&trap.next<t){trap.next=t+4;telegraph(trap,78,1.1,base+11,18+l)}
 marks=marks.filter(m=>{
  if(t<m.end)return true
  effect(m.id,m,m.rad*2,pink)
  if(dist(m,p)<m.rad){
   damage(m.n)
   if(m.kind==='slow')p.slow=t+1.6
   if(m.kind==='pull'&&enemies.length)move(p,ang(p,enemies[0]),82)
   if(m.kind==='blood'&&enemies[0]?.boss)enemies[0].hp=Math.min(enemies[0].max,enemies[0].hp+60)
  }
  return false
 })
 shots=shots.filter(s=>{
  s.x+=Math.cos(s.a)*s.s*dt;s.y+=Math.sin(s.a)*s.s*dt
  if(s.bad&&dist(s,p)<31){damage(s.d);return false}
  if(!s.bad&&enemies.some(e=>dist(s,e)<(e.boss?75:39))){
   let ice=s.id===373;effect(ice?374:372,s,135,ice?cold:'#ff7020');area(s,ice?56:102,s.d,ice?.95:0);return false
  }
  return s.end>t
 })
 for(let f of fx)if(f.well)for(let e of enemies)if(dist(f,e)<148){
  if(!e.boss)move(e,ang(e,f),dt*130)
  if(!e.pulse||e.pulse<t){hurt(e,p.mag*.55);e.pulse=t+.3}
 }
 fx=fx.filter(f=>f.start+f.life>t)
 enemies=enemies.filter(e=>e.hp>0)
 if(mode!=='play')return
 if(!enemies.length){
  marks=[];shots=[]
  if(r===2&&l===9){change('win');return}

 }
}
function interact(){
 if(enemies.length){notice('尚有 '+enemies.length+' 名守卫');return}
 if(r===1&&!chestOpen){
  chestOpen=true;let i=Math.min(4,1+Math.floor(l/3))
  if(l%2){p.book=i;p.mag+=9}else{p.sword=i;p.atk+=7}
  p.red++;p.blue++;effect(391,p,155,gold);notice('获得 '+(l%2?'魔典 · 法强 +9':'长剑 · 攻击 +7')+' 及药剂');return
 }
 if(r<2){r++;enter()}else change('reward')
}
function action(k){ if(mode==='ready'){if(k==='Enter'||k==='Escape')change('play');return}
 if(k==='KeyM'){muted=!muted;return}
 if(mode==='dead'||mode==='win'){if(k==='Enter')begin(mode==='win');return}
 if(mode==='reward'){
  if(!['Digit1','Digit2','Digit3'].includes(k))return
  if(k==='Digit1')p.atk+=10
  if(k==='Digit2')p.mag+=12
  if(k==='Digit3')p.max+=65
  l++;r=0;p.hp=p.max;p.mp=110;p.st=100;enter();save();return
 }
 if(mode==='bag'&&['Digit2','Digit3'].includes(k)){
  if(p.g>=40){p.g-=40;p[k==='Digit2'?'red':'blue']++;tone(840)}
  return
 }
 if(k==='Escape'||k==='KeyP'||k==='KeyB'){change(mode==='play'?(k==='KeyB'?'bag':'pause'):'play');return}
 if(mode!=='play')return
 if(k==='Enter')interact()
 if(k==='Digit2'&&p.red&&p.hp<p.max){p.red--;p.hp=Math.min(p.max,p.hp+120);effect(381,p)}
 if(k==='Digit3'&&p.blue&&p.mp<110){p.blue--;p.mp=Math.min(110,p.mp+80);effect(369,p)}
 let i=['Space','KeyQ','KeyE','KeyR','KeyF','Digit1'].indexOf(k);if(i>=0)ability(i+2)
}
onkeydown=e=>{audio??=new AudioContext();K[e.code]=true;if(!e.repeat)action(e.code)}
onkeyup=e=>K[e.code]=false
cv.oncontextmenu=e=>e.preventDefault()
cv.onmousemove=e=>{mouse.x=e.offsetX*1280/cv.clientWidth;mouse.y=e.offsetY*720/cv.clientHeight}
cv.onmousedown=e=>{
 audio??=new AudioContext();cv.onmousemove(e)
 if(mode==='reward'){if(mouse.y>310&&mouse.y<445&&Math.abs(mouse.x-640)<335)action('Digit'+(2+Math.round((mouse.x-640)/225)));return}
 if(mode!=='play'){action(['win','dead'].includes(mode)?'Enter':'Escape');return}
 if(!enemies.length){if(e.button===0)interact();return}
 if(e.button===2&&p.dash<=t){block=true;p.a=aim()}
 if(e.button===0){held=true;ability(0)}
}
onmouseup=e=>{if(e.button===2)block=false;else held=false}
onblur=()=>{for(let k in K)K[k]=false;if(mode==='play')change('pause')}

