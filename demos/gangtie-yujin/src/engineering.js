Object.assign(atlas,{D001:[64,64,1],D002:[64,64,1],D003:[64,64,1],D004:[64,64,1],D005:[32,32,1],D006:[32,32,1]})
const designs=[
 ['双联机炮',45,325,11,.26,'高速点射','#50efff'],
 ['熔火重炮',75,415,46,1.5,'范围爆破','#ff993e'],
 ['风暴电塔',80,255,31,.84,'连锁放电','#cf97ff'],
 ['霜冻炮',60,285,16,.7,'群体减速','#76baff']
]
let parts,scrap,blueprint,selected,tip
function initEngineering(){
 parts=90;scrap=[];blueprint=0;selected=null;tip=''
 towers=[350,670].map(y=>({x:485,y:y-14,angle:0,next:0,kind:0,h:180,max:180,level:1}))
}
function salvage(dt){
 scrap=scrap.filter(o=>{
  let d=dist(o,p)
  if(d<30){parts+=o.value;sound(950);return false}
  if(d<145){let f=Math.min(1,dt*430/d);o.x+=(p.x-o.x)*f;o.y+=(p.y-o.y)*f}
  return true
 })
}
function range(t){return designs[t.kind][2]+(t.level-1)*35}
function defend(){
 for(let t of towers){
  const [, , ,damage,period,,col]=designs[t.kind]
  let e=mobs.filter(m=>m.h>0&&dist(m,t)<range(t)).sort((a,b)=>dist(t,a)-dist(t,b))[0]
  if(!e)continue
  t.angle=angle(t,e)
  if(t.next>time)continue
  t.next=time+period*(time<p.fast?.46:1)
  let d=damage*(1+.6*(t.level-1))
  trace({x:t.x+24*Math.cos(t.angle),y:t.y+24*Math.sin(t.angle)},e,col,t.kind===1?7:3)
  if(t.kind===3){
   effect('F022',e)
   for(let m of mobs)if(dist(e,m)<90){m.chill=time+1.6;hit(m,d)}
  }else impact(e,d,[0,6,7][t.kind])
  sound([320,86,610,820][t.kind])
 }
}
function toggleBuild(){
 down=false;selected=null;tip=''
 mode=mode==='play'?'build':'play'
}
function cursorSite(){
 return {x:Math.round(cam.x)+mouse.x/2,y:Math.round(cam.y)+mouse.y/2,kind:blueprint,level:1,angle:0}
}
function blocked(a){
 if(a.x<188||a.x>1350||a.y<258||a.y>762)return '超出甲板'
 if(dist(a,core)<126||dist(a,p)<54||[...boxes,...towers,...mobs].some(o=>dist(o,a)<66))return '位置被占用'
 return ''
}
function cost(t){return Math.ceil(designs[t.kind][1]*(t.level===1?.7:1.1))}
function upgradeGun(){
 if(!selected||selected.level>=3)return
 if(parts<cost(selected)){tip='零件不足';return}
 parts-=cost(selected);selected.level++;selected.max+=90;selected.h=selected.max;tip='升级成功';sound(990)
}
function choose(i){selected=null;blueprint=i;tip=''}
function engineerClick(button){
 if(button===2){toggleBuild();return}
 if(mouse.x<312&&mouse.y>162&&mouse.y<220){toggleBuild();return}
 if(mouse.y>=870){
  if(mouse.x>=320&&mouse.x<1600&&mouse.y<=1010)choose(Math.floor((mouse.x-320)/320))
  return
 }
 if(mouse.y<224&&mouse.y>100&&Math.abs(mouse.x-960)<368){if(selected&&mouse.y>152)upgradeGun();return}
 if(mouse.y<95||mouse.y<196&&(mouse.x>1736||mouse.x<396))return
 let a=cursorSite(),t=towers.find(o=>dist(o,a)<38)
 tip=''
 if(t){selected=t;return}
 if(selected){selected=null;return}
 tip=blocked(a)
 if(tip)return
 let price=designs[blueprint][1]
 if(parts<price){tip='零件不足';return}
 parts-=price;wrecks=wrecks.filter(w=>dist(w,a)>55);towers.push({...a,next:0,h:180,max:180});sound(700);tip='部署完成'
}
function drawGun(t){
 let col=designs[t.kind][6]
 sprite('B006',t.x,t.y+13,69)
 glow(t.x,t.y,42,col+'70')
 sprite('D00'+(t.kind+1),t.x,t.y,58+4*t.level,t.angle)
 for(let i=0;i<t.level;i++)rect(t.x-t.level*5+i*10,t.y+31,8,4,col)
 if(t.max)bar(t.x-24,t.y+38,48,4,t.h/t.max,t.h<t.max*.33?red:cyan)
 if(time<p.fast)glow(t.x,t.y,27,'#be68ffbb')
}
function drawEngineering(){
 for(let o of scrap){
  glow(o.x,o.y,18,'#ffba3288');sprite('D005',o.x,o.y+3*Math.sin(time*6),20)
 }
 for(let t of towers)drawGun(t)
 if(mode!=='build')return
 let a=cursorSite(),t=selected||towers.find(o=>dist(o,a)<38)
 if(!t&&mouse.y>=870)return
 let g=t||a,col=!t&&blocked(g)?red:designs[g.kind][6]
 c.save();c.strokeStyle=col;c.fillStyle=col+'16';c.setLineDash([7,5]);c.lineWidth=1
 c.beginPath();c.arc(g.x,g.y,range(g),0,tau);c.fill();c.stroke()
 c.setLineDash([]);c.beginPath();c.arc(g.x,g.y,38,0,tau);c.stroke()
 if(!t){c.globalAlpha=.7;drawGun(g)}
 c.restore()
}
function buildHud(){
 panel(12,162,300,58);sprite('D005',43,190,36);text(String(parts),74,201,28,gold)
 sprite('D006',171,191,37);text('B  建造',201,199,22,cyan)
 if(mode!=='build')return
 panel(592,101,736,122)
 text('防线工程   /   战术暂停      ·      已部署 '+towers.length+' 座',960,137,24,cyan,'center')
 let msg='WASD 移图    左键部署    点击炮台升级    右键或 B 返回'
 if(selected){
  let t=selected
  msg=designs[t.kind][0]+'   LV.'+t.level+'    耐久 '+Math.ceil(t.h)+' / '+t.max+(t.level===3?'   已满级':'    [U] 升级  '+cost(t)+' 零件   ·   射程 +35')
 }
 text(msg,960,182,22,gold,'center')
 let hint=tip
 if(!selected&&mouse.y<870){
  let site=cursorSite()
  hint=towers.some(o=>dist(o,site)<38)?'点击查看升级':blocked(site)||(parts<designs[blueprint][1]?'零件不足':'可部署')
 }
 text(hint,960,211,18,'white','center')
 designs.forEach(([name,price,r,d,cd,desc,col],i)=>{
  let x=320+i*320
  panel(x,870,306,140)
  if(i===(selected?.kind??blueprint)){rect(x+3,875,300,131,col+'22');rect(x+10,870,286,5,col)}
  sprite('D00'+(i+1),x+58,936,96)
  text((i+1)+'   '+name,x+114,911,24,col)
  text(desc+'   射程 '+r,x+114,949,19)
  sprite('D005',x+128,978,28);text(price+' 零件',x+152,986,20,parts>=price?gold:red)
 })
}


