const guns=['加特林机炮','爆裂霰弹炮','贯穿轨道炮','蜂群导弹','离子激光']
const loot=[...guns,'双倍火力','高爆弹','连锁电弧','炮台超频']
const violet='#d791ff'
let towers,boxes,nextDrop,rays,notice,bag
function deploy(){
 initEngineering()
 boxes=[];rays=[];bag=[];nextDrop=1;notice=null
 Object.assign(p,{gun:0,owned:[0],ammo:0,until:0,power:0,fast:0,flash:0})
}
function cycle(step){
 if(mode!=='play')return
 if(p.owned.length===1)return announce('靠近空投箱解锁武器')
 p.gun=p.owned[(p.owned.indexOf(p.gun)+step+p.owned.length)%p.owned.length]
 announce(guns[p.gun])
}
document.querySelector("canvas").onwheel=e=>{e.preventDefault();cycle(Math.sign(e.deltaY))}
function announce(msg){notice={msg,end:time+2}}
function drop(){
 if(!bag.length){
  bag=[1,2,3,4].filter(i=>!p.owned.includes(i))
  if(!bag.length)bag=[5,6,7,8]
 }
 let k=nextDrop===1||Math.random()<.55?bag.splice(Math.floor(Math.random()*bag.length),1)[0]:5+Math.floor(Math.random()*4)
 let x,y
 for(let i=0;i<24;i++){
  let a=Math.random()*tau
  x=clamp(p.x+190*Math.cos(a),190,1330);y=clamp(p.y+150*Math.sin(a),225,795)
  if(dist({x,y},core)>120&&dist({x,y},p)>108&&[...boxes,...towers].every(o=>dist({x,y},o)>80))break
 }
 boxes.push({x,y,k,land:time+1.3});nextDrop=time+7+Math.random()*4;sound(880,.3)
}
function collect(b){
 let k=b.k
 if(k<5){if(!p.owned.includes(k))p.owned.push(k);p.gun=k;p.lock=false;p.heat=0}
 if(k===5)p.power=time+15
 if(k===6||k===7){p.ammo=k;p.until=time+18}
 if(k===8)p.fast=time+20
 effect('F025',p);sound(1240,.38);announce(loot[k]+(k<5?' 已装备   ·   C / 滚轮切枪':' 已激活'))
}
function trace(a,b,color,width,life=.17){
 rays.push({x:a.x,y:a.y,u:b.x,v:b.y,color,width,end:time+life,life})
}
function impact(e,d,mod){
 hit(e,d);effect('F006',e)
 if(mod===6){
  effect('F019',e)
  for(let o of mobs)if(o!==e&&dist(o,e)<105)hit(o,d*.65)
 }
 if(mod===7){
  let seen=[e]
  for(let j=0;j<3;j++){
   let o=mobs.filter(m=>m.h>0&&!seen.includes(m)&&dist(m,e)<180).sort((a,b)=>dist(a,e)-dist(b,e))[0]
   if(!o)break
   trace(e,o,violet,4);hit(o,d*.6);seen.push(o);e=o
  }
 }
}
function support(){
 rays=rays.filter(r=>r.end>time)
 if(time>=p.until)p.ammo=0
 if(time>=nextDrop)drop()
 boxes=boxes.filter(b=>{
  if(time>=b.land&&dist(p,b)<49){collect(b);return false}
  return time<b.land+26
 })
 defend()
}
function shoot(){
 let k=p.gun,d=p.damage*(time<p.power?2:1),mod=p.ammo
 p.fire=[.097,.48,.72,.78,.075][k]*(p.rapid>0?.5:1)
 p.flash=time+.052
 p.heat+=p.rapid>0?0:[4,17,24,22,3][k]
 if(p.heat>=100)p.lock=true
 sound([215,110,810,140,610][k],k===2?.32:.09)
 let dx=Math.cos(aim),dy=Math.sin(aim),x=p.x+36*dx,y=p.y+36*dy
 if(k===2||k===4){
  let rail=k===2
  trace({x,y},{x:x+dx*1000,y:y+dy*1000},rail?cyan:'#ff428c',rail?12:6,rail?.32:.11)
  for(let e of mobs){
   let u=e.x-p.x,v=e.y-p.y
   if(u*dx+v*dy>0&&u*dx+v*dy<1036&&Math.abs(u*dy-v*dx)<(e.type===14?60:28))impact(e,d*(rail?6:.85),mod)
  }
 }else if(k===3){
  let targets=mobs.filter(e=>e.h>0).sort((a,b)=>dist(a,p)-dist(b,p))
  if(targets.length)for(let i=-2;i<=2;i++)shots.push({x:x-i*dy*10,y:y+i*dx*10,target:targets[(i+2)%targets.length],life:3,d:d*2,mod})
 }else for(let j=k?-3:0;j<=(k?3:0);j++)shots.push({x,y,a:aim+j*.098,life:k?.41:1.6,d:d*(k?1.3:1),mod})
}
function drawSupport(){
 drawEngineering()
 for(let b of boxes){
  let col=b.k<5?gold:violet,y=b.y-Math.max(0,b.land-time)*132
  glow(b.x,b.y,54,col+'88')
  c.strokeStyle=col;c.beginPath();c.ellipse(b.x,b.y,33+3*Math.sin(time*6),14,0,0,tau);c.stroke()
  line(b.x,b.y,b.x,y-64,col+'88',3)
  sprite('B008',b.x,y-11,48)
  rect(b.x-48,y-58,96,21,'#08101eea');text(loot[b.k],b.x,y-43,13,col,'center')
 }
}
function beams(){
 c.save();c.globalCompositeOperation='lighter'
 for(let r of rays){
  c.globalAlpha=clamp((r.end-time)/r.life,0,1)
  line(r.x,r.y,r.u,r.v,r.color+'44',r.width*2.5)
  line(r.x,r.y,r.u,r.v,r.color,r.width)
  line(r.x,r.y,r.u,r.v,'white',r.width*.35)
  glow(r.x,r.y,34,r.color);glow(r.u,r.v,29,r.color)
 }
 c.restore()
}
function arsenal(){
 for(let b of boxes)rect(1756+b.x/1536*134,32+b.y/1024*106,8,8,b.k<5?gold:violet)
 if(mode!=='play')return
 if(notice&&notice.end>time)text(notice.msg,960,mobs.some(e=>e.type===14)?202:132,25,gold,'center')
 let y=930
 for(let [k,end] of [[5,p.power],[p.ammo,p.until],[8,p.fast]])if(end>time){
  panel(1680,y-27,224,35);text(loot[k]+'   '+Math.ceil(end-time)+'s',1888,y,20,violet,'right');y-=42
 }
 p.owned.forEach((k,i)=>{
  let x=1488-69*(p.owned.length-i-1)
  panel(x,992,62,62);sprite('H0'+(14+k),x+31,1023,50)
  if(p.gun===k)line(x,1055,x+62,1055,gold,4)
 })
 text('C  切换',1500,982,17,cyan,'center')
 text(boxes.length?'靠近拾取空投':'空投  '+Math.ceil(nextDrop-time)+'s',1820,225,20,gold,'center')
}

