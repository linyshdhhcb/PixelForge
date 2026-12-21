const fs=require('fs'),assert=require('assert')
let state,el={style:{},getContext:()=>({}),append(){},showModal(){},close(){}},document={querySelector:()=>el,querySelectorAll:()=>[],createElement:()=>({style:{}})},localStorage={getItem:()=>state,setItem:(k,v)=>state=v},Image=class{decode(){}},requestAnimationFrame=()=>{}
eval(fs.readFileSync(__dirname+'/../index.html','utf8').split('<script>')[1].split('</script>')[0]+
`
function flush(){for(let i=0;i<400&&(path.length||pose);i++)movement(.03);assert(!pose&&!path.length)}
let actions
panel=(title,d,a)=>{console.log(title);actions=a}
function visit(k){
go(k);flush()
if(k===9||k===3&&!s.inside&&x===176)return;assert(Math.hypot(x-targets[k][0],y-targets[k][1])<(!s.inside&&k<9?20:4))
}

visit(0);visit(4)
assert.deepEqual(s.stock,[1,1,0])
assert(trade(1,0,1));assert.equal(s.coins,47)
assert(trade(0,2,1));assert.equal(s.coins,38)
assert(!trade(0,2,100));assert(!trade(1,0,1))
equip(4);visit(1);assert.equal(s.seeds[2],2)
dawn();assert.equal(s.plots[1].age,0)
for(let i=0;i<4;i++){
 visit(1);assert(s.plots[1].wet)
 visit(1);assert.equal(s.water,5)
 visit(9);visit(0);meditate(()=>dawn());flush();visit(3)
 assert.equal(s.plots[1].age,i+1)
}
visit(1);assert.equal(s.stock[2],1)
equip(2);visit(0);visit(0);dawn();visit(0);dawn();visit(0)
assert.deepEqual(s.stock,[1,1,1])
visit(10);[0,1,2].forEach(addHerb);ignite()
for(let goal of formulas[0].heat){lab.fire=goal;for(let i=0;i<25;i++)cook(.04)}
assert.equal(s.pills,1);lab=null
visit(shopIndex);assert(trade(2,0,1));assert.equal(s.pills,0)
assert.equal(s.coins,100);assert(trade(0,0,5));assert.equal(s.coins,80)
console.log(s.day,s.coins,s.ledger,s.seeds)
s.seeds[0]=0;equip(2);visit(1);assert(!s.plots[1]);s.coins=0;s.seeds=[0,0,0];assert(poor())
console.log('passed')
`)
