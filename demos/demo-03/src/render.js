const turnSheet=new Image()
if(new URLSearchParams(location.search).get('turns')==='7')turnSheet.src='assets/turns-v7.png'
let g=c
function rect(x,y,w,h,col){g.fillStyle=col;g.fillRect(x,y,w,h)}
function txt(s,x,y,n=17,col='#fff4dd'){
 g.font='bold '+n+'px Georgia,"Microsoft YaHei",serif';g.textAlign='center';g.lineWidth=3;g.strokeStyle='#120b17';g.strokeText(s,x,y);g.fillStyle=col;g.fillText(s,x,y)
}
// Anchor the south attack of enemy 58 to the ground. Do not flatten
// hero rolls or the spell effects that deliberately extend below an actor.
const attack58South=[0,3,2,-5,-4,0]
function sp(id,x,y,w,a=0,d='e',f=clock*10,flip=false){
 // The packed south idle is a running contact. Use the planted two-foot pose
 // from the same armor set, preserving the sword and spell in their original hands.
 const planted=id===1&&d==='s'
 const [start,n,s]=frames[planted?'2s':id+d]||frames[id+'e'],i=planted?start+2:start+Math.floor(Math.max(0,f))%n
 if(planted)y+=3*w/s
 if(id===58&&d==='s')y+=attack58South[i-start]*w/s
 g.save();g.translate(Math.round(x),Math.round(y));g.rotate(a);if(flip)g.scale(-1,1)
 g.drawImage(atlas,i%64*64,Math.floor(i/64)*64,s,s,-w/2,-w/2,w,w);g.restore()
}
function glow(x,y,r,color){
 let a=g.createRadialGradient(x,y,0,x,y,r);a.addColorStop(0,color);a.addColorStop(1,'transparent');rect(x-r,y-r,2*r,2*r,a)
}
function ring(x,y,r,col,w=2,fill=false){
 g.beginPath();g.arc(x,y,Math.max(0,r),0,tau);g.lineWidth=w;g.strokeStyle=g.fillStyle=col;fill?g.fill():g.stroke()
}
function path(points,col,w=2,fill=false){
 g.beginPath();for(let [x,y] of points)g.lineTo(x,y)
 g.strokeStyle=g.fillStyle=col;g.lineWidth=w;fill?g.fill():g.stroke()
}
function panel(x,y,w,h){
 const a=[[x+9,y],[x+w-9,y],[x+w,y+9],[x+w,y+h-9],[x+w-9,y+h],[x+9,y+h],[x,y+h-9],[x,y+9],[x+9,y]]
 path(a,'#0c0a18ef',1,true);path(a,'#201322',6);path(a,'#ba9254',2)
 for(let u of [x+9,x+w-9])for(let v of [y+3,y+h-3])rect(u-2,v-2,4,4,gold)
}
function bar(x,y,w,h,v,col){
 rect(x-2,y-2,w+4,h+4,'#977449');rect(x,y,w,h,'#201422')
 w*=cap(v,0,1);rect(x,y,w,h,col);rect(x,y,w,3,'#ffffff62')
}
function seal(x,y,r,col){
 g.save();g.translate(x,y);g.scale(1,.56)
 for(let f of [.36,.68,.85,.89,1])ring(0,0,r*f,col,2)
 for(let j=0;j<24;j++){
  g.rotate(tau/24);path([[0,r*.9],[6,r*.935],[0,r*.98],[-6,r*.935],[0,r*.9]],col,1)
  if(j%3===0)path([[0,r*.86],[r*.32,0],[0,-r*.86]],col,1)
 }
 g.restore()
}
function makeStage(){
 stage=document.createElement('canvas');stage.width=1280;stage.height=720;g=stage.getContext('2d');g.imageSmoothingEnabled=false
 let col=['#9aa987','#bdaca0','#6fa787','#ce7452','#9ecdfb','#b999d6','#b85d78','#c79564','#926abb','#ca9b6a'][l]
 rect(0,0,1280,720,'#120e22')
 for(let x=0;x<1300;x+=64){
  for(let y=0;y<190;y+=64)sp(base+3,x,y,65)
  if(x%128===0)sp(336,x,76,156)
 }
 rect(0,0,1280,720,'#110a228c')
 for(let x of [26,1254])glow(x,390,450,l===4?'#2481fc':'#fc4413')
 let edge=[[45,349],[229,143],[1051,143],[1235,349],[1235,510],[1040,648],[240,648],[45,510],[45,349],[229,143]]
 path(edge,'#080718',50);path(edge,'#544153',30);path(edge,'#c19665',6)
 g.save();path(edge,'#302d43',1,true);g.clip()
 for(let j=0;j<12;j++)for(let i=0;i<23;i++){
  let x=i*64-j%2*32,y=155+j*46,q=Math.abs(Math.sin(i*371+j*78+l*124+r)*791)%1
  g.save();g.translate(x,y);g.scale(1,.73);sp(base+(q<.12?2:q<.35?1:0),0,0,65);g.restore()
  if(q<.055)sp([318,319,320,321][(i+j)%4],x,y,53)
 }
 rect(0,0,1280,720,'#100f26aa');rect(0,0,1280,720,col+'24')
 glow(640,375,490,col+'56')
 seal(640,387,r===2?388:305,r===2?'#e6a851ac':'#c3a17977')
 g.globalAlpha=.54;sp(340,640,383,128);g.restore()
 for(let x of [262,440,840,1018]){
  sp(332,x,148,96);sp(333,x,71,134);sp(334,x,10,114)
  sp(x<400||x>900?338:337,x,113,100)
 }
 for(let x of [114,1166]){
  sp(339,x,480,139);sp(338,x,406,116);sp(base+8,x+(x<640?68:-68),297,102)
 }
 for(let x of [320,960])sp(350,x,66,110)
 for(let j=0;j<3;j++)for(let x of [587,640,693])sp(313+j,x,158+j*15,54)
 for(let x of [245,1035]){sp(339,x,589,116);sp(349,x-37,566,62);sp(324,x+(x<640?60:-60),577,54)}
 for(let i=0;i<2+r;i++)sp(325+i%3,367+i*44,590,54)
 for(let i=0;i<4;i++){sp(316,410+i*56,621,58);sp(316,700+i*56,621,58)}
 g=c
}
// Use a dead band around diagonals and remember the side for actors without back art.
function actorFrame(o,id,hero){
 const horizontal=Math.cos(o.a),vertical=Math.sin(o.a)
 if(Math.abs(horizontal)>.14)o.side=horizontal<0?-1:1
 if(Math.abs(vertical)>.78)o.view=vertical>0?'s':'n'
 else if(Math.abs(vertical)<.62||!o.view)o.view='e'
 else if(o.view!=='e')o.view=vertical>0?'s':'n'
 const d=frames[id+o.view]?o.view:'e'
 const count=frames[id+d][1]
 const acting=o.act>t&&!(hero&&block)
 const duration=hero?.32:.48
 // A one-shot action must finish once even when its strip has a different length.
 const f=acting?cap(Math.floor(count*(1-(o.act-t)/duration)),0,count-1)
  :o.walk&&!(hero&&block)?o.stride||0:t*5
 return [d,f,d==='e'&&o.side===-1]
}
function world(){
 c.save();c.translate((Math.random()-.5)*shake,(Math.random()-.5)*shake);c.drawImage(stage,0,0)
 if(!enemies.length){glow(640,132,138,cold);sp(352,640,119,149)}
 else sp(base+9,640,101,166)
 for(let [x,y] of [[365,157],[915,157],[151,516],[1129,516],[509,146],[771,146]]){
  glow(x,y-20,106+6*Math.sin(clock*8+x),'#ff8a2699');sp(348,x,y,77)
 }
 for(let i=0;i<96;i++)rect((i*159.3+Math.sin(clock+i)*18)%1280,725-(clock*(12+i%24)+i*861)%740,i%3+1,2,'#ffbe6b94')
 if(r===1)sp(chestOpen?355:347,838,221,75,0,'e',chestOpen?5:0)
 sp(330,trap.x,trap.y,49)
 for(let m of marks){
  ring(m.x,m.y,m.rad,'#fc112c44',1,true);ring(m.x,m.y,m.rad,'#ff5469');ring(m.x,m.y,m.rad*(t-m.start)/(m.end-m.start),gold)
 }
 for(let o of [...enemies,p].sort((a,b)=>a.y-b.y)){
  let hero=o===p,w=hero?111:o.boss?224:89,x=o.x,y=o.y-w*.28
  c.save();c.translate(x,o.y+7);c.scale(1,.27);ring(0,0,w*.37,'#050515aa',1,true);c.restore()
  let id=hero?(block?7:o.act>t?o.action:o.walk?2:1):o.id+(o.act>t?(o.skill||2):o.walk?1:0)
  if(o.boss){glow(x,y,w*.8,o.phase===2?'#ee174f88':'#822cff88');if(o.phase===2)sp(392,x,o.y,193)}
  if(hero){glow(x,y,92,'#53bdff55');if(block)sp(380,x,y,142)}
  if(o.ice>t)sp(384,x,y,112)
  if(o.hit>t||hero&&p.inv>t)c.filter='brightness(1.33)'
  const pose=actorFrame(o,id,hero)
  if(hero&&id===1&&turnSheet.naturalWidth){
    const k=pose[0]==='n'?3:pose[0]==='s'?1:pose[2]?2:0
    const box=[[78,143,411,382],[617,146,387,377],[1147,143,402,382],[1700,146,401,379]][k]
    const width=Math.round(box[2]*86/box[3])
    c.drawImage(turnSheet,...box,Math.round(x-width/2),Math.round(o.y)-75,width,86)
  }else sp(id,x,y,w,0,...pose)
  c.filter='none'
  if(!hero&&!o.boss)bar(x-27,y-49,54,5,o.hp/o.max,'#d73453')
 }
 for(let s of shots){glow(s.x,s.y,49,s.bad?'#d020ff':'#ffa425');sp(s.id,s.x,s.y,s.bad?45:67,s.a)}
 for(let f of fx){
  let u=(t-f.start)/f.life,x=f.x,y=f.y-15
  c.save();c.globalAlpha=cap((1-u)*3,0,1)
  if(f.label)txt(f.label,x,y-50-u*54,23,gold)
  else{
   c.globalCompositeOperation='lighter';c.globalAlpha*=.77
   if(f.from){
    let points=Array.from({length:12},(_,i)=>[f.from.x+(x-f.from.x)*i/11,f.from.y+(y-f.from.y)*i/11+Math.sin(i*52+clock*38)*11])
    path(points,'#693aff',10);path(points,'#cccaff',3)
   }
   if(f.slash){
    c.translate(x,y);c.rotate(f.a)
    for(let i=0;i<4;i++){
     c.beginPath();c.arc(0,0,90+u*48+i*4,-1.3+u*1.6,-.6+u*2.1);c.strokeStyle=i?'#20bfff88':'#ccffff';c.lineWidth=9-i*2;c.stroke()
    }
    x=90;y=0
   }
   glow(x,y,f.size*.59,f.color+'88');sp(f.id,x,y,f.size,f.well?t:0,'e',u*frames[f.id+'e'][1])
   if(f.size>120)for(let i=0;i<19;i++)rect(x+Math.sin(i*7)*f.size*u*.71,y+Math.cos(i*7)*f.size*u*.62,4,4,f.color)
  }
  c.restore()
 }
 c.restore()
}
function hud(){
 panel(12,12,298,96);sp(19,58,57,86);txt('Lv.'+p.lv,56,103,16,gold)
 ;[[p.hp,p.max,'#c62842'],[p.mp,110,'#245eda'],[p.st,100,'#229c6a']].forEach(([v,m,col],i)=>{
  bar(105,25+i*26,189,17,v/m,col);txt(Math.ceil(v)+' / '+m,199,39+i*26,15)
 })
 panel(1090,12,178,108);txt('第 '+(l+1)+' 层 · '+floors[l],1179,37,17,gold)
 path([[1125,72],[1231,72]],'#926e46',5)
 for(let i=0;i<3;i++){rect(1111+i*54,59,28,26,i===r?'#267582':'#483644');sp([491,493,496][i],1125+i*54,72,24)}
 txt(['前厅','秘库','守护者大厅'][r],1179,109,15)
 let boss=enemies.find(e=>e.boss)
 if(boss){
  panel(355,12,570,64);txt(bosses[l]+(boss.phase===2?'  ·  狂暴':''),640,37,21,gold)
  bar(385,48,510,15,boss.hp/boss.max,'#be1747');sp(472,374,51,40)
 }else{panel(490,16,300,45);txt(enemies.length?'残余守卫   '+enemies.length:'封印已解除',640,46,21,gold)}
 if(!enemies.length&&t<until)txt(toast,640,88,17,gold)
 if(!enemies.length)txt('ENTER   '+(r===1&&!chestOpen?'领取秘库装备':r===2?'选择祝福，前往下层':'进入下一房间'),640,121,22,cold)
 else if(t<until&&mode==='play')txt(toast,640,100,20,gold)
 panel(327,616,626,92)
 bindings.forEach((key,i)=>{
  let x=375+i*76;panel(x-33,622,66,64);sp(450+i,x,654,54)
  if(p.cd[i]>t){rect(x-28,626,56,55,'#080418aa');txt((p.cd[i]-t).toFixed(1),x,661,19)}
  txt(key,x,702,15,gold)
  if(mouse.y>610&&Math.abs(mouse.x-x)<33)txt(names[i]+'  '+costs[i]+' MP',x,605,17)
 })
 panel(12,626,235,76);sp(427,44,659,45);sp(428,105,659,45)
 txt('2 ×'+p.red,46,694,14);txt('3 ×'+p.blue,105,694,14);sp(438,160,665,34);txt(p.g,202,672,19,gold)
 panel(1052,626,216,76);sp(406+p.sword,1092,664,56);sp(411+p.book,1155,664,52);txt('B 装备',1220,670,16,gold)
 bar(343,713,594,4,p.xp/100,'#b457fa')
 if(mode==='play')return
 let ready=mode==='ready'
 if(!ready)rect(0,0,1280,720,'#05031288')
 let y=ready?471:227
 panel(252,y,776,ready?140:275)
 txt(({ready:'深 渊 魔 剑',pause:'战斗暂停',bag:'装备与属性',reward:'守护者已倒下 · 选择祝福',dead:'灵魂陨落',win:'十层封印尽数解除'})[mode],640,y+42,29,gold)
 if(mode==='reward'){
  ;['剑术 +10','法强 +12','生命上限 +65'].forEach((s,i)=>{
   let x=415+225*i;panel(x-104,307,208,135);sp(425+i%2,x,354,61);txt((i+1)+'  '+s,x,417,18)
  });return
 }
 if(mode==='bag'){
  txt(['铁剑','寒霜剑','烈焰剑','雷鸣剑','深渊魔剑'][p.sword]+'   ·   '+['见习法书','冰晶魔典','火焰魔典','雷霆魔典','深渊禁书'][p.book],640,322,21)
  txt('攻击 '+p.atk+'     法强 '+p.mag+'     最大生命 '+p.max+'     经验 '+p.xp+'/100',640,375,19,cold)
  txt('金币 '+p.g+'    ·    40 金币 / 瓶    [2] 生命药剂    [3] 魔力药剂',640,418,17,gold)
  txt('秘库装备自动穿戴   ·   B 返回战斗',640,458);return
 }
 if(mode==='pause'||ready){
  txt('WASD 移动   左键连斩   右键格挡   空格闪避   Q E R F 1 施法   2 / 3 药剂',640,y+80,17)
  txt(ready?'点击或按 ENTER 进入第 '+(l+1)+' 层':'P 继续     B 装备     M 切换声音',640,y+116,19,cold)
  if(!ready)txt('冰锥定身  ·  闪电连锁  ·  圣剑轰击  ·  黑洞聚怪',640,y+185,18)
 }else{
  txt('第 '+(l+1)+' 层   ·   Lv.'+p.lv+'    ·    '+p.g+' 金币',640,356,22)
  txt(mode==='dead'?'ENTER 从本层起点重试':'ENTER 开启新旅程',640,443,21,cold)
 }
}
let last=0
function loop(ms){clock=ms/1000;tick(Math.min(.04,clock-last));last=clock;world();hud();requestAnimationFrame(loop)}
atlas.onload=()=>{c.imageSmoothingEnabled=false;begin();mode='ready';requestAnimationFrame(loop)}
atlas.src='assets/atlas.png'

