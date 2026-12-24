import {createAsset,publishRevision,reviewRevision} from "@/server/catalog/assets";
import {readPngInfo} from "@/lib/media/png";
import type {Studio} from "@/server/studio";

export function fixture(s:Studio,projectId:string,src:Awaited<ReturnType<Studio["blobs"]["putBytes"]>>,w:number,h:number){
  const {db,clock}=s;
  const assetId=createAsset(db,clock,{projectId,name:"Original",family:"item",kind:"misc"}).id;
  const rev=publishRevision(db,clock,{projectId,assetId,origin:"import",styleRevisionId:null,
    files:[{fileKey:"prop",role:"normalized",idx:0,blob:{sha256:src.sha256,bytes:src.bytes,mime:"image/png",modality:"raster",metadata:{width:w,height:h}}}],
    payload:{itemKey:"original",representations:[{role:"world",state:"default",fileId:"prop",rect:[0,0,w,h],
      logicalSize:[w,h],sourceOffset:[0,0],pivot:[0,0]}]}});
  reviewRevision(db,clock,{projectId,assetId,revisionId:rev.id,decision:"approve",reason:null,expectedActiveRevisionId:null});
  return rev.id;
}
