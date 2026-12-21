const fs=require('fs'),assert=require('assert')
const canvasStub={getContext:()=>({})}
global.document={querySelector:()=>canvasStub}
const src=['assets','arsenal','engineering','invasion','game'].map(f=>fs.readFileSync('src/'+f+'.js','utf8').split('Promise.all(')[0]).join('\n')
eval(src+`
for(let w=1;w<=10;w++){
 reset();wave=w;mode='play';mobs=[];left=9+w*2
 const types=new Set()
 for(let i=0;i<2000&&mode==='play';i++){
  tick(.025)
  mobs.forEach(e=>{types.add(e.type);assert(Number.isFinite(e.x+e.y+e.h))})
  assert(towers.every(t=>t.h>0))
 }
 assert(types.has(14)===(w===5||w===10))
 if(w>=3)assert(types.has(6))
 console.log(w,mode,towers.length,Math.ceil(core.h))
}
reset();mode='play'
let elite=enemy(6,p.x+120,p.y);elite.special=0;mobs=[elite]
invade(.02);assert(elite.lunge);time+=1;invade(.02);assert(p.s<60)
`)
