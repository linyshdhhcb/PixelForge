import type { AssetSpec } from "@/contracts/asset-plan";
import { drawingIssue } from "../pixelbolt/pixelbolt-art";

const DEFAULT_FRAME_MS = 100;

export function frameTimingInstruction(field: "ms" | "durationMs") {
  return `Omit ${field} on ordinary frames. PixelForge supplies timing from the spec, or ${DEFAULT_FRAME_MS} ms per frame by default. Only set ${field} to a positive whole number of milliseconds for an intentional timing accent, such as holding a pose longer. A fixed frame duration or targeted frame edit in the spec takes precedence. For timed effect stages PixelForge fits holds to the stage total.`;
}

type TimingSpec = Pick<AssetSpec["variant"], "frameDurationMs" | "frameEdit" | "stageDurationMs">;

export function resolveFrameDurations(holds: (number | undefined)[], { frameDurationMs, frameEdit, stageDurationMs: total }: TimingSpec) {
  if (total === undefined) {
    return holds.map((hold, index) => index === frameEdit?.index ? frameEdit.durationMs
      : frameDurationMs ?? hold ?? DEFAULT_FRAME_MS);
  }
  if (holds.length > total) throw drawingIssue("stage_duration_has_no_positive_hold_for_each_frame");
  const missing = holds.filter(hold => hold === undefined).length;
  const authored = holds.reduce<number>((sum, hold) => sum + (hold ?? 0), 0);
  const remaining = total - authored;
  if (missing && remaining >= missing) {
    let filled = 0;
    return holds.map(hold => {
      if (hold !== undefined) return hold;
      const start = Math.round(filled * remaining / missing);
      filled++;
      return Math.round(filled * remaining / missing) - start;
    });
  }
  // Fit fully specified or over-budget holds proportionally, reserving 1 ms per frame.
  const sum = authored + missing;
  let elapsed = 0, boundary = 0;
  return holds.map((hold, index) => {
    elapsed += hold ?? 1;
    const next = Math.max(boundary + 1, Math.min(total - (holds.length - index - 1), Math.round(elapsed * total / sum)));
    const duration = next - boundary;
    boundary = next;
    return duration;
  });
}
