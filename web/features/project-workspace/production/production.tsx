"use client";
import { formatMessage, type Locale, uiText } from "../../../shared/i18n/locale";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { ExecutionTiming } from "../../../../src/contracts/execution-timing";
import { copy } from "../../../shared/copy/prop-copy";
import { pixelEngineName } from "../../projects/pixel-engine-select";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { ReviewNote } from "../review-note";
import { RunPicker } from "./run-picker";
import { ProjectRecovery } from "./project-recovery";
import type { Job, RunSummary } from "./run-types";
import { post } from "../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { useProjectWorkspace } from "../project-shell";
import { useRunEvents } from "./run-events";
import { Empty, errorCode, FrameStrip, NextAction, Notice, PageHeading, Panel, profileIcon, profileLabel, scopeQuery, State, Thumb, Timeline, useProjectQuery, useRemote } from "../workspace-ui";

export function Production() {
  const { t, base, projectId, summary, lastSummary, offline, refresh, locale, localTools, date } = useProjectWorkspace();
  const { query, replace } = useProjectQuery();
  const [filter, setFilter] = useState("all");
  const historyList = useRef<HTMLDetailsElement>(null);
  const scope = JSON.stringify([projectId, query.get("batchId"), query.get("runId"), query.get("planId")]);
  const [failure, setFailure] = useState<{scope:string;code:string}>();
  const problem = failure?.scope === scope ? failure.code : "";
  const [busy, setBusy] = useState(false);
  const batch = summary?.batch;
  const wholeProject = Boolean(summary?.wholeProject);
  const inventory = wholeProject ? summary?.projectInventory : null;
  const job = wholeProject ? undefined : query.has("runId") ? summary?.jobs.find(item => item.id === query.get("runId")) : summary?.jobs.at(-1);
  const { data } = useRemote<{ job: Job }>(job ? `${base}/jobs/${job.id}` : null, 0, summary?.running ? 1700 : 0);
  const current = data?.job.id === job?.id ? data?.job : undefined;
  const requestedRun = query.get("runId");
  const running = summary?.running ?? false;
  const focusedEvents = useRunEvents(job && (!batch || query.has("runId")) ? base + "/generation/asset-runs/" + job.id : null, running);
  const events = focusedEvents?.length ? focusedEvents : summary?.events ?? [];
  const reviewQuery = scopeQuery(summary);
  const stages = [["list-check", t("确认计划", "Scope confirmed")], ["bolt", t("生成", "Generate")],
    ["shield", t("质量检测", "Quality checks")], ["package", t("发布", "Publish")]] as const;
  const jobStage = current?.stage ?? job?.stage;
  const projectState = inventory ? running ? "running" : inventory.generated === inventory.expected ? "succeeded"
    : inventory.blocked ? "blocked" : inventory.autoRun ? "queued" : "draft" : summary?.history
    ? running ? "running" : summary.totals.failed ? "blocked" : "succeeded" : undefined;
  const pipelineState = projectState ?? (query.has("runId") ? job?.state : batch?.state ?? job?.state);
  const step = !job || job.state === "queued" ? 0 : job.state === "succeeded" || jobStage === "publish" ? 3
    : jobStage === "process" ? 2 : 1;
  const filtered = summary?.variants.filter(item => filter === "all" || item.status === filter) ?? [];
  const batchView = batch && !query.has("runId");
  const timing = wholeProject ? summary?.projectExecution : batchView ? batch.execution
    : current?.id === job?.id ? current?.execution ?? job?.execution : job?.execution;
  const durationLabel = wholeProject ? t("项目历时", "Project elapsed") : batchView ? t("批次历时", "Batch elapsed") : t("执行耗时", "Execution time");
  const generated = inventory?.generated ?? summary?.totals.generated ?? 0;
  const expected = inventory?.expected ?? summary?.totals.planned ?? 0;
  const progressLabel = wholeProject ? t("整项目已生成素材", "Assets generated across the project") : batchView
    ? t("当前批次已生成变体", "Selected batch generated variants") : t("当前子任务已生成变体", "Selected run generated variants");
  const stagesInUse = new Set<number>(summary?.variants.filter(item => item.status === "running").map(item => item.stage === "publish" ? 3 : item.stage === "process" ? 2 : 1));
  const working = summary?.production?.running ?? summary?.variants.filter(item => item.status === "running").length ?? 0;
  const waiting = summary?.production?.waiting ?? summary?.variants.filter(item => item.status === "waiting").length ?? 0;
  const retryableJobs = (batch?.retryableJobIds ?? []).filter(id => !requestedRun || id === requestedRun);
  const batchCanRetry = batch?.retryableJobIds ? retryableJobs.length > 0 || (!requestedRun && Boolean(batch.error)) :
    batch && ["blocked", "cancelled"].includes(batch.state);
  const wrongScope = Boolean((requestedRun && !job) || (query.get("batchId") && query.get("batchId") !== batch?.id));
  const canRetry = !offline && !wrongScope && (batch ? batchCanRetry : current?.actions.canRetry);
  function stageState(index: number) {
    if (pipelineState === "succeeded") return "complete";
    if (running && (batchView || wholeProject && stagesInUse.size > 0)) {
      if (stagesInUse.has(index)) return "current";
      return index === 0 ? "complete" : "waiting";
    }
    return index < step ? "complete" : index === step ? "current" : "waiting";
  }
  const variantNames = new Map(summary?.variants.map(item =>
    [wholeProject && !summary.history ? item.slot.id : item.planId + "/" + item.slot.id, item.slot.spec.name + " · " + item.slot.spec.variant.label]));
  const canCancel = batch ? running && batch.state !== "cancelled" : current?.actions.canCancel;

  const chargeRisk = new Set(batch?.chargeRisk?.map(item => item.job_id));
  const stoppedJobs = summary?.jobs.filter(item => retryableJobs.includes(item.id));
  const recoveryError = problem || errorCode(batch?.error) ||
    (stoppedJobs?.some(item => errorCode(item.error) === "provider_balance") ? "provider_balance" : "") ||
    errorCode(job?.error) || errorCode(stoppedJobs?.find(item => item.error)?.error);
  const uncertain = recoveryError === "submission_uncertain" || job?.state === "needs_attention";
  const safeJobs = batch?.chargeRisk && !uncertain ? retryableJobs.filter(id => !chargeRisk.has(id)) : [];
  const retryEstimate = (jobIds?: string[]) => batch
    ? (batch.retryBudgets ?? []).filter(item => (jobIds ?? retryableJobs).includes(item.jobId))
      .reduce((total, item) => total + item.additional, 0)
    : summary?.retryBudget?.additional ?? 0;
  const additionalNeeded = retryEstimate();
  async function act(action: "retry" | "cancel", jobIds?: string[]) {
    if (offline || wrongScope || busy) return;
    if (action === "cancel" && !window.confirm(t("取消剩余生产？已登记的结果会保留。", "Cancel remaining production? Registered results will be kept."))) return;
    const selected = jobIds ?? (action === "retry" && batch
      ? requestedRun ? [requestedRun] : retryableJobs.length ? retryableJobs : undefined
      : undefined);
    const additional = action === "retry" ? retryEstimate(selected) : 0;
    const charge = action === "retry" && (uncertain || (batch?.chargeRisk ? (selected ? selected.some(id => chargeRisk.has(id)) : chargeRisk.size > 0) :
      current?.actions.retryMayCharge !== false));
    const confirmBudget = additional ? formatMessage(t("为所选未完成项追加 {0} 次模型调用？", "Allow {0} additional model calls for the selected unfinished items?"), additional) : "";
    const confirmCharge = charge ? t("上次模型调用可能已计费。确认重试？", "The previous model call may have been charged. Retry?") : "";
    if ((additional || charge) && !window.confirm([confirmBudget, confirmCharge].filter(Boolean).join("\n"))) return;
    setBusy(true);
    setFailure(undefined);
    try {
      const recovery = { acknowledgePossibleCharge: Boolean(charge), ...(additional > 0 && { additionalModelRuns: additional }) };
      if (batch) await post(base + "/generation/batches/" + batch.id + "/" + action, { ...recovery, jobIds: selected });
      else if (job) await post(base + "/jobs/" + job.id + "/" + action, recovery);
      refresh();
    } catch (error) { setFailure({scope,code:errorCode(error)}); refresh(); }
    finally { setBusy(false); }
  }

  const navigation = summary ?? lastSummary;
  const pickers = navigation && <div className="pw-actions pw-pipeline-controls">
    {navigation.batches.length > 0 && <label className="pw-field">{t("生产批次", "Production batch")}
      <select name="batch" value={query.get("batchId") ?? navigation.batch?.id ?? ""} onChange={event => replace({
        batchId: event.target.value || null, runId: null, planId: null, slotId: null, assetId: null,
      })}>
        <option value="">{navigation.projectInventory || navigation.batches.length > 1 ? t("整个项目", "Entire project") : t("最近记录", "Latest activity")}</option>
        {navigation.batches.map(item => <option key={item.id} value={item.id}>{date(item.createdAt)} · {item.count} {t("变体", "variants")}</option>)}
      </select></label>}
    <RunPicker runs={navigation.runs as RunSummary[]} value={navigation.runs.find(item => item.id === (query.get("runId") ?? job?.id))?.statusUrl}
      disabled={busy || running} locale={locale} t={copy[locale]} ui={studioCopy[locale]} select={url => {
        const run = navigation.runs.find(item => item.statusUrl === url);
        if (run) replace({ batchId: null, planId: null, runId: run.id, slotId: null, assetId: null });
      }} />
    {localTools && <Link className="outline" aria-label={t("执行日志", "Execution logs")} title={t("执行日志", "Execution logs")}
      href={"/studio/logs?" + new URLSearchParams({ project: projectId, ...(job && { jobId: job.id }) })}>
      <Icon name="clipboard" /><span>{t("执行日志", "Execution logs")}</span></Link>}
  </div>;

  return <>
    <PageHeading icon="network" title={t("生产流水线", "Production pipeline")}
      status={pipelineState && <State value={pipelineState} />} actions={summary && summary.totals.generated > 0 &&
        <NextAction section="review" query={reviewQuery}>{t("验收已生成素材", "Review generated assets")}</NextAction>}>
        {t("跟踪 Agent 生成、质检和登记产物的进度。", "Follow the Agent as it generates, checks, and registers assets.")}
      </PageHeading>
    {pickers}
    {summary && wrongScope && <p role="alert" className="pw-notice">{t("找不到原任务，请从历史记录重新选择。","Original task unavailable. Select a task from history.")}</p>}
    {summary && !wrongScope && (job || batch || wholeProject) && <div className="pw-panel pw-pipeline">
        <ol className="pw-stages" aria-label={t("生产阶段", "Production stages")}>{stages.map(([icon, label], index) =>
          <li key={icon} data-state={stageState(index)}
            aria-current={!batchView && !wholeProject && index === step && running ? "step" : undefined}>
            <Icon name={icon} />{label}</li>)}</ol>
        <div id="run-history" className="pw-progress">
          <Icon name="layers" /><strong>{generated} / {expected}</strong><span>{progressLabel}</span>
          <progress max={Math.max(1, expected)} value={generated} aria-label={progressLabel} />
        </div>
        <div className="pw-run-meta">
        {(summary.projectInventory || Boolean(summary.libraryAssetCount)) && <p>
          {!wholeProject && summary.projectInventory && <>{t("发布清单已生成", "Release inventory generated")} {summary.projectInventory.generated} / {summary.projectInventory.expected}{" · "}</>}
          {Boolean(summary.libraryAssetCount) && <>{t("资产库素材", "Assets in library")} {summary.libraryAssetCount}{" · "}</>}
          <Link href={"/library?" + new URLSearchParams({ project: projectId })}>{t("查看全部项目素材", "View all project assets")}</Link></p>}
        {timing && <div className="pw-execution-duration pw-execution-overview"
          title={batchView || wholeProject ? t("从首个子任务启动到最后一次执行结束，含中途等待。", "From the first run start to the last run finish, including waits between runs.")
            : t("累计实际执行时间，排除排队和重试间隔。", "Cumulative execution time, excluding queue and retry delays.")}>
          <Icon name="clock" /><span>{durationLabel}</span><Elapsed timing={timing} locale={locale} />
        </div>}
        </div>
        {running && <p role="status">{formatMessage(t("正在生产 {0} 项 · 等待上游 {1} 项", "{0} producing · {1} waiting for inputs"), working, waiting)}</p>}
        {inventory && localTools && !offline && <ProjectRecovery />}
        {(batch || job) && <div className="pw-run-meta"><small style={{overflowWrap:"anywhere"}}>{batchView ? t("批次","Batch") : t("任务","Task")} · {batchView ? batch.id : job?.id}</small>
          <span>{offline ? t("正在核对原任务，暂不可操作","Checking original task. Actions paused.") :
            running ? t("可离开，返回此页查看进度","Return here to check progress") :
            canRetry ? t("仅恢复未完成项，已完成项保留","Resume unfinished items only. Completed outputs are kept.") : null}</span></div>}
        {!offline && (canCancel || canRetry) && <div className="pw-actions">
          {canCancel && <button className="outline" type="button" disabled={busy} onClick={() => void act("cancel")}>{t("取消生产", "Cancel production")}</button>}
          {canRetry && safeJobs.length > 0 && chargeRisk.size > 0 && <button className="outline" type="button" disabled={busy}
            onClick={() => void act("retry", safeJobs)}>{formatMessage(t("仅恢复安全子任务（{0}）", "Resume safe runs ({0})"), safeJobs.length)}</button>}
          {canRetry && <button className="outline" type="button" disabled={busy} onClick={() => void act("retry")}>{t("恢复生产", "Resume production")}</button>}
        </div>}
        {canRetry && additionalNeeded > 0 && <p>{formatMessage(t("所选未完成项需追加最多 {0} 次模型调用。", "The selected unfinished items need up to {0} additional model calls."), additionalNeeded)}</p>}
        {recoveryError && <Notice code={recoveryError} />}
    </div>}
    {wrongScope && summary ? null : !summary ? (offline ? null : <p role="status">{t("正在读取生产状态…", "Loading production…")}</p>)
      : !job && !batch && !summary.variants.length ? <Panel title={t("生产队列", "Production queue")} icon="layers">
        <Empty image="production-empty" message={t("确认范围后，任务会进入生产队列。", "Confirm the scope to queue production.")}>
          <NextAction section="scope">{t("查看范围", "View scope")}</NextAction>
        </Empty></Panel> : <>
        <div className="pw-split pw-production-grid">
          <Panel title={t("生产队列", "Production queue")} icon="layers" description={formatMessage(t("{0} 个资产组", "{0} asset groups"), summary.groups.length)}
            className="pw-queue" aside={<label className="pw-field">{t("状态", "Status")}
            <select name="queue-status" value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="all">{t("全部", "All")}</option><option value="queued">{t("排队", "Queued")}</option>
              <option value="running">{t("执行中", "Running")}</option><option value="passed">{t("已完成", "Completed")}</option>
              <option value="waiting">{t("等待上游", "Waiting for input")}</option><option value="backoff">{t("限流退避", "Rate limited")}</option>
              <option value="needs_attention">{t("待确认", "Needs attention")}</option><option value="failed">{t("失败", "Failed")}</option><option value="blocked">{t("受阻", "Blocked")}</option>
            </select></label>}>
            {summary.groups.map(group => {
              const variants = filtered.filter(item => item.slot.spec.profile === group.id);
              if (!variants.length) return null;
              const active = variants.some(item => item.status === "running");
              const animation = variants.find(item => item.artifact?.preview?.kind === "animation")?.artifact;
              const state = group.failed ? "blocked" : group.generated === group.planned ? "succeeded" :
                active ? "running" : running ? "queued" : "draft";
              return <details className="pw-unit pw-queue-group" key={group.id} open={active || summary.groups.length === 1 ? true : undefined} data-active={active} data-profile={group.id}>
                <summary><Thumb icon={profileIcon(group.id)} /><span className="pw-fill"><strong>{profileLabel(group.id, t)}</strong>
                  <small>{[...new Set(variants.map(item => item.slot.spec.name))].slice(0, 2).join(" · ")}</small></span>
                  <div className="pw-group-progress"><div><strong>{group.generated} / {group.planned}</strong><State value={state} /></div>
                    <progress max={Math.max(1, group.planned)} value={group.generated} aria-label={t("资产组进度", "Asset group progress")} /></div>
                  <span className="pw-thumbs pw-queue-thumbs" aria-hidden="true">
                    {variants.filter(item => item.artifact).slice(0, 3).map(item =>
                      item.artifact && <FrameStrip key={item.id} artifact={item.artifact} count={1} />)}
                  </span>
                </summary>
                <ul className="pw-rows pw-unit-body">{variants.map(item => <li className="pw-row" key={item.id}>
                  {item.artifact ? <FrameStrip artifact={item.artifact} count={1} /> : <Thumb icon={profileIcon(group.id)} />}
                  <div className="pw-fill"><strong>{item.slot.spec.name}</strong>
                    <p>{[item.slot.spec.name !== item.slot.spec.variant.label && item.slot.spec.variant.label,
                      item.slot.engine ? pixelEngineName(item.slot.engine.id)
                        : item.slot.requestedPixelEngine && pixelEngineName(item.slot.requestedPixelEngine),
                      item.artifact?.preview?.kind === "animation" && formatMessage(t("{0} 帧", "{0} frames"), item.artifact.preview.frames.length),
                    ].filter(Boolean).join(" · ")}</p>
                    <ReviewNote artifact={item.artifact} /></div>
                  {item.waitingFor && <small>{t("上游", "Input")} · {variantNames.get(wholeProject && !summary.history ? item.waitingFor : item.planId + "/" + item.waitingFor) ?? item.waitingFor}</small>}
                  {!item.artifact && item.slot.blockedBy.length > 0 && <small>{item.slot.blockedBy.map(code => copy[locale].blockers[code]).join(" · ")}</small>}
                  <State value={item.status} />{item.artifact && <NextAction section="review" primary={false}
                    query={new URLSearchParams([...reviewQuery, ["assetId", item.artifact.assetId], ["revisionId", item.artifact.revisionId]])}>
                    {t("预览", "Preview")}</NextAction>}
                  {wholeProject && item.batchId && !item.artifact && ["failed", "blocked", "needs_attention", "cancelled"].includes(item.status) &&
                    <NextAction section="production" primary={false} query={new URLSearchParams({ batchId: item.batchId })}>
                      {t("查看批次", "View batch")}</NextAction>}
                  {item.error != null && <code>{errorCode(item.error)}</code>}
                </li>)}</ul>
                {animation && <div className="pw-unit-body pw-queue-sample"><small>{t("组预览", "Group preview")}</small>
                  <FrameStrip artifact={animation} sampleAcrossClip /></div>}
              </details>;
            })}
            {filtered.length === 0 && <Empty message={t("没有匹配此状态的变体。", "No variants match this status.")} />}
          </Panel>
          <Panel title={t("执行记录", "Execution timeline")} icon="clipboard" className="pw-run-activity" description={wholeProject
            ? t("项目关键事件 · 最新在上", "Project events · Newest first") : t("批次关键事件 · 最新在上", "Batch events · Newest first")}>

            {events.length ? <><Timeline events={events.slice(0, 6)} variants={summary.variants} />
              {events.length > 6 && <details><summary>{t("查看更早的记录", "Show earlier events")} · {events.length - 6}</summary>
                <Timeline events={events.slice(6)} variants={summary.variants} /></details>}</> :
              <p>{working ? t("生产中，正在同步执行记录。", "Production is running. Syncing events.") : summary.batches.length ?
                <a className="pw-history-link" href="#batch-history" onClick={() => {
                  if (historyList.current) historyList.current.open = true;
                }}>{t("暂无逐步事件，查看批次历史", "No step events available. View batch history")} <Icon name="chevron-right" /></a> :
                t("尚无执行记录。", "No execution events yet.")}</p>}
          </Panel>
        </div>
        {(summary.totals.pending > 0 || summary.totals.failed > 0) && <Panel title={t("待处理事项", "Follow-up items")} icon="list-check">
          {summary.totals.pending > 0 && <div className="pw-callout"><strong>{summary.totals.pending} {t("项待验收", "pending review")}</strong>
            <p>{t("检查已生成素材及其质量报告。", "Check the generated assets and their quality reports.")}</p></div>}
          {summary.totals.failed > 0 && <div className="pw-callout"><strong>{summary.totals.failed} {t("项需要复检", "need a recheck")}</strong>
            <p>{t("在验收中查看失败项与可恢复的范围。", "Open review to inspect failed assets and the repair scope.")}</p></div>}
        </Panel>}
      </>}
    {navigation && navigation.batches.length > 0 && <Panel id="batch-history" title={t("批次历史", "Batch history")} icon="clock" className="pw-history">
      <details ref={historyList} className="pw-secondary-disclosure"><summary>{t("查看批次和子任务", "Show batches and runs")}</summary>
      <ul className="pw-rows">{navigation.batches.map(item => <li className="pw-row" key={item.id}>
        <Link className="pw-fill" aria-current={batch?.id === item.id ? "true" : undefined}
          href={"?batchId=" + encodeURIComponent(item.id)}><Icon name={batch?.id === item.id ? "play" : "clock"} />{date(item.createdAt)} · {item.count} {t("变体", "variants")}</Link>
        {item.execution && <span className="pw-execution-duration">{t("历时", "Elapsed")} <Elapsed timing={item.execution} locale={locale} /></span>}
        <State value={item.state} /></li>)}</ul>
      {batch && <ul className="pw-rows">{navigation.jobs.map(item => <li className="pw-row" key={item.id}>
        <Link className="pw-fill" href={"?batchId=" + encodeURIComponent(batch.id) + "&runId=" + encodeURIComponent(item.id)}>
          {t("子任务", "Run")} {item.ordinal + 1} · <code>{item.id}</code></Link>
        {item.execution && <span className="pw-execution-duration">{t("耗时", "Runtime")} <Elapsed timing={item.execution} locale={locale} /></span>}
        <State value={item.state} /></li>)}</ul>}
      </details>
    </Panel>}
  </>;
}

function Elapsed({ timing, locale }: { timing: ExecutionTiming; locale: Locale }) {
  const [now, setNow] = useState<number | null>(null);
  const { activeSince, activeUntil, durationMs } = timing;
  useEffect(() => {
    if (!activeSince) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeSince]);
  if (durationMs === null) return <span>{uiText(locale, "待开始", "Not started")}</span>;
  const end = activeUntil ? Math.min(now ?? 0, Date.parse(activeUntil)) : now ?? 0;
  const ms = durationMs + (activeSince ? Math.max(0, end - Date.parse(activeSince)) : 0);
  const seconds = Math.floor(ms / 1000);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  const s = seconds % 60;
  const parts = [h ? (formatMessage(uiText(locale, "{0} 小时", "{0}h"), h)) : "", m ? (formatMessage(uiText(locale, "{0} 分", "{0}m"), m)) : "", formatMessage(uiText(locale, "{0} 秒", "{0}s"), s)];
  return <time dateTime={`PT${ms / 1000}S`}>{!activeSince && ms > 0 && ms < 1000 ? `${ms} ms` : parts.filter(Boolean).join(" ")}</time>;
}
