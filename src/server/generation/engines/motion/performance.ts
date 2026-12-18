import { z } from "zod";
import { Slug } from "@/contracts/common";
import type { AssetSpec } from "@/contracts/asset-plan";
import { clipPlayback } from "@/domain/production/animation-playback";
import { motionTrace, timing, rejectMotion, transition } from "./timeline";
const Name = Slug.max(24);
export const Performance = z.strictObject({
  driver: Name,
  fixed: z.array(Name).max(10),
  principles: z
    .array(z.enum(["suspension", "compression", "strike", "gait", "growth", "turn", "pulse", "articulation", "flow"]))
    .min(1)
    .max(9),
  followers: z.array(z.strictObject({ part: Name, after: Name, delayMs: z.int().min(0).max(60000) })).max(9),
  events: z
    .array(z.strictObject({ part: Name, key: z.int().nonnegative(), kind: Name }))
    .min(1)
    .max(64),
  end: z.enum(["cycle", "periodic-flash", "cycle-hold", "hold", "handoff", "clear"]),
});
export type Performance = z.infer<typeof Performance>;
export const direction = [
  "Author performance before detailing each moving clip. driver names the visible physical action, never incidental sparks or a cast shadow. fixed lists only fully stationary parts. Give body parts stable short lowercase hyphenated names. principles combine suspension, compression, strike, gait, growth, turn, pulse, articulation and flow as appropriate. followers names each secondary part, its causal part (after) and intended delayMs. Physically realize the delay. Record key events as {part,key,kind} with zero-based key index and a short lowercase label. End with cycle for continuous motion, periodic-flash only for deliberate repetitive flashes, cycle-hold for a designed pause, hold for a completed one-shot, handoff for a segment, clear for disappearance.",
  "Animate a clear silhouette at game size. Place distinct preparatory, extreme, passing and settle poses. Use spacing and unequal durations for weight, anticipation, fast contact and follow-through. Design the number of frames around the actual travel and rhythm. Every frame including the last needs at least 10 ms. Do not add generic pauses. No duplicate loop endpoint. A requested one-shot flash has one luminous peak then extinguishes and stays off. Do not translate or brighten the whole sprite to fake articulation.",
  "Keep fixed supports immobile. Suspended parts pivot at the joint, swing past center and reverse with delayed reflected light. Compression changes silhouette and fold spacing, with attached mechanisms reacting after pressure. For concentric turns, actually rotate independent rings at different rates using asymmetric markings so rotation can be seen. Maintain a stable axis. For gait use two separate feet. Alternate weight with at least one clearly different contact key per foot and record each as kind contact. Keep straps connected. For growth progress through the entire lifecycle by redrawing local masses and finish in its true terminal state, never reset. Apply only relevant instructions.",
].join("\n");
export type Track = { name: string; parent?: string; pivot?: { x: number; y: number } };
export function performanceReport(
  spec: AssetSpec,
  performance: Performance,
  parts: Track[],
  frames: Uint8Array[],
  holds: number[],
  keys: number[],
  redraws: string[][],
  layer: (name: string) => Uint8Array[],
) {
  const { driver, fixed, events, followers, principles, end } = performance;
  const loop = clipPlayback(spec) === "loop";
  const clock = timing(holds);
  const names = parts.map((p) => p.name);
  const requirePart = (id: string) => {
    if (!names.includes(id))
      rejectMotion("unknown_motion_part", "Use a declared part for " + id + ". Existing parts: " + names.join(", "));
  };
  requirePart(driver);
  if (fixed.includes(driver) || new Set(fixed).size !== fixed.length)
    rejectMotion("motion_fixed_driver", "Only list stationary parts once in fixed. Exclude the driver.");
  if (loop !== ["cycle", "periodic-flash", "cycle-hold"].includes(end))
    rejectMotion("motion_wrong_end", "End must match " + clipPlayback(spec) + " playback.");
  const eventTimes = events.map((e) => {
    requirePart(e.part);
    const frame = keys[e.key];
    if (frame === undefined)
      return rejectMotion("event_outside_motion", "Use zero-based key indexes from 0 to " + (keys.length - 1) + ".");
    return { ...e, frame, atMs: clock.boundaries[frame]!, gifErrorMs: clock.errorMs![frame]! };
  });
  const traces = new Map<string, ReturnType<typeof motionTrace>>();
  const trace = (name: string) => {
    requirePart(name);
    if (!traces.has(name)) traces.set(name, motionTrace(layer(name), spec.size, holds, loop));
    return traces.get(name)!;
  };
  const drift = fixed.map((part) => {
    const [first, ...rest] = layerFor(part);
    const pixels = Math.max(0, ...rest.map((f) => transition(first!, f, spec.size, 1).distance));
    if (pixels > 1.00001)
      rejectMotion(
        "motion_anchor_drift",
        "Fixed part " +
          part +
          " moves by " +
          pixels.toFixed(2) +
          " px. Detach it from moving parents or lock its transform.",
      );
    return { part, pixels };
  });
  function layerFor(name: string) {
    requirePart(name);
    return layer(name);
  }
  const driverFrames = layerFor(driver);
  const visible = driverFrames.map((plane, i) => {
    const out = new Uint8Array(plane.length);
    for (let k = 0; k < plane.length; k += 4) {
      if (
        plane[k + 3] &&
        plane[k] === frames[i]![k] &&
        plane[k + 1] === frames[i]![k + 1] &&
        plane[k + 2] === frames[i]![k + 2] &&
        plane[k + 3] === frames[i]![k + 3]
      )
        out.set(plane.subarray(k, k + 4), k);
    }
    return out;
  });
  if (!motionTrace(visible, spec.size, holds, loop).changed)
    rejectMotion("motion_driver_occluded", "Keep the primary motion of " + driver + " visible after layer overlap.");
  const main = motionTrace(driverFrames, spec.size, holds, loop);
  traces.set(driver, main);
  const full = motionTrace(frames, spec.size, holds, loop);
  if (!principles.some((p) => p === "flow" || p === "pulse")) {
    const normalized = frames.map((frame) => {
      let left = spec.size,
        top = spec.size;
      for (let k = 0; k < frame.length; k += 4)
        if (frame[k + 3]) {
          left = Math.min(left, (k / 4) % spec.size);
          top = Math.min(top, Math.floor(k / (4 * spec.size)));
        }
      const mask = Buffer.alloc(frame.length / 4);
      for (let k = 0; k < frame.length; k += 4) if (frame[k + 3]) mask[k / 4 - left - top * spec.size] = 1;
      return mask;
    });
    if (normalized.every((mask) => mask.equals(normalized[0]!)) && full.peak > 0)
      rejectMotion(
        "motion_rigid_translation",
        "The silhouette only translates. Animate separate joints or redraw the moving form.",
      );
  }
  if (
    !full.changed ||
    !main.changed ||
    (!main.maskSteps && !principles.some((p) => p === "pulse" || p === "turn" || p === "flow"))
  )
    rejectMotion(
      "motion_driver_static",
      "Redraw or articulate " +
        driver +
        " visibly. Secondary lights and color changes alone cannot perform the action.",
    );
  for (const f of followers) {
    requirePart(f.after);
    if (f.part === f.after || f.delayMs >= clock.totalMs || !trace(f.part).changed)
      rejectMotion(
        "motion_phase_invalid",
        "Give " + f.part + " a visible secondary action after " + f.after + " inside the duration.",
      );
  }
  if (loop && full.sameEnds && end === "cycle")
    rejectMotion(
      "motion_duplicate_seam",
      "Stop one motion step before frame zero. Do not repeat its pixels as the last frame.",
    );
  if (loop && end !== "periodic-flash" && (main.jump || full.jump))
    rejectMotion(
      "motion_return_jump",
      "Even out the return interval on " +
        driver +
        ". Check layer travel, velocity, silhouette and timing into frame zero.",
    );
  if (!loop && principles.includes("growth") && full.sameEnds)
    rejectMotion("motion_growth_reset", "Keep the terminal growth state. Do not reset to the initial shape.");
  if (principles.includes("gait")) {
    const feet = eventTimes.filter((e) => e.kind === "contact");
    if (
      new Set(feet.map((e) => e.part)).size < 2 ||
      new Set(feet.map((e) => e.frame)).size < 2 ||
      feet.some((e) => !trace(e.part).maskSteps)
    )
      rejectMotion("motion_support", "Mark separate alternating contact keys for both moving feet.");
  }
  return {
    version: "motion/1",
    playback: clipPlayback(spec),
    countSource: spec.frameCount ? "specified" : "authored",
    parts,
    driver,
    principles,
    end,
    followers,
    drift,
    events: eventTimes,
    keys: keys.map((frame, i) => ({ frame, atMs: clock.boundaries[frame], redraw: redraws[i] })),
    clock,
    local: Object.fromEntries(traces),
    full,
  };
}
