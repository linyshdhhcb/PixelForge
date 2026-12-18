import { spriteCapabilities, validSpriteVariant } from "@/domain/production/sprite-contract";
import { clipPlayback } from "@/domain/production/animation-playback";
import path from "node:path";
import sharp from "sharp";
import { runPlanner } from "@/agent/pi-session";
import type { AssetSpec } from "@/contracts/asset-plan";
import { asepriteSizes } from "@/contracts/aseprite-sizes";
import { DomainFailure } from "../../../errors";
import type { AsepriteReviewSettings } from "../../../runtime-settings";
import { reviewPixelDraft } from "../pixelbolt/pixel-art-review";
import type { AssetEngine, Capability, PrepareContext } from "../registry";
import { compileAsepriteGeometry, periodicPoses } from "./geometry-compile";
import { AsepriteGeometryRecipe, geometryDraftSchema, resolveGeometryDraft, type GeometryDrawing } from "./geometry-recipe";
import { AsepriteRecipe, draftSchema, resolveDraft, type AsepriteDrawing } from "./recipe";
import { renderAseprite, renderNativeDrawing } from "./render";
import { checkAseprite } from "./runtime";
import { reviewAsepriteArtwork } from "./visual-review";
import { drawingProgressReporter } from "../../agent-replies";
import { loopInstruction } from "../animation/loop-continuity";

const sizes = [...asepriteSizes];
const legacyCapabilities: Capability[] = [
  { profile: "prop", form: "still", sizes },
  { profile: "prop", form: "still", production: "equipment", sizes },
  { profile: "prop", form: "still", production: "icon", sizes },
  { profile: "ui", form: "still", production: "icon", sizes },
  { profile: "prop", form: "clip", sizes, loops: true },
];
const capabilities = spriteCapabilities(sizes);

function supports(entries: Capability[], spec: AssetSpec) {
  return entries.some(capability => capability.profile === spec.profile && capability.form === spec.form &&
    capability.production === spec.production && capability.sizes.includes(spec.size)) &&
    !spec.variant.frameEdit && !spec.variant.outfit && (spec.form !== "clip" || Boolean(spec.animation));
}

const drawingFeedback: Record<string, string> = {
  invalid_frame_geometry: "Keep the character visible and its ground pivot inside the canvas in every pose. Paint at least 16 pixels per frame.",
  identical_animation_frames: "Give the character a visibly different pose in at least two frames.",
  animation_frames_must_move: "The rendered frames are identical. Change the subject's visible pose or silhouette over time.",
  aseprite_frame_needs_transparency: "The rendered background is opaque. Preserve transparent space around the subject.",
  aseprite_artwork_is_empty: "The rendered artwork is empty. Put visible pixel clusters on the layers.",
};

export async function requireRuntime(context: Pick<PrepareContext, "dataDir" | "signal">) {
  const workDir = path.join(context.dataDir, "staging");
  const status = await checkAseprite(workDir);
  context.signal.throwIfAborted();
  if (!status.available || !status.version) {
    throw new DomainFailure("capability_missing", "Configure a working PIXELFORGE_ASEPRITE_PATH on the Worker.", { reason: status.reason });
  }
  return { runtimeVersion: status.version, workDir };
}

