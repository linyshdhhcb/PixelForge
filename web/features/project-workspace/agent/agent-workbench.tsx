"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { startProjectPlanning, useProjectPlanning } from "../../projects/project-planning";
import { projectLink } from "../../projects/project-workspace-links";
import { copy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { ImageDownloads } from "../../../shared/assets/image-downloads";
import { post } from "../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { media, useProjectWorkspace } from "../project-shell";
import { WorkbenchReplies } from "./workbench-replies";
import type { EditPlan, Variant } from "../types";
import { Empty, errorCode, FrameStrip, Notice, profileIcon, profileLabel, projectProgress, scopeQuery, State, Thumb } from "../workspace-ui";
import { preferredPreview } from "../review/preview-selection";

const eventCopy: Record<string, { label: [string, string]; icon: string }> = {
  "plan.confirmed": { label: ["已确认生产范围", "Production scope confirmed"], icon: "list-check" },
  "slot.started": { label: ["开始生成", "Generation started"], icon: "bolt" },
  "slot.recipe_saved": { label: ["生成方案已保存，准备渲染", "Recipe saved, preparing to render"], icon: "clipboard" },
  "slot.recipe_reused": { label: ["复用生成方案", "Generation recipe reused"], icon: "layers" },
  "slot.published": { label: ["质检通过，产物已登记", "Quality checks passed, output published"], icon: "shield" },
  "slot.reused": { label: ["复用已登记产物", "Published output reused"], icon: "check-round" },
  "slot.qa_failed": { label: ["质检未通过", "Quality checks failed"], icon: "alert" },
  "slot.failed": { label: ["生成失败", "Generation failed"], icon: "alert" },
  "slot.needs_attention": { label: ["模型调用待确认", "Model call needs attention"], icon: "alert" },
  "run.completed": { label: ["子任务已完成", "Run completed"], icon: "check-round" },
};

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
  const { projectId, summary, offline, t, locale } = useProjectWorkspace();
  const [selected, setSelected] = useState<string>();
  const [target, setTarget] = useState<Variant | null>(null);
  const [filter, setFilter] = useState<"all" | "passed">("all");
  const previewRef = useRef<HTMLElement>(null);
  const focusPreview = useRef(false);
  const planning = useProjectPlanning(projectId);
  const variants = summary?.variants ?? [];
  const events = summary?.events ?? [];
  const plan = summary?.plan?.plan ?? summary?.latest?.plan;
  const inventory = summary?.wholeProject ? summary.projectInventory : null;
  const prompt = summary?.wholeProject ? summary.projectBrief :
    summary?.latest && (!summary.plan || summary.plan.planId === summary.latest.planId) ? summary.latest.prompt : null;
  const planned = (summary?.wholeProject ? variants.map(item => item.slot) : plan?.slots ?? [])
    .filter(slot => slot.requirement !== "excluded");
  const assetCount = inventory?.expected ?? plan?.projectScope?.assetCount;
  const latestSlotEvents = new Map<string, string>();
  for (const event of events) {
    if (event.slotId && !latestSlotEvents.has(event.slotId)) latestSlotEvents.set(event.slotId, event.kind);
  }
  const latestPublished = events.find(event => event.kind === "slot.published" || event.kind === "slot.reused");
  const producing = variants.find(item => item.status === "running" &&
    ["slot.started", "slot.recipe_saved", "slot.recipe_reused"].includes(latestSlotEvents.get(item.slot.id) ?? ""));
  const visible = filter === "all" ? variants : variants.filter(item => item.status === "passed" && item.artifact);
  const latest = summary?.running ? visible.find(item => item.slot.id === latestPublished?.slotId && item.artifact) : undefined;
  const preview = visible.find(item => item.id === selected) ?? latest ?? preferredPreview(visible);
  const pageCount = Math.max(1, Math.ceil(visible.length / 12));
  const listPage = Math.floor(Math.max(0, visible.findIndex(item => item.id === preview?.id)) / 12);
  const chosen = target && variants.find(item => item.id === target.id && item.artifact?.revisionId === target.artifact?.revisionId);
  const status = planning?.state === "pending" ? "pending" : inventory ? projectProgress(inventory, Boolean(summary?.running)) : summary?.batch?.state ??
    (summary?.running ? "running" : summary?.jobs.at(-1)?.state);
  const scoped = scopeQuery(summary);
  if (summary?.plan && !summary.wholeProject && !scoped.size) scoped.set("planId", summary.plan.planId);
  const slotNames = new Map(variants.map(item => [item.slot.id, title(item)]));
  const activity = events.filter(event => eventCopy[event.kind]).slice(0, 30).reverse();
  const earlier = activity.slice(0, -1);
  const formatNumber = new Intl.NumberFormat(locale);

  useEffect(() => {
    if (!focusPreview.current) return;
    focusPreview.current = false;
    previewRef.current?.focus({ preventScroll: true });
    previewRef.current?.scrollIntoView({ block: "nearest" });
  }, [preview?.id]);

  function choose(item: Variant) {
    if (item.id === preview?.id && previewRef.current) {
      previewRef.current.focus({ preventScroll: true });
      previewRef.current.scrollIntoView({ block: "nearest" });
      return;
    }
    focusPreview.current = true;
    setSelected(item.id);
  }

  return <div className="aw-grid">
    <section className="aw-panel aw-conversation" aria-labelledby="aw-title">
      <header className="aw-header">
        <div className="aw-heading"><Icon name="sparkles" /><h1 id="aw-title">{t("Agent 工作台", "Agent Workbench")}</h1></div>
        {status && <State value={status} />}
        <a className="aw-mobile-assets outline" href="#aw-outputs"><Icon name="layers" />{t("产物", "Outputs")}</a>
      </header>
      <div className="aw-feed">
        {prompt && <details className="aw-brief">
          <summary aria-label={t("用户需求", "User brief")}>{prompt.split(/\r?\n/).find(line => line.trim())}</summary>
          <p>{prompt}</p>
        </details>}
        <ol className="aw-steps">
          {plan && <>
            <ActivityStep icon="check-round" tone="done">
              <h2>{t("需求理解", "Brief understood")}</h2>
              <p>{assetCount != null
                ? t(`已识别项目清单中的 ${formatNumber.format(assetCount)} 项素材。`,
                    `Identified ${formatNumber.format(assetCount)} assets in the project brief.`)
                : plan.intent.summary}</p>
              {!summary?.wholeProject && plan.intent.questions.map(question => <p key={question}>{question}</p>)}
            </ActivityStep>
            <ActivityStep icon="layers" tone="done">
              <h2>{t("规划与依赖", "Plan and dependencies")}</h2>
              <p>{t("已规划", "Planned")} {formatNumber.format(planned.length)} {t("个变体", "variants")} ·
                {" "}{formatNumber.format(planned.filter(slot => slot.dependencies.length > 0).length)} {t("个变体有上游依赖", "variants with upstream dependencies")}</p>
              <Link href={projectLink(projectId, "scope", scoped)}>{t("查看资产范围", "Review production scope")}</Link>
            </ActivityStep>
          </>}
          <WorkbenchReplies />
          {earlier.length > 0 && <ActivityStep icon="clock">
            <details className="aw-history">
              <summary>{t("较早的生产事件", "Earlier production events")} · {formatNumber.format(earlier.length)}</summary>
              <ul>{earlier.map(event => <li key={event.seq}>{t(...eventCopy[event.kind]!.label)}
                {event.slotId && <small>{slotNames.get(event.slotId) ?? event.slotId}</small>}
              </li>)}</ul>
            </details>
          </ActivityStep>}
          {activity.slice(-1).map(event => {
            const entry = eventCopy[event.kind]!;
            return <ActivityStep key={event.seq} icon={entry.icon}
              tone={entry.icon === "alert" ? "attention" : event.kind === "slot.published" ? "done" : undefined}>
              <strong>{t(...entry.label)}</strong>
              {event.slotId && <p>{slotNames.get(event.slotId) ?? event.slotId}</p>}
            </ActivityStep>;
          })}
        </ol>
        <div className="aw-live" role="status" aria-atomic="true">
          {planning?.state === "pending" ? t("Agent 正在规划资产规格和变体…", "The Agent is planning assets and variants…")
            : offline ? t("正在重新连接任务进度…", "Reconnecting to task updates…")
            : summary?.running ? (producing ? t(`正在生成 ${title(producing)}…`, `Generating ${title(producing)}…`)
              : t("等待下一条生产进度…", "Waiting for the next production update…")) : null}
        </div>
        {!plan && !summary?.running && planning?.state !== "pending" &&
          <Empty message={summary ? t("输入素材需求，开始规划。", "Describe the assets you want to plan.") : t("正在读取项目…", "Loading project…")} />}
        {preview && <section className="aw-preview" ref={previewRef} tabIndex={-1} aria-labelledby="aw-preview-title">
          <header><h2 id="aw-preview-title"><Icon name="image" />{title(preview)}</h2><State value={preview.status} /></header>
          {preview.artifact
            ? <WorkbenchPreview key={preview.artifact.revisionId} item={preview} onRevise={() => setTarget(preview)} />
            : <p>{t("这个变体尚无可预览的产物。", "This variant has no preview yet.")}</p>}
        </section>}
      </div>
      <WorkbenchComposer target={chosen ?? null} clearTarget={() => setTarget(null)} />
    </section>
    <aside className="aw-panel aw-outputs" id="aw-outputs" aria-labelledby="aw-output-title">
      <header className="aw-header">
        <div className="aw-heading"><Icon name="layers" /><h2 id="aw-output-title">{t("产物", "Outputs")}</h2>
          {!!summary?.totals.planned && <span className="aw-output-count">
            {formatNumber.format(summary.totals.passed)} / {formatNumber.format(summary.totals.planned)} {t("通过", "passed")}
          </span>}
        </div>
        <div className="aw-filter" role="group" aria-label={t("筛选产物", "Filter outputs")}>
          {(["all", "passed"] as const).map(value => <button key={value} type="button" aria-pressed={filter === value}
            onClick={() => setFilter(value)}>
            {value === "all" ? t("全部", "All") : t("已完成", "Completed")}
          </button>)}
        </div>
      </header>
      {visible.length ? <ul className="aw-assets">
        {visible.slice(listPage * 12, (listPage + 1) * 12).map(item => {
          const spec = item.slot.spec;
          const status = item.status === "running" && !latestSlotEvents.has(item.slot.id) ? "queued" : item.status;
          return <li key={item.id}>
            <button type="button" className="aw-asset" aria-pressed={preview?.id === item.id}
              onClick={() => choose(item)}>
              {item.artifact?.preview?.kind === "animation" ? <FrameStrip artifact={item.artifact} count={1} />
                : <Thumb fileId={item.artifact?.fileId} icon={profileIcon(spec.profile)} />}
              <span className="aw-asset-name"><strong>{title(item)}</strong><small>{profileLabel(spec.profile, t)}</small></span>
              <State value={status} /><Icon name="chevron-right" className="aw-asset-arrow" />
            </button>
          </li>;
        })}
      </ul> : <Empty message={filter === "passed" ? t("暂无通过质检的产物。", "No outputs have passed quality checks yet.")
        : t("规划后的变体与产物会出现在这里。", "Planned variants and outputs will appear here.")} />}
      {pageCount > 1 && <div className="aw-pages">
        <button className="outline" type="button" disabled={listPage === 0} onClick={() => setSelected(visible[(listPage - 1) * 12]?.id)}>{t("上一页", "Previous")}</button>
        <span>{formatNumber.format(listPage + 1)} / {formatNumber.format(pageCount)}</span>
        <button className="outline" type="button" disabled={listPage + 1 === pageCount} onClick={() => setSelected(visible[(listPage + 1) * 12]?.id)}>{t("下一页", "Next")}</button>
      </div>}
    </aside>
  </div>;
}

