import {requireIdentity as check} from "./contract";

export function replaceRejected<T extends {direction:string}>(original:T[],directions:string[],patch:T[]){
  check(directions.length>0 && patch.length===directions.length && new Set(directions).size===directions.length &&
    directions.every((d,i)=>patch[i]?.direction===d && original.some(t=>t.direction===d)),"Invalid repair directions");
  return original.map(t=>patch.find(p=>p.direction===t.direction)??t);
}
