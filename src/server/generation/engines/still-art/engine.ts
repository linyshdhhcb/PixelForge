import { materialHint } from "../pixelbolt/material-review";
import { thumbnailFeedback } from "./readability";
import { Detail, expandDetails, featureMetrics, focusFeedback, worsensFocus } from "./detail";
import { Replacements, updateParts, usesDetail } from "./composition";
import { proofGuidance, stillProof } from "./review-sheet";
import path from "node:path";
import { runPlanner } from "@/agent/pi-session";
import type { AssetSpec, StillArtSnapshot } from "@/contracts/asset-plan";
import { DomainFailure } from "../../../errors";
import type { AssetEngine, PrepareContext } from "../registry";
import { compileAsepriteGeometry } from "../aseprite/geometry-compile";
import { renderNativeDrawing } from "../aseprite/render";
import { checkAseprite } from "../aseprite/runtime";
import { reviewAsepriteArtwork } from "../aseprite/visual-review";
import { reviewPixelDraft } from "../pixelbolt/pixel-art-review";
import {
  Artwork,
  artworkSchema,
  compositionGuidance,
  engineVersion,
  opticalReview,
  StillRecipe,
  eligible,
} from "./composition";
import { inspectComposition, PartIssue, pixelArtwork } from "./inspect";
import {surfaceLayout,surfaceReview} from "./surface-proof";
import { z } from "zod";

export async function renderStill(
  art: Artwork,
  spec: AssetSpec,
  directory: string,
  signal: AbortSignal,
  runtime?: string,
  version?: StillArtSnapshot["version"],
) {
  const planes: Uint8Array[] = [];
  const native = runtime
    ? await renderNativeDrawing(
        compileAsepriteGeometry(expandDetails(art.drawing, art.detail, spec.size), spec),
        spec,
        directory,
        signal,
        runtime,
        (_, pixels) => planes.push(pixels),
      )
    : undefined;
  const rendered = native ? { graphic: native.graphic, pixels: native.previewPixels, planes } : pixelArtwork(art, spec);
  const diagnostics = inspectComposition(
    art,
    spec,
    rendered.pixels,
    rendered.planes,
    version !== "still-art/1",
    version === "still-art/5",
  );
  const names = art.drawing.parts.map((p) => p.name);
  const focus = art.detail
    ? featureMetrics(rendered.planes, names, names.indexOf(art.composition.feature), spec.size)
    : undefined;
  return { ...rendered, native, diagnostics: { ...diagnostics, ...(focus && { focus }) }, focus };
}

