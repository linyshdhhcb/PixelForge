"use client";
import { defineCopy } from "../../../shared/i18n/locale";

import { useRef, useState } from "react";
import type { RepairPlanView } from "../../../../src/contracts/library-view";
import type { copy } from "../../../shared/copy/prop-copy";
import { StudioIcon } from "../../../shared/ui/studio-icon";
import type { Inspection, RunRef } from "../asset-detail";
import type { Slot } from "../production/run-types";
import type { StudioCopy } from "../../../shared/copy/studio-copy";
import { post } from "../../../shared/api-client";

const labels = defineCopy({
  "zh-CN": {
    clear: "未发现阻断问题", preview: "修复此变体", confirm: "确认并开始修复",
    waiting: "处理中…", failure: "无法完成操作，请确认该变体仍可修复。",
    affected: "将更新的变体", modelRuns: "模型调用上限", charge: "上次模型调用可能已计费。确认继续？",
    missing_variant: "缺少必需变体", blocked_variant: "该变体受到计划或引擎约束", generation_failed: "生成失败",
    revision_not_approved: "修订待审核", missing_or_invalid_files: "产物文件缺失或校验失败",
    broken_revision_reference: "依赖修订缺失", material_license_required: "素材许可待确认",
    frame_outside_canvas: "帧超出画布", invalid_frame_time: "帧时长无效",
    direction_continuity: "多方向轮廓面积或接地位置偏差较大", seam: "瓦片接缝不连续",
  },
  en: {
    clear: "No blocking findings", preview: "Repair this variant", confirm: "Confirm repair",
    waiting: "Working…", failure: "Could not complete the action. Check that this variant can still be repaired.",
    affected: "Affected variants", modelRuns: "Maximum model calls", charge: "A previous model call may have been billed. Continue?",
    missing_variant: "Required variant is missing", blocked_variant: "Blocked by a plan or engine constraint", generation_failed: "Generation failed",
    revision_not_approved: "Revision requires approval", missing_or_invalid_files: "Missing or invalid output files",
    broken_revision_reference: "Missing dependency revision", material_license_required: "Material license requires approval",
    frame_outside_canvas: "Frame outside canvas", invalid_frame_time: "Invalid frame duration",
    direction_continuity: "Facing has a large silhouette or ground-anchor deviation", seam: "Tile seam does not align",
  },
});

export function RunQualityDetail({ slot, quality, runUrl, refresh, onRepair, active, t, ui }: {
  slot: Slot; quality: Inspection; runUrl?: string; refresh: () => void; onRepair: (run: RunRef, planId: string) => void;
  active: boolean; t: (typeof copy)[keyof typeof copy]; ui: StudioCopy;
}) {
  const strings = labels[ui.locale];
  const [draft, setDraft] = useState<RepairPlanView>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const key = useRef<string>(null);
  const findings = quality.report?.findings.filter(finding => finding.slotId === slot.id) ?? [];
  const coverage = quality.report?.slots.find(item => item.id === slot.id);
  const repairable = !!runUrl && !active && findings.some(item => item.severity === "blocking") &&
    !findings.some(item => item.code === "blocked_variant" || item.code === "material_license_required");
  const shortIssue = (error: unknown) => {
    const reason = (error as { details?: { reason?: string } } | null)?.details?.reason;
    if (reason === "horizontal_autotile_seam" || reason === "vertical_autotile_seam") return strings.seam;
    return reason ? t.mapIssues[reason as keyof typeof t.mapIssues] : undefined;
  };

  async function execute() {
    if (busy || !runUrl) return;
    if (draft?.requiresChargeConfirmation && !window.confirm(strings.charge)) return;
    setBusy(true);
    setFailed(false);
    try {
      if (draft) {
        const result = await post<RunRef>(`${runUrl}/repairs`, {
          slotIds: [slot.id], acknowledgePossibleCharge: draft.requiresChargeConfirmation,
        }, key.current ?? undefined);
        onRepair(result, draft.submission.planId);
      } else {
        const next = await post<RepairPlanView>(`${runUrl}/repair-plan`, { slotIds: [slot.id] });
        key.current = crypto.randomUUID();
        setDraft(next);
      }
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <div className="pf-detail-divider pf-detail-quality">
    {findings.length > 0 ? <ul className="pf-detail-notes">{findings.map((item, i) =>
      <li key={item.code + i} data-tone={item.severity === "blocking" ? "warning" : "neutral"}><StudioIcon name="alert" />
        {shortIssue(item.evidence) ?? strings[item.code as keyof typeof strings] ?? item.code}
      </li>)}</ul> : slot.error ? <p className="error">{shortIssue(slot.error) ?? t.slotFailed}</p>
      : coverage?.state === "passed" ? <p data-tone="good"><StudioIcon name="check" />{strings.clear}</p>
      : <p className="pf-detail-muted">{active ? ui.qualityPending : quality.failed ? ui.qualityUnavailable :
        runUrl && !quality.report ? ui.checkingQuality : slot.artifact ? ui.availableOutput : ui.runNotStarted}</p>}
    {quality.failed && <button className="outline" type="button" onClick={refresh}>{ui.tryAgain}</button>}
    {repairable && <div className="pf-detail-actions">
      {draft && <div className="pf-detail-repair-scope">
        <p>{strings.affected} {draft.affected.length}</p><p>{strings.modelRuns} {draft.budget.maxModelRuns}</p>
      </div>}
      <button className={draft ? "primary" : "outline"} type="button" disabled={busy} onClick={() => void execute()}>
        <StudioIcon name="edit" />{busy ? strings.waiting : draft ? strings.confirm : strings.preview}
      </button>
      {draft && <button className="outline" type="button" disabled={busy} onClick={() => setDraft(undefined)}>{ui.dismiss}</button>}
    </div>}
    {failed && <p className="error" role="alert">{strings.failure}</p>}
  </div>;
}