async function prepare(spec: AssetSpec, context: PrepareContext): Promise<AsepriteRecipe> {
  const { workDir, runtimeVersion } = await requireRuntime(context);
  let first: AsepriteDrawing | undefined;
  const result = await runPlanner({
    ...context, artReference: undefined, toolName: "submit_aseprite_artwork",
    description: "Write named editable layers, pixel grids and animation timing for Aseprite.",
    schema: draftSchema(spec, () => first), maxOutputTokens: 7000,
    context: { name: spec.name, description: spec.description, production: spec.production, size: spec.size, palette: spec.palette, styleGuide:spec.styleGuide,
      frames: spec.frameCount, playback: spec.animation?.playback ?? spec.variant.playback, beats: spec.animation?.beats },
    instruction: [
      "You are an experienced game pixel artist. Design original artwork from the brief, with transparent margins.",
      "Use a readable, specific silhouette first, then deliberate color clusters, highlights and shadows. Keep inter-layer depth and one clear lighting direction.",
      "Submit a complete drawing first. Each layer is a compact grid positioned by x and y, with at least two named layers, bottom to top. Letters A through P index your palette; a dot alone means transparent.",
      'Grid example: {"x":5,"y":6,"rows":[".4A","2ABB2A",".4A"]}. Counts repeat the symbol that follows them. Omit trailing transparent pixels and crop each layer to its content. Names use lower-case letters, digits and hyphens.',
      "Before submitting, add each row's run counts to check x + row width <= canvas size, and check y + row count <= canvas size. Only use a letter if you supplied the corresponding palette entry.",
      "Draw purposeful pixel clusters. Prefer compact runs for long shapes or transparent space, and use the project's colors when its palette is strict.",
      "Set a logical pivot. For each frame give duration in milliseconds and only the changes relative to the base layers. Use right-sized silhouette changes, intentional holds and easing.",
      'Use the requested frame count if supplied, and mark requested beats once each with zero-based indexes. A static asset has one frame. Example frame: {"durationMs":100,"changes":[{"layer":1,"dx":2}],"beat":0}. Omit beat when none is requested.',
      "Inspect the preview and pixel feedback after the first call. Refine a specific layer with layerEdits, submit a corrected drawing when necessary, or choose keepOriginal if the first draft reads better.",
    ].join("\n"),
    async reviewDraft(draft) {
      const drawing = resolveDraft(draft, first)!;
      const hadFirst = first !== undefined;
      let rendered: Awaited<ReturnType<typeof renderAseprite>>;
      try {
        rendered = await renderAseprite(drawing, spec, workDir, context.signal, runtimeVersion);
      } catch (error) {
        const reason = error instanceof DomainFailure ? error.details?.reason : undefined;
        if (typeof reason !== "string" || !Object.hasOwn(drawingFeedback, reason)) throw error;
        return { rejected: true, reason, feedback: drawingFeedback[reason]! };
      }
      first ??= drawing;
      const review = reviewPixelDraft(rendered.previewPixels, spec.size);
      const preview = await sharp(rendered.graphic.png).resize({ width: Math.min(768, rendered.graphic.width * 4),
        kernel: "nearest" }).png().toBuffer();
      return { score: review.score, previewPng: preview,
        feedback: review.feedback + (spec.form === "clip"
          ? "\nThe image is the frame sheet in reading order. Check pose changes and timing: " +
            rendered.graphic.preview?.frames.map(frame => frame.durationMs).join(", ") + " ms."
          : ""), preferReviewed: hadFirst && draft.keepOriginal === true };
    },
  });
  return { type: "aseprite/1", runtimeVersion, drawing: resolveDraft(result.value, first)! };
}

export const asepriteLegacyEngine: AssetEngine = {
  id: "aseprite",
  version: "aseprite/pebbly-0.8.5+agent-art.1",
  capabilities: () => legacyCapabilities,
  supports: spec => supports(legacyCapabilities, spec),
  estimate: spec => ({ modelRuns: 1, outputBytes: spec.form === "still" ? 128 * 1024
    : Math.min(12 * 1024 * 1024, Math.max(384 * 1024, (spec.frameCount ?? 12) * spec.size * spec.size * 3)) }),
  async preflight(context) { await requireRuntime(context); },
  prepare,
  async generate(recipe, spec, context) {
    const parsed = AsepriteRecipe.safeParse(recipe);
    if (!parsed.success || !draftSchema(spec).safeParse({ drawing: parsed.data.drawing }).success) {
      throw new DomainFailure("validation_failed", "Invalid saved Aseprite artwork recipe.");
    }
    return (await renderAseprite(parsed.data.drawing, spec, context.stagingDir ?? context.workDir, context.signal, parsed.data.runtimeVersion)).graphic;
  },
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};

