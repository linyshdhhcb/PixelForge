import { animationClock } from "@/lib/media/animation-clock";
import { DomainFailure } from "../../../errors";
export const rejectMotion = (reason: string, hint: string): never => {
  throw new DomainFailure("validation_failed", hint, { reason });
};

// Visual distance ignores invisible RGB. Store both absolute and normalized
// differences: a small moving feature should not disappear into a large mount.
export function transition(a: Uint8Array, b: Uint8Array, n: number, ms: number) {
  let ax = 0,
    ay = 0,
    bx = 0,
    by = 0,
    old = 0,
    next = 0,
    mask = 0,
    changed = 0,
    union = 0;
  for (let j = 0; j < a.length; j += 4) {
    const p = a[j + 3]!,
      q = b[j + 3]!;
    if (!p && !q) continue;
    const x = (j / 4) % n,
      y = Math.floor(j / (4 * n));
    union++;
    if (p) {
      ax += x;
      ay += y;
      old++;
    }
    if (q) {
      bx += x;
      by += y;
      next++;
    }
    if (!p !== !q) mask++;
    if (p !== q || a[j] !== b[j] || a[j + 1] !== b[j + 1] || a[j + 2] !== b[j + 2]) changed++;
  }
  const dx = old && next ? bx / next - ax / old : 0,
    dy = old && next ? by / next - ay / old : 0;
  const distance = Math.hypot(dx, dy);
  return { mask, changed, union, ratio: mask / (union || 1), distance, speed: (distance * 1000) / ms, dx, dy };
}
export function motionTrace(frames: readonly Uint8Array[], size: number, ms: readonly number[], loop: boolean) {
  if (frames.length !== ms.length || frames.length < 2 || frames.some((f) => f.length !== size * size * 4))
    throw new RangeError("invalid_motion_frames");
  const steps = frames.slice(0, -1).map((frame, i) => transition(frame, frames[i + 1]!, size, ms[i]!));
  const end = transition(frames.at(-1)!, frames[0]!, size, ms.at(-1)!);
  const q = (values: number[]) => {
    const moving = values.filter((v) => v > 0).sort((a, b) => a - b);
    return moving[Math.floor((moving.length - 1) * 0.9)] ?? 0;
  };
  const typical = {
    maskRatio: q(steps.map((s) => s.ratio)),
    speed: q(steps.map((s) => s.speed)),
    distance: q(steps.map((s) => s.distance)),
  };
  const jump =
    loop &&
    frames.length >= 4 &&
    ((end.distance > Math.max(2, typical.distance * 1.8) && end.speed > typical.speed * 1.7) ||
      (end.mask >= 5 && end.ratio > Math.max(0.18, typical.maskRatio * 2.2)) ||
      (end.distance > 1 && end.speed > Math.max(45, typical.speed * 3.5)));
  return {
    changed: steps.filter((s) => s.changed > 0).length,
    maskSteps: steps.filter((s) => s.mask > 0).length,
    peak: Math.max(...steps.map((s) => s.distance)),
    sameEnds: !end.changed,
    jump,
    ...(loop && { closing: end, internalP90: typical }),
  };
}
export function timing(holds: number[]) {
  const clock = animationClock(holds);
  if (!clock.delays)
    rejectMotion(
      "frame_below_gif_precision",
      "Frame " +
        (clock.shortFrame + 1) +
        " must last at least 10 ms for GIF. Use fewer samples in this interval or extend it.",
    );
  return clock;
}
