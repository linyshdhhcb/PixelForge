import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { PlanBrief } from "../../../../src/contracts/asset-plan";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { useAutomaticCreation } from "../../projects/automatic-creation";
import { projectLink } from "../../projects/project-workspace-links";
import { WorkbenchReplies } from "../agent/workbench-replies";
import { media, useProjectWorkspace } from "../project-shell";
import { errorCode, Notice, useRemote } from "../workspace-ui";
import { PixelForgeWait } from "./pixel-forge";
import { CreationStage } from "./creation-stage";

export type Status = { job: {
  request: { type: string; activityId: string; brief: PlanBrief; targetKey?: string };
  state: string;
  result?: { planId: string; batchId: string | null };
  error?: { code: string };
} };

export function poll(status?: Status) {
  return !status || status.job.state === "queued" || status.job.state === "running" ? 1300 : 0;
}

export function CreationProgress({ id }: { id: string }) {
  const { base, projectId, summary, localTools, t } = useProjectWorkspace();
  const { data, error } = useRemote<Status>(base + "/jobs/" + encodeURIComponent(id), 0, poll);
  const router = useRouter();
  const submit = useAutomaticCreation(projectId);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");
  const [text, setText] = useState<string>();
  const job = data?.job.request?.type === "workspace-creation/1" ? data.job : null;
  const result = job?.state === "succeeded" ? job.result : null;
  const targetKey = job?.request.targetKey;
  const [original,setOriginal]=useState("");
  useEffect(()=>{
    try{setOriginal(sessionStorage.getItem("pf:source:"+projectId+":"+id)??"")}catch{}
  },[id,projectId]);
  const [seconds,tick]=useState(0);
  useEffect(()=>{
    tick(0);
    const start=Date.now();
    const timer=setInterval(()=>tick(Math.floor((Date.now()-start)/1000)),1000);
    return ()=>clearInterval(timer);
  },[id]);
  const pending = Boolean(poll(data));
  const failed = job && !pending && !result;
  const prompt = text ?? job?.request.brief.prompt ?? "";
  const code = job?.error?.code ?? (job?.state === "cancelled" ? "cancelled" : "request_error");

  // Navigation only. Refreshing or reopening this URL must never start another paid call.
  useEffect(() => {
    if (!result) return;
    const { batchId, planId } = result;
    const query = new URLSearchParams(batchId ? { batchId, view: "canvas" } : { planId, view: "canvas" });
    if (targetKey) {
      query.set("targetKey", targetKey);
      if(batchId)try{
        const file=sessionStorage.getItem("pf:source:"+projectId+":"+id);
        if(file)sessionStorage.setItem("pf:source:"+projectId+":"+batchId,file);
      }catch{}
    }
    router.replace(projectLink(projectId, batchId ? "production" : "scope", query));
  }, [result, targetKey, projectId, router,id]);

  async function retry() {
    if (!job || !failed || sending || !prompt.trim()) return;
    setSending(true);
    setProblem("");
    const { locale, previousPlanId, productionMode, voxel } = job.request.brief;
    try {
      await submit({ prompt: prompt.trim(), locale, previousPlanId, productionMode, voxel, targetKey: voxel ? undefined : job.request.targetKey });
    } catch (error) {
      setProblem(errorCode(error));
      setSending(false);
    }
  }

  if (data && !job) return <Notice code="validation_failed" />;
  if (error === "not_found" || error === "http_404") return <p role="alert">
    {t("找不到这次创作记录。", "Creation not found.")} <Link href={projectLink(projectId)}>{t("返回项目", "Back to project")}</Link>
  </p>;
  const label = failed ? t("规划已停止", "Planning stopped") : result ? t("正在打开结果…", "Opening results…")
    : job?.state === "running" ? t("正在规划素材与变体…", "Planning assets and variants…")
    : t("需求已提交，等待 Agent 接手…", "Queued for the Agent…");
  return <div className="cr-grid cr-plan">
    <section className="cr-canvas">
      {original&&targetKey?<div className="aw-original"><img src={media(projectId,original)} alt={t("修改前","Before")}/>{pending&&!error?<PixelForgeWait compact label={label}/>:<strong>{label}</strong>}</div>:<CreationStage label={label} live={pending && !error} />}
      <div className="cr-spec">
        <h1>{targetKey?t("本次修改","Requested changes"):summary?.project.name ?? t("素材创作", "Create assets")}</h1>
        {targetKey?<p>{prompt}</p>:job && <details className="aw-brief"><summary>{t("你的需求", "Your brief")}</summary><p>{job.request.brief.prompt}</p></details>}
      </div>
    </section>
    <aside className="cr-assistant">
      <div className="cr-byline"><Icon name="sparkles" />PixelForge Agent</div>
      {error && <p role="alert">{t("暂时无法读取进度，正在重连。无需重复提交。", "Reconnecting to your task. No need to submit again.")}</p>}
      {pending && <>
        <Link href="/studio">{t("到项目列表查看","View projects")} · {t("已等待","Waiting")} {seconds}s</Link>
        <h2>{t("正在为你制作素材", "Creating your assets")}</h2>
        <p>{t("规划完成后自动生成并质检。可以离开页面，稍后回到项目查看结果。",
          "Generation and quality checks follow automatically. You can return to the project later.")}</p>
        {job && <ol className="aw-steps"><WorkbenchReplies planningId={job.request.activityId} /></ol>}
      </>}
      {failed && <>
        {code === "cancelled" ? <p>{t("任务已取消。", "Task cancelled.")}</p> : <Notice code={code} />}
        {localTools && ["provider_auth", "capability_missing"].includes(code) &&
          <Link className="outline" href="/settings"><Icon name="settings" />{t("配置模型与 Agent", "Configure models and agents")}</Link>}
        <form className="cr-replan" onSubmit={event => { event.preventDefault(); void retry(); }}>
          <label htmlFor="retry-prompt">{t("调整需求", "Adjust brief")}</label>
          <textarea id="retry-prompt" rows={4} value={prompt} disabled={sending} onChange={event => setText(event.target.value)} />
          {problem && <Notice code={problem} />}
          <button type="submit" className="primary" disabled={sending || !prompt.trim()}>
            <Icon name="refresh" />{t("重新生成", "Try again")}</button>
        </form>
      </>}
    </aside>
  </div>;
}
