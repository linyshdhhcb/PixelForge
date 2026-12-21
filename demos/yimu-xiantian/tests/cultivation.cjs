const fs=require('fs'),assert=require('assert')
let el={style:{},getContext:()=>({}),append(){},showModal(){},close(){}},document={querySelector:()=>el,querySelectorAll:()=>[],createElement:()=>({style:{}})},state,localStorage={getItem:()=>state,setItem:(k,v)=>state=v},Image=class{decode(){}},requestAnimationFrame=()=>{},setTimeout=()=>{}
eval(fs.readFileSync(__dirname+'/../index.html','utf8').split('<script>')[1].split('</script>')[0]+`
function flush(){for(let i=0;i<400&&(path.length||pose);i++)movement(.03);assert(!pose&&!path.length)}
function visit(k){go(k);flush()}
function duel(pattern){
 beginStorm();assert(storm)
 for(let ok of pattern){
 storm.age=ok?storm.delay+storm.goal*(2.5-.15*storm.round):storm.delay
 guard()
 let end=nextBolt()
 if(end){finishStorm(end);flush();return}
 }
 throw Error('unfinished')
}
visit(9);visit(0);sitDown(-1);assert(!pose)
s.root=1;s.elixirs[0]=2;syncPills();sitDown(0);flush()
assert.equal(s.xp,37);assert(!eligible());assert.equal(s.level,0)
sitDown(0);assert(!pose);sitDown(-1);flush();assert.equal(s.xp,59)
sitDown(-1);assert(!pose);dawn();sitDown(-1);flush();assert(eligible())
duel([false,false]);assert.equal(s.xp,54);assert.equal(s.level,0)
sitDown(-1);flush();buyWard();duel([false,true,true]);assert.equal(s.level,1);assert(!s.ward)
for(let i=1;i<=2;i++){
 s.coins+=30;visit(1);study(0);assert.equal(s.books[0],i+1)
 visit(0);for(let z=0;z<12&&!eligible();z++){if(s.sat>=2)dawn();sitDown(-1);flush()}
 assert(eligible());duel([true,true,true,true,true]);assert.equal(s.level,i+1)
}
assert.equal(JSON.parse(state).level,3);assert.equal(storm,null)
console.log('PASS: root, pills, daily caps, ward, loss, three breakthroughs, save')
`)