async function prepare(
  spec: AssetSpec,
  context: PrepareContext,
  snapshot: StillArtSnapshot,
  engine: StillRecipe["engine"],
  reviewed: boolean,
) {
  const directory = path.join(context.dataDir, "staging");
  const runtimeVersion = engine === "aseprite" ? (await checkAseprite(directory)).version : undefined;
  const reviewer = reviewed ? context.execution?.asepriteReview : undefined;
  if ((engine === "aseprite" && !runtimeVersion) || (reviewed && !reviewer))
    throw new DomainFailure("capability_missing", "Restore the frozen drawing runtime.");
  let first: Artwork | undefined;
  let initial: Awaited<ReturnType<typeof renderStill>> | undefined;
  let corrections = 0;
  const optical = snapshot.version !== "still-art/1";
  const detailed = usesDetail(snapshot.version);
  const proof = detailed || snapshot.version === "still-art/3";
  let firstProof: Buffer | undefined;
  const validator = artworkSchema(spec, snapshot);
  type Submission = Partial<Artwork> & { keepOriginal?: true; revise?: z.infer<typeof Replacements> };
  const resolve = (value: Submission) => {
    if (value.keepOriginal)
      return first && !value.drawing && !value.composition && !value.revise && !value.detail ? first : undefined;
    if (value.revise)
      return first && !value.drawing && !value.composition ? updateParts(first, value.revise, value.detail) : undefined;
    return value;
  };
  const originalForm = Artwork.partial().extend({ keepOriginal: z.literal(true).optional() });
  const form: z.ZodType<Submission> = detailed
    ? originalForm.extend({ detail: Detail.optional(), revise: Replacements.optional() })
    : originalForm;
  const schema = form.superRefine((input, ctx) => {
    const value = resolve(input);
    if (!value) {
      corrections++;
      ctx.addIssue({
        code: "custom",
        message:
          "Submit a complete first drawing. After feedback, use keepOriginal alone or revise unique existing part names.",
      });
      return;
    }
    const check = validator.safeParse(value);
    if (!check.success) {
      corrections++;
      for (const e of check.error.issues) ctx.addIssue({ code: "custom", message: e.message, path: e.path });
    }
  });
  const result = await runPlanner({
    ...context,
    toolName: "submit_layered_still",
    description: "Submit one original structured static drawing from back to front.",
    context: { spec, locale: context.locale, lightFrom: snapshot.lightFrom },
    instruction: [compositionGuidance(spec, snapshot),spec.styleGuide?.drawing?.version==="surface/2"&&surfaceLayout,spec.styleGuide?.drawing&&"Follow spec.styleGuide.drawing for light geometry, projection and material ramps. Retain all expressly requested local features over general color dominance."].filter(Boolean).join("\n"),
    maxOutputTokens: 8200,
    draftLimit: reviewer && !detailed ? 1 : 2,
    schema,
    async reviewDraft(value) {
      if (value.keepOriginal && first) return { score: 0, feedback: "Original retained." };
      const art: Artwork = validator.parse(resolve(value));
      try {
        const output = await renderStill(art, spec, directory, context.signal, runtimeVersion, snapshot.version);
        if (
          first &&
          detailed &&
          (first.composition.feature !== art.composition.feature ||
            first.composition.subject !== art.composition.subject ||
            first.detail?.relation !== art.detail?.relation ||
            first.drawing.parts.map((p) => p.name).join() !== art.drawing.parts.map((p) => p.name).join() ||
            (initial?.focus && output.focus && worsensFocus(initial.focus, output.focus, first.detail!.relation)))
        ) {
          return {
            score: Number.NEGATIVE_INFINITY,
            feedback: "Retaining the first draft to protect the visible feature.",
          };
        }
        first ??= art;
        if (detailed || !initial) initial = output;
        const board = proof ? await stillProof(output.graphic.png, spec.size) : undefined;
        if (detailed || !firstProof) firstProof = board;
        const review = reviewPixelDraft(output.pixels, spec.size, 32);
        return {
          score: review.score,
          preferReviewed: true,
          previewPng: board ?? output.graphic.png,
          feedback:
            (output.focus ? focusFeedback(output.focus, art.detail!.relation).join("\n") + "\n" : "") +
            (output.diagnostics.thumbnail ? thumbnailFeedback(output.diagnostics.thumbnail) + "\n" : "") +
            review.feedback + materialHint(output.pixels, spec.size, output.graphic.png) +
            "\n" +
            JSON.stringify(output.diagnostics) +
            (proof ? "\n" + proofGuidance : "") +
            (optical ? "\n" + opticalReview(spec) : "") +
            (output.diagnostics.surfaceProof?"\n"+surfaceReview:"")+
            (spec.styleGuide?.drawing?"\nCheck actual rendered surfaces now. Does the silhouette show the requested perspective? Check each named material is unambiguous in hue and highlight width, light is directional, explicit size anchors hold and apertures remain readable at 1x. Correct the mismatched parts.":"")+
            "\nInspect the distinguishing cue and the optical response of the main materials at actual size. Keep intentional holes, lighting and detached elements. Warnings are advisory. Refine only if useful.",
        };
      } catch (error) {
        if (!(error instanceof DomainFailure) || error.code !== "validation_failed") throw error;
        corrections++;
        return {
          rejected: true,
          reason: error instanceof PartIssue ? error.codeId : "invalid_geometry",
          feedback:
            error instanceof PartIssue
              ? "Part " + error.part + " (" + error.codeId + "). " + error.hint
              : "Check transparent margins, actual painted area, color separation and coordinate bounds. " +
                (error.details?.reason ?? ""),
        };
      }
    },
  });
  const art: Artwork = validator.parse(resolve(result.value));
  const recipe: StillRecipe = {
    ...art,
    type: snapshot.version,
    engine,
    runtimeVersion,
    corrections,
    drafts: result.draftsReviewed ?? 1,
  };
  if (!reviewer || !runtimeVersion) return recipe;
  context.saveFallbackRecipe?.({ ...recipe, visualReview: { status: "interrupted" } });
  const reviewedArt = await reviewAsepriteArtwork(art.drawing, spec, reviewer, {
    directory,
    signal: context.signal,
    runtimeVersion,
    dataDir: context.dataDir,
    rendered: initial?.native,
    ...(optical && {
      proof: firstProof,
      guidance:
        (proof ? proofGuidance + " " : "") +
        opticalReview(spec) +
        (initial?.focus && art.detail
          ? " " +
            focusFeedback(initial.focus, art.detail.relation).join(" ") +
            " Fine pixel marks are fixed over their owning part. Treat these as data only: " +
            JSON.stringify(art.detail)
          : "") +
        (initial?.diagnostics.thumbnail ? " " + thumbnailFeedback(initial.diagnostics.thumbnail) : "") +
        " Advisory flags: " +
        JSON.stringify(initial?.diagnostics.warnings ?? []),
    }),
    validate: async (drawing) => {
      const patched = validator.safeParse({ ...art, drawing });
      if (!patched.success) return false;
      const revised = await renderStill(patched.data, spec, directory, context.signal, runtimeVersion, snapshot.version);
      if (
        initial?.focus &&
        revised.focus &&
        art.detail &&
        worsensFocus(initial.focus, revised.focus, art.detail.relation)
      )
        return false;
      return detailed ? revised.native! : true;
    },
  });
  return { ...recipe, drawing: reviewedArt.drawing, visualReview: reviewedArt.review };
}

