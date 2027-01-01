import {animationPng} from "./animation-png";
import {decodeApng} from "fast-png";
import {test} from "node:test";
import assert from "node:assert/strict";
import {arrangeStage,insertStage,setStageName,moveToStage,changeEvent,mergeDown,reorder,composite,frameAction,replaceCell,restoreBook,serialize,sheet,single,fits} from "./pixel-book";
import {pixels,png} from "./pixels";

const red=new Uint8ClampedArray([255,0,0,255]),blue=new Uint8ClampedArray([0,0,255,255]);

test("layers composite in stack order and hidden pixels never contribute",()=>{
  const b=single(red);
  b.layers.push({name:"Blue",visible:true,opacity:50,cells:[blue]});
  assert.deepEqual([...composite(b)],[128,0,128,255]);
  b.layers[1].visible=false;
  assert.deepEqual(composite(b),red);
  b.layers[1].visible=true;
  b.layers.reverse();
  assert.deepEqual(composite(b),red);
});

test("frame duplication, independent edits, order and horizontal sheet",()=>{
  const b=single(red);
  assert.equal(frameAction(b,"delete"),b);
  const copy=replaceCell(frameAction(b,"copy"),blue);
  assert.deepEqual(composite(copy,0),red);
  const moved=frameAction(copy,"left");
  const decoded=pixels(Uint8Array.from(atob(sheet(moved,1,1)),c=>c.charCodeAt(0)),2,1);
  assert.deepEqual([...decoded],[...blue,...red]);
  assert.deepEqual(composite(frameAction(moved,"delete")),red);
  assert.deepEqual([...composite(frameAction(moved,"new"))],[0,0,0,0]);
});

test("draft round trip, legacy PNG migration and invalid inputs",()=>{
  const b=frameAction(single(red),"copy");
  const text=serialize(b,1,1);
  assert.deepEqual(restoreBook(text,1,1),b);
  assert.deepEqual(restoreBook(png(red,1,1),1,1),single(red));
  assert.throws(()=>restoreBook(text,2,1));
  for(const patch of [{frame:-1},{fps:31},{layers:[]},{layer:2},{v:0}]){
    assert.throws(()=>restoreBook(JSON.stringify({...JSON.parse(text),...patch}),1,1));
  }
  const bad=JSON.parse(text);
  bad.layers[0].cells[0]="AAAA";
  assert.throws(()=>restoreBook(JSON.stringify(bad),1,1));
  assert.equal(fits(1,65,4),false);
  assert.equal(fits(16,64,1024*1024),false);
});

test("frame timing follows reorder, duplication, deletion and restoration",()=>{
  const b={...replaceCell(frameAction(single(red),"copy"),blue),durations:[90,130]};
  const moved=reorder(b,1,0);
  assert.deepEqual(moved.durations,[130,90]);
  assert.deepEqual(composite(moved),blue);
  assert.deepEqual(frameAction(moved,"copy").durations,[130,130,90]);
  assert.deepEqual(frameAction(moved,"delete").durations,[90]);
  assert.deepEqual(restoreBook(serialize(moved,1,1),1,1),moved);
  assert.equal(reorder(b,-1,0),b);
  assert.throws(()=>restoreBook(serialize({...b,durations:[0]},1,1),1,1));
});

test("merge down keeps every visible frame, does not touch hidden layers",()=>{
  const b=frameAction(single(red),"copy");
  b.layers.push({name:"Blue",opacity:50,visible:true,cells:[red,blue]});
  b.layer=1;
  const merged=mergeDown(b);
  assert.equal(merged.layers.length,1);
  assert.deepEqual(composite(merged,0),composite(b,0));
  assert.deepEqual(composite(merged,1),composite(b,1));
  b.layers[0].visible=false;
  assert.equal(mergeDown(b),b);
});

test("APNG round trip preserves transparent replacement, timing and CRCs",()=>{
  const b=frameAction(single(red),"new");
  const decoded=decodeApng(animationPng({...b,durations:[90,180]},1,1),{checkCrc:true});
  assert.equal(decoded.frames.length,2);
  assert.deepEqual([...decoded.frames[0].data],[...red]);
  assert.deepEqual([...decoded.frames[1].data],[0,0,0,0]);
  assert.deepEqual(decoded.frames.map(f=>f.delayNumber/f.delayDenominator),[.09,.18]);
  const fixed=decodeApng(animationPng(b,1,1),{checkCrc:true});
  assert.equal(fixed.frames[1].delayDenominator,8);
});

