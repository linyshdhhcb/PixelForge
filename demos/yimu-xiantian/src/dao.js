const realms=['凡人','炼气','筑基','金丹'],rootNames=['木灵根','水灵根','火灵根'],gems=['I015','I016','I017']
const benefits=['浇过水的灵草每天多长半天','夜间打坐额外获得 10 修为','每炼成一炉丹药获得 8 修为']
const manuals=['引气诀','望月心经','金刚护身诀']
const growthRate=()=>1+(s.skill?.5:0)+(s.root===0?.5:0)
const cap=()=>[60,120,180,180][s.level],needSits=()=>s.level+2
const full=()=>s.xp>=cap(),eligible=()=>s.level<3&&s.root>=0&&full()&&s.sessions>=needSits()&&s.books[s.manual]>s.level
const byMat=()=>s.inside&&Math.hypot(x-320,y-218)<16
const byShelf=()=>s.inside&&Math.hypot(x-176,y-186)<16
const nightTime=()=>s.minute>=720
function rankDisplay(){
 $('#rank').innerHTML=icon(s.level===3?'I021':gems[s.root]||'I025')+'<span>'+realms[s.level]+' · 修行<small>'+ (s.level===3?'金丹已成':s.xp+' / '+cap())+'</small><i style="width:'+Math.round(s.xp/cap()*100)+'%"></i></span>'
}
function advice(missing){
 if(s.level===3)return '金丹已成 · 灵田 '+(9+Object.keys(s.opened).length)+' 格'
 if(s.root<0)return '点击修行 · 选择灵根'
 if(eligible())return '修行圆满 · 前往蒲团渡劫'
 if(s.books[s.manual]<=s.level)return '藏书架 · 提升心法至 '+(s.level+1)+' 层'
 if(s.sat>=2)return '今日已修两次 · 可休息至翌晨'
 if(s.inside)return '蒲团打坐 · 今日 '+s.sat+' / 2 次'
 return !s.water?'前往灵泉补水':ready()?'可炼丹 · 打坐时服用':missing.length?'炼丹尚需 '+missing.join(' '):'前往蒲团打坐'
}
let storm=null
$('#rank').onclick=()=>cultivate()
function focusPlace(k){
 modal.close()
 if(s.inside)go(k)
 else go(9)
}
function lineButton(text,code,allowed=true){
 return '<button '+(allowed?'onclick="'+code+'"':'disabled')+'>'+text+'</button>'
}
function cultivate(page=0){
 if(pose||storm)return
 queued=null;keys={};path=[]
 modal.className='pack spirit'
 const max=s.level===3
 const header='<section class="heading">'+icon('I021')+'<h2>修行录</h2><span>'+realms[s.level]+'　·　'+(rootNames[s.root]||'未定灵根')+'</span><button onclick="modal.close()">合卷</button></section>'
 const tabs='<section class="tabs">'+['静修','功法','渡劫'].map((v,i)=>'<button class="'+(page===i?'active':'')+'" onclick="cultivate('+i+')">'+v+'</button>').join('')+'</section>'
 const meter='<div class="xp"><div style="width:'+(max?100:100*s.xp/cap())+'%"></div><span>'+(max?'金丹已成 · 本章圆满':'修为　'+s.xp+' / '+cap()+'　　　打坐　'+Math.min(s.sessions,needSits())+' / '+needSits())+'</span></div>'
 let body=''
 if(page===0&&s.root<0){
 body='<p>选择本局灵根，天赋会伴随整个修行过程。</p><div class="roots">'+rootNames.map((n,i)=>'<button onclick="confirmRoot('+i+')">'+icon(gems[i])+'<strong>'+n+'</strong><small>'+benefits[i]+'</small></button>').join('')+'</div>'
 }else if(page===0){
 let can=s.sat<2&&!max&&(!full()||s.sessions<needSits())
 body='<div class="practice"><div>'+icon(gems[s.root])+'<strong>'+rootNames[s.root]+'</strong><small>'+benefits[s.root]+'</small></div><div><strong>'+manuals[s.manual]+' · '+s.books[s.manual]+' 层</strong><small>每次 4 小时　今日已修 '+s.sat+' / 2 次</small>'
 if(!byMat())body+=lineButton(s.inside?'走到蒲团':'前往洞府','focusPlace(0)')
 else if(max)body+=lineButton('静心吐纳','modal.close();meditate(()=>burst(x,y,&quot;#ffdc75&quot;))')
 else if(!can)body+=lineButton(s.sat>=2&&s.sessions<needSits()?'今日已修满':'查看突破条件','cultivate(2)',s.sat<2||s.sessions>=needSits())
 else {
 body+=lineButton('打坐修炼　+'+gain(-1),'sitDown(-1)')
 for(let i of [0,2])body+=lineButton(icon(formulas[i].img)+formulas[i].name+' × '+s.elixirs[i]+'　打坐 +'+gain(i),'sitDown('+i+')',s.elixirs[i]>0&&s.pillDay!==s.day&&!full())
 body+='<small>'+(s.pillDay===s.day?'今日已服丹':'修炼丹每日限服一颗，修为不超过当前上限')+'</small>'
 }
 body+='</div></div>'
 }else if(page===1){
 body='<small>修炼心法仅主修的一门生效。春生诀常驻。现有 '+s.coins+' 灵石。</small>'
 for(let i=0;i<4;i++){
 let lv=i===3?Number(s.skill):s.books[i],top=lv===(i===3?1:3),cost=i===3?0:(lv+1)*10
 let priceText=i===3?'各一株灵草':cost+' 灵石'
 body+='<section class="book">'+icon(['I018','I016','I019','C007'][i])+'<div><strong>'+(manuals[i]||'春生诀')+(lv&&i!==3?' · '+lv+' 层':'')+'</strong><small>'+['日夜均衡，每层增加 6 修为','夜修强，夜间额外增加 14 修为','渡劫时护体时机更宽松','每日浇水后多长半天'][i]+'</small></div>'
 if(i<3&&lv)body+=lineButton(s.manual===i?'主修':'切换','selectBook('+i+')',i!==s.manual)
 body+=top?'<small>已圆满</small>':lineButton((lv?'提升 ':'研习 ')+priceText,'study('+i+')',byShelf()&&(i===3?s.stock.every(n=>n>0):s.coins>=cost))
 body+='</section>'
 }
 if(!byShelf())body+=lineButton(s.inside?'走到藏书架':'前往洞府 · 藏书架','focusPlace(1)')
 }else{
 if(max)body='<p>'+icon('I021')+'<br>金丹已成。可继续经营仙田、研习功法和炼丹。</p>'
 else{
 let checks=[[s.root>=0,'灵根已定'],[full(),'修为满 '+cap()],[s.sessions>=needSits(),'本境打坐 '+needSits()+' 次'],[s.books[s.manual]>s.level,'主修心法 '+(s.level+1)+' 层']]
 body='<div class="gate">'+icon('I020')+'<strong>'+realms[s.level]+'　→　'+realms[s.level+1]+'</strong><div>'+checks.map(([ok,n])=>'<small class="'+(ok?'met':'')+'">'+(ok?'已达':'尚需')+' · '+n+'</small>').join('')+'</div></div><p>共 '+(3+s.level)+' 道雷，金针进入青色区时按空格或点击护体。<br>失误两次则渡劫失败，损失 10% 修为，保留打坐进度。</p>'
 body+=lineButton(icon('I019')+(s.ward?'护体符已备 · 可抵一次失误':'备护体符 · 12 灵石（可选）'),'buyWard()',!s.ward&&s.coins>=12)
 body+=byMat()?lineButton('引动天雷','beginStorm()',eligible()):lineButton(s.inside?'前往蒲团':'前往洞府','focusPlace(0)')
 }}
 if(page===0&&byMat())body+=lineButton('休息至翌晨 · 已浇水 '+s.plots.filter(p=>p?.wet&&!ripe(p)).length+' 株','modal.close();meditate(()=>dawn())')
 modal.innerHTML=header+tabs+meter+body
 decorate();if(!modal.open)modal.showModal()
}
function confirmRoot(i){
 modal.close()
 panel('结缘 · '+rootNames[i],icon(gems[i])+'<br>'+benefits[i]+'。本局选定后无法更换。',[['确定灵根',()=>{if(s.root<0)s.root=i;ui();cultivate()}]])
}
function selectBook(i){if(s.books[i])s.manual=i;ui();cultivate(1)}
function study(i){
 if(!byShelf())return
 if(i===3){if(s.skill||s.stock.some(n=>!n))return;s.stock=s.stock.map(n=>n-1);s.skill=true}
 else{let lv=s.books[i],n=10*(lv+1);if(lv>=3||s.coins<n)return;s.coins-=n;s.books[i]++;s.manual=i}
 ui();cultivate(1)
}
function gain(i){
 const b=s.books[s.manual],night=nightTime()
 return Math.min(cap()-s.xp,[16+6*b,12+6*b+(night?14:0),13+5*b][s.manual]+(s.root===1&&night?10:0)+(i===0?15:i===2?30:0))
}
function sitDown(i){
 if(!byMat()||s.sat>=2||s.root<0||s.level>=3||pose||full()&&s.sessions>=needSits()||i>=0&&(s.pillDay===s.day||!s.elixirs[i]||full()))return
 modal.close();let n=gain(i)
 meditate(()=>{
 if(i>=0){s.elixirs[i]--;s.pillDay=s.day;syncPills()}
 s.sat++;s.sessions++;s.xp+=n
 s.minute+=240;if(s.minute>=1440){let extra=s.minute-1440;dawn();s.minute=extra}
 burst(x,y,'#adffef');ui();tip('打坐一周天 · 修为 +'+n+'　'+s.xp+' / '+cap())
 })
}
function buyWard(){if(s.coins>=12&&!s.ward){s.coins-=12;s.ward=true;ui();cultivate(2)}}
function beginStorm(){
 if(!byMat()||!eligible()||storm)return
 storm={round:0,total:3+s.level,miss:0,age:0,flash:0,goal:.61,width:s.manual===2?.18:.12,last:'等待金针进入青色区',delay:.8}
 modal.className='pack thunder'
 modal.innerHTML='<section class="heading">'+icon('I020')+'<h2>'+realms[s.level+1]+'雷劫</h2><span id="bolts"></span></section><canvas width="320" height="176"></canvas><section class="fate"><span id="verdict"></span><span id="misses"></span></section><button id="shield">护体　〔空格〕</button><small>每道雷只能护体一次，金针进入青色区再出手。</small>'
 $('#shield').onclick=guard
 modal.oncancel=e=>{if(storm)e.preventDefault()}
 decorate();stormText()
}
function stormText(){
 let a=storm
 $('#bolts').textContent='第 '+Math.min(a.round+1,a.total)+' / '+a.total+' 道'
 $('#verdict').textContent=a.last
 $('#misses').textContent=(s.ward?'护符可用　':'')+'失误 '+a.miss+' / 2'
 $('#shield').disabled=a.flash>0
}
function needle(a){return Math.max(0,(a.age-a.delay)/(2.5-.15*a.round))}
function resolveBolt(){
 const a=storm
 if(!a||a.flash>0)return
 let success=Math.abs(needle(a)-a.goal)<=a.width
 if(success)a.last='护体成功'
 else if(s.ward){s.ward=false;a.last='灵符替你挡下一击';ui()}
 else{a.miss++;a.last='失守 · 心神受损'}
 a.good=success||a.last.includes('灵符');a.flash=.78
}
function guard(){if(!storm||storm.flash>0||storm.age<storm.delay)return;resolveBolt();stormText()}
function nextBolt(){
 let a=storm
 a.round++;a.age=0;a.flash=0;a.delay=.36
 a.goal=[.61,.42,.73,.35,.6][a.round]
 if(a.miss>=2||a.round>=a.total)return a.miss<2?'win':'loss'
 return ''
}
function finishStorm(result){
 storm=null;modal.close();modal.oncancel=null
 if(result==='loss'){
 let lost=Math.ceil(cap()*.1)
 s.xp=Math.max(0,s.xp-lost);ui()
 panel('雷劫未过',icon('I020')+'<br>损失 '+lost+' 修为，心法与打坐进度保留。<br>重新修满后可以再试。')
 return
 }
 s.level++;s.sessions=0;s.xp=s.level===3?cap():0;syncPills();ui()
 awakening=true;document.querySelectorAll('.spot').forEach(b=>b.hidden=true)
 meditate(()=>{
 awakening=false;ui();burst(x,y,'#fdf39a')
 panel('踏入'+realms[s.level],icon(s.level===3?'I021':'I010')+'<br>'+['','气入丹田，已解锁筑基丹方。','道基已立，下一境为金丹。','金丹凝成，桃溪谷修行圆满。'][s.level])
 })
}
function stormFrame(dt,t){
 let a=storm
 if(!a)return
 if(a.flash>0){
 a.flash-=dt
 if(a.flash<=0){let end=nextBolt();if(end)return finishStorm(end);stormText()}
 }else{
 a.age+=dt
 if(needle(a)>=1){resolveBolt();stormText()}
 }
 renderStorm($('.thunder canvas').getContext('2d'),t)
}
function renderStorm(g,t){
 const a=storm
 g.imageSmoothingEnabled=false
 g.drawImage(pics.map,160,66,320,176,0,0,320,176)
 function tile(x,y,w,h,color){g.fillStyle=color;g.fillRect(Math.round(x),Math.round(y),w,h)}
 tile(0,0,320,176,'#100e37ce')
 for(let i=0;i<64;i++){
 let x=(i*53+i*i*31+320-(t*43)%320)%320,y=(i*29+i*i*13+t*113)%176
 tile(x,y,1,4,'#b6edff66')
 }
 for(let i=-2;i<=2;i++){
 const w=i===0?74:52
 g.drawImage(pics.I020,Math.round(160+i*61-w/2+Math.sin(t+i)*4),Math.round(-8+Math.sin(t*2+i)*3),w,w)
 }
 const flash=a.flash>0,ok=a.good
 let col=flash&&!ok?'#ff755e':'#68fff0'
 for(let i=0;i<72;i++){
 let v=i*Math.PI/36+t
 tile(160+Math.cos(v)*47,122+Math.sin(v)*11,2,1,col)
 if(flash&&ok)tile(160+Math.cos(v)*36,103+Math.sin(v)*36,2,2,'#ffda7a')
 }
 g.drawImage(pics.sit,Math.floor(t*3)%4*32,0,32,32,136,81,48,48)
 if(flash){
 let yEnd=ok?69:112
 for(let y=36;y<yEnd;y++){
 let x=160+Math.round(Math.sin(y*.31)*5+Math.sin(y*1.3)*2)
 tile(x-4,y,9,1,'#ae8cff88');tile(x-1,y,3,1,'#fffbc7')
 }
 if(a.flash>.56)tile(0,0,320,176,ok?'#a1fffa44':'#ff4d4d66')
 }
 tile(17,145,286,20,'#180f27');tile(20,148,280,14,'#52445d')
 tile(20+(a.goal-a.width)*280,148,Math.round(560*a.width),14,'#12c8b2')
 tile(20+a.goal*280,148,1,14,'#cefceb')
 tile(18+needle(a)*280,142,4,26,'#ffda62')
}


