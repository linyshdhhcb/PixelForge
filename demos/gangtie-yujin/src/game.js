const canvas=document.querySelector('canvas'),c=canvas.getContext('2d'),img={},keys={},mouse={x:1390,y:475},tau=Math.PI*2
c.imageSmoothingEnabled=false
let p,core,mobs,shots,fx,wave,left,delay,time,mode,aim,cam,down,boss,score,held,audio
const cyan='#46ecff',gold='#ffab40',red='#ff5479',dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y),angle=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x),clamp=(x,l,r)=>Math.max(l,Math.min(r,x))
function reset(){
 p={x:812,y:540,h:100,max:100,s:60,heat:0,cd:[0,0,0,0,0],dir:0,stride:0,idle:0,lookLeft:false,damage:14,speed:175,fire:0,boost:0,shield:0,rapid:0}
 aim=0
 core={x:620,y:500,h:1000};mobs=[];shots=[];fx=[];wave=1;left=9;delay=0;time=score=0;mode='ready';cam={x:320,y:270};down=false;boss=false;held=0;wrecks=[];marks=[];deploy()
 for(let i=0;i<5;i++)spawn(i)
}
function sound(freq,duration=.06){
 if(!audio)return
 let o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime
 o.type='triangle';o.frequency.value=freq;o.frequency.exponentialRampToValueAtTime(freq*.2,t+duration)
 g.gain.value=.12;g.gain.exponentialRampToValueAtTime(.001,t+duration);o.connect(g).connect(audio.destination);o.start();o.stop(t+duration)
}
function effect(id,a){fx.push({id,x:a.x,y:a.y,t:0})}
function hurt(a,n){
 if(a===p){if(p.shield>0||p.boost>0)return;let b=Math.min(n,p.s);p.s-=b;n-=b;p.last=time}
 if(a.h<=0)return
 a.h-=n
 if(a.kind!==undefined&&a.h<=0){
  towers=towers.filter(t=>t!==a)
  wrecks.push({x:a.x,y:a.y,end:time+14})
  effect('F019',a);announce(designs[a.kind][0]+' 已被摧毁');sound(75,.35)
 }
 effect(a===p?'F007':'F005',a)
}
function hit(e,n){
 if(e.h<=0)return
 e.h-=e.type===4?n*.68:n;e.hit=.07
 if(e.h<=0){scrap.push({x:e.x,y:e.y,value:e.type===14?100:e.type===6?35:e.type===4?14:7});score+=e.type===14?500:25;effect(e.type===14?'E021':'F019',e);sound(95,.22)}
}
const cool=[3,10,15,7,18]
function driveAngle(){
 const x=+!!keys.KeyD-!!keys.KeyA,y=+!!keys.KeyS-!!keys.KeyW
 return x||y?Math.atan2(y,x):null
}
function updateAim(){
 const target={x:cam.x+mouse.x/2,y:cam.y+mouse.y/2}
 if(dist(p,target)<5)return
 aim=angle(p,target)
 // Keep the torso steady while the reticle crosses the vertical axis.
 if(Math.abs(Math.cos(aim))>.12)p.lookLeft=target.x<p.x
}
function skill(i){
 if(mode!=='play'||p.cd[i]>0)return
 p.cd[i]=cool[i];sound(550,.2)
 if(i===0){updateAim();p.boost=.17;p.trail=0;p.dash=driveAngle()??aim;p.dir=(Math.round(p.dash*8/tau)+8)%8}
 if(i===1)p.shield=4
 if(i===2){for(let t of towers)if(dist(t,p)<225){t.h=Math.min(t.max,t.h+85);effect('F013',t)}p.h=Math.min(p.max,p.h+50);core.h=Math.min(1000,core.h+100);effect('F013',p)}
 if(i===3)for(let e of mobs.slice().sort((a,b)=>dist(a,p)-dist(b,p)).slice(0,6))shots.push({x:p.x,y:p.y,target:e,life:3})
 if(i===4)p.rapid=6
}
function action(k){
 if(k==='KeyB'&&['play','build'].includes(mode))return toggleBuild()
 if(mode==='build'){
  if(k==='Escape')toggleBuild()
  if(k==='KeyU')upgradeGun()
  if(/^Digit[1-4]$/.test(k))choose(Number(k.at(-1))-1)
  return
 }
 if(k==='KeyC')return cycle(1)
 if(mode==='upgrade'&&['Digit1','Digit2','Digit3'].includes(k)){
  if(k==='Digit1')p.damage+=6
  if(k==='Digit2'){p.max+=35;p.h=p.max;core.h=Math.min(1000,core.h+250)}
  if(k==='Digit3')p.speed+=35
  wave++;left=9+wave*2;delay=.5;mode='play';return
 }
 if(k==='Enter'){
  if(['lost','win'].includes(mode))reset()
  if(mode==='ready'||mode==='pause')mode='play'
 }else if(k==='Escape'||k==='KeyP'){if(mode==='play')mode='pause';else if(mode==='pause')mode='play'}
 else if(k==='KeyR'&&p.heat>0&&!p.lock)p.lock=true
 else {let i=['Space','KeyQ','KeyE','Mouse','KeyF'].indexOf(k);if(i>=0)skill(i)}
}
onkeydown=e=>{audio??=new AudioContext();keys[e.code]=true;if(!e.repeat)action(e.code)}
onkeyup=e=>keys[e.code]=false
onblur=()=>{down=false;for(let k in keys)keys[k]=false;if(mode==='play')mode='pause'}
canvas.onmousemove=e=>{mouse.x=e.offsetX*1920/canvas.clientWidth;mouse.y=e.offsetY*1080/canvas.clientHeight}
canvas.oncontextmenu=e=>e.preventDefault()
canvas.onmousedown=e=>{
 audio??=new AudioContext();canvas.onmousemove(e)
 if(mode==='build')return engineerClick(e.button)
 if(mode==='play'&&mouse.x<312&&mouse.y>162&&mouse.y<220)return toggleBuild()
 if(mode==='upgrade'){if(mouse.y>455&&mouse.y<640&&Math.abs(mouse.x-960)<435)action('Digit'+(2+Math.round((mouse.x-960)/290)));return}
 if(mode!=='play')return action('Enter')
 if(e.button===2)skill(3);else down=true
}
onmouseup=()=>down=false
function tick(dt){
 if(mode==='build'){
  cam.x=clamp(cam.x+dt*410*(+!!keys.KeyD-!!keys.KeyA),0,576)
  cam.y=clamp(cam.y+dt*410*(+!!keys.KeyS-!!keys.KeyW),0,484)
  return
 }
 updateAim()
 if(mode!=='play')return
 time+=dt;salvage(dt)
 const ox=p.x,oy=p.y,boosting=p.boost>0
 const a=boosting?p.dash:driveAngle()
 p.cd=p.cd.map(t=>Math.max(0,t-dt));p.shield-=dt;p.rapid-=dt
 if(a!==null){
  const v=boosting?790*Math.min(dt,p.boost):p.speed*dt
  p.x=clamp(p.x+Math.cos(a)*v,140,1396);p.y=clamp(p.y+Math.sin(a)*v,165,865)
  if(dist(p,core)<82){let b=angle(core,p);p.x=core.x+82*Math.cos(b);p.y=core.y+82*Math.sin(b)}
 }
 const travel=Math.hypot(p.x-ox,p.y-oy)
 p.moving=!boosting&&travel>.01
 if(boosting){
  p.trail+=travel
  while(p.trail>=25){
   p.trail-=25
   fx.push({id:'F009',x:p.x-(25+p.trail)*Math.cos(a),y:p.y-(25+p.trail)*Math.sin(a),t:0})
  }
  p.boost=Math.max(0,p.boost-dt)
 }else if(p.moving){
  p.dir=(Math.round(Math.atan2(p.y-oy,p.x-ox)*8/tau)+8)%8
 }
 p.stride=p.moving?p.stride+travel:0
 p.idle=p.moving||boosting?0:p.idle+dt
 cam.x=clamp(p.x-492,0,576);cam.y=clamp(p.y-270,0,484)
 updateAim()
 if(time-(p.last||0)>4)p.s=Math.min(60,p.s+10*dt)
 support()
 p.fire-=dt;p.heat=Math.max(0,p.heat-dt*(p.lock?85:down?9:40));if(!p.heat)p.lock=false
 if(down&&!p.lock&&p.fire<=0){
 shoot()

 }
 invade(dt)
 wrecks=wrecks.filter(w=>w.end>time)
 for(let s of shots){
 if(s.target)s.a=angle(s,s.target)
 let v=(s.bad?s.speed:s.target?450:830)*dt;s.life-=dt;s.x+=Math.cos(s.a)*v;s.y+=Math.sin(s.a)*v
 if(s.bad){for(let t of [p,core,...towers])if(dist(t,s)<(t===core?64:24)){hurt(t,s.d);s.life=0;break}}
 else for(let e of mobs)if(e.h>0&&dist(e,s)<(e.type===14?52:23)){impact(e,s.d??125,s.mod);s.life=0;break}
 }
 shots=shots.filter(s=>s.life>0);mobs=mobs.filter(e=>e.h>0);fx=fx.filter(f=>(f.t+=dt)<.45)
 if(p.h<=0||core.h<=0)mode='lost'
 else if(!left&&!mobs.length){for(let o of scrap)parts+=o.value;scrap=[];mode=wave===10?'win':'upgrade';down=false;shots=[];marks=[]}
}
function rect(x,y,w,h,color){c.fillStyle=color;c.fillRect(x,y,w,h)}
// NE boost: compensate the short third cel without moving the hitbox.
// Keep a little lift at peak thrust. Other directions have their own poses.
const boostNEOffset=[0,2,8,0]
function sprite(k,x,y,size,rot=0,row=0,frame=Math.floor(time*10)){
 let [w,h,n]=atlas[k],s=size||w
 c.save();c.translate(Math.round(x),Math.round(y));c.rotate(rot);c.drawImage(img[k],frame%n*w,row*h,w,h,-s/2,-s*h/w/2,s,s*h/w);c.restore()
}
function line(x,y,u,v,color,width=2){c.strokeStyle=color;c.lineWidth=width;c.beginPath();c.moveTo(x,y);c.lineTo(u,v);c.stroke()}
function text(s,x,y,size=20,color='white',align='left'){
 c.fillStyle=color;c.font='bold '+size+'px "Microsoft YaHei",sans-serif';c.textAlign=align;c.fillText(s,x,y)
}
function bar(x,y,w,h,t,color){rect(x,y,w,h,'#344256');rect(x,y,w*clamp(t,0,1),h,color)}
function glow(x,y,r,color){
 let g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,color);g.addColorStop(1,'transparent');rect(x-r,y-r,r*2,r*2,g)
}
function map(){
 rect(0,0,1536,1024,'#242239')
 for(let j=0;j<32;j++)for(let i=0;i<48;i++){
 let x=i*32,y=j*32,z=Math.abs(Math.sin(i*367+j*71)*913)%1
 if(i<3||i>44||j<4||j>27){sprite(z<.21?'T027':z<.5?'T009':'T008',x+16,y+16,33);continue}
 rect(x,y,32,32,z<.33?'#39465c':z<.7?'#404d62':'#3d485f')
 if(i%2===0||j%2===0)rect(x,y,32,1,'#313b52')
 if(i%2===0)rect(x,y,1,32,'#2b3447')
 rect(x+3,y+3,2,2,'#637088')
 c.globalAlpha=z<.14?.32:.055;sprite(z<.04?'T005':z<.14?'T002':'T001',x+16,y+16,32);c.globalAlpha=1
 if(z<.012)sprite('T031',x+16,y+16,42)
 }
 for(let j of [134,888])for(let x=106;x<1440;x+=32){sprite('T019',x,j,36);if(x%128===106){glow(x,j,50,'#ff681bb0');sprite('B021',x,j,17)}}
 for(let x of [110,1426])for(let y=160;y<890;y+=32)sprite('T019',x,y,36,Math.PI/2)
 for(let x of [310,765,1245])for(let y of [298,705]){
 rect(x-8,y-6,125,41,'#202939')
 for(let i=0;i<4;i++)sprite('T006',x+10+i*28,y+14,28)
 sprite('B021',x-4,y+10,16);glow(x,y+10,32,'#ff781caf')
}
for(let x of [440,940,1240]){
 for(let y of [240,750]){sprite('T029',x,y,52);sprite('T028',x+54,y,32,Math.PI/2)}
 }
 for(let j of [205,816]){
 for(let x=208;x<1350;x+=32)sprite('T024',x,j,34)
 for(let x of [256,656,1100,1240]){sprite('B009',x,j,100);sprite('B011',x+54,j+10,42)}
 }
 for(let y of [350,670]){
 sprite('B020',1410,y,120);sprite('B020',132,y,112)
 for(let x=424;x<628;x+=32)sprite('T022',x,y,34)

 }
 for(let i=0;i<8;i++)sprite('T010',507+i*32,579,32)
 for(let x of [520,720]){for(let y of [460,500,540])sprite('T024',x,y,44,Math.PI/2)}
 sprite('B001',620,509,214);sprite('B002',620,498,170)
}
const turnSheet=new Image()
if(new URLSearchParams(location.search).get('turns')==='7')turnSheet.src='assets/turns-v7.png'
let floor
function world(){
 c.save();c.scale(2,2);c.translate(-Math.round(cam.x),-Math.round(cam.y));c.drawImage(floor,0,0)
 glow(620,480,114,'#00eaff87');sprite('B003',620,471,103)
 for(let w of wrecks)sprite('X008',w.x,w.y,68)
 drawSupport()
 drawInvaders()
 c.save()
 for(const f of fx)if(f.id==='F009'){
  c.globalAlpha=.65*(1-f.t/.45)
  sprite(f.id,f.x,f.y,48,0,0,Math.floor(f.t*atlas[f.id][2]/.45))
 }
 c.restore()
 glow(p.x,p.y+22,52,'#000000dd')
 if(turnSheet.naturalWidth&&!p.moving&&p.boost<=0&&p.gun===0&&!(p.flash>time)){
   const k=(Math.round(aim*2/Math.PI)+4)%4
   const box=[[79,155,369,437],[591,117,448,470],[1145,155,406,438],[1670,117,445,470]][k]
   const w=Math.round(box[2]*64/box[3])
   c.drawImage(turnSheet,...box,Math.round(p.x-w/2),Math.round(p.y)-34,w,64)
 }else{
 const legs=p.boost>0?'M003':p.moving?'M002':'M001'
 const frame=p.boost>0?Math.min(3,Math.floor((1-p.boost/.17)*4)):Math.floor(p.moving?p.stride/14:p.idle*4)
 const lift=legs==='M003'&&p.dir===7?boostNEOffset[frame]*69/64:0
 // Rear idle plates are wider than the running chassis.
 // Keep the gun and upper body on the aim axis and the feet on the ground.
 if(legs==='M001'&&p.dir===6){
   c.save();c.translate(Math.round(p.x),Math.round(p.y)+10);c.scale(.86,1)
   sprite(legs,0,0,69,0,p.dir,frame);c.restore()
 }else sprite(legs,p.x,p.y+10+lift,69,0,p.dir,frame)
 c.save();c.translate(Math.round(p.x),Math.round(p.y)-7);if(p.lookLeft)c.scale(-1,1)
 sprite('M004',0,0,79);sprite('M005',-6,-4,67);sprite('M006',-6,3,67);c.restore()
 let ax=Math.cos(aim),ay=Math.sin(aim)
 sprite('W00'+(p.gun+1),p.x+ax*29,p.y+ay*29,51,aim)
 if(p.flash>time)sprite('F001',p.x+ax*58,p.y+ay*58,42,aim)
 }
 if(p.shield>0)sprite('F011',p.x,p.y,105)
 sprite('H021',p.x,p.y-42,16,Math.PI)
 for(let s of shots){
 if(s.bad)glow(s.x,s.y,15,'#bbff47bd')
 if(s.target||s.bad)sprite(s.bad?'P006':'P004',s.x,s.y,22,s.a)
 else{glow(s.x,s.y,16,'#ff8713');line(s.x,s.y,s.x-17*Math.cos(s.a),s.y-17*Math.sin(s.a),s.mod===7?violet:s.mod===6?red:'#ffcf6a',3)}
 }
 beams()
 for(let f of fx)if(f.id!=='F009')sprite(f.id,f.x,f.y,69,0,0,Math.floor(f.t*atlas[f.id][2]/.45))
 c.restore()
}
function panel(x,y,w,h){
 c.beginPath();c.moveTo(x+13,y);c.lineTo(x+w,y);c.lineTo(x+w,y+h-13);c.lineTo(x+w-13,y+h);c.lineTo(x,y+h);c.lineTo(x,y+13);c.closePath()
 c.fillStyle='#081424ef';c.fill();c.strokeStyle='#45bcd9';c.lineWidth=2;c.stroke()
 line(x+15,y+3,x+66,y+3,cyan,4)
}
function hud(){
 panel(12,12,382,137);sprite('H001',72,82,102);text('灰烬 - 01',134,43,23);text('钢铁余烬',369,41,17,cyan,'right')
 ;[['装甲',p.h,p.max,gold],['护盾',p.s,60,cyan],['推进',3-p.cd[0],3,'#ffdc51']].forEach(([n,v,m,col],i)=>{
 let y=74+i*29;text(n,134,y,17);bar(184,y-14,126,13,v/m,col);text(Math.ceil(v/m*100)+'%',375,y,17,col,'right')
 })
 panel(795,12,331,75);text('第 '+String(wave).padStart(2,'0')+' 波 / 10',815,42,21);text('剩余 '+(left+mobs.length),1106,42,19,gold,'right')
 text('核心',815,73,18,cyan);bar(863,59,176,14,core.h/1000,cyan);text(Math.ceil(core.h/10)+'%',1108,73,18,'white','right')
 panel(1740,12,168,183);sprite('H003',1824,86,144)
 for(let t of towers)rect(1756+t.x/1536*134,32+t.y/1024*106,6,6,t.h<t.max*.33?gold:cyan)
 for(let a of [...mobs,core,p])rect(1756+a.x/1536*134,32+a.y/1024*106,7,7,a===p?'white':a===core?cyan:red)
 text('战绩   '+score,1824,182,20,gold,'center')
 commanderHud()
 buildHud()
 if(mode==='build')return
 panel(12,920,181,148);text('机体诊断',32,950,18,cyan);sprite('H002',103,1007,110)
 panel(724,964,472,104)
 ;['SPACE','Q','E','RMB','F'].forEach((k,i)=>{
 let x=777+i*92;sprite('H'+String(9+i).padStart(3,'0'),x,1001,61)
 if(p.cd[i]){rect(x-32,971,64,62,'#071120bb');text(Math.ceil(p.cd[i]),x,1013,28,gold,'center')}
 text(k,x,1055,17,'white','center')
 })
 panel(1570,955,338,113);sprite('W00'+(p.gun+1),1642,1002,110);text(p.lock?'冷却中':p.rapid>0?'超载射击':guns[p.gun],1878,1002,25,p.lock?red:'white','right')
 text('热量',1591,1047,18);bar(1649,1031,230,15,p.heat/100,p.heat>80?red:gold)
 arsenal()
 if(mode==='play')sprite('H020',mouse.x,mouse.y,50)
 else if(mode==='ready'){
 panel(505,807,910,122);text('虫潮入侵  ·  B 建塔  ·  保护防线  ·  C 切枪     ·     点击或按 ENTER 开战',960,850,26,cyan,'center')
 text('WASD 移动   左键射击   空格冲刺   Q 护盾   E 修机与近塔   右键导弹   F 超载   R 散热   P 暂停',960,900,20,'white','center')
 }else{
 rect(0,0,1920,1080,'#030815ad');panel(462,334,996,400)
 text(({upgrade:'波次肃清   /   选择强化',pause:'战术暂停',lost:'防线失守',win:'核心守卫成功'})[mode],960,418,38,cyan,'center')
 if(mode==='upgrade')['火力 +6','装甲 +35 · 修复核心','移速 +35'].forEach((s,i)=>{
 let x=670+290*i;panel(x-136,455,272,185);sprite(['W001','W008','W010'][i],x,523,97);text((i+1)+'   '+s,x,613,22,gold,'center')
 })
 else{text('第 '+wave+' 波     /     战绩 '+score,960,536,28,'white','center');text(mode==='pause'?'ENTER 继续作战':'ENTER 重新部署',960,638,25,gold,'center')}
 }
}
let last=0
function loop(t){tick(Math.min(.033,(t-last)/1000));last=t;world();hud();requestAnimationFrame(loop)}
Promise.all(Object.keys(atlas).map(k=>{let i=img[k]=new Image();i.src='assets/'+k+'.png';return i.decode()})).then(()=>{
 reset();map();floor=document.createElement('canvas');floor.width=1536;floor.height=1024;floor.getContext('2d').drawImage(canvas,0,0);requestAnimationFrame(loop)
})
