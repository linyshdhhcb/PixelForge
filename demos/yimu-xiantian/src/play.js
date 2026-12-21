const rooms=[[320,218],[176,186],[464,186],[320,298]]
const zones=[[320,210,43,25],[176,124,45,50],[464,141,42,33],[320,320,45,22]]
let targets=s.inside?rooms:garden
if(s.inside){x=320;y=lightningTrial?218:264}
const toolNames=['灵锄','灵水壶',...names],toolIds=['I001','I003',...bags]
const icon=id=>'<img alt="" src="'+art[id]+'">'
const total=a=>a.reduce((n,v)=>n+v,0)
const spots=['蒲团','藏书架','储物箱','出门']
function ui(){c.title=!s.inside&&isPlot(hover)&&s.plots[hover]?cropInfo(s.plots[hover]):'';
 refreshClock();$('#money').innerHTML=icon('I011')+s.coins;$('#stall').hidden=s.inside
 if(!trial)try{localStorage.setItem(key,JSON.stringify(s))}catch{}
 rankDisplay()
 $('#place').textContent=trial?'试炼':s.inside?'桃溪洞府':'桃溪谷'
 $('#water').innerHTML='灵泉水　<em>'+s.water+' / 6</em><div>'+Array.from({length:6},(_,i)=>'<i class="'+(i<s.water?'full':'')+'"></i>').join('')+'</div>'
 $('#help').innerHTML=icon('I007')+'手记 <kbd>H</kbd>';$('#bag').innerHTML=icon('I004')+'背包 <kbd>B</kbd>'
 $('#seeds').innerHTML=toolNames.map((n,i)=>'<button class="'+(s.tool===i?'active':'')+'" onclick="equip('+i+')" aria-pressed="'+(s.tool===i)+'"><kbd>'+(i+1)+'</kbd>'+icon(toolIds[i])+'<span>'+n+'</span>'+(i>=2?'<small>'+s.seeds[i-2]+'</small>':'')+'</button>').join('')
 let missing=names.map((n,i)=>need()[i]>s.stock[i]?n+'×'+(need()[i]-s.stock[i]):'').filter(Boolean)
 $('#goal').textContent=advice(missing)
 for(let id of ['home','pot','well'])$('#'+id).hidden=s.inside
 document.querySelectorAll('.spot').forEach(b=>b.hidden=!s.inside)
}
spots.forEach((name,i)=>{
 let b=document.createElement('button');b.className='spot';b.textContent=name
 b.style.left=zones[i][0]/6.4+'%';b.style.top=[45,17,23,88][i]+'%'
 b.onclick=()=>go(i);$('article').append(b)
})
function equip(i){
 s.tool=i;if(i>=2)s.sel=i-2
 ui();tip([ '点草地开垦 · 空田翻土 · 成熟时整行采收','点击幼苗 · 整行浇灌'][i]||names[s.sel]+'种子 · 点击空田播种')
}
function farm(k,tool){
 const p=s.plots[k],row=plotRow(k)
 if(tool===0&&!p&&!s.tilled[k]){
 s.tilled[k]=true;tip('翻土完成 · 生长进度增加半天');return
 }
 if(tool<2){
 let count=0
 for(let j of row){
 let v=s.plots[j];if(!v)continue
 if(tool===0&&ripe(v)){
 s.stock[v.i]++;s.harvest++;s.plots[j]=null;count++;burst(...garden[j],'#fff795')
 }else if(tool===1&&!v.wet&&!ripe(v)&&s.water){
 waterPlot(j);count++
 }}
 tip(count?(tool?'已浇灌 ':'已采收 ')+count+' 株':tool===0?'这行没有成熟灵草':s.water?'这行没有缺水的幼苗':'请去灵泉补水')
 }else if(!p){if(!s.seeds[tool-2])return;s.seeds[tool-2]--;s.plots[k]={i:tool-2,age:s.tilled[k]?.5:0,wet:false};s.tilled[k]=false;tip('已播种 · 再点浇水，或按 2 整行浇灌')}
 else if(!ripe(p)&&!p.wet){if(!s.water)tip('请去灵泉补水');else{waterPlot(k);tip('浇水完成')}}
 else if(!ripe(p))tip(cropInfo(p))
 else{s.stock[p.i]++;s.harvest++;s.plots[k]=null;tip(names[p.i]+' +1')}
}
function waterPlot(j){
 s.water--;s.plots[j].since=s.minute;s.plots[j].wet=true;burst(...garden[j],'#84edff')
}
function enter(inside){
 awakening=false;pose=null;queued=null;heading="down";s.inside=inside;targets=inside?rooms:garden;x=inside?320:176;y=inside?265:156
 path=[];keys={};fx=[];hover=-1;$('#note').hidden=true;ui()
}
function indoorAction(k){
 if(k===3)return enter(false)
 if(k===2)return inventory(0,true)
 if(k===1)return cultivate(1)
 cultivate(0)
}
$('#help').onclick=()=>journal()
$('#bag').onclick=()=>inventory()
function inventory(tab=0,chest=false,index=0){
 queued=null;path=[];keys={};modal.className='pack'
 const pages=chest?['随身药材','箱中药材']:['灵草','丹药','农具','种子']
 let list=chest||tab===0?names:tab===1?formulas.map(v=>v.name):tab===2?toolNames.slice(0,2):names.map(n=>n+'种子')
 let images=chest||tab===0?ids:tab===1?formulas.map(v=>v.img):tab===2?toolIds.slice(0,2):bags
 let counts=chest&&tab?s.chest:s.stock
 let amount=i=>chest||!tab?counts[i]:tab===1?s.elixirs[i]:tab===2?1:s.seeds[i]
 let description=chest?'背包 '+s.stock[index]+' 株　·　木箱 '+s.chest[index]+' 株':!tab?'炼制'+pill()+'需 '+need()[index]+' 株。<br>储物箱另存 '+s.chest[index]+' 株。':tab===1?formulas[index].desc:tab===2?['在空旷草地开田，翻土增加半天进度，也能整行采收。','浇灌整行幼苗，每株消耗一份水。'][index]:'需浇水 '+days[index]+' 天 · 坊市 '+costs[index]+' 灵石一袋。'
 modal.innerHTML='<section class="heading">'+icon(chest?'B024':'I004')+'<h2>'+(chest?'洞府木箱':'随身背包')+'</h2><button id="closePack">关闭</button></section><section class="tabs">'+pages.map((n,i)=>'<button class="'+(i===tab?'active':'')+'">'+n+'</button>').join('')+'</section><div class="body"><div class="slots">'+Array.from({length:8},(_,i)=>i<list.length?'<button aria-label="'+list[i]+'" class="'+(i===index?'active':'')+'">'+icon(images[i])+'<small>'+amount(i)+'</small></button>':'<i></i>').join('')+'</div><aside><div class="displayItem">'+icon(images[index])+'</div>'+'<strong>'+list[index]+' × '+amount(index)+'</strong><p>'+description+'</p><div id="ops"></div></aside></div><div class="summary">'+icon("I011")+s.coins+" 灵石　 ·　"+(chest?'木箱药材共 '+total(s.chest)+' 株':'累计采收 '+s.harvest+' 株　·　'+(s.skill?'已习春生诀':'未习功法'))+'　·　随身药材 '+total(s.stock)+' 株</div>'
 $('#closePack').onclick=()=>modal.close()
 modal.querySelectorAll('.tabs button').forEach((b,i)=>b.onclick=()=>inventory(i,chest))
 modal.querySelectorAll('.slots button').forEach((b,i)=>b.onclick=()=>inventory(tab,chest,i))
 function op(n,fn){let b=document.createElement('button');b.textContent=n;b.disabled=!fn;b.onclick=fn;$('#ops').append(b)}
 if(chest){
 for(let q of [1,counts[index]]){if(q>1||!$('#ops').children.length)op((tab?'取出':'存入')+(q===1?'一株':'全部'),counts[index]?()=>{counts[index]-=q;(tab?s.stock:s.chest)[index]+=q;ui();inventory(tab,true,index)}:null)}
 }else if(tab===1&&index===1)op('服用回春丹',s.elixirs[1]?()=>{modal.close();restore()}:null)
 else if(tab===1&&s.elixirs[index]&&s.level<3)op('前往修行',()=>{modal.close();cultivate()})
 else if(tab===1)op(s.inside?'出门炼丹':'前往丹炉',()=>{modal.close();go(s.inside?3:10)})
 else if(tab===3&&!s.seeds[index])op('前往坊市',()=>{modal.close();visitMarket()})
 else op(tab===2?'装备农具':'选用种子',()=>{modal.close();equip(tab===2?index:index+2)})
 decorate();if(!modal.open)modal.showModal()
}










