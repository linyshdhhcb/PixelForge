const {chromium,webkit}=require('../../web/node_modules/@playwright/test')
const assert=require('node:assert/strict')
const batch=Number(process.argv[2])
async function test(engine,width,height){
 const browser=await engine.launch()
 try{
 const page=await browser.newPage({viewport:{width,height},hasTouch:width<600})
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 page.on('request',r=>assert.equal(new URL(r.url()).hostname,'127.0.0.1'))
 await page.goto('http://127.0.0.1:4179/')
 const run=fn=>page.evaluate(fn), click=id=>page.locator('#'+id).click({timeout:2000})
 await run(()=>ready)
 const shot=label=>page.screenshot({path:'.pixelforge/lab'+width+label+'.png'})
 async function area(min){
  await page.waitForTimeout(90)
  const result=await run(()=>{
   let r=board.getBoundingClientRect(),area=r.width*r.height
   for(const n of document.querySelectorAll('.float'))area-=n.offsetWidth*n.offsetHeight
   return Math.floor(area/innerWidth/innerHeight*1000)/10
  })
  console.log(width,min,result)
  if(width===1920)assert(result>=min)
 }
 await area(80);await shot('default')
 await click('assets');await area(70)
 await click('details');await area(60)
 await click('focusMode');await area(95);await click('exit')
 await page.keyboard.press('Escape')
 await page.locator('textarea').focus();await page.keyboard.press('Tab')
 assert(!await run(()=>body.classList.contains('focus')))
 assert(await run(()=>{let a=world(20,50);zoom(2,20,50);return a.join()===world(20,50).join()}))
 await click('percent')
 assert(await run(()=>document.documentElement.scrollWidth===innerWidth))
 await cases({page,run,click,shot,width})
 assert.deepEqual(errors,[])
 }finally{await browser.close()}
}
;(async()=>{await test(chromium,1920,1080);await test(webkit,390,844);console.log('PASS',batch)})().catch(e=>{console.error(e);process.exitCode=1})
async function cases(t){for(const [id,fn] of tests)if(batch>=id)await fn(t)}
const tests=[]

tests.push([2,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 let original=nodes[0];insert(0,[99,99]);active().x=70
 if(original.x!==0)return false
 choose(nodes.map(n=>n.id));duplicate();if(nodes.length!==4)return false
 remove();if(nodes.length!==2)return false
 choose([nodes[1].id]);remove();return nodes[0].id===original.id
}))
}])

tests.push([3,async({run,click,page,width,shot})=>{
assert(await run(()=>{let before=JSON.stringify(nodes);backdrop(3);grid=align=true;zoom(2);draw();let ok=snap(11)===8&&before===JSON.stringify(nodes);align=grid=false;backdrop(0);$('percent').click();return ok}))
await page.locator('#bg input[type=file]').setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('x')})
assert(await run(()=>note.textContent.includes('PNG')))
}])

tests.push([4,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 insert(3,[70,80]);const a=active();a.lock=true;commit();remove();if(nodes.length!==2)return false
 undo.click();redo.click();undo.click();insert(4);if(!redo.disabled)return false
 layers.querySelector('.row button:nth-child(2)').click();return nodes.at(-1).hide
}))
await page.reload();await run(()=>ready)
assert(await run(()=>nodes.at(-1).hide))
await run(()=>{localStorage.setItem(storage,'{')});await page.reload();await run(()=>ready)
assert(await run(()=>nodes.length===1&&!warning.hidden))
await run(()=>commit())
}])

tests.push([5,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 insert(3);const n=active(),before=readFrame(n);openEdit(n);tool='框选';region([[0,0],[2,2]]);tool='铅笔';paintStroke([0,0],[5,0])
 const ok=edit.data[0]!==before[0]&&edit.data[4]===before[4]
 edit.mask=null;edit.data.fill(1);edit.data[1]=edit.data[32]=2;tool='填充';paintStroke([0,0],[0,0])
 const fill=edit.data[33]===1;dlg.close();return ok&&fill&&readFrame(n)[0]===before[0]
}))
await run(()=>{editActive();tool='铅笔';paintStroke([0,0],[0,0]);foot.lastChild.click()})
assert(await run(()=>{let ok=!!active().edits;undo.click();return ok&&!nodes.at(-1).edits}))
}])

tests.push([6,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 const raw=[0xff012345,0xff223344,0xff556677,0xff891201],out=simulate('暖色',raw,2,new Set([0]))
 choose([nodes.at(-1).id]);editActive();cmd.value='冷色';generate();cancel()
 return raw[0]!==out[0]&&raw.slice(1).join()===out.slice(1).join()
}))
await page.waitForTimeout(980)
assert(await run(()=>{let ok=!edit.answer;generate();dlg.close();return ok}))
await page.waitForTimeout(970)
assert(await run(()=>!edit&&!active().edits))
}])

tests.push([7,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 insert(6);const a=active(),s=readFrame(a)
 duplicateFrame(a,false);if(count(a)!==5||readFrame(a).join()!==s.join())return false
 a.edits[1][0]=42;if(a.edits[0][0]===42)return false
 for(let i=0;i<5;i++)duplicateFrame(a,true)
 if(count(a)!==1)return false
 undo.click();const n=nodes.at(-1);choose([n.id]);n.frame=0;strip(n);const field=timeline.querySelector("input");field.value="140";field.onchange()
 tick(n);return count(n)===2&&n.durations[0]===140
}))
assert(await run(()=>new Promise(resolve=>{
 const watcher=new MutationObserver(()=>{if(active()?.frame===1){watcher.disconnect();stop();resolve(true)}})
 watcher.observe(timeline,{childList:true})
 setTimeout(()=>{watcher.disconnect();resolve(false)},4000)
 if(active().frame===1){stop();watcher.disconnect();resolve(true)}
})))
}])

