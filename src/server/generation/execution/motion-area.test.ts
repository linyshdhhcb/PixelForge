import {expect,test} from "bun:test";
import {motionArea} from "./run-quality";

test("a ninth facing frame does not add seven empty atlas cells to silhouette area",()=>{
 const frames=Array.from({length:9},(_,i)=>({name:String(i),rect:[(i%8)*64,(i>>3)*64,64,64] as [number,number,number,number]}));
 expect(motionArea({width:512,height:128,preview:{kind:"animation",frames}})).toBe(9*64*64);
 expect(motionArea({width:64,height:64})).toBe(4096);
});
