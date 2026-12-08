import { referenceDrawing } from "./reference-drawing";
import { selectMotionStudy, type MotionStudy } from "./motion-studies";
import type { AssetSpec } from "@/contracts/asset-plan";
import { environmentProvider, type Execution } from "@/server/runtime-settings";
import cards from "../../resources/pixelbolt-art/cards.json";
import { previousReferencePack, referencePack } from "./reference-edition";
export { previousReferencePack, referencePack } from "./reference-edition";

export type ReferenceEdition = typeof referencePack | typeof previousReferencePack;
export interface DrawingReference { example: string; instruction: string; motion?: MotionStudy; edition?: ReferenceEdition }
export function selectedReferencePack(execution?: Execution) {
  if (process.env.PIXELFORGE_DEEPSEEK_ART_REFERENCES?.trim().toLowerCase() !== "true" ||
      execution?.production === "image" || execution?.agent.mode === "local") return;
  const chat = execution ? execution.chat : environmentProvider("chat");
  if (chat && (URL.parse(chat.baseUrl)?.hostname === "api.deepseek.com" ||
      /(?:^|[^a-z0-9])deepseek(?:$|[^a-z0-9])/i.test(chat.modelId))) return referencePack;
}

function subject(spec: AssetSpec): keyof typeof cards {
  if (spec.profile === "effect") return "effect";
  if (spec.production === "water-loop") return "water";
  if (spec.profile === "tile") return "tile";
  if (spec.profile === "map") return "map";
  if (spec.profile === "character") return spec.production === "creature" ? "creature" : "character";
  if (spec.production === "button") return "button";
  if (spec.production === "chest") return "states";
  if (spec.production === "tree" || spec.production === "crop") return "plant";
  if (spec.profile === "environment") return "environment";
  return "prop";
}

function legacyReference(spec: AssetSpec, edition?: ReferenceEdition) {
  if (!edition || spec.variant.effectStage === "sequence") return;
  const card = cards[subject(spec)];
  const notes = [
    "Pixelbolt 0.23.0 craft reference. Use the technique to invent the requested asset. The brief, palette, canvas and submission tool schema take precedence over all examples. Express the technique with the available operations.",
    "Official pixel-art skill: A valid recipe can still look bad.",
    card.guide + ": " + card.guideExcerpt,
    card.advice,
    card.example + " (excerpt): " + JSON.stringify(card.excerpt),
  ];
  if (spec.form === "clip") {
    const motion = cards.animation;
    notes.push("Motion study: " + motion.advice, motion.example + " (excerpt): " + JSON.stringify(motion.excerpt));
  }
  return { example: card.example, instruction: notes.join("\n") };
}
export function drawingReference(spec: AssetSpec, edition?: ReferenceEdition): DrawingReference | undefined {
  if (!edition || spec.variant.effectStage === "sequence") return;
  if (edition === previousReferencePack) return legacyReference(spec, edition);
  const kind = subject(spec);
  const card = cards[kind];
  const motion = selectMotionStudy(spec);
  const notes = ["Design original art for this brief using the current tool and canvas.",
    "Pixelbolt craft: block the silhouette and connected colour planes before material accents."];
  // Category examples that describe a gait or idle pose can conflict with the requested action.
  if (spec.profile !== "character" || !motion) {
    if (kind === "prop" || kind === "environment") {
      notes.push(card.guideExcerpt, card.advice);
      const drawing = spec.form === "still" ? referenceDrawing(kind, spec) : undefined;
      if (drawing) notes.push(card.example + " (validated geometry study): " + JSON.stringify(drawing));
    } else {
      notes.push("Technique adapted from " + card.example + ": " + card.advice);
    }
  } else {
    notes.push("Keep the far and near parts distinct and preserve the requested anatomy.");
  }
  if (motion) {
    notes.push("Motion study: " + motion.source + ". " + motion.study,
      "Give the primary moving part a name containing one of these separate words (hyphens or underscores allowed): " +
      motion.parts.join(", ") + ". Keep unrelated details out of that part.");
  }
  return { example: motion && spec.profile === "character" ? motion.source : card.example,
    instruction: notes.join("\n"), motion, edition };
}
