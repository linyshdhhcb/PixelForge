// Only schema field names and array offsets may leave the model session.
const fields = new Set(("root frames parts ops changes replacements operation index points x y x2 y2 w h op color " +
  "dx dy hidden part name durationMs beat pivot bones joints poses keyframes layers states tiles sockets anchors " +
  "angle scale rotation parent id key duration positions offset width height drawing variant materials layout").split(" "));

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
  "aseprite_frame_needs_transparency", "aseprite_artwork_is_empty", "aseprite_pose_outside_canvas", "aseprite_primary_motion_flat"] as const;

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
