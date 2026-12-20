"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { AgentReplySnapshot } from "../../../../src/contracts/agent-replies";
import { planningActivityKey, useProjectPlanning } from "../../projects/project-planning";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { useProjectWorkspace } from "../project-shell";

export function WorkbenchReplies({ planningId }: { planningId?: string } = {}) {
  const { base, projectId, summary, t, date, locale } = useProjectWorkspace();
  const search = useSearchParams();
  const planning = useProjectPlanning(projectId);
  const [savedActivity, setSavedActivity] = useState<string>();
  const [record, setRecord] = useState<{ scope: string; value: AgentReplySnapshot }>();
  const batch = search.get("batchId") ?? summary?.batch?.id;
  const current = summary?.wholeProject
    ? summary.jobs.findLast(job => job.state === "running") ?? summary.jobs.at(-1) : summary?.jobs[0];
  const run = search.get("runId") ?? (!batch ? current?.id : undefined);
  const plan = search.get("planId") ?? (!batch && !run ? summary?.plan?.planId : undefined);
  const activity = planningId ?? planning?.activityId ?? savedActivity;
  const params = new URLSearchParams();
  if (batch && !planningId) params.set("batchId", batch);
  if (run && !planningId) params.set("runId", run);
  if (plan && !planningId) params.set("planId", plan);
  if (activity) params.set("planningActivityId", activity);
  const scope = params.toString();
  if (planningId || planning?.state === "pending") params.set("planningPending", "1");
  const url = scope ? `${base}/generation/workspace-reply-stream?${params}` : "";
  const replies = record?.scope === scope ? record.value.replies : [];
  const recent = replies.slice(-3);
  const older = replies.slice(0, -3);
  const streaming = recent.some(reply => reply.status === "streaming");

  useEffect(() => {
    try { setSavedActivity(sessionStorage.getItem(planningActivityKey(projectId)) ?? undefined); } catch {}
  }, [projectId]);

  useEffect(() => {
    if (!url) return;
    const feed = new EventSource(url);
    feed.onmessage = event => setRecord({ scope, value: JSON.parse(event.data) as AgentReplySnapshot });
    return () => feed.close();
  }, [scope, url]);

  if (!replies.length) return null;
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const slotName = (id: string | null) => summary?.variants.find(item => item.slot.id === id)?.slot.spec.name;
  return <li className="aw-step aw-replies">
    <span className="aw-step-icon"><Icon name="sparkles" /></span>
    <div className="aw-step-body">
      <h2>{t("Agent 回复", "Agent replies")}</h2>
      <p className="aw-reply-state" role="status">{streaming ? t("正在回复…", "Responding…") : ""}</p>
      {older.length > 0 && <details className="aw-history">
        <summary>{t("较早的回复", "Earlier replies")}</summary>
        {older.map(reply => <p className="aw-reply-text" key={reply.id}>{reply.text}</p>)}
      </details>}
      {recent.map(reply => <article className="aw-reply" key={reply.id} data-state={reply.status}>
        <header>
          <strong>{slotName(reply.slotId) ?? (reply.jobId ? t("素材生产", "Production") : t("资产规划", "Planning"))}</strong>
          <time title={date(reply.createdAt)} aria-label={date(reply.createdAt)} dateTime={reply.createdAt}>{time.format(new Date(reply.createdAt))}</time>
          {reply.status === "interrupted" && <span>{t("回复已中断", "Reply interrupted")}</span>}
        </header>
        <p className="aw-reply-text">{reply.text}{reply.status === "streaming" && <span className="aw-reply-caret" aria-hidden="true" />}</p>
      </article>)}
    </div>
  </li>;
}
