// All offsets refer to the start of a frame. Include the end boundary so the
// exact terminal hold survives conversion to a format with a coarser clock.
export function animationClock(holds: readonly number[]) {
  let elapsed = 0;
  const boundaries = [0];
  for (const ms of holds) {
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 65535) throw new RangeError("invalid_frame_duration");
    boundaries.push((elapsed += ms));
  }
  const gif = boundaries.map((ms) => Math.round(ms / 10) * 10);
  const shortFrame = holds.findIndex((ms) => ms < 10);
  return {
    boundaries,
    totalMs: elapsed,
    shortFrame,
    delays: shortFrame < 0 ? holds.map((_, i) => gif[i + 1]! - gif[i]!) : null,
    errorMs: shortFrame < 0 ? boundaries.map((ms, i) => gif[i]! - ms) : null,
  };
}
