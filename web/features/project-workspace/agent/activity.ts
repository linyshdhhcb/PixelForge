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

export function activityLabel(event: Activity, t: (zh: string, en: string) => string) {
  const entry = eventCopy[event.kind];
  if (!entry?.label) return t("生产进度已更新", "Production progress updated");
  const label = t(...entry.label);
  if (event.kind !== "slot.correcting" && event.kind !== "slot.corrected") return label;
  const details = event.details as { round?: number; reason?: CorrectionReason } | null;
  if (!details?.round || !Number.isSafeInteger(details.round) || details.round < 1) return label;
  const reason = details.reason && Object.hasOwn(reasons, details.reason) ? reasons[details.reason] : reasons.structure;
  return [label, t(`第 ${details.round} 次`, `attempt ${details.round}`), t(...reason)].join(" · ");
}

export function matches(event: Activity, item: Variant) {
  return event.slotId === item.slot.id && (!event.jobId || event.jobId === item.runId);
}
