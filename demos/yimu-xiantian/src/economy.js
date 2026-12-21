const shopIndex=garden.push([390,154])-1,bags=['I012','I013','I014'],days=[2,3,4],costs=[4,6,9]
const ripe=p=>!!p&&p.age>=days[p.i]
for(let p of s.plots)if(p&&p.age==null){
 p.age=p.end&&p.end<=Date.now()?days[p.i]:p.boost?.5:0
 p.wet=!!p.end&&!ripe(p);delete p.end
}
function grow(p,amount){p.age=Math.min(days[p.i],p.age+amount);if(ripe(p))p.wet=false}
function dawn(){
 let newly=0
 for(let p of s.plots)if(p?.wet){grow(p,growthRate());p.wet=false;if(ripe(p))newly++}
 s.minute=0;s.sat=0;s.day++;s.water=6;ui()
 tip('第 '+s.day+' 日 · '+(newly?newly+' 株成熟':'晨露初生，记得浇水'))
}
function refreshClock(){
 let m=(360+Math.floor(s.minute/10)*10)%1440
 $('#clock').innerHTML=icon(nightTime()?'I023':'I022')+'<span>第 '+s.day+' 日<br>'+String(Math.floor(m/60)).padStart(2,'0')+':'+String(m%60).padStart(2,'0')+'</span>'
}
function advance(dt){
 let before=Math.floor(s.minute/10)
 s.minute+=dt*12
 if(s.minute>=1440)dawn()
 else if(Math.floor(s.minute/10)!==before){
 refreshClock()
 if(!trial)try{localStorage.setItem(key,JSON.stringify(s))}catch{}
 }
}
function progress(p){
 return Math.min(.999,(p.age+(p.wet?Math.max(0,s.minute-(p.since||0))/Math.max(1,1440-(p.since||0))*growthRate():0))/days[p.i])
}
function cropInfo(p){
 return names[p.i]+' · '+(ripe(p)?'成熟可采收':(p.wet?'已浇水':'缺水')+' · 还需 '+Math.ceil((days[p.i]-p.age)/growthRate())+' 天')
}
function renderCrop(p,a,b,t,k){
 let done=ripe(p),u=progress(p)
 if(p.wet)rect(a-15,b-15,30,30,'#36143363')
 if(done){
 ctx.drawImage(pics[ids[p.i]],a-16,b-19,32,32)
 let j=b-17+Math.round(2*Math.sin(t*4+k));rect(a+8,j,7,1,'#fffbb5');rect(a+11,j-3,1,7,'#fffbb5')
 }else{
 if(u<.13){for(let i=-1;i<=1;i++){oval(a+i*5,b+3+i%2*3,2,2,'#522d1f');rect(a-1+i*5,b+2+i%2*3,3,2,'#fbd689')}}
 else{
 let w=u<.4?18:u<.67?24:28
 ctx.drawImage(pics[u<.4?'C006':'C007'],a-w/2,b+10-w,w,w)
 if(u>=.67)ctx.drawImage(pics[ids[p.i]],a-7,b-16,14,14)
 }
 if(!p.wet){oval(a+9,b-10,3,3,'#6bdeff');rect(a+8,b-15,2,4,'#6bdeff');rect(a+7,b-11,1,2,'white')}
 rect(a-11,b+10,22,3,'#432739');rect(a-10,b+11,Math.ceil(20*u),1,'#c4fc69')
 }
}
function stall(t){
 oval(390,140,32,6,'#21472572')
 ctx.drawImage(pics.B025,358,81,64,64)
}
function lighting(t){
 let h=s.minute/60,night=Math.min(1,Math.max(0,(h-11)/2.5),Math.max(0,(24-h)/1.6))
 let sunset=Math.max(0,1-Math.abs(h-12)/2)
 let sunrise=Math.max(0,1-Math.min(h,24-h)/1.4)
 ctx.save()
 ctx.globalAlpha=s.inside?.38:1
 rect(0,0,640,368,'rgba(255,130,40,'+(.27*sunset+.12*sunrise)+')')
 rect(0,0,640,368,'rgba(15,24,80,'+night*.62+')')
 if(night>.02){
 ctx.globalAlpha=night
 for(let [a,b,r] of s.inside?[[120,68,65],[520,68,65]]:[[176,115,60],[390,125,51],[480,102,52],[423,212,31]]){
 const g=ctx.createRadialGradient(a,b,0,a,b,r)
 g.addColorStop(0,a>400?'#61fbff80':'#ffc73c99');g.addColorStop(1,'#ffc73c00');rect(a-r,b-r,2*r,2*r,g)
 if(!s.inside&&a<400)for(let i of [-1,1])rect(a+i*21-2,b-7,4,7,'#ffde81')
 }
 if(!s.inside)for(let i=0;i<44;i++){
 let a=60+i*57%510+Math.sin(t+i)*8,b=130+i*91%190+Math.cos(t+i*2)*6
 ctx.globalAlpha=night*(.55+.45*Math.sin(t*3+i));oval(a,b,2,2,'#cfff563d');rect(a,b,1,2,'#fffeb1')
 }
 }
 ctx.restore()
}
function visitMarket(){
 if(pose)return tip('请先完成当前动作');if(s.inside)enter(false)
 go(shopIndex)
}
$('#money').onclick=visitMarket
$('#stall').onclick=visitMarket
function stockOf(tab){return [s.seeds,s.stock,s.elixirs][tab]}
function price(tab,i){
 let base=[costs,[9,14,21],[62,32,104]][tab][i]
 return demand(tab,i)?Math.round(base*1.25):base
}
function demand(tab,i){return (tab-1)*3+i===(s.day-1)%6}
function trade(tab,i,n){
 const arr=stockOf(tab),sum=n*price(tab,i)
 if(!Number.isSafeInteger(n)||n<1||(tab?arr[i]<n:sum>s.coins))return false
 arr[i]+=tab?-n:n
 s.coins+=tab?sum:-sum;s.ledger[tab?0:1]+=sum
 syncPills();ui();return true
}
function poor(){return s.coins<4&&!total(s.seeds)&&!s.plots.some(Boolean)}
function market(tab=0,receipt=''){
 path=[];keys={};queued=null;modal.className='pack bazaar'
 let labels=['买种子','卖药材','卖丹药'],titles=tab===2?formulas.map(f=>f.name):names.map(n=>n+(tab?'':'种子'))
 let images=[bags,ids,formulas.map(f=>f.img)][tab],hot=(s.day-1)%6
 let hotName=hot<3?names[hot]:formulas[hot-3].name
 modal.innerHTML='<section class="heading">'+icon('B025')+'<h2>桃溪坊市</h2><span>'+icon('I011')+s.coins+' 灵石</span><button onclick="modal.close()">离开</button></section><section class="tabs">'+labels.map((v,j)=>'<button class="'+(j===tab?'active':'')+'" onclick="market('+j+')">'+v+'</button>').join('')+'</section><div class="offer">第 '+s.day+' 日　'+hotName+' 收购价上涨 25%</div>'+titles.map((n,i)=>{
 const value=price(tab,i),count=stockOf(tab)[i],max=tab?count:Math.floor(s.coins/value)
 return '<section class="ware">'+icon(images[i])+'<div>'+n+'<small>持有 '+count+(tab?'':'　生长 '+days[i]+' 天')+'</small></div><strong class="'+(demand(tab,i)?'hot':'')+'">'+icon('I011')+value+'</strong>'+[1,tab?max:5].map((q,j)=>'<button '+(max<q||!q||j&&tab&&max===1?'disabled':'')+' onclick="order('+tab+','+i+','+q+')">'+(tab?j?'全卖':'卖 1':'买 '+q)+'</button>').join('')+'</section>'
 }).join('')+'<div class="summary">'+(receipt||'累计收入 '+s.ledger[0]+'　·　购种支出 '+s.ledger[1]+'　·　每日清晨换价')+'</div>'
 if(poor()){
 let b=document.createElement('button');b.textContent='领取救急冰晶花种';b.onclick=()=>{if(poor()){s.seeds[0]++;ui();market(0,'已领取一粒救急花种')}};modal.append(b)
 }
 decorate();if(!modal.open)modal.showModal()
}
function order(tab,i,n){
 if(trade(tab,i,n))market(tab,(tab?'卖出 ':'购入 ')+(tab===2?formulas[i].name:names[i])+' × '+n+'　'+(tab?'+':'−')+price(tab,i)*n+' 灵石')
}


