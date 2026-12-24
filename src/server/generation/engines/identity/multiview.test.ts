import {test,expect} from "bun:test";
import {verifyViews} from "./multiview";
test("review requires every ordered facing and exact visual challenge",()=>{
 const view={direction:"E",face:true,costume:true,weapon:true,facing:true,note:"ok"};
 const reply={code:"123ABC",views:[view]};
 expect(verifyViews(reply,reply.code,["E"]).accepted).toBe(true);
 for(const field of ["face","costume","weapon","facing"])
   expect(verifyViews({...reply,views:[{...view,[field]:false}]},reply.code,["E"]).accepted).toBe(false);
 expect(()=>verifyViews(reply,"000000",["E"])).toThrow();
 expect(()=>verifyViews(reply,reply.code,["E","W"])).toThrow();
 expect(()=>verifyViews(reply,reply.code,["W"])).toThrow();
});
import {replaceRejected,reviewOnceWithRepair} from "./engine";

test("east blade rejection cannot rewrite an approved facing",async()=>{
 const original=[{direction:"E",blade:false},{direction:"N",blade:true}];
 const fix={direction:"E",blade:true};
 const corrected=replaceRejected(original,["E"],[fix]);
 expect(corrected[1]).toBe(original[1]!);
 expect(original[0]!.blade).toBe(false);
 for(const patch of [[],[original[1]!],[fix,fix]])expect(()=>replaceRejected(original,["E"],patch)).toThrow();
 const rejected={accepted:false,views:[{direction:"E",face:true,costume:true,weapon:false,facing:true,note:"blade occluded"}]};
 let count=0;
 const repair=async()=>{count++};
 await expect(reviewOnceWithRepair(async()=>rejected,repair)).rejects.toThrow("blade occluded");
 expect(count).toBe(1);
 await expect(reviewOnceWithRepair(async()=>{throw Error("interrupted")},repair)).rejects.toThrow("interrupted");
 expect(count).toBe(1);
 const result=await reviewOnceWithRepair(async()=>count===1?rejected:{...rejected,accepted:true},repair);
 expect(result.accepted).toBe(true);
 expect(count).toBe(2);
});
