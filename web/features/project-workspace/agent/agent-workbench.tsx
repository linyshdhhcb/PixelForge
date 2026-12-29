"use client";
import { formatMessage, planLocale } from "../../../shared/i18n/locale";

import { StudioWorkbench } from "./studio/workbench";
import dynamic from "next/dynamic";
import { canvasEnabled, canvasLink, studioEnabled } from "./canvas/policy";
import {useEditThread,VersionPreview,layered,type Thread} from "./edit-thread";
import {RevisionSetView,useRevisionSet} from "./revision-set";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { useAutomaticCreation } from "../../projects/automatic-creation";
import type { VoxelRequest } from "../../../../src/contracts/asset-plan";
import { useVoxelAvailability, voxelCopy, VoxelOptions } from "../../projects/voxel-options";
import { useProjectPlanning } from "../../projects/project-planning";
import { projectLink } from "../../projects/project-workspace-links";
import { copy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { ImageDownloads } from "../../../shared/assets/image-downloads";
import { SourceDownload } from "../../../shared/assets/source-download";
import { VoxelDelivery } from "../../../shared/assets/voxel-delivery";
import { post } from "../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { media, useProjectWorkspace } from "../project-shell";
import { CreationStage } from "../creation/creation-stage";
import { ReleaseInventory } from "../scope/release-inventory";
import { WorkbenchReplies } from "./workbench-replies";
import { useBatchHistory } from "./use-batch-history";
import { ReviewNote } from "../review-note";
import { activityLabel, eventCopy, matches, type Activity } from "./activity";
import type { EditPlan, Variant } from "../types";
import { Empty, errorCode, FrameStrip, Notice, profileIcon, profileLabel, projectProgress, scopeQuery, State, Thumb } from "../workspace-ui";
import { CharacterViews } from "./character-views";
import { preferredPreview } from "../review/preview-selection";

const CanvasWorkbench = dynamic(() => import("./canvas/canvas-workbench").then(m => m.CanvasWorkbench));

function title(item: Variant) {
  const { name, variant } = item.slot.spec;
  return variant.label === name ? name : `${name} · ${variant.label}`;
}

function ActivityStep({ icon, children, tone }: { icon: string; children: ReactNode; tone?: string }) {
  return <li className="aw-step" data-tone={tone}><span className="aw-step-icon"><Icon name={icon} /></span>
    <div className="aw-step-body">{children}</div>
  </li>;
}

export function AgentWorkbench() {
  const { projectId, summary, offline, localTools, t, locale, date, base, primeBatch } = useProjectWorkspace();
  const path = usePathname();
  const sets=useRevisionSet(base);
  const search = useSearchParams();
  const router = useRouter();
  const [leaving, startNavigation] = useTransition();
  // A selection uses replaceState. Do not let it supersede an in-flight route change.
  function destination(href: string) {
    return { href, onNavigate(event: { preventDefault(): void }) {
      event.preventDefault();
      startNavigation(() => router.push(href));
    } };
  }
  const selected = search.get("slotId");
  const selectedAsset = search.get("assetId");
  function setSelected(id: string | undefined, batchId?: string) {
    const url = new URL(window.location.href);
    if (batchId) url.searchParams.set("batchId", batchId);
    if (url.hash === "#aw-outputs") url.hash = "";
    if (id) url.searchParams.set("slotId", id);
    else url.searchParams.delete("slotId");
    url.searchParams.delete("assetId");
    url.searchParams.delete("targetKey");
    if(batchId) window.history.pushState(null,"",url);
    else window.history.replaceState(null, "", url);
  }
  const [target, setTarget] = useState<Variant | null>(null);
  const [filter, setFilter] = useState<"all" | "passed">("all");
  const studio = studioEnabled(search);
  const releasePanel=useRef<HTMLDialogElement>(null);
  const advanced=useRef<HTMLDialogElement>(null);
  const [advancedOpen,setAdvancedOpen]=useState(false);
  const previewRef = useRef<HTMLElement>(null);

  const planning = useProjectPlanning(projectId);
  const variants = summary?.variants ?? [];
  const history = useBatchHistory(base, summary, search.has("runId") || search.has("planId"));
  const outputs = history.outputs;
  const passed = outputs.filter(item => item.status === "passed" && item.artifact);
  const events = summary?.events ?? [];
  const plan = summary?.plan?.plan ?? summary?.latest?.plan;
  const inventory = summary?.wholeProject ? summary.projectInventory : null;
  const prompt = summary?.wholeProject ? summary.projectBrief :
    summary?.latest && (!summary.plan || summary.plan.planId === summary.latest.planId) ? summary.latest.prompt : history.prompts?.get(summary?.plan?.planId ?? "");
  const planned = (summary?.wholeProject ? variants.map(item => item.slot) : plan?.slots ?? [])
    .filter(slot => slot.requirement !== "excluded");
  const assetCount = inventory?.expected ?? plan?.projectScope?.assetCount;
  const latestFor = (item: Variant) => events.find(event => matches(event, item));
  const running = variants.filter(item => item.status === "running");
  const producing = running.find(item => latestFor(item)?.kind === "slot.correcting") ??
    running.find(item => latestFor(item));
  const progress = producing && latestFor(producing);
  const progressLabel = progress && eventCopy[progress.kind] && progress.kind !== "slot.started"
    ? activityLabel(progress, t) : null;
  const latestPublished = events.find(event => event.kind === "slot.published" || event.kind === "slot.reused");
  const visible = variants.filter(item => outputs.includes(item) &&
    (filter === "all" || item.status === "passed" && item.artifact));
  const latest = summary?.running ? visible.find(item => latestPublished && matches(latestPublished, item) && item.artifact) : undefined;
  const targetKey = search.get("targetKey");
  const focused = targetKey ? preferredPreview(visible.filter(item => item.slot.spec.key === targetKey)) : undefined;
  const requested=visible.find(item => item.id === selected) ??
    (selectedAsset ? visible.find(item => item.artifact?.assetId === selectedAsset) : undefined);
  const missing=(studio || canvasEnabled(search)) && !!(selected||selectedAsset) && !requested;
  const preview = missing ? undefined : requested ?? focused ?? latest ?? preferredPreview(visible);
  const thread=useEditThread(preview);
  const ambiguous=visible.filter(item=>item.artifact).length>1&&!selected&&!selectedAsset&&!focused;
  const [source,setSource]=useState<{batch:string;file:string}>();
  const activeBatch=summary?.batch?.id;
  useEffect(()=>{
    try{
      const file=activeBatch&&sessionStorage.getItem("pf:source:"+projectId+":"+activeBatch);
      setSource(file&&activeBatch?{batch:activeBatch,file}:undefined);
    }catch{setSource(undefined)}
  },[projectId,activeBatch]);
  const original=source&&source.batch===activeBatch?source.file:"";
  // Only group a running edit with its exact source. Names and slot keys can repeat.
  const pendingEdit=original&&summary?.running&&targetKey?variants.find(item=>
    !item.artifact&&item.slot.spec.key===targetKey&&["queued","running"].includes(item.status)):undefined;
  const prior=pendingEdit?outputs.find(item=>item.artifact?.fileId===original):undefined;
  const grouped=prior?outputs.filter(item=>item!==prior):outputs;
  const listed = filter === "all" ? grouped : passed;
  const [page, setPage] = useState<number>();
  const pageCount = Math.max(1, Math.ceil(listed.length / 12));
  const listPage = Math.min(pageCount - 1, page ?? Math.floor(Math.max(0, listed.findIndex(item => item === preview)) / 12));
  const chosen = target && variants.find(item => item.id === target.id && item.artifact?.revisionId === target.artifact?.revisionId);
  const status = planning?.state === "pending" ? "pending" : inventory ? projectProgress(inventory, Boolean(summary?.running)) : summary?.batch?.state ??
    (summary?.running ? "running" : summary?.jobs.at(-1)?.state);
  const scoped = scopeQuery(summary);
  if (summary?.plan && !summary.wholeProject && !scoped.size) scoped.set("planId", summary.plan.planId);
  const slotName = (event: Activity) => {
    const item = variants.find(item => matches(event, item));
    return item ? title(item) : event.slotId;
  };
  const activity = events.filter(event => eventCopy[event.kind]).slice(0, 30).reverse();
  const earlier = activity.slice(0, -1);
  const formatNumber = new Intl.NumberFormat(locale);

  useEffect(() => {
    // Next can retain the scrolled position of the previous plan in this shared layout.
    if (!window.location.hash && new URLSearchParams(window.location.search).get("view") === "canvas") {
      document.getElementById("project-content")?.scrollIntoView({ block: "start" });
    }
  }, []);

  function choose(item: Variant) {
    const historical = item.batchId && item.batchId !== summary?.batch?.id && !summary?.wholeProject
      ? history.snapshot(item.batchId) : undefined;
    if (historical) primeBatch(historical);
    if (item !== preview || ambiguous) {
      setTarget(null);
      setSelected(item.id, historical?.batch?.id);
    }
    if (window.matchMedia("(max-width: 1020px)").matches) {
      previewRef.current?.focus({ preventScroll: true });
      previewRef.current?.scrollIntoView({ block: "start" });
    }
  }

  const interrupted = !summary?.running && (!!summary?.totals.failed || !!inventory?.blocked ||
    ["failed", "blocked", "cancelled", "needs_attention"].includes(status ?? ""));
  const projectOutputs = history.batches.length > 1;
  const versions=history.versions.get(preview?.artifact?.assetId??"")??[];
  const review = projectOutputs ? new URLSearchParams() : scopeQuery(summary);
  if (preview?.artifact) {
    if (!projectOutputs) review.set("slotId", preview.id);
    review.set("assetId", preview.artifact.assetId);
    if (preview.artifact.modelFiles) review.set("revisionId", preview.artifact.revisionId);
  }

  if(sets.open&&sets.available)return <RevisionSetView panel={sets}/>;
  const composer = <WorkbenchComposer sets={sets} key={preview?.artifact?.assetId??"project"} thread={thread} ambiguous={ambiguous} target={chosen ?? null} preview={preview?.artifact && preview.status === "passed" ? preview : undefined}
          clearTarget={() => setTarget(null)} />;
  if (studio) {
    if (!summary) return <div role="status">
      {offline ? t("项目暂时不可用","Project unavailable") : t("加载项目…","Loading project…")}
    </div>;
    const release = localTools && (search.get("view")==="inventory" || !!inventory?.expected);
    const latestEvent = activity.at(-1);
    const batchHistory = (history.batches.length > 1 || history.failed) && <details className="ws-batches">
      <summary>{t("项目批次记录", "Project batch history")} · {history.batches.length}</summary>
      {history.batches.map(batch => <Link key={batch.id} aria-current={batch.id===summary.batch?.id?"page":undefined}
        href={projectLink(projectId,"agent",new URLSearchParams({batchId:batch.id}))}>
        {date(batch.createdAt)} · {batch.count} {t("项","items")}
        <small>{batch.planIds.map(id=>history.prompts?.get(id)).filter(Boolean).join(" · ")}</small>
      </Link>)}
      {history.failed && <button onClick={history.retry}>{t("重新读取历史记录","Retry loading history")}</button>}
    </details>;
    return <>
      {release && <dialog className="aw-studio-advanced" ref={releasePanel} aria-label={t("完整清单","Full inventory")}>
        <button className="outline" onClick={()=>releasePanel.current?.close()}>{t("返回画布","Back to studio")}</button>
        <ReleaseInventory key={projectId} brief={summary.projectBrief??""}/>
      </dialog>}
      <dialog className="aw-studio-advanced cr-work" onClose={()=>{setAdvancedOpen(false);setTarget(null)}} ref={advanced} aria-label={t("Agent 指令","Agent instructions")}>
        <button className="outline" onClick={()=>advanced.current?.close()}>{t("返回画布","Back to studio")}</button>
        {preview && !chosen && canRecolor(preview) &&
          <button className="outline" type="button" onClick={()=>setTarget(preview)}>
            <Icon name="palette"/>{t("仅修改配色","Recolor only")}
          </button>}
        {advancedOpen&&composer}
      </dialog>
      <StudioWorkbench inventory={release ? <button className="tile ws-inventory" onClick={()=>releasePanel.current?.showModal()}>
        {t("完整清单","Full inventory")}{inventory?.expected ? " · "+inventory.generated+" / "+inventory.expected : ""}
      </button> : !outputs.some(o=>o.artifact) && !summary.running && !search.has("creationId") && (plan || summary.latest) &&
        <Link className="tile ws-inventory" href={projectLink(projectId,"scope",scoped)}>{t("查看并确认计划","Review plan")}</Link>}
      progress={summary.running ? (latestEvent && activityLabel(latestEvent,t)) || progressLabel : undefined}
      advanced={localTools&&!missing&&!summary.running&&!offline&&!thread.working&&!search.has("creationId")
        ?()=>{setAdvancedOpen(true);advanced.current?.showModal()}:undefined}
      thread={thread} key={projectId} prompt={prompt} selected={preview} missing={missing}
      items={outputs} choose={choose} canvasHref={canvasLink(path,search,true)} history={batchHistory}
      activity={<>
        {summary.totals.planned>0 && <details><summary>{t("需求与规划","Brief and plan")}</summary>
          <p>{formatMessage(t("已规划 {0} 个变体", "{0} variants planned"), summary.totals.planned)} · {t("已通过","Passed")} {summary.totals.passed}</p>
          <Link href={projectLink(projectId,"scope",projectOutputs?undefined:scoped)}>{t("查看资产范围","View scope")}</Link>
        </details>}
        <ol className="ws-replies"><WorkbenchReplies /></ol>
        {latestEvent && <p>{activityLabel(latestEvent,t)}</p>}
        {!!earlier.length && <details><summary>{t("较早的生产事件","Earlier production events")} · {earlier.length}</summary>
          {earlier.map(event=><p key={event.seq}>{slotName(event)} · {activityLabel(event,t)}</p>)}
        </details>}
      </>}
      links={<div className="ws-links">
        {(interrupted || summary.running) && <Link href={projectLink(projectId,"production",scoped)}>
          {interrupted?t("查看中断原因","Review interruption"):t("查看生产进度","Track progress")}</Link>}
        {!!summary.totals.passed && <>
          <Link href={projectLink(projectId,"review",review)}>{t("验收已生成素材","Review generated assets")}</Link>
          <Link href={projectLink(projectId,"delivery",projectOutputs?undefined:scopeQuery(summary))}>{t("批量交付","Batch delivery")}</Link>
        </>}
      </div>}/></>;
  }
  if (canvasEnabled(search)) return <CanvasWorkbench switching={leaving} thread={layered(preview)?thread:undefined} key={projectId} items={outputs} selected={preview}
    choose={choose} composer={missing ? <p role="alert">{t("无法恢复指定素材，请从素材栏重新选择。","Select an available asset to continue.")}</p> : composer} versions={versions}
    progress={missing?t("未找到指定素材","Asset unavailable"):summary?.running ? progressLabel ?? t("正在生成…","Generating…") : interrupted ? t("任务中断","Interrupted") : ""}
    details={<>{preview?.artifact && (layered(preview)
      ? <VersionPreview item={preview} thread={thread}/>
      : <WorkbenchPreview key={preview.artifact.revisionId} item={preview} onRevise={()=>setTarget(preview)}/>)}
      {preview?.artifact && <Link prefetch={false} href={"/library?"+new URLSearchParams({
        project:projectId,asset:preview.artifact.assetId,revision:thread.selected?.id??preview.artifact.revisionId,
      })}>{t("在素材库打开此版本","Open this revision in library")}</Link>}
      {interrupted && <Link href={projectLink(projectId,"production",scoped)}>{t("查看中断原因","Review interruption")}</Link>}
      <WorkbenchReplies />
      <Link href={canvasLink(path,search,true)+"&layout=studio"}>{t("Agent 工作台","Agent workbench")}</Link></>} />;
  return <div className="cr-grid cr-work" aria-busy={leaving} inert={leaving}>
    <section className="cr-canvas">
      <header className="aw-header">
        <div className="aw-heading"><Icon name="sparkles" /><h1 id="aw-title">{t("Agent 工作台", "Agent Workbench")}</h1></div>
        {status && <State value={status} />}
        {history.batches[0]&&history.batches[0].id!==summary?.batch?.id&&
          <Link className="aw-latest" href={projectLink(projectId,"production",new URLSearchParams({view:"canvas",batchId:history.batches[0].id}))}>{t("返回最新批次","Latest batch")}</Link>}
        <Link href={canvasLink(path,search,true)+"&layout=studio"}>{t("新版工作台","New studio")}</Link>
        <Link href={canvasLink(path,search,true)}>{t("画布模式","Canvas mode")}</Link>
        <a className="aw-mobile-assets outline" href="#aw-outputs"><Icon name="layers" />{t("产物", "Outputs")}</a>
      </header>
      <section className="aw-preview" ref={previewRef} tabIndex={-1} aria-labelledby="aw-preview-title">
        <header>
          <h2 id="aw-preview-title">{preview ? title(preview) : summary?.project.name ?? t("素材预览", "Asset preview")}</h2>
          {preview && <State value={preview.status} />}
          {preview?.artifact && <small>{preview.automatic ? t("自动登记","Auto-registered") :
            preview.hasCandidate || preview.status === "pending" ? t("待人工确认","Awaiting adoption") :
            t("查看验收记录","See review history")}</small>}
          {offline && <small>{t("正在核对原任务","Checking original task")}</small>}
        </header>
        {preview?.slot.spec.character && <CharacterViews variants={visible} current={preview} choose={item=>{setTarget(null);setSelected(item.id)}}/>}
        {preview?.artifact
          ? layered(preview) ? <VersionPreview item={preview} thread={thread}/> : <WorkbenchPreview key={preview.artifact.preview?.kind === "animation" ? preview.artifact.revisionId : "still"} item={preview} onRevise={() => setTarget(preview)} />
          : <CreationStage live={summary?.running} label={!summary ? t("正在读取项目…", "Loading project…")
            : interrupted ? t("任务中断，等待处理", "Interrupted · action needed")
            : summary.running ? progressLabel ?? (producing ? formatMessage(t("正在生成 {0}", "Generating {0}"), title(producing)) : t("正在生产…", "In production…"))
            : inventory?.autoRun && inventory.generated < inventory.expected
              ? formatMessage(t("已生成 {0} / {1} 项，等待下一组", "{0} / {1} generated · waiting for the next group"), inventory.generated, inventory.expected)
            : !plan ? t("写下你想制作的素材", "Describe what you want to create")
            : t("尚未生成此素材", "No output for this variant yet")} />}
        {summary?.running&&original&&targetKey&&<div className="aw-original">
          <img src={media(projectId,original)} alt={t("修改前","Before")}/><p>{prompt}</p></div>}
        {versions.length>1&&<details className="aw-compare" key={preview?.artifact?.revisionId}>
          <summary>{t("对比版本","Compare versions")} · {versions.length}</summary>
          <div>{versions.map((v,i)=><figure key={v.artifact!.revisionId}>
            <img loading="lazy" src={media(projectId,v.artifact!.fileId)} alt={title(v)}/>
            <figcaption>v{versions.length-i} {v.artifact!.revisionId===preview?.artifact?.revisionId?t(" · 正在查看"," · Viewing"):""}</figcaption>
          </figure>)}</div>
        </details>}
        <ReviewNote artifact={preview?.artifact} />
        <div className="cr-links">
          {interrupted && <Link className="cr-recover" href={projectLink(projectId, "production", scopeQuery(summary))}>
            <Icon name="alert" />{t("排查并恢复生产", "Inspect and resume")}</Link>}
          {!interrupted && !summary?.running && !preview?.artifact && plan && <Link href={projectLink(projectId, "scope", scoped)}>
            <Icon name="layers" />{t("检查生成方案", "Check generation plan")}</Link>}
          {!!summary?.totals.generated && <Link {...destination(projectLink(projectId, "review", review))}>
            <Icon name="shield" />{preview?.slot.spec.character && preview.artifact ? t("修订当前变体", "Revise this variant") : t("验收已生成素材", "Review generated assets")}</Link>}
          {!!summary?.totals.passed && <Link {...destination(projectLink(projectId, "delivery", projectOutputs ? undefined : scopeQuery(summary)))}>
            <Icon name="package" />{t("批量交付", "Deliver as a package")}</Link>}
        </div>
      </section>
      <div className="aw-conversation">
        {composer}
        <div className="aw-feed">
          <ol className="aw-steps">
            <WorkbenchReplies />
            {history.batches.length > 1 && <ActivityStep icon="clock">
              <details className="aw-history">
                <summary>{t("项目批次记录", "Project batch history")} · {history.batches.length}</summary>
                <ul>{history.batches.map(batch => <li key={batch.id}>
                  <Link aria-current={batch.id === summary?.batch?.id ? "page" : undefined}
                    href={projectLink(projectId, "production", new URLSearchParams({ batchId: batch.id, view: "canvas" }))}>
                    {date(batch.createdAt)} · {batch.count} {t("项", "items")}
                  </Link>
                  {batch.planIds.map(id => <small key={id}>{history.prompts?.get(id)}</small>)}
                </li>)}</ul>
              </details>
              {history.failed && <button type="button" onClick={history.retry}>{t("重新读取历史记录", "Retry loading history")}</button>}
            </ActivityStep>}
            {earlier.length > 0 && <ActivityStep icon="clock">
              <details className="aw-history">
                <summary>{t("较早的生产事件", "Earlier production events")} · {formatNumber.format(earlier.length)}</summary>
                <ul>{earlier.map(event => <li key={event.seq}>{activityLabel(event, t)}
                  {event.slotId && <small>{slotName(event)}</small>}
                </li>)}</ul>
              </details>
            </ActivityStep>}
            {activity.slice(-1).map(event => {
              const entry = eventCopy[event.kind]!;
              return <ActivityStep key={event.seq} icon={entry.icon}
                tone={entry.icon === "alert" ? "attention" : event.kind === "slot.published" ? "done" : undefined}>
                <strong>{activityLabel(event, t)}</strong>
                {event.slotId && <p>{slotName(event)}</p>}
              </ActivityStep>;
            })}
          </ol>
          <div className="aw-live" role="status" aria-atomic="true">
            {planning?.state === "pending" ? t("Agent 正在规划资产规格和变体…", "The Agent is planning assets and variants…")
              : offline ? t("正在重新连接任务进度…", "Reconnecting to task updates…")
              : summary?.running && progressLabel && producing ? (preview?.artifact ? `${title(producing)} · ${progressLabel}` : title(producing))
              : summary?.running ? (producing ? formatMessage(t("正在生成 {0}…", "Generating {0}…"), title(producing))
                : t("等待下一条生产进度…", "Waiting for the next production update…")) : null}
          </div>
          {plan && <details className="cr-history"><summary>{t("需求与规划", "Brief and plan")}</summary>
            {prompt && <details className="aw-brief">
              <summary aria-label={t("用户需求", "User brief")}>{prompt.split(/\r?\n/).find(line => line.trim())}</summary>
              <p>{prompt}</p>
            </details>}
            <ol className="aw-steps">
                <ActivityStep icon="check-round" tone="done">
                  <h2>{t("需求理解", "Brief understood")}</h2>
                  <p>{assetCount != null
                    ? formatMessage(t("已识别项目清单中的 {0} 项素材。", "Identified {0} assets in the project brief."), formatNumber.format(assetCount))
                    : plan.intent.summary}</p>
                  {!summary?.wholeProject && plan.intent.questions.map(question => <p key={question}>{question}</p>)}
                </ActivityStep>
                <ActivityStep icon="layers" tone="done">
                  <h2>{t("规划与依赖", "Plan and dependencies")}</h2>
                  <p>{t("已规划", "Planned")} {formatNumber.format(planned.length)} {t("个变体", "variants")} ·
                    {" "}{formatNumber.format(planned.filter(slot => slot.dependencies.length > 0).length)} {t("个变体有上游依赖", "variants with upstream dependencies")}</p>
                  <Link href={projectLink(projectId, "scope", scoped)}>{t("查看资产范围", "Review production scope")}</Link>
                </ActivityStep>
            </ol>
          </details>}
        </div>
      </div>
    </section>
    <aside className="aw-panel aw-outputs" id="aw-outputs" aria-labelledby="aw-output-title">
      <header className="aw-header">
        <div className="aw-heading"><Icon name="layers" /><h2 id="aw-output-title">{t("产物", "Outputs")}</h2>
          {!!outputs.length && <span className="aw-output-count">
            {prior?t("正在修改","Revising"):formatNumber.format(passed.length)+" / "+formatNumber.format(outputs.length)+" "+t("通过","passed")}
          </span>}
        </div>
        <div className="aw-filter" role="group" aria-label={t("筛选产物", "Filter outputs")}>
          {(["all", "passed"] as const).map(value => <button key={value} type="button" aria-pressed={filter === value}
            onClick={() => { setPage(undefined); setFilter(value); }}>
            {value === "all" ? t("全部", "All") : t("已完成", "Completed")}
          </button>)}
        </div>
      </header>
      {listed.length ? <ul className="aw-assets">
        {listed.slice(listPage * 12, (listPage + 1) * 12).map(item => {
          const spec = item.slot.spec;
          const versions=history.versions.get(item.artifact?.assetId??"")??[];
          const last = item.status === "running" ? latestFor(item) : undefined;
          const status = item.status === "running" && !last ? "queued" : item.status;
          return <li key={item.artifact?.assetId ?? (item.batchId??"")+item.id}>
            <button type="button" className="aw-asset" aria-pressed={preview === item}
              onClick={() => choose(item)}>
              {item.artifact?.preview?.kind === "animation" ? <FrameStrip artifact={item.artifact} count={1} />
                : <Thumb fileId={item.artifact?.fileId} icon={profileIcon(spec.profile)} />}
              <span className="aw-asset-name"><strong>{title(item)}</strong><small>
                {last && eventCopy[last.kind] && last.kind !== "slot.started" ? t(...eventCopy[last.kind]!.label) : profileLabel(spec.profile, t)}
              </small></span>
              <State value={status} /><Icon name="chevron-right" className="aw-asset-arrow" />
            </button>
            {item===pendingEdit&&prior&&<div className="aw-versions">
              <button type="button" aria-pressed="true" onClick={()=>choose(item)}>{t("修改中","Revising")}</button>
              <button type="button" onClick={()=>choose(prior)}>{t("查看原版","View original")}</button>
            </div>}
            {versions.length>1&&<div className="aw-versions" role="group" aria-label={title(item)+t(" 版本"," versions")}>
              {versions.map((v,i)=>v.artifact?.modelFiles && v.artifact.revisionId !== item.artifact?.revisionId
                ? <Link key={v.artifact.revisionId} prefetch={false} href={"/library?" + new URLSearchParams({
                    project: projectId, asset: v.artifact.assetId, revision: v.artifact.revisionId,
                  })}>{i===0?t("最新 · ","Latest · "):""}v{versions.length-i} · {t("资产库","Library")}</Link>
                : <button type="button" key={v.artifact!.revisionId}
                aria-pressed={preview?.artifact?.revisionId===v.artifact!.revisionId} onClick={()=>choose(v)}>
                {i===0?t("最新 · ","Latest · "):""}v{versions.length-i}
              </button>)}
            </div>}
          </li>;
        })}
      </ul> : <Empty message={filter === "passed" ? t("暂无通过质检的产物。", "No outputs have passed quality checks yet.")
        : t("规划后的变体与产物会出现在这里。", "Planned variants and outputs will appear here.")} />}
      {pageCount > 1 && <div className="aw-pages">
        <button className="outline" type="button" disabled={listPage === 0} onClick={() => setPage(listPage - 1)}>{t("上一页", "Previous")}</button>
        <span>{formatNumber.format(listPage + 1)} / {formatNumber.format(pageCount)}</span>
        <button className="outline" type="button" disabled={listPage + 1 === pageCount} onClick={() => setPage(listPage + 1)}>{t("下一页", "Next")}</button>
      </div>}
    </aside>
  </div>;
}

function canRecolor(item:Variant) {
  const file=item.artifact;
  return !!file && !file.modelFiles && item.status==="passed" && !item.editing &&
    !["tile","layout"].includes(item.slot.spec.form) && !file.auxiliary?.length &&
    item.slot.spec.production!=="openbone" && item.slot.spec.production!=="voxel-static";
}

function WorkbenchPreview({ item, onRevise }: { item: Variant; onRevise: () => void }) {
  const { projectId, t, locale } = useProjectWorkspace();
  const [failedFile, setFailedFile] = useState<string>();
  const output = item.artifact!;
  if (output.modelFiles || item.slot.spec.production === "voxel-static") return <>
    <VoxelDelivery mode="preview" projectId={projectId} artifact={output} />
    {item.status === "passed" && <div className="aw-preview-actions">
      <VoxelDelivery mode="downloads" projectId={projectId} artifact={output} />
    </div>}
  </>;
  const url = media(projectId, output.fileId);
  const source = output.preview?.kind === "layers" ? output.auxiliary?.find(file => file.key === "layers") ?? output : output;
  const editable = canRecolor(item);
  const strings = studioCopy[locale];
  const actions = <div className="aw-preview-actions">
      <strong className="aw-spec">{t("素材属性","Properties")} · {source.width} × {source.height} px</strong>
      <ImageDownloads key={output.revisionId} media={url} filename={title(item)+"-"+output.revisionId.slice(-8)} name={output.assetId} t={strings} gifAsFormat preferGif
        atlas={output.preview?.kind === "animation"} animatedGif={output.preview?.kind === "animation" && output.preview.frames.length > 1} />
      {output.sourceFiles?.map(file => <SourceDownload key={file.fileId}
        media={media(projectId, file.fileId)} revisionId={output.revisionId} t={strings}
        label={t("下载 Aseprite 源文件", "Download Aseprite source")} />)}
      {output.metadataFileId && <a className="outline" href={media(projectId, output.metadataFileId) + "/download?format=json"} download>
        <Icon name="download" />{t("素材数据", "Asset data")}
      </a>}
      {editable && <button className="outline" type="button" onClick={onRevise}><Icon name="palette" />{t("仅修改配色", "Recolor only")}</button>}
    </div>;
  return <>
    <AssetPreview image={{ title: title(item), width: source.width, height: source.height }}
      src={media(projectId, source.fileId)} preview={output.preview} t={copy[locale]} studio={strings}
      actions={actions} sceneLabel={t("场景背景，仅用于预览", "Scene background, preview only")} autoPlay="all" reviewControls scrub maxPreviewSize={288} onImageError={() => setFailedFile(source.fileId)} />
    {failedFile === source.fileId && <p role="status">{t("预览暂时不可用，请刷新或尝试下载源文件。", "Preview unavailable. Reload or try downloading the source.")}</p>}
  </>;
}

function WorkbenchComposer({ sets,target, preview, clearTarget, thread, ambiguous }: { sets:ReturnType<typeof useRevisionSet>;thread:Thread;ambiguous:boolean; preview?: Variant; target: Variant | null; clearTarget: () => void }) {
  const { base, projectId, summary, t, locale, refresh, localTools, offline } = useProjectWorkspace();
  const [styleMode,setStyleMode]=useState(false);
  const [published,setPublished]=useState<number>();
  const rule=styleMode&&!target;
  const field = useRef<HTMLTextAreaElement>(null);
  const params = useSearchParams();
  const canvas = canvasEnabled(params) && !studioEnabled(params);
  const create = useAutomaticCreation(projectId, canvas);
  const [adding, setAdding] = useState(false);
  const editablePreview = preview?.slot.spec.voxel ? undefined : preview;
  const current = !target && !adding && !rule ? editablePreview : undefined;
  const offerVoxel = useVoxelAvailability(localTools && !target && !current && !rule);
  const [voxelChoice, setVoxelChoice] = useState<VoxelRequest>();
  const voxel = offerVoxel ? voxelChoice : undefined;
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [edit, setEdit] = useState<{ draft: EditPlan; assetId: string; slotId: string }>();
  const planning = useProjectPlanning(projectId);
  const local=layered(current);
  const waiting = (canvas && params.has("creationId")) || planning?.state === "pending" || busy || (local&&(thread.loading||thread.working||thread.stale||!thread.data?.enabled||!thread.selected?.editable));
  const draftKey = "pixelforge:agent-workbench:"+projectId+(rule?":guide":target?":palette:"+target.artifact?.assetId:current?":"+current.artifact?.assetId:"");
  const canSend = !!summary && (!studioEnabled(params) || (localTools && !offline && !summary.running)) && !waiting && (rule || !!target || !summary.running);
  const scope = scopeQuery(summary);
  if (planning?.state === "completed") {
    scope.delete("runId");
    scope.delete("batchId");
    scope.set("planId", planning.planId);
    if (planning.draftBatchId) scope.set("draftId", planning.draftBatchId);
  }

  useEffect(() => {
    try { setDraft(sessionStorage.getItem(draftKey) ?? ""); } catch {}
  }, [draftKey]);
  useEffect(() => {
    if (target) field.current?.focus();
  }, [target?.id]);

  function write(text: string) {
    setDraft(text);
    try { if (text) sessionStorage.setItem(draftKey, text); else sessionStorage.removeItem(draftKey); } catch {}
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const instruction = draft.trim();
    if (!canSend || !instruction || (target && instruction.length < 3)) return;
    setProblem("");
    setEdit(undefined);
    setBusy(true);
    setPublished(undefined);
    try {
      if(rule){
        const {style}=await post<{style:{number:number}}>(base+"/style/references",{
          expected:summary.project.activeStyleRevisionId,source:{type:"rules"},instruction,
        });
        setPublished(style.number);
        write("");refresh();setBusy(false);
        return;
      }
      if(local){
        if(ambiguous)return;
        await thread.submit(instruction);
        write("");setBusy(false);
        return;
      }
      if (!target?.artifact) {
        await create({ prompt: instruction, locale: planLocale(locale), ...(voxel && { voxel, productionMode: "agent" }), ...(current && {
          previousPlanId: current.planId, targetKey: current.slot.spec.key,
        }) },current?.artifact?.fileId);
        if(canvas)setBusy(false);
        write("");
        return;
      }
      const { assetId, revisionId } = target.artifact;
      const result = await post<EditPlan>(`${base}/assets/${assetId}/revision-plans`, { sourceRevisionId: revisionId, instruction, autoGenerate: true });
      setEdit({ draft: result, assetId, slotId: target.id });
      write("");
      clearTarget();
      setBusy(false);
    } catch (error) {
      setProblem(errorCode(error));
      if(local)thread.retry();
      setBusy(false);
    }
  }

  const editQuery = scopeQuery(summary);
  if (edit) {
    editQuery.set("assetId", edit.assetId);
    editQuery.set("slotId", edit.slotId);
    editQuery.set("editId", edit.draft.id);
  }
  return <form className="aw-composer aw-instruction" onSubmit={submit} aria-busy={waiting}>
    {target && <div className="aw-compose-target"><span>{t("仅修改配色", "Recolor only")} · {title(target)}</span>
      <button type="button" className="outline" onClick={clearTarget}>{t("退出调色", "Exit recoloring")}</button></div>}
    {!target && summary && <div className="aw-compose-target aw-context">
      <div className="aw-subject">
        {current?.artifact ? <Thumb fileId={current.artifact.fileId} /> : <Icon name={rule ? "palette" : "package"} />}
        <span>{rule ? t("项目风格", "Project style") : local && ambiguous ? t("请先在产物中选择要修改的素材", "Choose an output to edit first")
          : current ? t("修改", "Edit") + " · " + current.slot.spec.name + (local && thread.selected ? " · V" + thread.selected.number : "")
          : t("新增素材", "Add assets")}</span>
      </div>
      <div className="aw-context-actions">
      {sets.available&&<button type="button" className="outline" disabled={busy} onClick={()=>sets.setOpen(true)}><Icon name="layers"/>{t("整套修改","Edit set")}</button>}
      {editablePreview&&!rule&&<button type="button" className="outline" disabled={busy} onClick={() => {
        setAdding(value => !value);
        field.current?.focus();
      }}><Icon name={current ? "package" : "edit"} />{current ? t("新增素材", "Add assets") : t("修改当前素材", "Edit current asset")}</button>}
      <button type="button" className="outline" aria-pressed={rule} disabled={busy} onClick={()=>{
        setStyleMode(!rule);setPublished(undefined);setProblem("");field.current?.focus();
      }}><Icon name="palette"/>{rule?t("退出风格","Exit style"):t("追加风格","Add style rule")}</button>
      </div>
    </div>}
    {rule && <p className="aw-compose-hint">{t("风格规则将在下次规划时生效。", "Style rules apply to future plans.")}</p>}
    {rule&&published&&<p role="status">{t("风格已保存","Style saved")} · v{published}</p>}
    {problem && <Notice code={problem} />}
    {planning?.state === "failed" && <p role="alert">{t("规划未完成。可恢复提示词后重试。", "Planning failed. Restore the prompt to retry.")}
      <button className="outline" type="button" onClick={() => write(planning.brief.prompt)}>{t("恢复提示词", "Restore prompt")}</button></p>}
    {planning?.state === "completed" && planning.planId !== summary?.plan?.planId && !summary?.running && <Link className="aw-draft-link" href={projectLink(projectId, "scope", scope)}>
      <Icon name="list-check" />{t("查看并确认新计划", "Review and confirm the new plan")}
    </Link>}
    {edit && <Link className="aw-draft-link" href={projectLink(projectId, "review", editQuery)}>
      <Icon name="edit" />{t("查看修订结果", "View revision result")}
    </Link>}
    <div className="aw-compose-field">
      {offerVoxel && <VoxelOptions locale={locale} value={voxel} onChange={setVoxelChoice} disabled={busy || !summary} />}
      <textarea ref={field} name="instruction" rows={2} autoComplete="off" value={draft} disabled={!summary || busy} maxLength={rule?400:target || local ? 1000 : undefined}
        aria-label={t("工作台提示词", "Workbench prompt")}
        placeholder={rule?t("例如，所有金属边缘保留一道窄高光…","For example, use a thin highlight on metal edges…"):target ? t("描述想替换的颜色…", "Describe the colors to replace…")
          : local ? t("描述要修改的部件、动作或发光时机…","Describe a layer, motion or timing change…") : current ? t("描述这个素材需要如何修改…", "Describe how this asset should change…")
          : voxel ? voxelCopy[locale].placeholder : t("补充素材需求…", "Describe additional assets…")}
        onKeyDown={event => {
          if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey &&
            !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
            event.preventDefault();
            if (!event.repeat) event.currentTarget.form?.requestSubmit();
          }
        }}
        onChange={event => write(event.target.value)} />
      <div className="aw-compose-footer">
        <span className="aw-key-hint"><kbd>Enter</kbd> {t("发送", "Send")}<span aria-hidden="true">·</span><kbd>Shift + Enter</kbd> {t("换行", "New line")}</span>
        <button type="submit" className="aw-send" disabled={!canSend || (local&&ambiguous) || draft.trim().length < (target || local ? 3 : 1)}>
        {waiting ? t("发送中…", "Sending…") : rule?t("保存规则","Save rule"):target?t("发送配色修改","Send color edit"):current?t("发送修改","Send changes"):t("发送新增需求","Send new request")}<Icon name="arrow" />
        </button>
      </div>
    </div>
    {summary?.running && !target && !rule && <p className="aw-compose-hint">
      {t("可先编辑草稿，当前批次结束后即可发送。", "Write a draft now and send it when the current batch finishes.")}
    </p>}
  </form>;
}
