// Only schema field names and array offsets may leave the model session.
const fields = new Set(("root frames parts ops changes replacements operation index points x y x2 y2 w h op color " +
  "dx dy hidden part name durationMs beat pivot bones joints poses keyframes layers states tiles sockets anchors " +
  "angle scale rotation parent id key duration positions offset width height drawing variant materials layout shapes motion atMs").split(" "));

export function diagnosticPath(segments: readonly PropertyKey[]) {
  return segments.slice(0, 20).map(segment => {
    const text = String(segment);
    return fields.has(text) || /^\d{1,7}$/.test(text) ? text : "*";
  }).join(".") || "root";
}

export const submissionFailures = ["no_submission", "invalid_submission", "provider_error", "run_limit", "tool_error"] as const;
export type SubmissionFailure = typeof submissionFailures[number];
export type SubmissionIssue = { path: string; code: string; reason?: string; frameIndex?: number; operationIndex?: number };
export const drawingReasons = ["outside_canvas", "invalid_operation", "invalid_index", "motion_part_missing", "motion_part_still",
  "wing_pose_too_closed", "unknown_part", "duplicate_part", "invalid_frame_count", "animation_frames_must_move",
  "aseprite_frame_needs_transparency", "aseprite_artwork_is_empty", "aseprite_pose_outside_canvas", "aseprite_primary_motion_flat",
  "loop_seam_jump"] as const;

// Never forward validator messages or model-supplied identifiers to the workbench.
export function correctionReason(issues: readonly SubmissionIssue[]) {
  for (const issue of issues) {
    if (issue.reason === "loop_seam_jump") return "loop";
    if (issue.reason === "outside_canvas" || issue.reason === "aseprite_pose_outside_canvas") return "bounds";
    if (issue.path.endsWith(".points")) return "points";
    if (issue.path.endsWith(".shapes") || issue.path.endsWith(".ops")) return "shapes";
    if (issue.path.includes("durationMs") || issue.path.includes("atMs")) return "timing";
    if (issue.path.includes("motion") || issue.reason?.includes("motion") || issue.reason === "animation_frames_must_move") return "motion";
    if (issue.code === "truncated_arguments") return "truncated";
  }
  return "structure";
}

export type CorrectionReason = ReturnType<typeof correctionReason>;
export type DrawingProgress =
  | { kind: "slot.correcting" | "slot.corrected"; round: number; reason: CorrectionReason }
  | { kind: "slot.reviewing" | "slot.refining" | "slot.refined" | "slot.review_kept" | "slot.review_unavailable" | "slot.loop_adjusted"; reviewReason?: string; elapsedMs?: number;
      part?: string; frame?: number; endFrame?: number; defect?: string };

export function submissionIssue(segments: readonly PropertyKey[], code: string, params?: Record<string, unknown>): SubmissionIssue {
  const path = diagnosticPath(segments);
  const frame = path.match(/(?:^|\.)(?:frames|keyframes)\.(\d+)(?:\.|$)/);
  const op = path.match(/(?:^|\.)ops\.(\d+)(?:\.|$)/);
  const reason = drawingReasons.find(item => item === params?.drawingReason);
  const frameIndex = frame ? Number(frame[1]) : params?.frameIndex;
  const operationIndex = op ? Number(op[1]) : params?.operationIndex;
  return { path, code, ...(reason && { reason }),
    ...(typeof frameIndex === "number" && Number.isSafeInteger(frameIndex) && { frameIndex }),
    ...(typeof operationIndex === "number" && Number.isSafeInteger(operationIndex) && { operationIndex }) };
}
