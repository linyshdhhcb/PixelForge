import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import type { PlanIR, PlanSlot } from "../../../../src/contracts/asset-plan";
import { asepriteSizes } from "../../../../src/contracts/aseprite-sizes";
import { copy } from "../../../shared/copy/prop-copy";
import { studioCopy } from "../../../shared/copy/studio-copy";
import { WorkspaceIcon as Icon } from "../../../shared/ui/workspace-icon";
import { pixelEngineName } from "../../projects/pixel-engine-select";
import { voxelFromSpec, voxelCopy } from "../../projects/voxel-options";
import { startProjectPlanning, useProjectPlanning } from "../../projects/project-planning";
import { projectLink } from "../../projects/project-workspace-links";
import { useAutomaticCreation } from "../../projects/automatic-creation";
import { WorkbenchReplies } from "../agent/workbench-replies";
import { useProjectWorkspace } from "../project-shell";
import { isRunnable } from "../scope/asset-plan-panel";
import type { Preview } from "../scope/scope";
import { errorCode, Notice, profileIcon, profileLabel } from "../workspace-ui";
import { CreationStage } from "./creation-stage";

type Props = {
  plan?: PlanIR;
  planId?: string;
  brief: string;
  selected: Set<string>;
  toggle: (id: string, checked: boolean) => void;
  preflight: (event: FormEvent) => void;
  confirm: () => void;
  preview?: Preview | null;
  loadingDraft: boolean;
  busy: boolean;
  problem: string;
  engineControls: ReactNode;
  engineChanged: boolean;
  onReplan: () => void;
};

function sizeMismatch(slot: PlanSlot) {
  return slot.requestedPixelEngine === "aseprite" && slot.blockedBy.includes("capability_unavailable") &&
    !asepriteSizes.some(size => size === slot.spec.size);
}