function WorkbenchPreview({ item, onRevise }: { item: Variant; onRevise: () => void }) {
  const { projectId, t, locale } = useProjectWorkspace();
  const [imageFailed, setImageFailed] = useState(false);
  const output = item.artifact!;
  const url = media(projectId, output.fileId);
  const source = output.preview?.kind === "layers" ? output.auxiliary?.find(file => file.key === "layers") ?? output : output;
  const editable = item.status === "passed" && !item.editing && item.slot.spec.form !== "tile" &&
    item.slot.spec.form !== "layout" && !output.auxiliary?.length && item.slot.spec.production !== "openbone";
  const strings = studioCopy[locale];
  return <>
    <AssetPreview image={{ title: title(item), width: source.width, height: source.height }}
      src={media(projectId, source.fileId)} preview={output.preview} t={copy[locale]} studio={strings}
      reviewControls scrub maxPreviewSize={250} onImageError={() => setImageFailed(true)} />
    {imageFailed && <p role="status">{t("预览暂时不可用，请刷新或尝试下载源文件。", "Preview unavailable. Reload or try downloading the source.")}</p>}
    <div className="aw-preview-actions">
      <ImageDownloads media={url} name={output.assetId} t={strings} gifAsFormat preferGif
        atlas={output.preview?.kind === "animation"} animatedGif={output.preview?.kind === "animation" && output.preview.frames.length > 1} />
      {output.metadataFileId && <a className="outline" href={media(projectId, output.metadataFileId) + "/download?format=json"} download>
        <Icon name="download" />{t("素材数据", "Asset data")}
      </a>}
      {editable && <button className="outline" type="button" onClick={onRevise}><Icon name="edit" />{t("修订此素材", "Revise this asset")}</button>}
    </div>
  </>;
}

