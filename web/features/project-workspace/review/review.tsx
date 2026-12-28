"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { SlotOutput } from "../../../../src/contracts/asset-plan";
import type { QualityReport } from "../../../../src/contracts/library-view";
import { AssetPreview } from "../../../shared/assets/asset-preview";
import { isVoxelRevision, VoxelDelivery } from "../../../shared/assets/voxel-delivery";
import { copy } from "../../../shared/copy/prop-copy";
import { RunQualityDetail } from "./run-quality-panel";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { post } from "../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { ReleaseArtReview } from "./release-art-review";
import { preferredPreview } from "./preview-selection";
import { media, useProjectWorkspace } from "../project-shell";
import { projectLink } from "../../projects/project-workspace-links";
import type { EditPlan, Revision, Variant } from "../types";
import {MotionLab} from "./motion-lab";
import { Empty, errorCode, FrameStrip, NextAction, Notice, PageHeading, Panel, profileIcon, profileLabel, scopeQuery, State, Thumb, useProjectQuery, useRemote } from "../workspace-ui";

const ScenePlayer = dynamic(() => import("./scene/scene-player"), { ssr: false });
const primaryRaster = (revision?: Revision | null) =>
  revision?.files.find(file => file.fileKey === "prop") ?? revision?.files.find(file => file.mime === "image/png");
const assetsPerPage = 12;
const editPlanInterval = (result: { plans: EditPlan[] } | undefined) =>
  !result ? 5000 : result.plans.some(plan => plan.state === "queued" || plan.state === "running") ? 2300 : 0;

