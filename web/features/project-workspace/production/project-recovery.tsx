"use client";
import { formatMessage } from "../../../shared/i18n/locale";

import { useState } from "react";
import type { ReleaseOverview } from "../../../../src/contracts/release";
import { post } from "../../../shared/api-client";
import { useProjectWorkspace } from "../project-shell";
import { errorCode, NextAction, Notice, useRemote } from "../workspace-ui";

export function ProjectRecovery() {
  const { t, base, refresh, summary, date } = useProjectWorkspace();
  const [version, setVersion] = useState(0);
  const [pending, setPending] = useState<number>();
  const [receipt, setReceipt] = useState<{ previous?: ReleaseOverview; result: ReleaseOverview }>();
  const [problem, setProblem] = useState("");
  const url = summary?.projectInventory?.blocked ? base + "/release" : null;
  const { data, error } = useRemote<ReleaseOverview>(url, version, summary?.running ? 2800 : 0);
  const groups = (receipt && receipt.previous === data ? receipt.result : data)?.groups ?? [];
  const planning = groups.filter(group => group.canRetryPlanning);
  const batches = summary?.recoveryBatches ?? [];
  const numActions = planning.length + batches.length;

  async function retry(number: number) {
    setPending(number);
    setProblem("");
    try {
      const result = await post<ReleaseOverview>(base + `/release/groups/${number}/retry-planning`, {});
      setReceipt({ previous: data, result });
      refresh();
    } catch (failure) {
      setProblem(errorCode(failure));
    } finally {
      setPending(undefined);
      setVersion(value => value + 1);
    }
  }

  const actions = <div className="pw-actions">
    {planning.map(group => <button key={group.number} className={numActions === 1 ? "primary" : "outline"} type="button"
      disabled={pending !== undefined} onClick={() => void retry(group.number)}>
      {pending === group.number ? t("正在重新排队…", "Requeuing…") : planning.length === 1 ? t("重试规划", "Retry planning")
        : formatMessage(t("重试第 {0} 组规划", "Retry planning for group {0}"), group.number)}
    </button>)}
    {batches.map((batchId, index) => {
      const batch = summary?.batches.find(item => item.id === batchId);
      const label = t("前往批次恢复生产", "Open batch to resume production");
      const detail = batch ? date(batch.createdAt) : formatMessage(t("批次 {0}", "Batch {0}"), index + 1);
      return <NextAction key={batchId} section="production" query={new URLSearchParams({ batchId })} primary={numActions === 1}>
        {batches.length === 1 ? label : `${label} · ${detail}`}
      </NextAction>;
    })}
  </div>;

  return <>
    {planning.length > 0 && <p>{t("部分素材还没有可运行的计划。重试只处理未完成的规划。",
      "Some assets still need a runnable plan. Retrying only processes unfinished planning.")}</p>}
    {numActions === 1 ? actions : numActions > 1 ? <details className="pw-secondary-disclosure">
      <summary>{t("恢复选项", "Recovery options")}</summary>{actions}
    </details> : null}
    {receipt && !problem && <p role="status">{t("未完成规划已重新排队。", "Unfinished planning was requeued.")}</p>}
    {problem ? <Notice code={problem} /> : error ? <Notice code={error} /> : null}
  </>;
}
