import {useState} from "react";
import {compileWorkflow} from "../../../src/domain/production/workflow";
import type {PlanIR,PlanSlot} from "../../../src/contracts/asset-plan";
import {useProjectWorkspace} from "./project-shell";
import {post} from "../../shared/api-client";

export function WorkflowEditor({plan,planId}:{plan:PlanIR;planId:string}) {
  const {t,base}=useProjectWorkspace();
  const [root,setRoot]=useState(plan.slots[0]?.id??"");
  const [history,setHistory]=useState<string[][]>([]);
  const [busy,setBusy]=useState(false);
  const [job,setJob]=useState("");
  const [failed,setFailed]=useState(false);
  const extra=history.at(-1)??[];
  const graph=compileWorkflow(plan,root,extra);
  const fixed=plan.slots.find(n=>n.id===root)?.dependencies??[];
  const label=(n:PlanSlot)=>n.spec.name+" · "+n.spec.variant.label;
  async function submit(){
    if(!graph||busy||job)return;
    setBusy(true);setFailed(false);
    try {
      const result=await post<{jobId:string}>(base+"/generation/workflow-runs",{planId,digest:plan.digest,root,extra});
      setJob(result.jobId);
    }catch{setFailed(true)}finally{setBusy(false)}
  }
  return <details className="pw-workflow">
    <summary>{t("编辑工作流","Edit workflow")} · {plan.slots.length}</summary>
    <fieldset disabled={busy||!!job}>
      <label className="pw-field">{t("重跑起点","Rerun from")}
        <select value={root} onChange={e=>{setRoot(e.target.value);setHistory([])}}>
          {plan.slots.map(n=><option key={n.id} value={n.id}>{label(n)}</option>)}
        </select>
      </label>
      <strong>{t("上游输入 · 必需项已锁定","Inputs · required links locked")}</strong>
      {plan.slots.filter(n=>n.id!==root).map(n=><label key={n.id}>
        <input type="checkbox" checked={fixed.includes(n.id)||extra.includes(n.id)}
          disabled={fixed.includes(n.id)||!!n.blockedBy.length||!n.engine||n.requirement==="excluded"}
          onChange={e=>setHistory([...history,e.target.checked?[...extra,n.id]:extra.filter(id=>id!==n.id)])}/>
        {label(n)} {n.blockedBy.join(", ")} {n.requirement==="excluded"&&t("已排除","Excluded")}
      </label>)}
      <div aria-live="polite">{graph?<><p>{t("确认执行顺序","Execution order")}</p>
        <ol>{graph.work.map(n=><li key={n.id}>{label(n)} · {n.engine?.modelRuns}</li>)}</ol>
        {t("预计调用上限","Model calls")} {graph.calls} / {plan.budget.maxModelRuns} · {Math.ceil(graph.bytes/1024)} KiB
      </>:t("无法执行，请检查循环、阻塞和预算。","Check cycles, blocked nodes and budget.")+
        (plan.slots.find(n=>n.id===root)?.blockedBy.join(", ")??"")}</div>
      <div><button type="button" className="outline" disabled={!history.length} onClick={()=>setHistory(history.slice(0,-1))}>{t("撤销依赖修改","Undo link")}</button>{" "}
      <button type="button" className="primary" disabled={!graph} onClick={submit}>{t("确认执行子图","Run subgraph")}</button></div>
    </fieldset>
    {job&&<output>{t("已提交","Queued")} · {job}</output>}
    {failed&&<p role="alert">{t("提交失败，请核对最新计划。","Check the latest plan and retry.")}</p>}
  </details>
}
