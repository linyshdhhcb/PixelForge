"use client";
import { formatMessage, planLocale } from "../../../shared/i18n/locale";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import type { PixelEnginePreference, PlanIR, PlanSlot } from "../../../../src/contracts/asset-plan";
import { AssetCheckbox, isRunnable, VariantMatrix } from "./asset-plan-panel";
import { startProjectPlanning, useProjectPlanning } from "../../projects/project-planning";
import { projectLink } from "../../projects/project-workspace-links";
import { PixelEngineSelect } from "../../projects/pixel-engine-select";
import { copy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { api, post } from "../../../shared/api-client";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { CreationPlan } from "../creation/creation-plan";
import { CreationProgress } from "../creation/creation-progress";
import { studioEnabled } from "../agent/canvas/policy";
import { AgentWorkbench } from "../agent/agent-workbench";
import { ReleaseInventory } from "./release-inventory";
import { useProjectWorkspace } from "../project-shell";
import { artwork, Empty, errorCode, FrameStrip, NextAction, Notice, PageHeading, Panel, profileIcon, profileLabel, scopeQuery, Thumb, useProjectQuery, useRemote } from "../workspace-ui";

type Source = { planId: string; plan: { slots: PlanSlot[]; digest?: string } };
type SourceInfo = { id: string; createdAt: string; styleRevisionId: string; prompt: string | null };
export type Preview = { id: string; digest: string; state: string; snapshot: {
  selections?: { planId: string; slotIds: string[] }[];
  logical: { id: string; slot: PlanSlot; automatic: boolean }[]; chunks: unknown[]; estimatedModelRuns?: number; reservedModelRuns: number; reservedBytes: number;
} };
type Mode = "asset" | "unit" | "domain" | "project";

export function AssetScope() {
  const { projectId, localTools, summary } = useProjectWorkspace();
  const { query } = useProjectQuery();
  const creationId = query.get("creationId");
  if (creationId) return <CreationProgress key={creationId} id={creationId} />;
  if (query.get("view") === "inventory") return <>
    <AgentWorkbench />
    {localTools && !studioEnabled(query) && <ReleaseInventory key={projectId} brief={summary?.projectBrief ?? ""} />}
  </>;
  return <PlanScope key={query.get("batchId") ?? query.get("planId") ?? "project"} />;
}

function PlanScope() {
  const { t, base, summary, projectId, locale, date, refresh, localTools, creation } = useProjectWorkspace();
  const { query, replace } = useProjectQuery();
  const router = useRouter();
  const selectedPlan = query.get("planId") ?? (query.has("batchId") ? summary?.plan?.planId : undefined);
  const { data: sourceResponse } = useRemote<{ plan: PlanIR; prompt?: string }>(selectedPlan ? `${base}/generation/asset-plans/${selectedPlan}` : null);
  const [sources, setSources] = useState<Source[]>([]);
  const [mode, setMode] = useState<Mode>("unit");
  const [form, setForm] = useState("all");
  const [profile, setProfile] = useState(query.get("profile") ?? "all");
  const [selection, setSelection] = useState<Record<string, Set<string>>>({});
  const [page, setPage] = useState(0);
  const [currentPreview, setCurrentPreview] = useState<Preview | null>(null);
  const [ignoredDraft, setIgnoredDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [engineDraft, setEngineDraft] = useState<PixelEnginePreference>();
  const [savingEngine, setSavingEngine] = useState(false);
  const [engineStatus, setEngineStatus] = useState<"saved" | "failed">();
  const enginePreference = summary?.project.pixelEnginePreference ?? "auto";
  const planning = useProjectPlanning(projectId);
  const automaticDraft = selectedPlan ? undefined : planning?.state === "completed" && planning.planId !== summary?.latest?.planId
    ? planning.draftBatchId : summary?.draftBatchId;
  const storedDraft = query.get("draftId") ?? (automaticDraft !== ignoredDraft ? automaticDraft : undefined);
  const { data: available } = useRemote<{ plans: SourceInfo[] }>(creation ? null : base + "/generation/plans", planning?.state === "completed" ? 1 : 0);
  const { data: savedPreview, error: draftError } = useRemote<Preview>(storedDraft && !currentPreview ? `${base}/generation/batches/${storedDraft}/preview` : null);
  const preview = currentPreview ?? savedPreview;
  const main = selectedPlan ? sourceResponse && { planId: selectedPlan, plan: sourceResponse.plan } : summary?.latest ?? summary?.plan;
  const history = summary?.history && !selectedPlan;
  const groupedPlans = new Map<string, Source>();
  if (history) {
    for (const { planId, slot } of summary.variants) {
      const source = groupedPlans.get(planId) ?? { planId, plan: { slots: [] as PlanSlot[] } };
      if (!source.plan.slots.some(item => item.id === slot.id)) source.plan.slots.push(slot);
      groupedPlans.set(planId, source);
    }
    // Keep an unproduced latest plan available alongside past batches.
    if (main && !groupedPlans.has(main.planId)) groupedPlans.set(main.planId, main);
  }
  const primary = history ? [...groupedPlans.values()] : main ? [main] : [];
  const all = [...primary, ...(mode === "project" ? sources.filter(source => !primary.some(p => p.planId === source.planId)) : [])];
  const prop = copy[locale];
  const strings = studioCopy[locale];
  const brief = sourceResponse?.prompt ?? summary?.latest?.prompt ?? "";
  const [imageMode, setImageMode] = useState(false);

  async function saveEngine(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!summary || engineDraft === undefined || savingEngine || engineDraft === enginePreference) return;
    setSavingEngine(true);
    setEngineStatus(undefined);
    try {
      await api(base + "/pixel-engine", { method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ preference: engineDraft, expectedPreference: enginePreference }) });
      setEngineStatus("saved");
      refresh();
    } catch {
      setEngineStatus("failed");
      refresh();
    } finally {
      setSavingEngine(false);
    }
  }
  const [inventoryProject, setInventoryProject] = useState<string | null>(null);
  const releaseScope = localTools && inventoryProject === projectId && !selectedPlan && !query.has("draftId");

  useEffect(() => {
    if (planning?.state === "completed" && planning.planId !== summary?.latest?.planId) refresh();
  }, [planning, summary?.latest?.planId, refresh]);

  function selected(source: Source) {
    const restored = preview?.snapshot.selections?.find(item => item.planId === source.planId);
    if (restored) return new Set(restored.slotIds);
    return selection[source.planId] ?? new Set(source.plan.slots.filter(slot => isRunnable(slot) && slot.requirement === "required").map(slot => slot.id));
  }

  function select(source: Source, ids: string[], checked: boolean) {
    const next = new Set(selected(source));
    ids.forEach(id => { if (checked) next.add(id); else next.delete(id); });
    clearPreview();
    setSelection(items => ({ ...items, [source.planId]: next }));
  }

  function clearPreview() {
    setCurrentPreview(null);
    if (automaticDraft) setIgnoredDraft(automaticDraft);
    if (query.has("draftId")) replace({ draftId: null });
  }

  const list = all.flatMap(source => {
    const grouped = new Map<string, PlanSlot[]>();
    for (const slot of source.plan.slots) {
      if (profile !== "all" && profile !== slot.spec.profile) continue;
      if (form !== "all" && (form === "dynamic") !== (slot.spec.form === "clip")) continue;
      const key = slot.spec.key;
      const list = grouped.get(key) ?? [];
      list.push(slot);
      grouped.set(key, list);
    }
    return [...grouped].map(([key, slots]) => ({ key, source, slots }));
  });
  const selectedSlots = all.flatMap(source => {
    const ids = selected(source);
    return source.plan.slots.filter(slot => ids.has(slot.id)).map(slot => ({ planId: source.planId, slot }));
  });
  const total = selectedSlots.length;
  const fullScope = history ? undefined : main?.plan.projectScope;
  const blocked = main?.plan.slots.filter(slot => slot.requirement === "required" && !isRunnable(slot)).length ?? 0;
  const assetCount = new Set(selectedSlots.map(({ planId, slot }) => `${planId}/${slot.spec.key}`)).size;
  const automatic = preview?.snapshot.logical.filter(item => item.automatic) ?? [];
  const selectedIds = new Set(selectedSlots.map(({ planId, slot }) => `${planId}/${slot.id}`));
  const selectedPreview = summary?.variants.find(item => item.artifact && selectedIds.has(`${item.planId}/${item.slot.id}`));
  const visible = list.slice(page * 8, page * 8 + 8);

  async function perform(run: () => Promise<void>) {
    setBusy(true);
    setProblem("");
    try { await run(); } catch (error) { setProblem(errorCode(error)); } finally { setBusy(false); }
  }

  function preflight(event: FormEvent) {
    event.preventDefault();
    if (busy || !total || (creation && preview)) return;
    void perform(async () => {
      const selections = await Promise.all(all.filter(source => selected(source).size).map(async source => {
        const { planId } = source;
        const digest = source.plan.digest ?? (await api<{ plan: PlanIR }>(base + "/generation/asset-plans/" + planId)).plan.digest;
        return { planId, digest, slotIds: [...selected(source)] };
      }));
      const result = await post<Preview>(base + "/generation/batches", {
        selections,
        ...(fullScope && blocked + total === fullScope.requiredVariants && { entireProject: true }),
      });
      setCurrentPreview(result);
      replace({ draftId: result.id });
    });
  }

  function confirm() {
    if (!preview || busy) return;
    void perform(async () => {
      await post(base + "/generation/batches/" + preview.id + "/confirm", { digest: preview.digest });
      refresh();
      router.push(projectLink(projectId, "production", new URLSearchParams({ batchId: preview.id, ...(creation && { view: "canvas" }) })));
    });
  }

  const isVoxel = !!main?.plan.slots.some(slot => slot.spec.voxel);
  const engineControls = localTools && !isVoxel && <form className="pw-engine-settings" onSubmit={saveEngine} aria-busy={savingEngine || !summary}>
      <PixelEngineSelect className="pw-field" value={summary ? engineDraft ?? enginePreference : undefined} disabled={savingEngine || !summary}
        onChange={value => { setEngineDraft(value); setEngineStatus(undefined); }} />
      <button className="outline" type="submit" disabled={!summary || savingEngine || engineDraft === undefined || engineDraft === enginePreference}>
        {savingEngine ? t("正在保存…", "Saving…") : t("保存引擎偏好", "Save engine preference")}</button>
      {engineStatus === "saved" && <span role="status">{t("已保存，下一份计划生效。", "Saved for the next plan.")}</span>}
      {engineStatus === "failed" && <span role="alert">{t("保存失败，请核对当前选择后重试。", "Save failed. Check the current choice and retry.")}</span>}
      {summary && !creation && !releaseScope && brief && engineStatus === "saved" && <button className="outline" type="button" disabled={planning?.state === "pending"}
        onClick={() => startProjectPlanning(projectId, { prompt: brief, locale: planLocale(locale), productionMode: "agent",
          ...(summary.latest?.planId && !summary.latest.plan.slots.some(slot => slot.spec.voxel) && { previousPlanId: summary.latest.planId }) })}>
        {t("用新引擎重新规划", "Replan with saved engine")}</button>}
    </form>;
  if (creation && !releaseScope) {
    return <CreationPlan plan={main?.plan} planId={main?.planId} brief={brief}
      selected={main ? selected(main) : new Set()} toggle={(id, checked) => main && select(main, [id], checked)}
      loadingDraft={Boolean(storedDraft && !preview && !draftError)}
      preflight={preflight} confirm={confirm} preview={preview} busy={busy || savingEngine} problem={problem || draftError || ""}
      engineChanged={engineDraft !== undefined && engineDraft !== enginePreference}
      engineControls={engineControls} onReplan={() => {
        clearPreview();
        setProblem("");
        setSelection({});
      }} />;
  }

  return <>
    <PageHeading icon="layers" title={t("产出范围", "Production scope")} actions={
      <Link className="outline" href={"/?project=" + encodeURIComponent(projectId) + "#create"}><Icon name="edit" />{t("在首页修改需求", "Edit brief on home")}</Link>
    }>{releaseScope ? t("在这里跟踪整份清单的后台规划、生成和质检进度。", "Track background planning, generation, and quality checks for the full inventory.")
      : t("查看素材、方向和动作。仅在新建批次时调整范围。", "See the assets, directions, and actions planned by the Agent. Adjust and validate the scope to start a new batch.")}</PageHeading>
    {localTools && <div className="pw-scope-options">
      {engineControls}
      <ReleaseInventory key={projectId} brief={brief} onInventory={setInventoryProject} />
    </div>}
    {releaseScope ? null : planning?.state === "pending" ? <Panel title={prop.confirm} icon="layers"><p role="status">{strings.planningAssets}</p></Panel>
      : planning?.state === "failed" ? <Panel title={prop.confirm} icon="alert"><p role="alert">{prop[planning.error]}</p>
        {localTools && planning.error === "modelMissing" && <Link className="primary" href="/settings"><Icon name="settings" />{t("配置模型与 Agent", "Configure models and agents")}</Link>}
        <button type="button" className="outline" onClick={() => startProjectPlanning(projectId, planning.brief)}>{strings.retryPlanning}</button>
      </Panel> : !main ? <Panel title={prop.confirm} icon="layers"><Empty image="scope-empty"
        message={summary ? strings.noPlan : strings.restoring} /></Panel> : <>
        <div className="pw-split pw-scope-grid">
          <Panel title={t("资产计划", "Asset plan")} icon="grid" className="pw-scope-list" aside={available && available.plans.length > 1 ? <label className="pw-field">
            {t("计划", "Plan")}<select name="plan" value={history ? "" : selectedPlan ?? main.planId} onChange={event => {
              setPage(0); setCurrentPreview(null); replace({ planId: event.target.value || null, batchId: null, runId: null, draftId: null, slotId: null, assetId: null });
            }}>{(summary?.batches.length ?? 0) > 1 && <option value="">{t("全部计划", "All plans")}</option>}{available.plans.map(item => <option key={item.id} value={item.id}>{date(item.createdAt)}{item.id === summary?.latest?.planId ? t(" · 最新计划", " · Latest plan") : ""}</option>)}</select>
          </label> : undefined}>
            <details className="pw-secondary-disclosure pw-scope-tools">
              <summary>{t("筛选和批量选择", "Filter and select in bulk")}</summary>
              <div className="pw-filter pw-scope-toolbar">
                <div className="pw-segments" role="group" aria-label={t("选择层级", "Selection level")}>
                  {([["asset", "素材", "Assets", "package"], ["unit", "单元", "Units", "grid"], ["domain", "领域", "Domains", "layers"], ["project", "整个项目", "Entire project", "folder"]] as const)
                    .map(([key, zh, en, icon]) => <button type="button" key={key} aria-pressed={mode === key} onClick={() => { setMode(key); setPage(0); }}>
                      <Icon name={icon} />{t(zh, en)}</button>)}
                </div>
                <div className="pw-segments" role="group" aria-label={t("产物形态", "Asset form")}>
                  {([["all", "全部", "All"], ["still", "静态", "Static"], ["dynamic", "动态", "Animated"]] as const)
                    .map(([key, zh, en]) => <button type="button" key={key} aria-pressed={form === key} onClick={() => { setForm(key); setPage(0); }}>{t(zh, en)}</button>)}
                </div>
            </div>
                {mode === "project" && <div className="pw-callout">
                  <label className="pw-field">{t("加入同风格的其他计划", "Add another plan with the same style")}
                    <select name="include-plan" value="" disabled={busy} onChange={event => {
                      const id = event.target.value;
                      if (id) void perform(async () => {
                        const { api } = await import("../../../shared/api-client");
                        const { plan } = await api<{ plan: PlanIR }>(base + "/generation/asset-plans/" + id);
                        setSources(current => [...current, { planId: id, plan }]);
                        clearPreview();
                      });
                    }}>
                      <option value="">{t("选择计划", "Select a plan")}</option>
                      {available?.plans.filter(item => item.styleRevisionId === main.plan.styleRevisionId &&
                        !all.some(source => source.planId === item.id)).map(item => <option key={item.id} value={item.id}>{date(item.createdAt)} · {item.prompt?.slice(0, 50) ?? item.id}</option>)}
                    </select></label>
                  {sources.length > 0 && <button className="outline" type="button" onClick={() => { setSources([]); clearPreview(); }}>{t("清除附加计划", "Clear added plans")}</button>}
                </div>}
                <div className="pw-filter">
                  <label className="pw-field">{t("领域", "Domain")}
                    <select name="profile" value={profile} onChange={event => { setPage(0); setProfile(event.target.value); }}>
                      <option value="all">{t("所有领域", "All domains")}</option>
                      {[...new Set(all.flatMap(s => s.plan.slots.map(slot => slot.spec.profile)))].map(key => <option key={key} value={key}>{profileLabel(key, t)}</option>)}
                    </select></label>
                  <button className="outline" type="button" onClick={() => {
                    const next = { ...selection };
                    for (const source of all) {
                      next[source.planId] = new Set([...selected(source), ...list.filter(row => row.source.planId === source.planId)
                        .flatMap(row => row.slots.filter(isRunnable).map(slot => slot.id))]);
                    }
                    setSelection(next); clearPreview();
                  }}>{t("选择筛选结果", "Select filtered variants")}</button>
                </div>
                {(mode === "domain" || mode === "unit") && [...new Set(list.map(item => mode === "unit" ? item.slots[0].spec.unit : item.slots[0].spec.profile))]
                  .filter((key): key is string => Boolean(key)).map(key => all.map(source => {
                  const ids = list.filter(row => row.source.planId === source.planId && (mode === "unit" ? row.slots[0].spec.unit : row.slots[0].spec.profile) === key)
                    .flatMap(row => row.slots.filter(isRunnable).map(slot => slot.id));
                  const picked = ids.filter(id => selected(source).has(id)).length;
                  const label = mode === "unit" ? key : profileLabel(key, t);
                  return ids.length ? <div className="pw-row pw-scope-group" key={source.planId + key}>
                    <AssetCheckbox label={label} selected={picked === ids.length} partial={picked > 0 && picked < ids.length}
                      disabled={busy} onChange={checked => select(source, ids, checked)} /><strong>{label}</strong><span>{picked}/{ids.length}</span>
                  </div> : null;
                }))}
              </details>
            {visible.map(({ key, source, slots }) => {
              const { spec } = slots[0];
              const ids = slots.filter(isRunnable).map(slot => slot.id);
              const chosen = selected(source);
              const picked = ids.filter(id => chosen.has(id)).length;
              const outputs = summary?.variants.filter(item => item.planId === source.planId && item.slot.spec.key === key && item.artifact).slice(0, 4) ?? [];
              const first = outputs[0]?.artifact;
              return <div className="pw-scope-item" data-selected={picked > 0} data-profile={spec.profile} key={source.planId + key}>
                <div className="pw-scope-checkbox"><AssetCheckbox label={t("选择单元 ", "Select unit ") + spec.name} selected={picked > 0 && picked === ids.length}
                  partial={picked > 0 && picked < ids.length} disabled={busy || !ids.length} onChange={checked => select(source, ids, checked)} /></div>
                <details className="pw-unit" open={visible.length === 1 ? true : undefined}>
                <summary><Thumb icon={profileIcon(spec.profile)} /><span className="pw-fill"><strong>{spec.name}</strong>
                  <small>{profileLabel(spec.profile, t)} · {slots.length} {t("个变体", "variants")}</small></span>
                  {outputs.length > 0 && <span className="pw-thumbs pw-scope-thumbs">{outputs.length === 1 && first?.preview?.kind === "animation" ?
                    <FrameStrip artifact={first} count={3} /> : outputs.map(item => <Thumb key={item.id} fileId={item.artifact?.fileId} />)}</span>}
                  <span className="pw-number">{picked}/{ids.length}</span></summary>
                <div className="pw-unit-body">
                  <p>{spec.description}</p>
                  <p>{t("基准像素规格", "Base pixel size")} {spec.size} × {spec.size} px</p>
                  <VariantMatrix slots={slots} selected={chosen} disabled={busy} t={prop} ui={strings}
                    onSelect={(keys, checked) => select(source, keys, checked)} />
                  {(first?.preview?.kind === "animation" || spec.frameCount) && <small>
                    {first?.preview?.kind === "animation" ? first.preview.frames.length : spec.frameCount} {t("帧", "frames")}</small>}
                </div>
              </details></div>;
            })}
            {!visible.length && <Empty message={t("没有符合条件的素材。", "No matching assets.")} />}
            {list.length > 8 && <div className="pw-actions">
              <button type="button" className="outline" disabled={!page} onClick={() => setPage(value => value - 1)}>{t("上一页", "Previous")}</button>
              <span>{page + 1} / {Math.ceil(list.length / 8)}</span>
              <button type="button" className="outline" disabled={page * 8 + 8 >= list.length} onClick={() => setPage(value => value + 1)}>{t("下一页", "Next")}</button>
            </div>}
          </Panel>
          <Panel title={t("下一批生产", "Next production batch")} icon="layers" className="pw-scope-planner">
            {fullScope && <p className="pw-callout">{formatMessage(t("已规划 {0} 项素材、{1} 个必需变体。当前可生产 {2} 个，受阻 {3} 个。", "Planned {0} assets and {1} required variants. {2} are runnable and {3} are blocked."), fullScope.assetCount, fullScope.requiredVariants, fullScope.requiredVariants - blocked, blocked)}</p>}
            {summary?.batch && <NextAction section="production" query={scopeQuery(summary)} primary={false}>
              <Icon name="network" />{t("查看当前批次", "View current batch")}
            </NextAction>}
            <div className="pw-scope-art" aria-hidden="true">{selectedPreview?.artifact?.preview?.kind === "animation"
              ? <FrameStrip artifact={selectedPreview.artifact} count={3} sampleAcrossClip />
              : selectedPreview?.artifact ? <Thumb fileId={selectedPreview.artifact.fileId} />
              : <img src={artwork + "scope-empty.webp"} alt="" width={400} height={208} />}</div>
            <form onSubmit={preflight} aria-busy={busy} className="pw-form">
              <dl className="pw-scope-counts">
                <div><dt><Icon name="layers" />{t("已选素材", "Selected assets")}</dt><dd>{assetCount}</dd></div>
                <div><dt><Icon name="link" />{t("自动依赖", "Automatic dependencies")}</dt><dd>{preview ? automatic.length : "—"}</dd></div>
                <div><dt><Icon name="sparkles" />{t("计划变体", "Planned variants")}</dt><dd>{preview?.snapshot.logical.length ?? total}</dd></div>
              </dl>
              <button type="submit" className={preview || summary?.batch ? "outline" : "primary"} disabled={!total || busy}>
                <Icon name="scan" />{t("预检范围", "Preview scope")}
              </button>
              {preview && <>
                <dl className="pw-facts">
                  <div><dt>{t("子任务", "Production runs")}</dt><dd>{preview.snapshot.chunks.length}</dd></div>
                  {preview.snapshot.estimatedModelRuns != null && <div><dt>{t("预计模型调用", "Estimated model calls")}</dt><dd>{preview.snapshot.estimatedModelRuns}</dd></div>}
                  <div><dt>{t("模型调用上限", "Model call budget")}</dt><dd>{preview.snapshot.reservedModelRuns}</dd></div>
                  <div><dt>{t("输出预算", "Output budget")}</dt><dd>{Math.ceil(preview.snapshot.reservedBytes / 1024)} KiB</dd></div>
                </dl>
                {automatic.length > 0 && <ul>{automatic
                  .map(item => <li key={item.id}>{item.slot.spec.name} · {item.slot.spec.variant.label}</li>)}</ul>}
                <button type="button" className="primary" disabled={busy || preview.state === "cancelled"} onClick={confirm}>
                  <Icon name="sparkles" />{t("确认范围并生成", "Confirm scope and generate")}
                </button>
              </>}
            </form>
            {problem && <Notice code={problem} />}
            {localTools && !isVoxel && brief && <details className="pw-secondary-disclosure"><summary>{t("其他规划方式", "Other planning modes")}</summary><label className="pw-check"><input type="checkbox" checked={imageMode}
              onChange={event => setImageMode(event.target.checked)} />{t("使用图像模型重新规划", "Replan with the Image model")}</label>
              {imageMode && <><p>{t("仅适用于受支持尺寸的静态道具、界面和环境位图。", "Available for supported static prop, UI, and environment sizes.")}</p>
                <button type="button" className="outline" onClick={() => startProjectPlanning(projectId, { prompt: brief, locale: planLocale(locale), productionMode: "image" })}>
                  {t("创建图像计划", "Create Image plan")}</button></>}
            </details>}
          </Panel>
        </div>
      </>}
  </>;
}