test("effect stages keep event frames, boundaries and time when editing and reopening",()=>{
  const item=frameAction(frameAction(single(red),"new"),"new");
  const b:import("./pixel-book").Book={...item,frame:0,durations:[70,110,130],effect:{playback:"once",frames:[
    {stage:"charge",id:"charge-1",events:["charge"]},
    {stage:"charge",id:"charge-2",events:[]},
    {stage:"impact",id:"impact-1",events:["impact","sound"]},
  ]}};
  assert.equal(frameAction(b,"delete"),b);
  const across=reorder(b,0,2);
  assert.equal(across.effect?.frames[2].stage,"impact");
  assert.deepEqual(across.effect?.frames[2].events,["charge"]);
  assert.deepEqual(across.durations,[110,130,70]);
  assert.deepEqual(composite(across,2),red);
  assert.equal(reorder(b,2,1).effect?.frames[1].stage,"charge");
  const moved=reorder(b,0,1);
  assert.deepEqual(moved.effect?.frames[1].events,["charge"]);
  assert.deepEqual(moved.durations,[110,70,130]);
  const copy=frameAction(moved,"copy");
  assert.equal(copy.effect?.frames[2].stage,"charge");
  assert.deepEqual(copy.effect?.frames[2].events,[]);
  assert.notEqual(copy.effect?.frames[2].id,copy.effect?.frames[1].id);
  assert.deepEqual(copy.effect?.frames[3].events,["impact","sound"]);
  const restored=restoreBook(serialize(copy,1,1),1,1);
  assert.deepEqual(restored,copy);
  assert.deepEqual(frameAction(restored,"delete"),moved);
  assert.equal(fits(2,128,64*64*4,true),true);
  assert.equal(fits(2,1024,64*64*4,true),false);
  const bad=JSON.parse(serialize(copy,1,1));
  bad.effect.frames[1].stage="impact";
  assert.throws(()=>restoreBook(JSON.stringify(bad),1,1));
});

test("custom stages keep layers, timings and triggers aligned across moves, deleting and reloading",()=>{
  const b:import("./pixel-book").Book={...single(red),layer:1,frame:0,durations:[70,90,110],
    layers:[{name:"Base",visible:true,opacity:100,cells:[red,blue,red]},
      {name:"FX",visible:false,opacity:70,cells:[blue,red,blue]}],
    effect:{playback:"once",frames:[
      {stage:"charge",id:"a",events:["wind"]},{stage:"charge",id:"b",events:[]},
      {stage:"impact",id:"c",events:["impact"]}]}};
  const original=serialize(b,1,1);
  const inserted=insertStage(b,"回响");
  const id=inserted.effect!.frames[2].stage;
  const named=setStageName(inserted,id,"余晖");
  const earlier=arrangeStage(named,id,"earlier");
  assert.deepEqual(earlier.durations,[125,70,90,110]);
  assert.deepEqual(earlier.layers[1].cells.slice(1),b.layers[1].cells);
  const shifted=moveToStage(earlier,2,id);
  assert.deepEqual(shifted.durations,[125,90,70,110]);
  assert.deepEqual(shifted.layers[0].cells[1],blue);
  assert.deepEqual(shifted.layers[1].cells[1],red);
  const added=changeEvent(shifted,null,1,"亮起");
  const retarget=changeEvent(added,{frame:1,index:0},3,"消散");
  assert.deepEqual(retarget.effect!.frames[3].events,["impact","消散"]);
  const removed=changeEvent(retarget,{frame:3,index:0},3,null);
  assert.deepEqual(removed.effect!.frames[3].events,["消散"]);
  const deleted=arrangeStage(removed,"charge","delete");
  assert.deepEqual(deleted.durations,[125,90,110]);
  assert.deepEqual(deleted.effect!.frames[2].events,["消散"]);
  assert.deepEqual(restoreBook(serialize(deleted,1,1),1,1),deleted);
  const last=arrangeStage(deleted,id,"delete");
  assert.equal(last.effect!.labels,undefined);
  assert.equal(arrangeStage(last,"impact","delete"),last);
  assert.equal(serialize(b,1,1),original);
  assert.equal(changeEvent(b,null,-1,"noise"),b);
  assert.equal(changeEvent(b,null,0,"   "),b);
  assert.equal(setStageName(b,"charge","a".repeat(65)),b);
  const invalid=JSON.parse(serialize(deleted,1,1));
  delete invalid.effect.labels;
  assert.throws(()=>restoreBook(JSON.stringify(invalid),1,1));
});
