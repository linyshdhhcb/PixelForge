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
