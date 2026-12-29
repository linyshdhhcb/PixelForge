import { formatMessage } from "../../../shared/i18n/locale";
import type { CorrectionReason } from "../../../../src/contracts/submission-diagnostics";
import type { WorkspaceSummary, Variant } from "../types";

export const eventCopy: Record<string, { label: [string, string]; icon: string }> = {
  "plan.confirmed": { label: ["已确认生产范围", "Production scope confirmed"], icon: "list-check" },
  "slot.correcting": { label: ["Agent 正在自动修正", "Agent correcting draft"], icon: "refresh" },
  "slot.corrected": { label: ["修正已通过校验", "Correction validated"], icon: "check-round" },
  "slot.loop_adjusted": { label: ["已调整动画循环接缝", "Loop transition adjusted"], icon: "refresh" },
  "slot.reviewing": { label: ["Agent 正在检查渲染效果", "Agent reviewing the render"], icon: "shield" },
  "slot.refining": { label: ["Agent 正在根据预览局部修订", "Agent refining the preview"], icon: "sparkles" },
  "slot.refined": { label: ["局部修订已通过校验", "Refinement validated"], icon: "check-round" },
  "slot.review_kept": { label: ["评审完成，保留原稿", "Review complete, original kept"], icon: "shield" },
  "slot.review_unavailable": { label: ["看图评审不可用，保留原稿", "Visual review unavailable, original kept"], icon: "alert" },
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

export type Activity = WorkspaceSummary["events"][number];
const reasons: Record<CorrectionReason, [string, string]> = {
  points: ["多边形顶点数量", "polygon vertex count"],
  shapes: ["部件形状数量", "shape count"],
  loop: ["循环接缝跳变", "loop discontinuity"],
  bounds: ["画面越界", "out-of-bounds geometry"],
  timing: ["帧时序", "frame timing"],
  motion: ["动作轨迹", "motion path"],
  truncated: ["配方不完整", "incomplete recipe"],
  structure: ["配方结构", "recipe structure"],
};

const reviewReasons: Record<string,[string,string]> = {
  no_reviewer: ["未配置可用的看图模型", "No visual reviewer configured"],
  no_change: ["无需修改", "No change needed"],
  quota: ["评审额度已用完", "Review budget exhausted"],
  timeout: ["评审超时，未重复发送", "Review timed out, no duplicate request"],
  unconfirmed: ["评审结果待核实", "Review outcome unknown"],
  invalid_patch: ["评审内容未通过校验", "Review failed validation"],
  no_gain: ["没有足够的改善证据", "Insufficient evidence of improvement"],
  protected: ["未通过保护区或效果校验", "Protection or quality check failed"],
  replaced: ["已采用局部修订", "Local edit adopted"],
  interrupted: ["评审中断，已恢复原稿", "Review interrupted, original recovered"],
  trial_failed: ["试绘未通过质检", "Trial failed validation"],
};
const defects: Record<string,[string,string]> = {
  lost_reflection: ["材质反光", "Highlights"], obstruction: ["轮廓遮挡", "Occlusion"],
  small_motion: ["动作幅度", "Motion range"], loop_jump: ["循环接缝", "Loop seam"],
  uneven_timing: ["节奏", "Pacing"], other: ["局部细节", "Detail"],
};
export function reviewLabel(info: { status: string; reason: string; elapsedMs: number; defect?: string; frame?: number; endFrame?: number },
    t: (zh: string, en: string) => string) {
  const text = info.status === "applied" ? t("模型看图评审通过", "Model visual review passed") :
    info.status === "kept" ? t("模型看图后保留原稿", "Model visual review kept original") : t("仅完成技术质检", "Technical checks only");
  const reason = Object.hasOwn(reviewReasons, info.reason) ? t(...reviewReasons[info.reason]) : "";
  const defect = info.defect && Object.hasOwn(defects, info.defect) ? t(...defects[info.defect]) : "";
  const scope = info.frame && info.endFrame && info.endFrame > 1 ?
    formatMessage(t("第 {0} 至 {1} 帧", "Frames {0} to {1}"), info.frame, info.endFrame) : "";
  const time = info.elapsedMs > 0 ? Math.ceil(info.elapsedMs / 100) / 10 : 0;
  return [text, reason, defect, scope, time ? formatMessage(t("{0} 秒", "{0}s"), time) : ""].filter(Boolean).join(" · ");
}

export function activityLabel(event: Activity, t: (zh: string, en: string) => string) {
  const entry = eventCopy[event.kind];
  if (!entry?.label) return t("生产进度已更新", "Production progress updated");
  const label = t(...entry.label);
  const detail = event.details as { reviewReason?: string; elapsedMs?: number } | null;
  if (detail?.reviewReason && ["slot.review_kept", "slot.review_unavailable", "slot.refined"].includes(event.kind)) {
    return reviewLabel({ ...detail, status: event.kind === "slot.refined" ? "applied" : event.kind === "slot.review_kept" ? "kept" : "unavailable",
      reason: detail.reviewReason, elapsedMs: detail.elapsedMs ?? 0 }, t);
  }
  if (event.kind !== "slot.correcting" && event.kind !== "slot.corrected") return label;
  const details = event.details as { round?: number; reason?: CorrectionReason } | null;
  if (!details?.round || !Number.isSafeInteger(details.round) || details.round < 1) return label;
  const reason = details.reason && Object.hasOwn(reasons, details.reason) ? reasons[details.reason] : reasons.structure;
  return [label, formatMessage(t("第 {0} 次", "attempt {0}"), details.round), t(...reason)].join(" · ");
}

export function matches(event: Activity, item: Variant) {
  return event.slotId === item.slot.id && (!event.jobId || event.jobId === item.runId);
}
