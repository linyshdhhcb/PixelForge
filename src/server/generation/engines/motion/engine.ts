import { canonicalDigest } from "@/domain/canonical-json";
import { clipPlayback } from "@/domain/production/animation-playback";
import { effectProfiles } from "@/domain/production/effect-profiles";
import type { AssetSpec, EngineChoice, SlotOutput } from "@/contracts/asset-plan";
import type { AssetEngine, RenderContext } from "../registry";
import { loadStage, packEffect } from "../pixelfx/pixelfx";
import { planAgentAnimation, renderDirectedAnimation } from "../animation/agent-animation";
import { MotionRecipe, prepareArticulated, renderArticulated } from "./articulated";
import { timing, transition, rejectMotion } from "./timeline";

const version = "motion/1";
function canDirect(spec: AssetSpec) {
  return (
    spec.form === "clip" && [32, 64].includes(spec.size) && spec.production !== "openbone" && !spec.variant.frameEdit
  );
}
export function pinMotion(engine: EngineChoice | null, spec: AssetSpec): EngineChoice | null {
  if (!engine || !canDirect(spec) || !["aseprite", "pixelbolt"].includes(engine.id)) return engine;
  return {
    ...engine,
    version: engine.version + "+motion.1",
    motionArt: { baseVersion: engine.version, version, playback: clipPlayback(spec) },
  };
}
type Input = SlotOutput & { slotId: string };
export function stageReceipt(deps: readonly Input[]) {
  return {
    type: "motion-assembly/1",
    sources: deps
      .map(({ slotId, revisionId, sha256, metadataSha256 }) => ({ slotId, revisionId, sha256, metadataSha256 }))
      .sort((a, b) => a.slotId.localeCompare(b.slotId)),
  };
}
export async function composeStages(spec: AssetSpec, ctx: RenderContext, recipe: unknown) {
  const expected = stageReceipt(ctx.dependencies);
  if (!recipe || canonicalDigest(recipe) !== canonicalDigest(expected) || ctx.dependencies.length < 2)
    return rejectMotion(
      "stage_binding_changed",
      "Reassemble with all the approved stage revisions selected by this plan.",
    );
  const segments = await Promise.all(ctx.dependencies.map((s) => loadStage(ctx, s, spec.size)));
  const order: readonly string[] = effectProfiles["skill-effect"].stages;
  if (
    segments.some((s) => !order.includes(s.stage) || s.playback !== "once") ||
    new Set(segments.map((s) => s.stage)).size !== segments.length
  )
    return rejectMotion("invalid_stage_order", "Supply distinct, one-shot stages for the selected effect.");
  segments.sort((a, b) => order.indexOf(a.stage) - order.indexOf(b.stage));
  ctx.signal.throwIfAborted();
  const holds = segments.flatMap((s) => s.frames.map((f) => f.durationMs));
  const clock = timing(holds);
  let index = 0;
  const joints = segments.map((stage, i) => {
    const start = index;
    index += stage.frames.length;
    const left = segments[i - 1]?.frames.at(-1),
      right = stage.frames[0]!;
    const edge = left && transition(left.pixels, right.pixels, spec.size, left.durationMs);
    return {
      stage: stage.stage,
      revisionId: stage.sourceRevisionId,
      firstFrame: start,
      count: stage.frames.length,
      atMs: clock.boundaries[start],
      gifErrorMs: clock.errorMs![start],
      ...(edge && {
        edge,
        repeated: edge.changed === 0,
        combinedHoldMs: edge.changed === 0 ? left.durationMs + right.durationMs : 0,
      }),
    };
  });
  const graphic = packEffect(spec, segments);
  graphic.metadata = {
    ...graphic.metadata,
    performance: { version, playback: "once", clock, joints, sources: expected.sources },
  };
  return graphic;
}
export function directedEngine(base: AssetEngine, snapshot: NonNullable<EngineChoice["motionArt"]>): AssetEngine {
  const engine = base.id === "aseprite" ? "aseprite" : "pixelbolt";
  const articulated = (s: AssetSpec) => engine === "aseprite" || s.profile === "prop";
  return {
    ...base,
    version: base.version + "+motion.1",
    supports: (spec) =>
      base.supports(spec) &&
      canDirect(spec) &&
      snapshot.version === version &&
      snapshot.playback === clipPlayback(spec),
    async prepare(spec, ctx) {
      if (spec.variant.effectStage === "sequence") return stageReceipt(ctx.dependencies);
      if (articulated(spec)) return prepareArticulated(spec, ctx, engine, base.estimate(spec).modelRuns === 2);
      return planAgentAnimation(spec, ctx, true);
    },
    async generate(input, spec, ctx) {
      if (spec.variant.effectStage === "sequence") return composeStages(spec, ctx, input);
      if (!articulated(spec)) return renderDirectedAnimation(input, spec);
      const check = MotionRecipe.safeParse(input);
      if (
        !check.success ||
        check.data.engine !== engine ||
        Boolean(check.data.runtimeVersion) !== (engine === "aseprite")
      )
        return rejectMotion("motion_recipe_mismatch", "Restore the motion recipe pinned to this engine.");
      const draft = check.data;
      const { graphic } = await renderArticulated(
        spec,
        draft,
        ctx.stagingDir ?? ctx.workDir,
        ctx.signal,
        draft.runtimeVersion,
      );
      if (draft.visualReview)
        graphic.metadata = {
          ...graphic.metadata,
          visualReview: { status: draft.visualReview.status, edits: draft.visualReview.edits ?? 0 },
        };
      return graphic;
    },
  };
}
