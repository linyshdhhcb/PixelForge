let heading='down',stride=0,pose=null,restTime=0,queued=null
function perform(id,duration,impact,apply,flip=false){
 pose={id,duration,impact,apply,flip,age:0,done:false}
 path=[];walking=false;restTime=0;stride=0
}
function tickPose(dt){
 const p=pose
 p.age+=dt
 if(!p.done&&p.age>=p.impact){
 p.done=true;p.apply()
 }
 if(p.age>=p.duration){
 pose=null
 if(queued&&!modal.open){let args=queued;queued=null;go(...args)}
 else queued=null
 }
}
function meditate(done){
 heading='down'
 perform('sit',3.2,3.18,done)
}
function farmMotion(k,tool){
 if(k>=12&&!s.opened[k]&&tool!==0)return tip("先用灵锄开垦草地")
 if(tool>=2&&!s.plots[k]&&!s.seeds[tool-2])return tip('种子已用完 · 按 M 前往坊市')
 let js=tool<2?plotRow(k):[k]
 const grown=ripe
 let id=tool===0?(!s.plots[k]&&!s.tilled[k]?'hoe':'pick'):tool===1?'pour':!s.plots[k]?'hoe':!ripe(s.plots[k])&&!s.plots[k].wet?'pour':'pick'
 if(id==='hoe')js=[k];let valid=js.filter(j=>id==='hoe'||(id==='pour'?s.water&&s.plots[j]&&!s.plots[j].wet&&!ripe(s.plots[j]):grown(s.plots[j])))
 const finish=()=>{if(k>=12&&!s.opened[k]){s.opened[k]=true;s.tilled[k]=true;tip("已开垦新田 · 按 3–5 选种")}else farm(k,tool);ui()}
 if(!valid.length){finish();return}
 const [a,b]=garden[k],left=x>a
 heading=left?'left':'right'
 let item=s.plots[valid[0]]?.i
 perform(id,id==='pour'?.96:.76,id==='pour'?.61:.42,()=>{
 finish()
 if(id==='hoe')burst(a,b,'#ae683d')
 },left)
 Object.assign(pose,{a,b,item})
}
// Eight movement directions share four strips. Keep a compatible facing
// through diagonal travel, even when floating point rounding changes the larger delta.
function walkHeading(dx,dy){
 const h=dx>0?'right':'left',v=dy>0?'down':'up'
 const ax=Math.abs(dx),ay=Math.abs(dy)
 if(ax>ay*1.2)return h
 if(ay>ax*1.2)return v
 if(heading===h||heading===v)return heading
 return h
}
const stepPixels=15
function movement(dt){
 if(pose){tickPose(dt);return}
 let ox=x,oy=y
 move(dt)
 if(pose||modal.open||Math.hypot(x-ox,y-oy)>15){walking=false;return}
 let dx=x-ox,dy=y-oy,len=Math.hypot(dx,dy)
 walking=len>.01
 if(walking){
 restTime=0
 let prev=stride;stride+=len
 heading=walkHeading(dx,dy)
 if(Math.floor(prev/(2*stepPixels))!==Math.floor(stride/(2*stepPixels))&&!s.inside)
 fx.push({a:x,b:y,color:'#ffeb9a99',v:Math.random()*6-3,w:-12,t:0})
 }else{restTime+=dt;stride=0}
}
function drawHero(t){
 const p=pose,phase=p?p.age/p.duration:0
 let id=p?.id||(walking?heading:heading==='down'?'idle':heading)
 let frame=p?(id==='sit'?Math.floor(p.age*2.5)%4:Math.min(3,Math.floor(phase*4))):walking?Math.floor(stride/stepPixels)%4:id==='idle'?Math.floor(restTime*3)%4:1
 let {a,b}=p||{}
 ctx.save();ctx.translate(Math.round(x),Math.round(y))
 oval(0,0,12,3,'#183e3577')
 if(id==='sit'){
 let m=Math.sin(phase*Math.PI)
 for(let i=0;i<36;i++){
 let angle=i*Math.PI/18+t*1.8,r=18+4*m
 rect(Math.cos(angle)*r,Math.sin(angle)*r*.35,2,1,i%2?'#a1ffea':'#ffde76')
 }
 for(let i=0;i<18;i++){
 let u=(t*.65+i*.173)%1
 rect(Math.cos(t+i*3)*17,-u*45,1,2,'#bcffdc')
 }}
 if(p?.flip)ctx.scale(-1,1)
 // Align the feet with the shadow across strips. Frames 1 and 3 are passing poses.
 if(id==='down')ctx.translate(frame<2?1:-1,1)
 else if(id==='up')ctx.translate(0,frame%2?3:1)
 else if(p&&id!=='sit')ctx.translate(0,id==='hoe'&&frame!==2?3:1)
 let lift=!p&&!walking&&id!=='idle'&&Math.sin(restTime*3)>.25?1:0
 if(lift){
 ctx.drawImage(pics[id],frame*32,0,32,22,-24,-46,48,33)
 ctx.drawImage(pics[id],frame*32,21,32,11,-24,-14,48,17)
 }else ctx.drawImage(pics[id],frame*32,0,32,32,-24,-45,48,48)
 ctx.restore()
 if(id==='pour'&&phase>.26&&phase<.84){
 for(let i=0;i<9;i++){
 let u=(i/9+t*3)%1
 rect(a+(p.flip?-1:1)*(7+2*u),b-15+u*u*15,2,2,i%2?'#bffff8':'#55d9ef')
 }}
 if(id==='pick'&&phase>.52){
 let u=(phase-.52)/.48
 ctx.globalAlpha=Math.min(1,3*(1-u))
 ctx.drawImage(pics[ids[p.item]],Math.round(a-9+(x-a)*u),Math.round(b-15-u*43),18,18)
 ctx.globalAlpha=1
 }
}



