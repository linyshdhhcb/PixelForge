export const characterPresets={
 "idle-four":{directions:["S","E","N","W"],actions:["idle"]},
 "idle-eight":{directions:["S", "E", "N", "W", "NE", "SE", "SW", "NW"],actions:["idle"]},
 "combat-four":{directions:["S","E","N","W"],actions:["idle","walk","attack"]},
} as const;
export type CharacterPreset=keyof typeof characterPresets;
export function characterVariants(key:CharacterPreset){
 const {directions,actions}=characterPresets[key];
 return directions.flatMap(direction=>actions.map(action=>({
   key:direction.toLowerCase()+"-"+action,label:direction+" "+action,direction,action,
   playback:action==="attack"?"once" as const:"loop" as const,
 })));
}
export function characterBudget(key:CharacterPreset){
 const count=characterVariants(key).length;
 return {maxVariants:count,maxModelRuns:count+2,maxOutputBytes:count*1024*1024};
}
