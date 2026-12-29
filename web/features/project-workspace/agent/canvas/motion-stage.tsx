import { AssetPreview } from "../../../../shared/assets/asset-preview";
import { VoxelDelivery } from "../../../../shared/assets/voxel-delivery";
import { copy } from "../../../../shared/copy/prop-copy";
import { studioCopy } from "../../../../shared/copy/studio-copy";
import { useProjectWorkspace,media } from "../../project-shell";
import type {Variant} from "../../types";

export function MotionStage({item,items,choose,scene,positions}:{positions:Map<string,number>;item:Variant;items:Variant[];choose:(v:Variant)=>void;scene:boolean}){
  const {projectId,t,locale}=useProjectWorkspace();
  const a=item.artifact!;
  if(a.modelFiles||item.slot.spec.voxel)return <VoxelDelivery mode="preview" projectId={projectId} artifact={a}/>;
  const preview=a.preview;
  if(!preview?.frames.length||preview.frames.some(f=>{
    if(!f?.rect||f.rect.length!==4||!f.rect.every(Number.isInteger))return true;
    const [x,y,w,h]=f.rect;
    return x<0||y<0||w<=0||h<=0||x+w>a.width||y+h>a.height;
  }))return <p role="status">{t("帧数据不完整，请打开详情检查原图","Missing frames. Inspect the sheet in details.")}</p>;
  const group=items.filter(v=>v.planId===item.planId&&v.slot.spec.key===item.slot.spec.key&&v.artifact?.preview?.kind==="animation");
  return <>
    {group.length>1&&<select aria-label={t("动作与方向","Action and direction")} value={a.revisionId}
      onChange={e=>{const next=group.find(v=>v.artifact?.revisionId===e.target.value);if(next)choose(next)}}>
      {group.map(v=><option key={v.artifact!.revisionId} value={v.artifact!.revisionId}>{v.slot.spec.variant.label}</option>)}
    </select>}
    <AssetPreview positionCache={positions} image={{title:item.slot.spec.name,width:a.width,height:a.height}} src={media(projectId,a.fileId)}
      preview={preview} t={copy[locale]} studio={studioCopy[locale]} autoPlay="all" scrub reviewControls
      maxPreviewSize={240} sceneLabel={scene?t("场景背景","Scene"):undefined}/>
  </>;
}
