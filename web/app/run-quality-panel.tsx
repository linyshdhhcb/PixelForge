"use client";

import { useState } from "react";
import type { QualityReport as Report, RepairPlanView as Draft } from "../../src/contracts/library-view";
import { api, post } from "./workspace-api";
import { useWorkspace } from "./workspace-shell";

type RunRef = { jobId: string; statusUrl: string };

const labels = {
  "zh-CN": {
    inspect: "查看覆盖质检", clear: "未发现阻断问题", preview: "查看修复范围", confirm: "确认并开始修复",
    waiting: "处理中…", failure: "无法完成操作，请确认任务和所选槽位仍可修复。",
    affected: "将更新的槽位", modelRuns: "模型调用上限", charge: "上次模型调用可能已计费。确认继续？",
    missing_variant: "缺少必需变体", blocked_variant: "该变体受到计划或引擎约束", generation_failed: "生成失败",
    revision_not_approved: "修订待审核", missing_or_invalid_files: "产物文件缺失或校验失败",
    broken_revision_reference: "依赖修订缺失", material_license_required: "素材许可待确认",
    frame_outside_canvas: "帧超出画布", invalid_frame_time: "帧时长无效",
    direction_continuity: "多方向轮廓面积或接地位置偏差较大",
  },
  en: {
    inspect: "Inspect coverage", clear: "No blocking findings", preview: "Review repair scope", confirm: "Confirm repair",
    waiting: "Working…", failure: "Could not complete the action. Check that these variants can be repaired.",
    affected: "Affected variants", modelRuns: "Maximum model calls", charge: "A previous model call may have been billed. Continue?",
    missing_variant: "Required variant is missing", blocked_variant: "Blocked by a plan or engine constraint", generation_failed: "Generation failed",
    revision_not_approved: "Revision requires approval", missing_or_invalid_files: "Missing or invalid output files",
    broken_revision_reference: "Missing dependency revision", material_license_required: "Material license requires approval",
    frame_outside_canvas: "Frame outside canvas", invalid_frame_time: "Invalid frame duration",
    direction_continuity: "Facing has a large silhouette or ground-anchor deviation",
  },
} as const;

export function RunQualityPanel({ url, onRepair }: { url: string; onRepair: (run: RunRef, planId: string) => void }) {
  const { locale } = useWorkspace();
  const t = labels[locale];
  const [report, setReport] = useState<Report>();
  const [selected, setSelected] = useState<string[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const repaired = new Set(report?.findings.filter(finding => finding.code === "blocked_variant" || finding.code === "material_license_required").map(finding => finding.slotId));
  const repairable = new Set(report?.findings.filter(finding => finding.severity === "blocking" &&
    !repaired.has(finding.slotId)).map(finding => finding.slotId));

  async function execute(action: "inspect" | "preview" | "confirm") {
    if (busy) return;
    if (action === "confirm" && draft?.requiresChargeConfirmation && !window.confirm(t.charge)) return;
    setBusy(true);
    setFailed(false);
    try {
      if (action === "inspect") {
        setReport(await api<Report>(`${url}/qa`));
        setSelected([]);
        setDraft(undefined);
      } else if (action === "preview") {
        setDraft(await post<Draft>(`${url}/repair-plan`, { slotIds: selected }));
        setKey(crypto.randomUUID());
      } else if (draft) {
        const result = await post<RunRef>(`${url}/repairs`,
          { slotIds: selected, acknowledgePossibleCharge: draft.requiresChargeConfirmation }, key);
        onRepair(result, draft.submission.planId);
      }
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }

  return <section className="pf-quality-summary" aria-label={t.inspect}>
    <div className="pf-stage-actions"><button className="outline" type="button" disabled={busy} onClick={() => void execute("inspect")}>{t.inspect}</button></div>
    {busy && <p role="status">{t.waiting}</p>}
    {failed && <p className="error" role="alert">{t.failure}</p>}
    {report && (report.findings.length ? <ul className="pf-run-slots">{[...new Set(report.findings.map(finding => finding.slotId))].map(id => <li key={id}>
      <div><strong>{report.slots.find(slot => slot.id === id)?.label ?? id}</strong>
        {report.findings.filter(item => item.slotId === id).map((item, index) => <small key={index}>
          {t[item.code as keyof typeof t] ?? item.code} · {item.profile}
        </small>)}</div>
      {repairable.has(id) && <input aria-label={id} type="checkbox" checked={selected.includes(id)} disabled={busy} onChange={event => {
        setSelected(previous => event.target.checked ? [...previous, id] : previous.filter(item => item !== id));
        setDraft(undefined);
      }} />}
    </li>)}</ul> : <p>{t.clear}</p>)}
    {repairable.size > 0 && <div className="pf-stage-actions">
      <button className="outline" type="button" disabled={busy || selected.length === 0} onClick={() => void execute("preview")}>{t.preview}</button>
    </div>}
    {draft && <div>
      <p>{t.affected} {draft.affected.join(" · ")}</p>
      <p>{t.modelRuns} {draft.budget.maxModelRuns}</p>
      <button className="primary" type="button" disabled={busy} onClick={() => void execute("confirm")}>{t.confirm}</button>
    </div>}
  </section>;
}