function WorkbenchComposer({ target, clearTarget }: { target: Variant | null; clearTarget: () => void }) {
  const { base, projectId, summary, t, locale } = useProjectWorkspace();
  const field = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [edit, setEdit] = useState<{ draft: EditPlan; assetId: string; slotId: string }>();
  const planning = useProjectPlanning(projectId);
  const waiting = planning?.state === "pending" || busy;
  const draftKey = `pixelforge:agent-workbench:${projectId}`;
  const canSend = !!summary && !waiting && (!!target || !summary.running);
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
    if (!target?.artifact) {
      startProjectPlanning(projectId, { prompt: instruction, locale });
      write("");
      return;
    }

    const { assetId, revisionId } = target.artifact;
    setBusy(true);
    try {
      const result = await post<EditPlan>(`${base}/assets/${assetId}/revision-plans`, { sourceRevisionId: revisionId, instruction });
      setEdit({ draft: result, assetId, slotId: target.slot.id });
      write("");
      clearTarget();
    } catch (error) {
      setProblem(errorCode(error));
    } finally {
      setBusy(false);
    }
  }

  const editQuery = scopeQuery(summary);
  if (edit) {
    editQuery.set("assetId", edit.assetId);
    editQuery.set("slotId", edit.slotId);
    editQuery.set("editId", edit.draft.id);
  }
  return <form className="aw-composer" onSubmit={submit} aria-busy={waiting}>
    {target && <div className="aw-compose-target"><span>{t("修订", "Revise")} · {title(target)}</span>
      <button type="button" className="outline" onClick={clearTarget}>{t("取消指定", "Clear target")}</button></div>}
    {problem && <Notice code={problem} />}
    {planning?.state === "failed" && <p role="alert">{t("规划未完成。可恢复提示词后重试。", "Planning failed. Restore the prompt to retry.")}
      <button className="outline" type="button" onClick={() => write(planning.brief.prompt)}>{t("恢复提示词", "Restore prompt")}</button></p>}
    {planning?.state === "completed" && !summary?.running && <Link className="aw-draft-link" href={projectLink(projectId, "scope", scope)}>
      <Icon name="list-check" />{t("查看并确认新计划", "Review and confirm the new plan")}
    </Link>}
    {edit && <Link className="aw-draft-link" href={projectLink(projectId, "review", editQuery)}>
      <Icon name="edit" />{t("查看并确认修订方案", "Review and confirm the revision plan")}
    </Link>}
    <div className="aw-compose-field">
      <Icon name="sparkles" />
      <textarea ref={field} name="instruction" rows={2} autoComplete="off" value={draft} disabled={!summary} maxLength={target ? 1000 : undefined}
        aria-label={t("工作台提示词", "Workbench prompt")}
        placeholder={target ? t("描述这个素材需要如何修改…", "Describe how this asset should change…")
          : t("补充素材需求…", "Describe additional assets…")}
        onChange={event => write(event.target.value)} />
      <button type="submit" className="aw-send" disabled={!canSend || draft.trim().length < (target ? 3 : 1)}>
        {waiting ? t("发送中…", "Sending…") : t("发送", "Send")}<Icon name="arrow" />
      </button>
    </div>
    {summary?.running && !target && <p className="aw-compose-hint">
      {t("可先编辑草稿，当前批次结束后即可发送。", "Write a draft now and send it when the current batch finishes.")}
    </p>}
  </form>;
}