async function prepareGeometry(spec: AssetSpec, context: PrepareContext, reviewer?: AsepriteReviewSettings) {
  const progress = drawingProgressReporter();
  function reportLoop(drawing: GeometryDrawing) {
    if (animation && drawing.motion && clipPlayback(spec) === "loop" && periodicPoses(drawing.motion).adjusted) {
      progress?.({ kind: "slot.loop_adjusted" });
    }
  }
  const { workDir, runtimeVersion } = await requireRuntime(context);
  let first: GeometryDrawing | undefined;
  let composition: GeometryDrawing | undefined;
  let firstRender: Awaited<ReturnType<typeof renderNativeDrawing>> | undefined;
  const animation = spec.form === "clip";
  const result = await runPlanner({
    ...context, artReference: undefined, toolName: "submit_aseprite_geometry",
    description: "Submit a layered drawing with material tones and, for animation, timed key poses.",
    schema: geometryDraftSchema(spec, () => first ?? composition, true), maxOutputTokens: 7000,
    ...(reviewer && { draftLimit: 1 as const }),
    context: { name: spec.name, description: spec.description, size: spec.size, palette: spec.palette, styleGuide:spec.styleGuide, form: spec.form,
      profile: spec.profile, production: spec.production, archetype: spec.archetype, variant: spec.variant, color: spec.color,
      ...(animation && { playback: clipPlayback(spec), beats: spec.animation?.beats, frameCount: spec.frameCount }) },
    instruction: [
      "Create original pixel art from the brief. Work at the given canvas size. Establish a readable silhouette at game size before shading or decoration.",
      "Design each named part with compact filled polygons, rectangles or ellipses, then add controlled light and shadow. Use lines or single pixels for accents. Use the subject's view, shape and negative space to distinguish it from a generic icon.",
      'Submit drawing containing pivot {"x":8,"y":10}, materials and parts. Each material needs name and base (hex RGB), plus optional ink, shadow, light, accent. A part has name, material (the material name), role (body, detail or effect) and shapes. Choose tone from the defined material fields.',
      'An ellipse shape is {"op":"ellipse","x":8,"y":10,"w":16,"h":14,"tone":"base"}. A polygon uses op, tone and points, with each point as {"x":8,"y":10}. Use exactly the allowed field names.',
      "Use different value ramps for the actual materials requested. With a guided palette choose colors that communicate the requested material. With a strict palette use only its colors. Use one light direction, distinct shaded faces and small deliberate highlights. Keep texture within its part.",
      "Order parts back to front. Use unique lowercase names with hyphens, a sprite pivot and transparent margins. Mark the recognizable main form as body. Use separate parts for movable pieces, materials or effects.",
      "Use up to 8 materials, 10 parts, 20 shapes per part or replacement, and 3 to 12 points per polygon. Split long outlines into overlapping polygons or simplify them. Keep each call compact and valid JSON.",
      ...(animation && clipPlayback(spec) === "loop" ? [loopInstruction,
        "For continuous turns keep angles unwrapped in the intended direction. The compiler takes the nearest equivalent angle when closing the cycle."] : []),
      "Draw exactly this variant. Respect its direction, color, pose, state, season, growth stage and expression. Preserve the identity and proportions described in the brief.",
      ...(spec.profile === "character" ? [
        spec.production === "portrait" || spec.variant.expression ? "Frame the face and make the expression legible." :
          "Keep a stable ground pivot and the specified facing. Separate moving limbs and model weight transfer for the requested action. Keep the subject visible throughout.",
      ] : []),
      ...(spec.profile === "environment" ? [
        "Draw one reusable transparent environment sprite. Respect the requested view, footprint, light, season and growth state. Anchor its pivot at the base where it meets the ground. Avoid a background scene.",
        "Separate depth planes into editable parts. Use overlapping silhouettes and material-specific highlights. For buildings, align the roof planes, wall thickness, openings and cast shadows to the same perspective.",
        "Keep names short and group related details by material and depth.",
      ] : []),
      ...(animation ? [
        "First submit drawing with pivot, materials and parts only. After it is accepted as a composition, submit motion at the top level using the saved part names, without copying all the shapes.",
        "Define the primary visibly moving part as motion.driver. Put its pivot at the attached joint. Use role effect for glow or sparks. Set parent on a dependent part to follow an earlier part around its joint.",
        'Submit key poses at increasing atMs times starting at 0 and before durationMs. Example pose: {"atMs":200,"changes":[{"part":"lid","angle":-30}]}. Set motion.beatTimes to one existing atMs value per requested beat in order, e.g. [200,450,700] for three beats.',
        "Changes are absolute from rest: angle is clockwise degrees, dx/dy translation, hidden and shapes switch at the pose. Use smooth, linear or hold for the interval to the next pose.",
        "Submit only the key poses that define the movement. Leave unchanged shapes in their original parts and inherit motion from the parent. The recipe does not need separately drawn in-between frames.",
        "Design true key silhouettes for the movement, with a readable anticipation, stroke and recovery when appropriate. For a hinge or hanging object move it by rotation around the joint; for a loop close the movement smoothly. Move the requested physical part before animating secondary lighting. The compiler samples the authored path.",
      ] : ["This is a single static sprite. Omit motion."]),
      ...(reviewer ? [] : ["After reviewing the rendered draft, submit only complete changed sections (parts, materials or motion), a replacement drawing, or keepOriginal."]),
    ].join("\n"),
    async reviewDraft(draft) {
      const drawing = resolveGeometryDraft(draft, first ?? composition)!;
      if (animation && !drawing.motion) {
        composition = drawing;
        const partNames = drawing.parts.filter(part => part.role !== "effect").map(part => part.name).join(", ");
        return { pending: true, feedback: "Composition saved. Submit only motion now. Pick the physical moving part from " +
          partNames + ". Use the saved pivots and an existing pose time for each requested beat." };
      }
      let document: ReturnType<typeof compileAsepriteGeometry>;
      let rendered: Awaited<ReturnType<typeof renderNativeDrawing>>;
      try {
        document = compileAsepriteGeometry(drawing, spec);
        rendered = await renderNativeDrawing(document, spec, workDir, context.signal, runtimeVersion);
      } catch (error) {
        const reason = error instanceof DomainFailure ? error.details?.reason : undefined;
        if (reason === "aseprite_pose_outside_canvas" || reason === "aseprite_primary_motion_flat" || reason === "loop_seam_jump") {
          return { rejected: true, reason, feedback: (error as DomainFailure).message };
        }
        if (typeof reason !== "string" || !Object.hasOwn(drawingFeedback, reason)) throw error;
        return { rejected: true, reason, feedback: drawingFeedback[reason]! };
      }
      first ??= drawing;
      if (reviewer) {
        firstRender = rendered;
        return { score: 0, feedback: "Valid drawing rendered." };
      }
      const selections = new Set([0, Math.floor(rendered.frames.length / 2), rendered.frames.length - 1,
        ...document.frames.flatMap((frame, index) => frame.beat === undefined ? [] : [index])]);
      const samples = [...selections].sort((a, b) => a - b).map(index =>
        ({ index, review: reviewPixelDraft(rendered.frames[index]!.pixels, spec.size, 16) }));
      const feedback = samples.map(({ index, review }, i) => "Frame " + (index + 1) + ": " +
        (i === 0 ? review.feedback : review.feedback.split("\n", 1)[0])).join("\n");
      const preview = await sharp(rendered.graphic.png).resize({ width: Math.min(768, rendered.graphic.width * 4),
        kernel: "nearest" }).png().toBuffer();
      return { score: samples.reduce((sum, sample) => sum + sample.review.score, 0) / samples.length,
        feedback: feedback + (animation ? "\nReview the primary moving part, key poses and action readability across the frame strip." : ""),
        previewPng: preview, preferReviewed: draft.keepOriginal === true };
    },
  });
  const drawing = resolveGeometryDraft(result.value, first)!;
  const recipe = { type: "aseprite/2" as const, runtimeVersion, drawing };
  if (!reviewer) {
    reportLoop(drawing);
    return recipe;
  }
  context.saveFallbackRecipe?.({ ...recipe, visualReview: { status: "interrupted" } });
  const reviewed = await reviewAsepriteArtwork(drawing, spec, reviewer, {
    dataDir: context.dataDir, directory: workDir, signal: context.signal, runtimeVersion, rendered: firstRender,
  });
  reportLoop(reviewed.drawing);
  return { ...recipe, drawing: reviewed.drawing, visualReview: reviewed.review };
}