export function CreationPlan({ plan, planId, brief, selected, toggle, preflight, confirm, preview, loadingDraft, busy, problem,
  engineControls, engineChanged, onReplan }: Props) {
  const { projectId, t, locale, summary, localTools, offline } = useProjectWorkspace();
  const planning = useProjectPlanning(projectId);
  const search = useSearchParams();
  const targetKey = search.get("targetKey") || undefined;
  const submit = useAutomaticCreation(projectId);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [focus, setFocus] = useState<string>();
  const [text, setText] = useState<string>();
  const pending = planning?.state === "pending" || (planning?.state === "completed" && planning.planId !== planId &&
    (!planId || planning.previousPlanId === planId));
  const failed = planning?.state === "failed";
  const slots = plan?.slots.filter(slot => slot.requirement !== "excluded") ?? [];
  const blocked = slots.filter(slot => !isRunnable(slot) && slot.requirement === "required");
  const current = slots.find(slot => slot.id === focus) ?? blocked[0] ?? slots.find(slot => selected.has(slot.id)) ?? slots[0];
  const spec = current?.spec;
  const mismatch = blocked.filter(sizeMismatch);
  const ready = Boolean(plan && !pending && !failed);
  const allowed = !sending && !busy && !offline && !summary?.running && !engineChanged;
  const strings = studioCopy[locale];
  const draft = text ?? (failed ? planning.brief.prompt : brief);
  const original = failed ? planning.brief.prompt : brief;
  const sizeNote = (size: number) => t(`画布尺寸改为 ${size} × ${size} 像素，以这个尺寸为准。其余设计保持不变。`,
    `Override canvas size to ${size} × ${size} pixels. Preserve the rest of the design.`);

  function suggestSize(size: number) {
    const lines = draft.trimEnd().split("\n");
    if (asepriteSizes.some(option => lines.at(-1) === sizeNote(option))) lines.pop();
    setText([...lines, sizeNote(size)].join("\n"));
  }

  const changed = draft.trim() !== original.trim();
  const previewItems = preview?.snapshot.logical ?? [];
  const automatic = previewItems.filter(item => item.automatic);
  const alreadyStarted = preview && preview.state !== "draft";
  const otherPlan = preview?.snapshot.selections?.some(item => item.planId !== planId);
  const canRun = slots.some(isRunnable);
  const label = pending ? strings.planningAssets : failed ? t("规划中断", "Planning interrupted")
    : !ready ? strings.restoring : blocked.length ? t("需要调整方案", "Plan needs attention")
    : alreadyStarted ? t("已存在相同批次", "Matching batch found")
    : preview ? t("预检完成，等待确认", "Checks complete · awaiting confirmation")
    : t("方案已就绪", "Plan ready");

  async function replan() {
    if (!allowed || pending || loadingDraft || !draft.trim()) return;
    const request = failed ? { ...planning.brief, prompt: draft.trim() }
      : { prompt: draft.trim(), locale, ...(planId && { previousPlanId: planId }),
          ...(spec?.voxel && { voxel: voxelFromSpec(spec), productionMode: "agent" as const }) };
    if (!planning || blocked.length) {
      setSending(true);
      setSendError("");
      try { await submit({ ...request, targetKey: request.voxel ? undefined : targetKey }); }
      catch (error) {
        setSendError(errorCode(error));
        setSending(false);
      }
      return;
    }
    onReplan();
    setText(undefined);
    setFocus(undefined);
    startProjectPlanning(projectId, request);
  }

  return <div className="cr-grid cr-plan">
    <section className="cr-canvas">
      <CreationStage label={label} live={pending} />
      <div className="cr-spec">
        {ready && spec && current ? <>
          <div className="cr-line">
            <span className="cr-kind"><Icon name={profileIcon(spec.profile)} />{profileLabel(spec.profile, t)}</span>
            <span>{spec.size} px</span>
            <span>{spec.form === "clip" ? t("动画", "Animation") : spec.form === "layout" ? t("地图", "Map")
              : spec.form === "tile" ? t("瓦片", "Tiles") : t("静态", "Still")}</span>
            {spec.voxel ? <span>{voxelCopy[locale].model} · {spec.voxel.grid}³</span>
              : (current.engine || current.requestedPixelEngine) && <span>{pixelEngineName(current.engine?.id ?? current.requestedPixelEngine!)}</span>}
          </div>
          <h1>{spec.name}</h1>
          <p>{spec.description}</p>
          {spec.voxel && <p>{voxelCopy[locale].hint}</p>}
          {spec.palette.colors.length > 0 && <div className="cr-palette">
            <Icon name="palette" />{t("计划用色", "Planned palette")}
            <div>{spec.palette.colors.map((color, index) => <span key={index} title={color} aria-label={color} role="img" style={{ backgroundColor: color }} />)}</div>
          </div>}
        </> : <h1>{summary?.project.name ?? t("素材创作", "Create assets")}</h1>}
      </div>
    </section>

    <aside className="cr-assistant">
      <div className="cr-byline"><Icon name="sparkles" />PixelForge Agent</div>
      {ready && plan && <>
        <h2 id="plan-choices">{t("产出范围", "Production scope")}</h2>
        {plan.projectScope && <p>{t(
          `已规划 ${plan.projectScope.assetCount} 项素材、${plan.projectScope.requiredVariants} 个必需变体。`,
          `Planned ${plan.projectScope.assetCount} assets and ${plan.projectScope.requiredVariants} required variants.`)}</p>}
        {plan.intent.questions.map((question, index) => <p key={index}>{question}</p>)}
        {blocked.length > 0 && <div className="cr-warning" role="alert">
          <strong><Icon name="alert" />{t(`${blocked.length} 个必需项无法生成`, `${blocked.length} required variants blocked`)}</strong>
          {mismatch.length > 0 && <p>{t(
            `当前 Aseprite 引擎不支持 ${mismatch[0].spec.size} px。可以调整尺寸重新规划，或切换引擎保留原尺寸。`,
            `The current Aseprite engine doesn't support ${mismatch[0].spec.size} px. Change the size or switch engines to keep it.`)}</p>}
          {mismatch.length === 1 && slots.length === 1 && <div className="cr-options">{asepriteSizes.map(size =>
            <button type="button" className="outline" key={size} disabled={!allowed} onClick={() => suggestSize(size)}>
              {t("改为", "Use")} {size} px</button>)}</div>}
        </div>}
        <ul className="cr-choices" aria-labelledby="plan-choices">
          {slots.map(slot => {
            const { name, variant } = slot.spec;
            const title = name === variant.label ? name : name + " · " + variant.label;
            const enabled = isRunnable(slot);
            return <li key={slot.id} data-focused={current?.id === slot.id}>
              <input type="checkbox" aria-label={title} checked={selected.has(slot.id)} disabled={!enabled || busy}
                onChange={event => { setFocus(slot.id); toggle(slot.id, event.target.checked); }} />
              <button type="button" aria-pressed={current?.id === slot.id} onClick={() => setFocus(slot.id)}>
                <span>{title}</span><small>{enabled ? copy[locale].requirements[slot.requirement]
                  : sizeMismatch(slot) ? copy[locale].blockers.unsupported_size
                  : slot.blockedBy.map(code => copy[locale].blockers[code]).join(" · ") || t("暂不可用", "Unavailable")}</small>
              </button>
            </li>;
          })}
        </ul>
        {!canRun && !blocked.length && <p>{t("当前计划没有可生成的素材，请调整需求。", "Nothing can be generated yet. Adjust your brief.")}</p>}
        {canRun && search.get("view") !== "canvas" && <form className="cr-approve" onSubmit={preflight} aria-busy={busy}>
          {preview && (alreadyStarted ? <Link className="primary" href={projectLink(projectId, "production",
            new URLSearchParams({ batchId: preview.id, view: "canvas" }))}>{t("查看已有批次", "Open existing batch")}</Link>
            : otherPlan ? <Link className="outline" href={projectLink(projectId, "scope",
              new URLSearchParams({ details: "1", draftId: preview.id }))}>{t("此草稿涉及其他计划，查看全部范围", "View all plans in this draft")}</Link> : <>
            <div className="cr-budget">
              <strong>{t(`将生成 ${previewItems.length} 个变体，分 ${preview.snapshot.chunks.length} 组`,
                `Generate ${previewItems.length} variants in ${preview.snapshot.chunks.length} groups`)}</strong>
              {preview.snapshot.estimatedModelRuns != null && <span>{t("预计模型调用", "Estimated calls")} {preview.snapshot.estimatedModelRuns}</span>}
              <span>{t("模型调用上限", "Model call limit")} {preview.snapshot.reservedModelRuns} · {t("输出预算", "Output budget")} {Math.ceil(preview.snapshot.reservedBytes / 1024)} KiB</span>
              {automatic.length > 0 && <span>{t("已包含依赖", "Includes dependencies")} · {automatic.map(({slot}) => slot.spec.name + " · " + slot.spec.variant.label).join(", ")}</span>}
              {blocked.length > 0 && <span>{t("本次不包含受阻项。", "Blocked items are excluded.")}</span>}
            </div>
            <button type="button" className="primary" disabled={!allowed || preview.state !== "draft" || changed} onClick={confirm}>
              <Icon name="sparkles" />{t("确认范围并生成", "Confirm scope and generate")}</button>
          </>)}
          {loadingDraft && <p role="status">{t("正在读取预检结果…", "Loading preflight results…")}</p>}
          {!preview && !loadingDraft && <button type="submit" className="primary" aria-label={t("预检范围", "Preview scope")} disabled={!selected.size || !allowed || changed}>
            <Icon name="scan" />{t("预检范围", "Preview scope")} · {selected.size}<Icon name="arrow" /></button>}
          {!preview && !changed && <small>{t("先检查依赖和预算，确认后开始生成。", "Check dependencies and budget before generating.")}</small>}
        </form>}
      </>}
      {(problem || sendError) && <Notice code={problem || sendError} />}
      {failed && <><p role="alert">{copy[locale][planning.error]}</p>
        {localTools && planning.error === "modelMissing" && <Link className="primary" href="/settings"><Icon name="settings" />{t("配置模型与 Agent", "Configure models and agents")}</Link>}
      </>}
      {pending && <>
        <h2>{t("拆解创作需求", "Breaking down your brief")}</h2>
        <p>{t("方案就绪后，可以逐项查看规格、配色与动作，再决定生成哪些素材。",
          "Review dimensions, colors and actions for each asset before deciding what to generate.")}</p>
        <ol className="aw-steps"><WorkbenchReplies /></ol>
      </>}
      {(ready || failed) && <div className="cr-replan">
        <label htmlFor="cr-prompt">{t("调整需求", "Adjust brief")}</label>
        <textarea id="cr-prompt" value={draft} onChange={event => setText(event.target.value)} rows={3}
          onKeyDown={event => {
            if (event.key === "Enter" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey &&
              !event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) {
              event.preventDefault();
              if (!event.repeat) replan();
            }
          }} />
        <div className="cr-options">
          {changed ? <button className="outline" type="button" onClick={() => setText(undefined)}>{t("撤销修改", "Undo changes")}</button>
            : <Link href={"/?project=" + encodeURIComponent(projectId) + "#create"}>{t("在首页修改需求", "Edit brief on home")}</Link>}
          <button type="button" onClick={replan} disabled={!draft.trim() || !allowed || loadingDraft}
            className={changed || failed || !canRun ? "primary" : "outline"}><Icon name="refresh" />{!planning || blocked.length ? t("重新生成", "Generate again") : strings.retryPlanning}</button>
        </div>
      </div>}
      {summary?.running && <Link className="outline" href={projectLink(projectId, "agent")}>{t("查看正在进行的任务", "See running tasks")}</Link>}
      {engineControls && !pending && <div className="cr-engine">{engineControls}
        {engineChanged && <p role="status">{t("请先保存引擎偏好，再重新规划。", "Save the engine preference, then replan.")}</p>}
      </div>}
    </aside>
  </div>;
}
