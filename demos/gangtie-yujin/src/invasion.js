// enemy type, speed and durability are independent of the rendered sprite
const strains={
 1:['E001',46,78,52],2:['X003',36,104,54],3:['X001',58,54,62],
 4:['X004',164,40,85],5:['X002',49,119,62],6:['X005',256,83,86],
 14:['E014',1200,36,148]
}
for(let i of [1,2,3,4,5,8]){
 const n=64
 atlas['X00'+i]=[n,n,1]
}
let wrecks,marks
function enemy(type,x,y){
 const h=type===14?(wave===5?1300:3400):Math.round(strains[type][1]*(.9+wave*.13))
 return {type,x,y,h,max:h,a:Math.PI,hit:0,fire:.65,phase:1,special:2}
}
function spawn(i,chief=false){
 const order=[1,2,3,4,5,1,3,2,5,4]
 const type=chief?14:wave>=3&&i>=5&&i%9===0?6:order[i%10]
 const x=i<5?986+i%2*132+i*17:chief||Math.random()<.72?1430:105
 mobs.push(enemy(type,x,i<5?310+i*95:chief?500:210+Math.random()*590))
}
function strike(x,y,r,d,wait){
 marks.push({x,y,r,d,wait,end:time+wait})
}
function blast(o,r,d){
 effect('F023',o);sound(76,.24)
 for(let a of [p,core,...towers])if(dist(o,a)<r+(a===core?53:18))hurt(a,d)
}
function targetFor(e){
 let best=core,score=dist(e,core)-38
 for(let t of [p,...towers]){
  const v=dist(e,t)-(t===p?25:e.type===4||e.type===5?270:85)
  if(v<score){score=v;best=t}
 }
 return best
}
function bolt(e,a,d,speed){
 shots.push({x:e.x,y:e.y,a,d,speed,bad:true,life:2.5})
}
function command(e,t){
 const phase=e.h>e.max*.66?1:e.h>e.max*.33?2:3
 if(phase>e.phase){
  e.phase=phase;e.special=.12;effect('F021',e);sound(88,.65)
 }
 if(e.special>0||dist(e,t)>490)return
 if(phase===1||phase===3){
  strike(t.x,t.y,72,phase===3?48:30,1.28)
  if(phase===3)for(let a of [p,...towers].filter(a=>a!==t).slice(0,2))strike(a.x,a.y,57,31,1.4)
 }
 if(phase>=2&&mobs.length<27)for(let side of [-1,1])mobs.push(enemy(phase===2?5:2,e.x+side*66,e.y))
 e.special=phase===3?4:6
}
function invade(dt){
 delay-=dt
 if(left&&delay<=0){
  let chief=wave%5===0&&boss!==wave
  spawn(5+left,chief);if(chief)boss=wave
  left--;delay=1.32-wave*.077
 }
 marks=marks.filter(m=>{if(m.end>time)return true;blast(m,m.r,m.d);return false})
 for(let e of mobs.slice()){
  if(e.h<=0)continue
  const k=e.type,fly=k===5,big=k===14
  e.hit-=dt;e.fire-=dt;e.special-=dt
  if(e.fuse){
   if(e.fuse<=time){blast(e,92,55);e.h=0}
   continue
  }
  for(let o of mobs){
   if(o===e||fly!==(o.type===5))continue
   let gap=dist(e,o)
   if(gap<43){let a=angle(o,e),f=(43-gap)*dt*4;e.x+=Math.cos(a)*f;e.y+=Math.sin(a)*f}
  }
  let t=targetFor(e),d=dist(e,t),a=e.a=angle(e,t)
  if(big)command(e,t)
  if(k===6){
   if(e.lunge){
    if(time>=e.lunge.end){
     trace(e,e.lunge,gold,8,.26)
     e.x=e.lunge.x;e.y=e.lunge.y
     for(let a of [p,core,...towers])if(dist(a,e)<(a===core?85:49))hurt(a,33)
     e.lunge=null;e.fire=.75
    }
    continue
   }
   if(e.special<=0&&d<270&&d>70){
    e.lunge={x:t.x,y:t.y,end:time+.78};e.special=4;continue
   }
  }
  let reach=(k===3?270:fly?157:big?225:k===2?51:42)+(t===core?39:0)
  let step=strains[k][2]*dt*(e.chill>time?.38:1)
  if(d>reach||fly){
   let dir=fly&&d<=reach?a+Math.PI*.53:a
   e.x=clamp(e.x+Math.cos(dir)*step,88,1448)
   e.y=clamp(e.y+Math.sin(dir)*step,120,897)
  }
  if(d>reach||e.fire>0)continue
  if(k===2){e.fuse=time+.88;continue}
  if(big){
   for(let i=-e.phase;i<=e.phase;i++)bolt(e,a+i*.21,10,212)
   e.fire=1.9-e.phase*.25
  }else if(k===3||fly){
   bolt(e,a,fly?9:19,fly?300:226);e.fire=fly?1.1:1.65
  }else{
   hurt(t,k===4?35:k===6?26:11);trace(e,t,red,3)
   e.fire=k===6?.52:1.02
  }
 }
}
function ring(o,r,f){
 c.save();c.beginPath();c.arc(o.x,o.y,r,0,tau);c.fillStyle='#ff324333';c.fill()
 c.strokeStyle=red;c.lineWidth=1.5;c.stroke()
 c.beginPath();c.arc(o.x,o.y,r*clamp(f,0,1),0,tau);c.strokeStyle=gold;c.stroke();c.restore()
}
function drawInvaders(){
 for(let m of marks)ring(m,m.r,(m.end-time)/m.wait)
 for(let e of mobs){
  let [id,,,size]=strains[e.type],big=e.type===14
  let lift=e.type===5?9+4*Math.sin(time*8):2*Math.sin(time*10+e.y*.05)
  if(e.lunge){line(e.x,e.y,e.lunge.x,e.lunge.y,gold,2);ring(e.lunge,49,(e.lunge.end-time)/.78)}
  if(e.fuse)ring(e,92,(e.fuse-time)/.88)
  glow(e.x,e.y+13,size*.69,'#000000c9')
  if(big){
   let x=e.x,y=e.y-lift,phase=e.phase
   let spread=40+phase*13+Math.sin(time*4)*4
   glow(x,y,132,phase===3?'#ff4400ac':'#af37ff88')
   sprite('E017',x,y-48,94)
   for(let side of [-1,1]){
    sprite(side<0?'E015':'E016',x+side*spread,y,101)
    if(phase>=2)sprite('E019',x+side*61,y-46,62)
    if(phase===3){
     sprite('E020',x+side*72,y+43,76,e.a)
     glow(x+side*72,y+43,49,'#ff6800fc')
     sprite('F016',x+side*60,y-62,45)
    }
   }
   sprite('E014',x,y,126)
   sprite('E018',x,y,phase===1?50:83)
   if(phase===3)glow(x,y,76,'#ff5b00cc')
   continue
  }
  if(e.type===5){
   let x=e.x-24*Math.cos(e.a),y=e.y-lift-24*Math.sin(e.a)
   glow(x,y,18,'#44eaffbf')
   line(x,y,x-15*Math.cos(e.a),y-15*Math.sin(e.a),cyan,2)
  }
  if(e.type===3&&e.fire<.45)glow(e.x+25*Math.cos(e.a),e.y+25*Math.sin(e.a),20,'#b6ff48cc')
  if(e.type===6)glow(e.x,e.y,62,'#ffab4077')
  // Side-view sprites face east. Mirror them without rolling them upside down.
  const facing=e.lunge?angle(e,e.lunge):e.a
  if(Math.abs(Math.cos(facing))>.12)e.left=Math.cos(facing)<0
  c.save()
  c.translate(Math.round(e.x),Math.round(e.y-lift))
  if(e.left)c.scale(-1,1)
  sprite(id,0,0,size,Math.sin(facing)*(e.type===5?.46:.18))
  c.restore()
  if(e.chill>time)glow(e.x,e.y,41,'#42cdffcc')
  if(e.hit>0||e.fuse&&Math.sin(time*30)>0)glow(e.x,e.y,34,'#ffb96b')
  if(!big){
   let y=e.y-size*.51-lift
   bar(e.x-21,y,42,3,e.h/e.max,e.type===6?gold:red)
   if(e.type===6)text('精英',e.x,y-5,11,gold,'center')
  }
 }
}
function commanderHud(){
 let e=mobs.find(o=>o.type===14)
 if(!e||mode!=='play')return
 panel(636,102,648,69)
 text((wave===5?'前哨首领':'最终首领')+'    /    '+['','母巢中枢 · 轰击','裂隙母巢 · 召唤','赤焰暴君 · 狂暴'][e.phase],658,133,21,gold)
 text(Math.ceil(e.h/e.max*100)+'%',1260,133,21,'white','right')
 bar(658,145,604,10,e.h/e.max,red)
 for(let i of [1,2])rect(658+604*i*.33,142,3,16,'#081424')
}
