import { DomainFailure } from "../../../errors";

export const loopInstruction = "Design a periodic cycle. Leave a normal interval between the final key and time zero for every moving layer. The last frame should lead into the first with the same travel and cadence as its neighbors. Do not duplicate the first frame or reset the pose abruptly.";

// Compare the closing transition to this clip's own motion, at native resolution.
// Count changed visible pixels (ignore RGB under zero alpha) and displacement of
// the opacity centroid. The latter also catches a small subject teleporting.
export function loopContinuity(frames: readonly Uint8Array[], size: number) {
  if (frames.length < 4) return;
  const centers = frames.map(pixels => {
    let x = 0, y = 0, area = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const a = pixels[i + 3]! / 255;
      x += a * ((i / 4) % size);
      y += a * Math.floor(i / 4 / size);
      area += a;
    }
    return { x: x / (area || 1), y: y / (area || 1), area };
  });
  const distances: number[] = [], changes: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    const j = (i + 1) % frames.length;
    const a = frames[i]!, b = frames[j]!;
    const p = centers[i]!, q = centers[j]!;
    let changed = 0;
    for (let k = 0; k < a.length; k += 4) {
      if (a[k+3] !== b[k+3] || (a[k+3] && (a[k] !== b[k] || a[k+1] !== b[k+1] || a[k+2] !== b[k+2]))) changed++;
    }
    changes.push(changed);
    distances.push(p.area && q.area ? Math.hypot(p.x - q.x, p.y - q.y) : 0);
  }
  const seam = changes.pop()!, travel = distances.pop()!;
  function range(values: number[]) {
    // Deliberate holds must not turn every nonzero step into a jump.
    const moving = values.filter(v => v > 0).sort((a,b) => a - b);
    return { typical: moving[Math.floor(moving.length / 2)] ?? 0, high: moving[Math.floor((moving.length - 1) * .9)] ?? 0 };
  }
  const pixels = range(changes), motion = range(distances);
  const area = Math.max(centers[0]!.area, centers.at(-1)!.area);
  const pixelJump = seam > Math.max(4, area * .10, pixels.typical * 2.25, pixels.high * 1.15);
  const teleport = travel > Math.max(2, motion.typical * 3, motion.high * 1.5);
  return { seam, median: pixels.typical, travel, jump: pixelJump || teleport };
}

export function checkLoop(frames: readonly Uint8Array[], size: number) {
  const result = loopContinuity(frames, size);
  if (result?.jump) {
    throw new DomainFailure("validation_failed",
      `The last-to-first transition changes ${result.seam} pixels (typical step ${result.median}) and moves the center ${result.travel.toFixed(1)} px. ` +
      "Repair the return arc, layer offsets and visibility before the first pose. Keep the original frame budget and loop playback.",
      { reason: "loop_seam_jump" });
  }
  return result;
}
