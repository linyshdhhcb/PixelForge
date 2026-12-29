import Link from "next/link";
import { PixelForgeWait } from "../../creation/pixel-forge";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { projectLink } from "../../../projects/project-workspace-links";
import { poll, type Status } from "../../creation/creation-progress";
import { useProjectWorkspace } from "../../project-shell";
import { useRemote } from "../../workspace-ui";

export function CanvasJob({id,compact}:{id:string;compact:boolean}) {
  const {base, projectId, t, refresh} = useProjectWorkspace();
  const {data,error} = useRemote<Status>(base+"/jobs/"+encodeURIComponent(id),0,poll);
  const router = useRouter();
  const job = data?.job.request?.type==="workspace-creation/1" ? data.job : null;
  const result = job?.state==="succeeded" ? job.result : null;
  const target = job?.request.targetKey;
  useEffect(()=>{
    if (!result) return;
    const query = new URLSearchParams({workbench:"canvas"});
    if(result.batchId) query.set("batchId",result.batchId);
    else query.set("planId",result.planId);
    if(target) {
      query.set("targetKey",target);
      try {
        const file = sessionStorage.getItem("pf:source:"+projectId+":"+id);
        if(file && result.batchId)sessionStorage.setItem("pf:source:"+projectId+":"+result.batchId,file);
      } catch {}
    }
    router.replace(projectLink(projectId,"agent",query));
    refresh();
  },[result,target,id,projectId,router,refresh]);
  return <output className="v2-progress" data-centered={!compact}>
    {error || (data && (!job || (!poll(data) && !result))) ?
      <Link href={projectLink(projectId,"scope",new URLSearchParams({creationId:id}))}>
        {job?.state==="cancelled"?t("已取消","Cancelled"):t("任务异常","Task interrupted")} · {t("查看任务","Review task")}
      </Link> : <PixelForgeWait compact={compact} label={t("正在准备生成…","Preparing generation…")}/> }
  </output>;
}
