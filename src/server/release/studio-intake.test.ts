import {test,expect} from "bun:test";
import {buildApi} from "../api";
import {createProject} from "../catalog/catalog";
import {makeTestStudio} from "../testing";

test("studio output contract rejects conflicting routes before production",async()=>{
 const studio=makeTestStudio();
 const api=buildApi(studio);
 try{
   const project=createProject(studio.db,studio.clock,{name:"test"});
   const url="/api/v1/projects/"+project.id+"/release/intake";
   const send=(extra:object)=>api.inject({method:"POST",url,payload:{
     autoGenerate:true,prompt:"One small flame",locale:"en",requestedForm:"clip",...extra
   },headers:{"idempotency-key":crypto.randomUUID()}});
   for(const bad of [{requestedForm:"other"},{voxel:{grid:32,cellPx:64}},{targetKey:"x"},{productionMode:"image"},{autoGenerate:false}]){
     expect((await send(bad)).statusCode).toBe("requestedForm" in bad?422:400);
   }
   expect(studio.db.get<{n:number}>("SELECT count(*) as n FROM jobs")?.n).toBe(0);
 }finally{await api.close();studio.cleanup()}
});
