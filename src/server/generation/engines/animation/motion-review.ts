import type { MotionStudy } from "@/agent/motion-studies";
import { DrawingFieldError } from "../pixelbolt/drawing-validation";

// Eight-connected distance to the nearest pixel supplied by the rest of the sprite.
// Two raster passes keep this linear even on a full sheet of detailed poses.
function wingReach(full: Uint8Array, rest: Uint8Array, size: number) {
  const distances = new Uint16Array(size * size).fill(size * 2);
  let hasBody = false, left = size, right = -1, top = size, bottom = -1;
  for (let i = 0; i < distances.length; i++) {
    if (full[i * 4 + 3]) {
      const x = i % size, y = Math.floor(i / size);
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (rest[i * 4 + 3]) { distances[i] = 0; hasBody = true; }
  }
  for (const direction of [1, -1]) {
    for (let step = 0; step < distances.length; step++) {
      const i = direction === 1 ? step : distances.length - step - 1;
      const x = i % size, row = i - direction * size;
      if (x - direction >= 0 && x - direction < size)
        distances[i] = Math.min(distances[i]!, 1 + distances[i - direction]!);
      if (row < 0 || row >= distances.length) continue;
      for (let dx = -1; dx <= 1; dx++)
        if (x + dx >= 0 && x + dx < size) distances[i] = Math.min(distances[i]!, 1 + distances[row + dx]!);
    }
  }
  let reach = 0;
  if (hasBody) for (let i = 0; i < distances.length; i++) {
    if (full[i * 4 + 3]) reach = Math.max(reach, distances[i]!);
  }
  return { reach, minimum: Math.max(1, Math.ceil(Math.max(right - left + 1, bottom - top + 1) / 6)) };
}

// Freeze only the driver at its first pose, with all other parts still in the current pose.
// Identical images then mean that the proposed articulation didn't change a visible pixel.
export function checkPrimaryMotion(study: MotionStudy, size: number, full: Uint8Array[],
  matched: boolean, compare: (frame: number, mode: "without" | "frozen") => Uint8Array) {
  if (!matched) throw new DrawingFieldError(["parts"], "motion_part_missing",
    "Identify and draw the action-bearing part with a name containing " + study.parts.join(" / ") + ".");
  let changed = false, extended = false, peak = 0;
  for (const [i, frame] of full.entries()) {
    let without: Uint8Array | undefined;
    if (i && !changed) {
      const frozen = compare(i, "frozen");
      if (study.check === "visible-change") changed = !Buffer.from(frame).equals(frozen);
      else if (!Buffer.from(frame).equals(frozen)) {
        // Recolouring a stationary wing or hand cannot demonstrate articulation.
        without = compare(i, "without");
        const pixels = (data: Uint8Array) => new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
        const rest = pixels(without), first = pixels(frozen);
        changed = pixels(frame).some((value, cell) => (value !== rest[cell]) !== (first[cell] !== rest[cell]));
      }
    }
    if (study.check === "wing-extension" && !extended) {
      const { reach, minimum } = wingReach(frame, without ?? compare(i, "without"), size);
      peak = Math.max(reach, peak);
      extended = reach >= minimum;
    }
    if (changed && (extended || study.check !== "wing-extension")) return;
  }
  if (!changed) throw new DrawingFieldError(["frames"], "motion_part_still",
    "The primary part remains visually unchanged or lacks the requested articulation. Redraw or articulate the " +
    study.parts.join("/") + " in a visible key pose. Keep the other geometry.");
  throw new DrawingFieldError(["frames"], "wing_pose_too_closed",
    `Peak exposed wing reach was ${peak}px. Extend the open wing beyond the torso in a key pose, then fold it back.`);
}