tests.push([8,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 for(let src=0;src<3;src++){
 const n=create(src,0,0),m=model(n)
 if(Object.keys(m).length<1000||JSON.stringify(parseVox(encodeVox(m)))!==JSON.stringify(m))return false
 }
 insert(0);const n=active();editSlice(n,12)
 const index=edit.data.findIndex(c=>!c);if(index<0||!edit.data.some(Boolean))return false
 edit.data[index]=pack('#124321');foot.lastChild.click()
 const ok=parseVox(encodeVox(model(n)))[12*2304+index]===pack('#124321')
 const p=project(n);n.frame=3;const rotated=p.toDataURL()!==project(n).toDataURL()
 undo.click();return ok&&rotated&&!nodes.some(o=>o.delta)
}))
}])

tests.push([9,async({run,click,page,width,shot})=>{
assert(await run(()=>{
 for(let list of [[],[create(3,0,0),create(4,9000,0)]]){try{composite(list);return false}catch{}}
 let n=create(4,0,0);n.hide=true;let a=create(3,1000,0)
 const out=composite([n,a]);if(out.width!==128||pixels(out)[0]!==0||exportStrip(create(6,0,0)).width!==128)return false
 choose([nodes[0].id]);return true
}))
for(const label of ['全部可见图层','原尺寸模型']){
 await page.locator('#delivery button').click()
 const [d]=await Promise.all([page.waitForEvent('download',{timeout:6000}),page.getByText(label,{exact:false}).click()])
 const data=require('fs').readFileSync(await d.path())
 if(label.startsWith('全部')){
 const {decode}=require('fast-png')
 const decoded=decode(data);assert(decoded.width>=320&&decoded.height>=320)
 }else assert.equal(data.toString('ascii',0,4),'VOX ')
}
}])

tests.push([10,async({run,click,page,width,shot})=>{
await run(()=>{choose([nodes[0].id]);$('percent').click()})
await shot('chosen')
const r=await page.locator('#board').boundingBox(),x=r.x+r.width/2-90,y=r.y+r.height/2-75
await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+32,y+16,{steps:4});await page.mouse.up()
assert(await run(()=>nodes.at(-1).x===32&&nodes.at(-1).y===16&&nodes[0].x===0))
await page.locator('#theme').click()
await page.locator('#assets').click();await shot('light')
const item=page.locator('#library button').nth(3)
if(width<600)await item.tap();else await item.click()
if(width>600)await click('assets')
await page.getByText('精修',{exact:true}).click()
await shot('edit')
await run(()=>{body.classList.toggle('light');gridBtn.click()})
await shot('darkedit')
await run(()=>{body.classList.toggle('light');gridBtn.click()})
assert(await run(()=>dlg.scrollWidth===dlg.clientWidth&&chips.children.length>0))
await page.locator('.rt-chips button').nth(1).click()
assert(await run(()=>ink.value===chips.children[1].title))
await page.locator('.rt-zoom button').last().click()
assert(await run(()=>magnification>1))
await page.locator('.rt-zoom button').nth(2).click()
const pad=page.locator('dialog[open] canvas')
await pad.click({position:{x:24,y:24}})
await page.locator('.rt-head button').first().click({timeout:2000})
assert(await run(()=>edit.data.join()===edit.initial.join()))
await page.locator('.rt-head button').nth(1).click()
assert(await run(()=>edit.data.join()!==edit.initial.join()))
await page.getByRole('textbox',{name:'模拟指令'}).fill('暖色')
await page.getByText('模拟 AI',{exact:true}).click()
await page.getByText('采用到草稿').click({timeout:6000})
await page.getByText('应用修改').click({timeout:2500})
assert(await run(()=>!!active().edits))
await page.locator('#details').click();await shot('layers')
await run(()=>$('right').scrollTop=1000);await shot('scroll')
assert(await run(()=>document.documentElement.scrollWidth===innerWidth))
await run(()=>{panel('right',false);choose([]);composer.value='未发送的草稿'})
await page.locator('.collapse').click();await page.locator('.reopen').click()
assert(await run(()=>composer.value==='未发送的草稿'))
await run(()=>{composer.blur();$('left').classList.remove('mini')})
if(width>940){
 await click('assets')
 const handle=page.locator('#left .resize'),rect=await handle.boundingBox()
 await page.mouse.move(rect.x+2,rect.y+36);await page.mouse.down();await page.mouse.move(320,rect.y+36);await page.mouse.up()
 assert(await run(()=>$('left').offsetWidth>=310))
 await click('mini');assert(await run(()=>$('left').offsetWidth===68))
 await click('mini');await click('assets')
}

const timing=await run(()=>{
 nodes=Array.from({length:80},(_,i)=>create(3,(i%10-5)*90,(Math.floor(i/10)-4)*90))
 const t=performance.now();for(let i=0;i<40;i++)draw()
 return (performance.now()-t)/40
})
console.log('80 instances, CPU ms/draw',timing)
assert(timing<100)

}])

tests.push([10,async({page,run})=>{
 await page.goto('http://127.0.0.1:4179/?retouch')
 await run(()=>ready)
 assert(await run(()=>dlg.open&&edit.n.src===3&&storage==='pf-retouch-demo-v1'))
}])