export function ReviewWorkspace() {
  const { t, summary, offline } = useProjectWorkspace();
  const { query, replace } = useProjectQuery();
  const profile = query.get("profile") ?? "all";
  const filter = query.get("status") ?? "all";
  const form = query.get("form") ?? "all";
  const [search, setSearch] = useState("");
  const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const inventory = summary?.wholeProject ? summary.projectInventory : null;
  const listRef = useRef<HTMLUListElement>(null);
  const selectedRef = useRef<HTMLLIElement>(null);
  const drafts = useRef(new Map<string, FormData>());
  const available = summary?.variants ?? [];
  const filtered = available.filter(item => {
    if (profile !== "all" && item.slot.spec.profile !== profile) return false;
    if (form !== "all" && item.slot.spec.form !== form) return false;
    if (terms.length) {
      const text = [item.slot.spec.name, item.slot.spec.variant.label, item.artifact?.assetId, item.id].join(" ").toLowerCase();
      if (!terms.every(term => text.includes(term))) return false;
    }
    if (filter === "pending") return item.hasCandidate || item.status === "pending";
    if (filter === "editing") return Boolean(item.editing);
    return filter === "all" || item.status === filter;
  });
  const assetId = query.get("assetId");
  const revisionId = query.get("revisionId");
  const slotId = query.get("slotId");
  const chosen = (slotId && filtered.find(item => item.id === slotId))
    || (revisionId && filtered.find(item => item.artifact?.revisionId === revisionId || item.originalRevisionId === revisionId))
    || (assetId && filtered.find(item => item.artifact?.assetId === assetId))
    || (form === "all" && profile === "all" && filtered.find(item => item.artifact && item.slot.spec.form === "layout"))
    || preferredPreview(filtered);
  const chosenIndex = filtered.findIndex(item => item.id === chosen?.id);
  const pageCount = Math.ceil(filtered.length / assetsPerPage);
  const selectedPage = Math.floor(Math.max(0, chosenIndex) / assetsPerPage);

  useEffect(() => {
    const list = listRef.current;
    const selected = selectedRef.current;
    if (!list || !selected) return;
    const bounds = list.getBoundingClientRect();
    const item = selected.getBoundingClientRect();
    // Reveal the selection inside the queue without scrolling the page.
    list.scrollBy({
      left: item.left < bounds.left ? item.left - bounds.left - 4 : Math.max(0, item.right - bounds.right + 4),
      top: item.top < bounds.top ? item.top - bounds.top - 4 : Math.max(0, item.bottom - bounds.bottom + 4),
    });
  }, [chosen?.id, chosenIndex, selectedPage]);

  function changePage(next: number) {
    listRef.current?.scrollTo({ left: 0, top: 0 });
    chooseAsset(next * assetsPerPage);
  }

  function chooseAsset(index: number) {
    const item = filtered[index];
    if (!item || item.id === chosen?.id) return;
    replace({
      assetId: item.artifact?.assetId ?? null,
      revisionId: item.artifact?.revisionId ?? null,
      slotId: item.id,
      editId: null,
    });
  }

  const chooseFilter = (filters: Record<string, string>) => {
    replace({ ...filters, assetId: null, slotId: null, revisionId: null, editId: null });
  };
  const single = available.length === 1 && chosen && !terms.length && filter === "all" && profile === "all" && form === "all";
  const quickFilters = <div className="pw-segments pw-review-filters" role="group" aria-label={t("验收筛选", "Review filter")}>
    <button type="button" aria-pressed={filter === "pending"} onClick={() => chooseFilter({ status: filter === "pending" ? "all" : "pending" })}>
      <Icon name="clock" />{t("待处理", "Pending")} {summary?.totals.pending ?? 0}</button>
    <button type="button" aria-pressed={filter === "passed"} onClick={() => chooseFilter({ status: filter === "passed" ? "all" : "passed" })}>
      <Icon name="check-round" />{t("质检通过", "QA passed")} {summary?.totals.passed ?? 0}</button>
  </div>;
  return <>
    <PageHeading icon="sparkles" title={t("预览与验收", "Preview and review")}>
      {inventory ? t(`美术验收通过 ${inventory.accepted} / ${inventory.expected} 项素材 · 技术质检通过 ${summary?.totals.passed} / ${summary?.totals.planned} 个变体`,
        `Art approved for ${inventory.accepted} / ${inventory.expected} assets · Technical QA passed for ${summary?.totals.passed} / ${summary?.totals.planned} variants`)
        : t("检查实际产物，修复质量问题，或比较 Agent 修改前后的修订。", "Inspect actual outputs, resolve quality findings, and compare Agent revisions.")}
    </PageHeading>
    <MotionLab/>
    <div className="pw-review-layout" data-has-selection={Boolean(chosen && !single)}>
    {!single && <Panel title={t("产物列表", "Outputs")} icon="layers" className="pw-review-queue"
      aside={filtered.length > 0 && <div className="pw-review-stepper" role="group" aria-label={t("切换产物", "Switch output")}>
        <button type="button" className="outline" aria-label={t("上一个产物", "Previous output")}
          title={t("上一个产物", "Previous output")} disabled={chosenIndex <= 0} onClick={() => chooseAsset(chosenIndex - 1)}>
          <Icon name="chevron-right" />
        </button>
        <span className="pw-review-count" aria-live="polite">{chosenIndex > -1 ? (chosenIndex + 1) + " / " : ""}{filtered.length}</span>
        <button type="button" className="outline" aria-label={t("下一个产物", "Next output")}
          title={t("下一个产物", "Next output")} disabled={chosenIndex >= filtered.length - 1} onClick={() => chooseAsset(chosenIndex + 1)}>
          <Icon name="chevron-right" />
        </button>
      </div>}>
      {summary && <label className="pw-review-search">
        <Icon name="search" />
        <input type="search" aria-label={t("搜索产物", "Search outputs")} placeholder={t("名称、阶段或 ID", "Name, stage or ID")}
          value={search} onChange={event => setSearch(event.target.value)} />
      </label>}
      {summary && quickFilters}
      <details className="pw-secondary-disclosure">
        <summary>{t("按领域、状态或形态筛选", "Filter by domain, status, or form")}</summary>
      <div className="pw-filter">
        <label className="pw-field">{t("领域", "Domain")}<select name="domain" value={profile} onChange={event => chooseFilter({ profile: event.target.value })}>
          <option value="all">{t("所有领域", "All domains")}</option>
          {summary?.groups.map(group => <option key={group.id} value={group.id}>{profileLabel(group.id, t)}</option>)}
        </select></label>
        <label className="pw-field">{t("验收状态", "Review state")}<select name="status" value={filter} onChange={event => chooseFilter({ status: event.target.value })}>
          <option value="all">{t("全部", "All")}</option><option value="pending">{t("待人工确认", "Awaiting adoption")}</option>
          <option value="passed">{t("质检通过", "QA passed")}</option><option value="editing">{t("修改中", "Editing")}</option><option value="failed">{t("待复检", "Needs recheck")}</option>
        </select></label>
        <label className="pw-field">{t("形态", "Form")}<select name="form" value={form} onChange={event => chooseFilter({ form: event.target.value })}>
          <option value="all">{t("全部", "All")}</option><option value="still">{t("静态", "Static")}</option><option value="clip">{t("动态", "Animated")}</option>
          <option value="layout">{t("地图", "Maps")}</option><option value="tile">{t("瓦片", "Tiles")}</option>
        </select></label>
      </div>
      </details>
      {filtered.length ? <ul className="pw-review-list" ref={listRef}>{filtered.slice(selectedPage * assetsPerPage, (selectedPage + 1) * assetsPerPage).map((item, index) => <li key={item.id} data-profile={item.slot.spec.profile}
        ref={chosen?.id === item.id ? selectedRef : undefined}>
        <button type="button" className="pw-select-asset" aria-pressed={chosen?.id === item.id}
          onClick={() => chooseAsset(selectedPage * assetsPerPage + index)}><span className="pw-review-thumb" aria-hidden="true">{item.artifact?.preview?.kind === "animation"
          ? <FrameStrip artifact={item.artifact} count={1} />
          : <Thumb fileId={item.artifact?.fileId} icon={profileIcon(item.slot.spec.profile)} />}</span>
          <span className="pw-fill"><strong>{item.slot.spec.name}</strong><small>
            {item.slot.spec.variant.label !== item.slot.spec.name ? item.slot.spec.variant.label : profileLabel(item.slot.spec.profile, t)}
            {item.artifact?.preview?.kind === "animation" && ` · ${item.artifact.preview.frames.length}${t(" 帧", " frames")}`}
          </small></span>
          <State value={item.hasCandidate ? "candidate" : item.editing ? "running" : item.status} /></button>
      </li>)}</ul> : <Empty message={summary ? t("没有可验收的匹配结果。", "No matching results to review.") : offline ? t("无法读取验收数据。", "Review data unavailable.") : t("正在读取验收队列…", "Loading review queue…")} />}
      {!filtered.length && available.length > 0 && <button type="button" className="outline" onClick={() => {
        setSearch("");
        chooseFilter({ status: "", form: "", profile: "" });
      }}>{t("重置筛选", "Reset filters")}</button>}
      {pageCount > 1 && <div className="pw-actions pw-review-pages">
        <button type="button" className="outline" disabled={!selectedPage} onClick={() => changePage(selectedPage - 1)}>{t("上一页", "Previous")}</button>
        <span aria-live="polite">{selectedPage + 1} / {pageCount}</span>
        <button type="button" className="outline" disabled={selectedPage + 1 >= pageCount} onClick={() => changePage(selectedPage + 1)}>{t("下一页", "Next")}</button>
      </div>}
    </Panel>}
    {chosen && <div className="pw-review-detail"><ReviewDetail key={chosen.id} item={chosen} drafts={drafts} /></div>}
    </div>
  </>;
}