export const asepriteEngine: AssetEngine = {
  ...asepriteLegacyEngine,
  capabilities: () => capabilities,
  supports: spec => capabilities.some(entry => entry.profile === spec.profile && entry.production === spec.production &&
    entry.form === spec.form && entry.sizes.includes(spec.size)) && validSpriteVariant(spec),
  version: "aseprite/pebbly-0.8.5+agent-art.4",
  prepare: prepareGeometry,
  generate: generateGeometry(true),
};

function generateGeometry(continuous: boolean): AssetEngine["generate"] {
  return async (recipe, spec, context) => {
    const parsed = AsepriteGeometryRecipe.safeParse(recipe);
    if (!parsed.success || !geometryDraftSchema(spec).safeParse({ drawing: parsed.data.drawing }).success) {
      throw new DomainFailure("validation_failed", "Invalid saved Aseprite geometry recipe.");
    }
    const drawing = compileAsepriteGeometry(parsed.data.drawing, spec, continuous);
    const { graphic } = await renderNativeDrawing(drawing, spec, context.stagingDir ?? context.workDir, context.signal, parsed.data.runtimeVersion);
    return { ...graphic, metadata: { ...graphic.metadata, ...(parsed.data.visualReview && {
      visualReview: { status: parsed.data.visualReview.status, edits: parsed.data.visualReview.edits ?? 0 },
    }) } };
  };
}

export const asepriteReviewedEngine: AssetEngine = {
  ...asepriteEngine,
  version: "aseprite/pebbly-0.8.5+agent-art.5",
  estimate: spec => ({ ...asepriteEngine.estimate(spec), modelRuns: 2 }),
  prepare(spec, context) {
    const reviewer = context.execution?.asepriteReview;
    if (!reviewer) throw new DomainFailure("capability_missing", "Restore the visual reviewer used to confirm this plan.");
    return prepareGeometry(spec, context, reviewer);
  },
};

// Old jobs must reproduce the exact interpolation of their frozen recipe.
export const previousGeometryEngines: AssetEngine[] = [
  { ...asepriteEngine, version: "aseprite/pebbly-0.8.5+agent-art.2", generate: generateGeometry(false) },
  { ...asepriteReviewedEngine, version: "aseprite/pebbly-0.8.5+agent-art.3", generate: generateGeometry(false) },
];