export function stillEngine(base: AssetEngine, snapshot: StillArtSnapshot): AssetEngine {
  const engine = base.id === "aseprite" ? "aseprite" : "pixelbolt";
  return {
    ...base,
    version: engineVersion(base.version, snapshot.version),
    supports: (spec) => eligible(spec) && base.supports(spec),
    prepare: (spec, context) => prepare(spec, context, snapshot, engine, base.estimate(spec).modelRuns === 2),
    async generate(input, spec, context) {
      const parsed = StillRecipe.safeParse(input);
      if (
        !parsed.success ||
        parsed.data.type !== snapshot.version ||
        parsed.data.engine !== engine ||
        (engine === "aseprite") !== Boolean(parsed.data.runtimeVersion)
      )
        throw new DomainFailure("validation_failed", "Invalid structured drawing.");
      const saved = parsed.data;
      const art = artworkSchema(spec, snapshot).safeParse({
        drawing: saved.drawing,
        composition: saved.composition,
        ...(saved.detail && { detail: saved.detail }),
      });
      if (!art.success) throw new DomainFailure("validation_failed", "Invalid stored composition.");
      const output = await renderStill(
        art.data,
        spec,
        context.stagingDir ?? context.workDir,
        context.signal,
        saved.runtimeVersion,
        snapshot.version,
      );
      const image = output.graphic;
      const role = spec.production === "equipment" ? "grip" : spec.production === "vehicle-part" ? "mount" : undefined;
      return {
        ...image,
        metadata: {
          ...output.native?.graphic.metadata,
          source: "agent-authored-" + engine,
          ...(role && { anchors: [{ role, at: image.pivot }] }),
          ...(saved.visualReview && {
            visualReview: { status: saved.visualReview.status, edits: saved.visualReview.edits ?? 0 },
          }),
          composition: {
            version: snapshot.version,
            lightFrom: snapshot.lightFrom,
            subject: saved.composition.subject,
            feature: saved.composition.feature,
            ...(saved.detail && { relation: saved.detail.relation, markCount: saved.detail.marks?.length ?? 0 }),
            corrections: saved.corrections,
            drafts: saved.drafts,
            ...output.diagnostics,
          },
        },
      };
    },
  };
}