function ReviewDetail({ item, drafts }: { item: Variant; drafts: React.RefObject<Map<string, FormData>> }) {
  const { t, locale, base, projectId, summary, refresh, localTools } = useProjectWorkspace();
  const { query, replace } = useProjectQuery();
  const output = item.artifact;
  const asset = output ? base + "/assets/" + output.assetId : null;
  const [version, setVersion] = useState(0);
  const [revisionRefresh, setRevisionRefresh] = useState(0);
  const requestedCandidate = useRef<string>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [request, setRequest] = useState<EditPlan | null>(null);
  const instructionField = useRef<HTMLTextAreaElement>(null);
  const draftKey = JSON.stringify([projectId, item.id, output?.revisionId]);
  const bindDraft = useCallback((form: HTMLFormElement | null) => {
    if (!form) return;
    const saved = drafts.current.get(draftKey);
    if (saved) {
      for (const [name, value] of saved) {
        const field = form.elements.namedItem(name);
        if (typeof value !== "string") continue;
        if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = true;
        else if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.value = value;
      }
    }
    // Save only modified, unsubmitted text and bounds when switching outputs.
    return () => {
      if (Array.from(form.elements).some(field => field instanceof HTMLTextAreaElement ? Boolean(field.value) :
        field instanceof HTMLInputElement && (field.type === "checkbox" ? field.checked : field.value !== field.defaultValue))) {
        drafts.current.set(draftKey, new FormData(form));
      } else drafts.current.delete(draftKey);
    };
  }, [draftKey, drafts]);
  const view=query.get("view")==="scene"?"scene":"asset";
  function setView(value:"scene"|"asset"){
    replace(value==="scene"?{view:"scene"}:{view:null,sceneSet:null,sceneProp:null,sceneCandidate:null});
  }
  const [message, setMessage] = useState("");
  const runUrl = item.runId ? base + "/generation/asset-runs/" + item.runId : undefined;
  const { data: qa, error: qaError } = useRemote<QualityReport>(runUrl ? runUrl + "/qa" : null, version);
  const plans = useRemote<{ plans: EditPlan[] }>(asset ? asset + "/revision-plans" : null, version, editPlanInterval);
  const revisions = useRemote<{ revisions: Revision[] }>(asset ? asset + "/revisions" : null, version + revisionRefresh);
  const explicit = query.get("editId");
  const structured = item.slot.spec.profile==="prop" && (item.slot.engine?.stillArt || item.slot.engine?.motionArt);
  const plan = plans.data?.plans.find(item => explicit && item.id === explicit) ?? request ??
    (structured && item.hasCandidate ? plans.data?.plans.find(entry=>entry.candidate?.status==="candidate") : undefined) ??
    plans.data?.plans.find(item => item.sourceRevisionId === output?.revisionId && item.state !== "draft");
  const state = plans.data?.plans.find(item => item.id === plan?.id) ?? plan;
  const candidate = state?.candidate ?? revisions.data?.revisions.find(revision => revision.status === "candidate" && revision.predecessorId === output?.revisionId);
  const original = candidate ? revisions.data?.revisions.find(revision => revision.id === candidate.predecessorId) : null;
  const selected = revisions.data?.revisions.find(revision => revision.id === query.get("revisionId") && revision.status === "approved");
  const voxel = selected ? isVoxelRevision(selected) : Boolean(output?.modelFiles || item.slot.spec.production === "voxel-static");
  const visibleFile = primaryRaster(selected)?.id ?? output?.fileId;
  const preview = output?.preview;
  const source = preview?.kind === "layers" ? output?.auxiliary?.find(entry => entry.key === "layers") ?? output : output;
  const fileId = preview?.kind === "layers" ? source?.fileId : visibleFile;
  const frameCount = preview?.kind === "animation" ? preview.frames.length : 1;
  const width = preview?.kind === "animation" ? preview.frames[0]?.rect[2] : output?.width;
  const height = preview?.kind === "animation" ? preview.frames[0]?.rect[3] : output?.height;
  const layers=output && structured;
  const localEdit = !voxel && !layers && output && item.slot.spec.form !== "tile" && item.slot.spec.form !== "layout" && !output.auxiliary?.length && item.slot.spec.production !== "openbone";
  const deliver = scopeQuery(summary);
  const scene = summary?.variants.find(variant => variant.artifact && variant.slot.spec.form === "layout")?.artifact?.fileId ?? summary?.coverFileId;
  if (output) { deliver.set("assetId", output.assetId); deliver.set("revisionId", voxel && selected ? selected.id : output.revisionId); }
  const sceneTime = Number(query.get("sceneMs"));
  const fromScene = view === "asset" && query.has("sceneAction") && Number.isSafeInteger(sceneTime) &&
    sceneTime >= 0 && output && output.assetId === query.get("assetId") &&
    (selected?.id ?? output.revisionId) === query.get("revisionId");
  const editTarget = new URLSearchParams(deliver);
  if (fromScene) {
    editTarget.set("revisionId", selected?.id ?? output.revisionId);
    editTarget.set("sceneMs", String(sceneTime));
    editTarget.set("sceneAction", query.get("sceneAction")!);
  }

  useEffect(() => {
    const id = state?.candidate?.id;
    if (id && requestedCandidate.current !== id && revisions.data && !revisions.data.revisions.some(item => item.id === id)) {
      requestedCandidate.current = id;
      setRevisionRefresh(value => value + 1);
    }
  }, [state?.candidate?.id, revisions.data]);

  async function perform(action: () => Promise<void>) {
    setBusy(true); setProblem("");
    try { await action(); } catch (error) { setProblem(errorCode(error)); }
    finally { setBusy(false); }
  }

  function previewRevision(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!output || !asset) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const region = data.get("bounded") ? Object.fromEntries(["x", "y", "width", "height"].map(key => [key, Number(data.get(key))])) : undefined;
    void perform(async () => {
      const targetColor = String(data.get("target-color") ?? "").trim();
      const result = await post<EditPlan>(asset + "/revision-plans", {
        sourceRevisionId: output.revisionId, instruction: data.get("instruction"), protect: data.get("protect"),
        ...(targetColor && { targetColor }),
        ...(region && { region }), ...(frameCount > 1 && { frames: [Number(data.get("first")), Number(data.get("last"))] }),
      });
      if (!form.isConnected) return;
      setRequest(result);
      replace({ editId: result.id });
    });
  }

  function confirm() {
    if (!asset || !plan) return;
    void perform(async () => {
      const next = await post<EditPlan>(asset + "/revision-plans/" + plan.id + "/confirm", { digest: plan.digest });
      setRequest(next);
      drafts.current.delete(draftKey);
      instructionField.current?.form?.reset();
      setVersion(value => value + 1);
    });
  }

  function decide(decision: "approve" | "reject") {
    if (!asset || !output || !candidate) return;
    void perform(async () => {
      const result = await post<{ revision: Revision; affectedDependents: unknown[] }>(asset + "/reviews", {
        revisionId: candidate.id, decision, expectedActiveRevisionId: output.revisionId,
        reason: decision === "reject" ? "Retain original after comparison" : null,
      });
      setRequest(null);
      if (state) replace({ editId: state.id, revisionId: decision === "approve" ? candidate.id : output.revisionId });
      setMessage(decision === "approve"
        ? t("候选已采用。受影响依赖数 " + result.affectedDependents.length, "Candidate adopted. Affected dependencies " + result.affectedDependents.length)
        : t("已保留原版。", "Original retained."));
      setVersion(value => value + 1); refresh();
    });
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!asset || !output) return;
    const file = new FormData(event.currentTarget).get("png");
    if (!(file instanceof File) || !file.size || file.size > 700_000 || file.type !== "image/png") {
      setProblem("validation_failed"); return;
    }
    await perform(async () => {
      const png = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      });
      await post(asset + "/revision-imports", { sourceRevisionId: output.revisionId, png });
      setVersion(value => value + 1); refresh();
    });
  }

  return <>
    <div className="pw-review-workbench">
      <section className="pw-panel pw-preview-stage" aria-label={t("素材预览", "Asset preview")}>
        <div className="pw-preview-toolbar">
          <div className="pw-segments" role="group" aria-label={t("预览模式", "Preview mode")}>
            <button type="button" aria-pressed={view === "asset" || !scene} onClick={() => setView("asset")}><Icon name="package" />{t("素材", "Asset")}</button>
            {scene && <button type="button" aria-pressed={view === "scene"} onClick={() => setView("scene")}><Icon name="mountains" />{t("场景", "Scene")}</button>}
          </div>
          <span className="pw-preview-label" data-profile={item.slot.spec.profile}><Icon name={profileIcon(item.slot.spec.profile)} />
            {profileLabel(item.slot.spec.profile, t)}</span>
        </div>
        {fromScene && visibleFile && <div className="pw-callout">
          <span>{t("场景定位", "Scene selection")} · {sceneTime} ms</span>
          <a className="pw-inline-link" download href={media(projectId, visibleFile) + "/download?format=png"}>
            {t("下载此修订的原图", "Download this revision as PNG")}
          </a>
        </div>}
        {view === "scene" && scene ? <ScenePlayer fallback={<figure className="pw-review-scene"><img src={media(projectId, scene)} alt={t("项目场景产物", "Project scene output")}
          width={768} height={432} /></figure>}/> : voxel && selected ? <VoxelDelivery mode="preview" projectId={projectId} revision={selected} />
          : voxel && output ? <VoxelDelivery mode="preview" projectId={projectId} artifact={output} />
          : source && fileId ? <div className="pw-review-media"><AssetPreview key={fileId}
          image={{ ...source, title: output!.title }} src={media(projectId, fileId)}
          preview={preview} t={copy[locale]} studio={studioCopy[locale]} reviewControls /></div>
          : <Empty message={t("这项变体还没有登记的产物。", "This variant has no registered output.")} />}
      </section>
      <Panel title={t("验收详情", "Review details")} icon="shield" id="quality" className="pw-review-inspector">
        <div className="pw-review-selected" data-profile={item.slot.spec.profile}>
          {output && visibleFile === output.fileId ? <FrameStrip artifact={output} count={1} />
            : <Thumb fileId={visibleFile} icon={profileIcon(item.slot.spec.profile)} />}<div>
          <h3>{[item.slot.spec.name, item.slot.spec.variant.label].filter((value, index, labels) => labels.indexOf(value) === index).join(" · ")}</h3>
          <p>{width ?? item.slot.spec.size} × {height ?? item.slot.spec.size} px
            {preview?.kind === "animation" && ` · ${frameCount} ${t("帧", "frames")}`}
            {item.slot.spec.variant.direction && " · " + item.slot.spec.variant.direction}</p>
        </div><State value={item.hasCandidate ? "candidate" : item.status} /></div>
        <RunQualityDetail slot={{ id: item.slot.id, name: item.slot.spec.name, label: item.slot.spec.variant.label, artifact: output, error: item.error }}
          quality={{ report: qa, failed: Boolean(qaError) }} t={copy[locale]} ui={studioCopy[locale]}
          active={item.status === "running"} runUrl={runUrl} refresh={() => setVersion(value => value + 1)}
          onRepair={run => replace({ runId: run.jobId, batchId: null, assetId: null, slotId: null })} />
        {localTools && output && item.status === "passed" && (!selected || selected.id === output.revisionId) &&
          <ReleaseArtReview key={output.revisionId} revisionId={output.revisionId}
            animated={item.slot.spec.form === "clip" || preview?.kind === "animation"} />}
        {output && item.status === "passed" && !item.hasCandidate && (voxel && selected && selected.id !== output.revisionId
          ? <VoxelDelivery mode="downloads" title={item.slot.spec.name} projectId={projectId} revision={selected} />
          : <NextAction section="delivery" query={deliver}>
          {t("进入交付", "Go to delivery")}
        </NextAction>)}
        {item.hasCandidate && candidate?.status === "candidate" && <a className="primary" href="#revision-comparison">
          {t("对比候选并确认", "Compare and confirm candidate")}<Icon name="arrow" />
        </a>}
        {!voxel && (layers || fromScene) && <Link className="outline" href={projectLink(projectId,"agent",editTarget)}><Icon name="edit"/>{t("在工作台继续修改与对比","Continue editing in Workbench")}</Link>}
        {!localEdit && !layers && output && <p>{t("这类资产需要专用修改引擎。可在范围页调整需求并重新生成。", "This asset needs a specialized edit engine. Adjust the scope to regenerate it.")}</p>}
        {localEdit && <section className="pw-review-editor">
          <h3><Icon name="edit" />{t("修订素材", "Revise asset")}</h3>
          <form key={draftKey} ref={bindDraft} className="pw-form" onSubmit={previewRevision} aria-busy={busy}>
            <label className="pw-field">{t("修改要求", "Edit request")}
              <textarea ref={instructionField} name="instruction" rows={3} required minLength={3} maxLength={1000} placeholder={t("例如，把绿色披风改成深蓝…", "For example, make the green cape navy…")} />
            </label>
            <details className="pw-editor-options"><summary>{t("保留要求与修改范围", "Preserve details and set edit bounds")}</summary>
            <label className="pw-field">{t("保留要求", "Protect")}<input name="protect" maxLength={400}
              placeholder={t("例如，保留帽子与轮廓…", "For example, keep the hat and silhouette…")} /></label>
            <label className="pw-field">{t("固定目标色（可选）", "Exact target color (optional)")}
              <input name="target-color" type="text" autoComplete="off" spellCheck={false} pattern="#[0-9a-fA-F]{6}" maxLength={7} placeholder="#164B9A" /></label>
            <p>{t("当前变体 · 支持局部像素换色，保留透明通道与帧时长。", "Current variant · Local recoloring preserves alpha and frame timings.")}</p>
            {frameCount > 1 && <div className="pw-filter">
              <label className="pw-field">{t("起始帧", "First frame")}<input name="first" type="number" min={1} max={frameCount} defaultValue={1} required /></label>
              <label className="pw-field">{t("结束帧", "Last frame")}<input name="last" type="number" min={1} max={frameCount} defaultValue={frameCount} required /></label>
            </div>}
            <details><summary>{t("限定像素区域", "Limit the pixel region")}</summary>
              <label className="pw-check"><input name="bounded" type="checkbox" />{t("应用像素区域", "Use pixel region")}</label>
              <div className="pw-filter">{(["x", "y", "width", "height"] as const).map(key => <label className="pw-field" key={key}>
                {{ x: "X", y: "Y", width: t("宽度", "Width"), height: t("高度", "Height") }[key]}
                <input name={key} type="number" min={key.length === 1 ? 0 : 1} max={1024}
                  defaultValue={key.length === 1 ? 0 : preview?.frames[0]?.rect[key === "width" ? 2 : 3] ?? item.slot.spec.size} /></label>)}</div>
            </details>
            </details>
            <button type="submit" className={item.status === "passed" && !item.hasCandidate ? "outline" : "primary"}
              disabled={busy || state?.state === "running" || state?.state === "queued"}>
              <Icon name="sparkles" />{t("交给 Agent 修改", "Edit with Agent")}</button>
          </form>
          {plan && state?.state === "draft" && <div className="pw-callout">
            <strong>{plan.snapshot.instruction}</strong><p>{plan.snapshot.protect}</p>
            <dl className="pw-facts">
              <div><dt>{t("来源修订", "Source revision")}</dt><dd><code>{plan.sourceRevisionId}</code></dd></div>
              <div><dt>{t("范围", "Scope")}</dt><dd>{[plan.snapshot.direction ?? "", plan.snapshot.action ?? "", plan.snapshot.frameCount + t(" 帧", " frames")].filter(Boolean).join(" · ")}</dd></div>
              {plan.snapshot.targetColor && <div><dt>{t("固定目标色", "Exact target color")}</dt><dd><code>{plan.snapshot.targetColor}</code></dd></div>}
              <div><dt>{t("依赖修订", "Dependencies")}</dt><dd>{plan.snapshot.dependencyIds.length}</dd></div>
              <div><dt>{t("模型调用上限", "Model calls")}</dt><dd>{plan.snapshot.modelRuns}</dd></div>
            </dl>
            <button type="button" className="primary" disabled={busy} onClick={confirm}>{t("确认生成候选", "Confirm candidate generation")}</button>
          </div>}
        </section>}
        {localTools && localEdit && frameCount === 1 && asset && output && <details className="pw-divider">
          <summary>{t("外部编辑与导入", "External edit and import")}</summary>
          <p><a href={media(projectId, output.fileId) + "/download?format=png"} download>{t("下载源 PNG", "Download source PNG")}</a></p>
          <form className="pw-form" onSubmit={upload}><label className="pw-field">{t("选择相同画布的 PNG", "Choose PNG of the same dimensions")}
            <input name="png" type="file" accept="image/png" required /></label>
            <button type="submit" className="outline" disabled={busy}>{t("导入候选", "Import candidate")}</button>
          </form></details>}
      </Panel>
    </div>
    {state && state.state !== "draft" && <div className="pw-notice" role="status">
      <State value={state.state} /> <strong>{t("Agent 修改", "Agent revision")}</strong>
      {state.jobId && ["failed", "needs_attention"].includes(state.state) && <button className="outline" type="button" disabled={busy} onClick={() => {
        const charge = state.state === "needs_attention";
        if (!charge || window.confirm(t("上次调用可能已计费，确认重试？", "The prior request may have been charged. Retry?"))) {
          void perform(async () => { await post(base + "/jobs/" + state.jobId + "/retry", { acknowledgePossibleCharge: charge }); setVersion(value => value + 1); });
        }
      }}>{t("重试修改", "Retry edit")}</button>}
    </div>}
    {(problem || errorCode(state?.error)) && <Notice code={problem || errorCode(state?.error)} />}
    {message && <p className="pw-notice" role="status">{message}</p>}
    {candidate && output && primaryRaster(candidate) && <Panel title={t("修订对比", "Compare revisions")} icon="layers" id="revision-comparison" accent aside={<State value={candidate.status} />}>
      <div className="pw-review-comparison">
        <div><Compare key={candidate.id} output={output} original={primaryRaster(original)?.id ?? output.fileId} candidate={primaryRaster(candidate)!.id} /></div>
        <div className="pw-review-decision">
          <p>{candidate.technicalReport?.workspaceEdit?.machinePassed ? t("候选通过像素与格式复检", "Candidate passed pixel and format checks") : t("候选需要完成复检", "Candidate requires validation")}
            {candidate.technicalReport?.workspaceEdit?.changedPixels ? " · " + candidate.technicalReport.workspaceEdit.changedPixels + t(" 个像素已修改", " pixels changed") : ""}</p>
          {candidate.status === "candidate" && <div className="pw-actions">
            <button type="button" className="primary" disabled={busy || !candidate.technicalReport?.workspaceEdit?.machinePassed}
              onClick={() => decide("approve")}><Icon name="check" />{t("采用候选", "Adopt candidate")}</button>
            <button type="button" className="outline" disabled={busy} onClick={() => decide("reject")}>{t("保留原版", "Keep original")}</button>
            {layers ? <Link className="outline" href={projectLink(projectId,"agent",new URLSearchParams([...deliver,["editRevision",candidate.id]]))}>{t("继续修改", "Continue editing")}</Link> :
              <button type="button" className="outline" disabled={busy} onClick={() => { setRequest(null); replace({ editId: null }); instructionField.current?.focus(); }}>{t("继续修改", "Continue editing")}</button>}
          </div>}
          {candidate.status === "approved" && <NextAction section="delivery" query={new URLSearchParams([...scopeQuery(summary),
            ["assetId", output.assetId], ["revisionId", candidate.id]])}>{t("交付采用的修订", "Deliver adopted revision")}</NextAction>}
        </div>
      </div>
    </Panel>}
    {output && <Link className="pw-inline-link" href={"/library?" + new URLSearchParams({ project: projectId, asset: output.assetId,
      revision: voxel && selected ? selected.id : output.revisionId })}>{t("在资产库查看记录", "View in asset library")}</Link>}
  </>;
}

