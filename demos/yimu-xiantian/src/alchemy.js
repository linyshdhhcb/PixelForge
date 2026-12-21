const formulas=[
 {name:'聚气丹',img:'I005',desc:'辅助打坐，额外获得 15 修为。每日限服一颗修炼丹。',cost:[1,1,1],heat:[30,70,40]},
 {name:'回春丹',img:'I006',desc:'在背包服用，补满灵泉水，让已浇水的灵草额外生长半天。',cost:[1,1,0],heat:[30,60,30]},
 {name:'筑基丹',img:'I002',desc:'辅助打坐，额外获得 30 修为。每日限服一颗修炼丹。',cost:[2,1,2],heat:[40,90,50]}
]
const tier=()=>s.level?2:0
if(s.pills&&!s.elixirs[tier()])s.elixirs[tier()]=s.pills
function syncPills(){s.pills=s.level<2?s.elixirs[tier()]:0}
syncPills()
const isPlot=i=>i>=0&&(i<9||i>=12&&i!==shopIndex)
// Reserve paths, doors, water, stone platforms and canopy footprints.
for(let [a,b,n,m] of [[274,68,3,2],[119,215,1,3],[368,198,1,4],[402,264,1,2],[510,194,1,3],[544,194,1,2],[85,194,1,1],[277,330,1,1]]){
 for(let j=0;j<m;j++)for(let i=0;i<n;i++)garden.push([a+34*i,b+34*j])
}
function plotRow(k){
 if(k<9)return [0,1,2].map(i=>3*Math.floor(k/3)+i)
 let [a,b]=garden[k]
 return garden.map((_,i)=>i).filter(i=>i>=12&&s.opened[i]&&garden[i][1]===b&&Math.abs(garden[i][0]-a)<=34)
}
function drawPlot(a,b,k){
 if(!s.opened[k]){
 if(s.tool===0){
 const hot=hover===k||path[0]?.[3]===k
 if(hot){ctx.globalAlpha=.7;ctx.drawImage(pics.map,164,208,32,32,a-16,b-16,32,32);ctx.globalAlpha=1}
 for(let h of [-1,1])for(let v of [-1,1]){
 let col=hot?'#fff9ae':'#fffcad96'
 rect(a+h*14-(h>0?4:0),b+v*14,5,1,col);rect(a+h*14,b+v*14-(v>0?4:0),1,5,col)
 }}
 return false
 }
 ctx.drawImage(pics.map,164,208,32,32,a-16,b-16,32,32);return true
}
function restore(){
 let plants=s.plots.filter(p=>p&&p.wet&&!ripe(p))
 if(!plants.length&&s.water===6)return tip('水已满，也没有生长中的灵草')
 s.elixirs[1]--;plants.forEach(p=>grow(p,.5));s.water=6;burst(x,y,'#65ffd0');tip('回春丹 · 灵水已满，加速 '+plants.length+' 株');ui()
}
function decorate(){
 modal.querySelectorAll?.('.trim').forEach(i=>i.remove())
 if(!modal.insertAdjacentHTML)return
 modal.insertAdjacentHTML('beforeend',[0,1,2,3].map(i=>'<img class="trim t'+i+'" alt="" src="'+art.I009+'">').join(''))
}
let lab=null,awakening=false
function drawAscension(t){
 if(!awakening||pose?.id!=='sit')return
 const u=pose.age/pose.duration,h=Math.sin(Math.PI*u)
 ctx.save();ctx.translate(x,y)
 ctx.globalAlpha=.38*h;rect(-640,-368,1280,736,'#091034')
 ctx.globalAlpha=h
 for(let i=0;i<72;i++){
 let r=22+u*56,angle=i*Math.PI/36+t
 rect(Math.cos(angle)*r,Math.sin(angle)*r*.42,3,2,i%3?'#ffde80':'#faffec')
 let v=(i*.137+t*.7)%1
 rect(Math.sin(i*70)*r,-v*114,1,3+i%6,'#fffbc299')
 }
 for(let i=-3;i<=3;i++){ctx.globalAlpha=h*.09;rect(i*8-4,-260,7,267,'#fff6bd')}
 ctx.globalAlpha=Math.min(1,h*2)
 ctx.drawImage(pics.I010,-24,-77-Math.round(u*16),48,48)
 ctx.globalAlpha=Math.max(0,1-Math.abs(u-.83)*10)*.85
 rect(-640,-368,1280,736,'#fff9cc');ctx.restore()
}
function openLab(i=s.level>=3?1:tier()){
 keys={};queued=null;path=[]
 lab={i,added:[0,0,0],stage:-1,fire:10,progress:0,quality:0,age:0,fly:null}
 modal.className='lab'
 modal.innerHTML='<section class="heading">'+icon('I007')+'<h2>丹房</h2><span>桃溪谷　·　'+realms[s.level]+'</span><button id="leave">离开</button></section><div class="bench"><nav></nav><div class="kiln"><canvas width="280" height="142"></canvas><div id="control"></div></div></div><div id="herbs"></div>'
 $('#leave').onclick=()=>{modal.close();lab=null}
 decorate();paintLab()
 if(!modal.open)modal.showModal()
}
function loaded(){return formulas[lab.i].cost.every((v,i)=>v===lab.added[i])}
function addHerb(i){
 const l=lab
 if(l.stage!==-1||l.added[i]>=Math.min(s.stock[i],formulas[l.i].cost[i]))return
 l.added[i]++;l.fly={i,time:0};paintLab()
}
function paintLab(){
 const l=lab,f=formulas[l.i],busy=l.stage>=0
 const locked=l.i===2&&s.level===0
 $('nav').innerHTML='<strong>丹 方</strong>'+formulas.map((v,i)=>'<button class="'+(l.i===i?'active':'')+'" '+(busy?'disabled':'')+' onclick="openLab('+i+')">'+icon(v.img)+'<span>'+v.name+'<small>'+(i===2&&!s.level?'炼气解锁':'持有 '+s.elixirs[i])+'</small></span></button>').join('')+'<p>'+f.desc+'</p>'
 $('#herbs').innerHTML=names.map((n,i)=>'<button '+(busy||!f.cost[i]||l.added[i]>=Math.min(s.stock[i],f.cost[i])||locked?'disabled':'')+' onclick="addHerb('+i+')">'+icon(ids[i])+'<span>'+n+'<small>背包 '+s.stock[i]+' 株</small></span><em>'+(f.cost[i]?l.added[i]+' / '+f.cost[i]:'无需')+'</em></button>').join('')
 let q=$('#control')
 if(!busy){
 let insufficient=f.cost.some((v,i)=>s.stock[i]<v)
 q.innerHTML='<div class="instruction">'+(locked?'踏入炼气后可开炉':insufficient?'药材不足，返回仙田采收':loaded()?'药材已齐，准备起火':'点击下方药材，逐株放入丹炉')+'</div><section><button onclick="openLab(lab.i)">撤回</button><button class="primary" onclick="ignite()" '+(!loaded()||locked?'disabled':'')+'>点火开炉</button></section>'
 }else if(l.stage<3){
 q.innerHTML='<div id="readout"></div><div class="gauge"><i></i><b></b></div><progress max="1" value="0"></progress><section><button onclick="adjust(-10)">减火 −</button><button class="primary" onclick="adjust(10)">添火 ＋</button></section>'
 readHeat()
 }else{
 q.innerHTML='<strong class="award">'+(l.quality>=2?'上品':'成丹')+' · '+f.name+' × 1</strong><small>'+(l.quality>=2?'火候精纯，返还冰晶花一株':'丹药已收入背包')+'</small><section><button onclick="openLab(lab.i)">再炼一炉</button><button class="primary" id="take">收丹</button></section>'
 $('#take').onclick=()=>{modal.close();lab=null;tip(f.name+' 已入背包')}
 }
}
function ignite(){
 if(lab.stage!==-1||!loaded()||lab.i===2&&!s.level)return
 lab.stage=0;lab.age=0;paintLab()
}
function adjust(n){lab.fire=Math.max(0,Math.min(100,lab.fire+n));readHeat()}
function readHeat(){
 const l=lab,goal=formulas[l.i].heat[l.stage]
 $('#readout').textContent=['温炉','炼化','凝丹'][l.stage]+' '+(l.stage+1)+'/3　火力 '+l.fire+'　'+(! (goal-l.fire)?'精准 · 保持':Math.abs(goal-l.fire)<=10?'稳定 · 最佳 '+goal:'调至 '+goal)
 $('.gauge i').style.left=(goal-10)+'%';$('.gauge b').style.left=l.fire+'%'
 $('progress').value=l.progress
}
function cook(dt){
 const l=lab,f=formulas[l.i]
 if(l.stage<0||l.stage>2)return
 const gap=Math.abs(f.heat[l.stage]-l.fire)
 l.progress=Math.max(0,l.progress+dt*(gap===0?1:gap<=10?.55:-.3))
 if(!gap)l.quality+=dt
 if(l.progress<1)return
 l.progress=0;l.stage++;l.age=0
 if(l.stage===3){
 f.cost.forEach((v,i)=>s.stock[i]-=v)
 if(l.quality>=2)s.stock[0]++;if(s.root===2&&s.level<3)s.xp=Math.min(cap(),s.xp+8)
 s.elixirs[l.i]++;syncPills();ui()
 }
}
function labFrame(dt,t){
 if(!lab||!modal.open||modal.className!=='lab')return
 let stage=lab.stage
 cook(dt);lab.age+=dt
 if(stage!==lab.stage)paintLab()
 if(lab.stage>=0&&lab.stage<3)readHeat()
 drawKiln($('.kiln canvas').getContext('2d'),t,dt)
}
function drawKiln(g,t,dt){
 let l=lab,done=l.stage===3,fire=l.stage>=0&&!done,F=formulas[l.i]
 g.imageSmoothingEnabled=false;g.fillStyle='#142d35';g.fillRect(0,0,280,142);for(let i=0;i<280;i++){let top=Math.floor(87+17*Math.sin(i*.055)+9*Math.cos(i*.127));g.fillStyle='#23464a';g.fillRect(i,top,1,142-top);g.fillStyle='#1c383f';g.fillRect(i,Math.floor(108+13*Math.cos(i*.063)),1,50)}
 let glow=g.createRadialGradient(140,76,4,140,76,112)
 glow.addColorStop(0,done?'#ffda72':fire?'#ea5924':'#389790');glow.addColorStop(1,'#071d2400');g.fillStyle=glow;g.fillRect(0,0,280,142)
 function sprite(id,a,b,w){g.drawImage(pics[id],Math.round(a-w/2),Math.round(b-w/2),w,w)}
 for(let i=0;i<96;i++){
 let angle=i*Math.PI/48+t*.35
 g.fillStyle=i%4?'#c9ae6655':'#ffe598'
 g.fillRect(Math.round(140+Math.sin(angle)*85),Math.round(79+Math.cos(angle)*48),2,2)
 }
 for(let i=0;i<32;i++){
 let u=(i*.17+t*.45)%1
 g.fillStyle=i%2?'#fede7a':'#92e6d4'
 g.fillRect(Math.floor(140+Math.sin(i*48+t)*97),Math.floor(132-u*125),1,2)
 }
 sprite('B021',140,done?94:78,done?80:104)
 if(fire)sprite('I008',140,113,22+l.fire*.26+Math.sin(t*15)*4)
 if(done){
 const u=Math.min(1,l.age/1.15)
 for(let i=0;i<26;i++){
 const ang=i*.24166+t
 g.fillStyle='#fffbc1';g.fillRect(140+Math.sin(ang)*u*85,54+Math.cos(ang)*u*48,2,2)
 }
 sprite(F.img,140,90-50*u+Math.sin(t*4)*3,16+u*42)
 }else{
 l.added.forEach((n,i)=>{for(let j=0;j<n;j++){
 const angle=t*1.5+i*2.09+j*.6,r=fire?72-l.stage*15:78
 sprite(ids[i],140+r*Math.sin(angle),63+Math.cos(angle)*33,23)
 }})
 if(l.fly){let u=l.fly.time/.45;sprite(ids[l.fly.i],140+(l.fly.i-1)*90*(1-u),130-u*75,25);l.fly.time+=dt;if(u>=1)l.fly=null}
 }
}
function journal(i=0){
 keys={};path=[];queued=null;modal.className='pack journal'
 const titles=['仙田','丹道','洞府','身法','坊市']
 const pages=[
 [['I001','开垦','按 1 选灵锄，点带浅金角标的草地开田。翻土为下一株增加半天生长进度。'],['C003','播种','按 3–5 选种，点空田播种。每格消耗一粒种子，成熟后用灵锄采收。'],['I003','浇灌','点幼苗浇水，或按 2 浇灌同排作物。水用完可去灵泉补充。']],
 [['I007','配药','选择丹方，逐株投入药材。成丹前离开或切换丹方，不扣药材。'],['I008','控火','添火或减火，使白针停在绿色区间。三个阶段都需保持火候，中心位置最快。'],['I005','成丹','累计精准控火两秒可炼出上品，返还一株冰晶花。回春丹在背包直接服用。']],
 [['B022','莲台','在蒲团休息到翌晨，浇过水的作物生长一天。按 R 选灵根、研习功法。打坐积累修为，达标后渡劫。'],['B023','功法','在藏书架研习心法或春生诀。心法要升到对应层数才能突破。'],['B024','木箱','在洞府木箱存取药材，丹炉只取用随身背包里的灵草。']],
 [['P001','行走','点击地面自动寻路，或按 WASD 移动。靠近物件按 E 互动。'],['I004','随身背包','按 B 查看药材和丹药。按 H 查阅手记，按 Esc 退出面板。'],['I010','修行进度',trial?'试炼局自带三份药材，不影响正式存档，刷新重置。':'进度会自动保存在当前浏览器。已开垦 '+(9+Object.keys(s.opened).length)+' 格，累计采收 '+s.harvest+' 株。']],
 [['B025','交易','点灵石或按 M 前往坊市，出售药材和丹药再买种。每日有一种药材或丹药加价。'],['I012','农时','两分钟为一日。每天浇一次水，次日清晨结算。冰晶花、赤炎果、紫云芝需 2、3、4 天，缺水暂停。'],['I011','周转','没有灵石购买种子且没有种子和在田作物时，可在坊市领取一粒救急花种。']]]
 modal.innerHTML='<section class="heading">'+icon('I007')+'<h2>修行手记</h2><button onclick="modal.close()">合卷</button></section><section class="tabs">'+titles.map((v,j)=>'<button class="'+(j===i?'active':'')+'" onclick="journal('+j+')">'+v+'</button>').join('')+'</section><div class="paper">'+pages[i].map(([a,b,c])=>'<section>'+icon(a)+'<div><strong>'+b+'</strong><p>'+c+'</p></div></section>').join('')+'</div><section class="end"><small>桃溪谷　·　第 '+(i+1)+' 卷</small><button id="reset">重新开始</button></section>'
 $('#reset').onclick=()=>panel('重置进度','清除本局修行记录，包括储物箱和开垦的灵田？',[['确定重置',()=>{s=fresh();if(trial)s.stock=[3,3,3];enter(false);x=294;y=250}]])
 decorate();if(!modal.open)modal.showModal()
}

