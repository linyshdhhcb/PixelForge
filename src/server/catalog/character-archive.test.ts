import {test,expect} from "bun:test";
import {makeTestStudio} from "../testing";
import {buildApi} from "../api";
import {createProject} from "./projects";
import {getRevision} from "./assets";
import {fixture} from "../generation/engines/derived-fixture";
import {approved} from "../generation/engines/derived";
import {DomainFailure} from "../errors";
import {readPngInfo} from "@/lib/media/png";

test("layer export rejects flat images and stale approvals with a domain error",async()=>{
  const studio=makeTestStudio(),api=buildApi(studio);
  try{
    const id=createProject(studio.db,studio.clock,{name:"Approval regression"}).id;
    const png=await Bun.file("demos/yimu-xiantian/assets/I001.png").bytes();
    const {width,height}=readPngInfo(png)!;
    const revision=await fixture(studio,id,await studio.blobs.putBytes(png),width,height);
    const url="/api/v1/projects/"+id+"/generation/motion-sets/"+revision+"/layers";
    expect((await api.inject({url})).statusCode).toBe(422);
    expect(approved(studio,id,revision).mime).toBe("image/png");
    const asset=getRevision(studio.db,id,revision).assetId;
    studio.db.run("UPDATE assets SET archived_at=:at WHERE id=:id",{id:asset,at:studio.clock.now().toISOString()});
    expect(()=>approved(studio,id,revision)).toThrow(DomainFailure);
  }finally{await api.close();studio.cleanup()}
});