function Compare({ output, original, candidate }: { output: SlotOutput; original: string; candidate: string }) {
  const { t, projectId } = useProjectWorkspace();
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [zoom, setZoom] = useState(4);
  const [mobileVersion, setMobileVersion] = useState(0);
  const frames = output.preview?.kind === "animation" ? output.preview.frames : [];
  const current = frames[frame];
  useEffect(() => {
    if (!playing || !current) return;
    const timer = setTimeout(() => setFrame(index => (index + 1) % frames.length), current.durationMs ?? 100);
    return () => clearTimeout(timer);
  }, [current, frames.length, playing]);
  const [x, y, width, height] = current?.rect ?? [0, 0, output.width, output.height];
  const factor = Math.min(zoom, Math.max(1, Math.floor(288 / Math.max(width, height))));
  const style = {
    width: width * factor, aspectRatio: `${width} / ${height}`,
    backgroundSize: `${100 * output.width / width}% ${100 * output.height / height}%`,
    backgroundPosition: `${width === output.width ? 0 : x / (output.width - width) * 100}% ${height === output.height ? 0 : y / (output.height - height) * 100}%`,
  };
  return <>
    <div className="pw-segments pw-compare-switch" role="group" aria-label={t("对比版本", "Comparison version")}>
      {[t("查看原版", "Show original"), t("查看候选", "Show candidate")].map((label, index) => <button key={label} type="button"
        aria-pressed={mobileVersion === index} onClick={() => setMobileVersion(index)}>{label}</button>)}
    </div>
    <div className="pw-compare">{[[original, t("原版", "Original")], [candidate, t("Agent 候选", "Candidate")]].map(([id, label], index) =>
      <figure key={label} className="pw-compare-image" data-mobile-visible={mobileVersion === index}><figcaption>{label}</figcaption>
        <div className="pw-pixel-frame" role="img" aria-label={label} style={{ ...style, backgroundImage: `url("${media(projectId, id)}")` }} />
      </figure>)}</div>
    <div className="pw-filter">
      <label className="pw-field">{t("同步缩放", "Shared zoom")}<select name="zoom" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[1, 2, 4, 8].map(value => <option key={value} value={value}>{value}×</option>)}</select></label>
      {frames.length > 1 && <><button type="button" className="outline" onClick={() => setPlaying(value => !value)}>
        {playing ? t("暂停对比", "Pause comparison") : t("同步播放", "Play both")}</button>
        <label className="pw-field pw-fill">{t("比较帧", "Compare frame")} {frame + 1}/{frames.length}
          <input name="comparison-frame" type="range" min={0} max={frames.length - 1} value={frame}
            onChange={event => { setPlaying(false); setFrame(Number(event.target.value)); }} /></label></>}
    </div>
  </>;
}
