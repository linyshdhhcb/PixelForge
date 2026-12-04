import { apply, applyOp, createDocument, validate, type BoneData, type Timeline } from "@openbone/core";
import { bakeConstraints, eventsBetween, seekAnimation, Skeleton } from "@openbone/runtime";
import { z } from "zod";
import type { AssetSpec } from "@/contracts/asset-plan";
import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import { animationGraphic, animationIssue, characterSourceDigest } from "./character-animation";
import type { AssetEngine } from "./engines";
import { renderPixelFrames } from "./pixelbolt";
import type { Point } from "./ppae-raster";

const version = "0.4.17+clockwork.1";
const size = 64;
const pivot: Point = [32, 53];
const archetype = "clockwork-scout";
const directions = ["E", "W"] as const;
const actions = ["idle", "wave"] as const;
const sampleStep = 0.1;
const poses = {
  idle: [[16, 19], [17, 20], [18, 20], [17, 19], [16, 19], [15, 18]],
  wave: [[16, 19], [19, 31], [17, 43], [10, 44], [18, 42], [19, 31], [16, 19]],
} as const;
const capability = { profile: "character", form: "clip", production: "openbone", sizes: [size], archetypes: [archetype],
  directions, actions } as const;
const recipeSchema = z.object({ direction: z.enum(directions), action: z.enum(actions), color: z.string().regex(/^#[0-9a-f]{6}$/) });

function bone(id: string, parent: string | null, x: number, y: number, length = 0): BoneData {
  return { id, name: id, parent, x, y, length, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0, inherit: "normal" };
}

function rig(action: keyof typeof poses) {
  const doc = createDocument("PixelForge Clockwork Scout", { width: size, height: size, originX: pivot[0], originY: pivot[1], fps: 10 });
  doc.skeleton.bones = [
    bone("root", null, 0, 0), bone("body", "root", 0, 23), bone("head", "body", 2, 15),
    bone("upper_arm", "body", 7, 7, 9), bone("forearm", "upper_arm", 9, 0, 10),
    bone("target", "root", 16, 19), bone("foot_left", "root", -4, 0), bone("foot_right", "root", 4, 0),
  ];
  doc.skeleton.ik.push({
    id: "arm_ik", name: "arm_ik", bones: ["upper_arm", "forearm"], target: "target", mix: 1,
    bendPositive: false, softness: 0, stretch: false, compress: false,
  });
  const positions = poses[action];
  const timelines = (["x", "y"] as const).map((property, index): Timeline => ({
    target: "bone", id: "target", property,
    keys: positions.map((point, frame) => ({ time: frame / 10, value: point[index]!, curve: "linear" })),
  }));
  if (action === "wave") doc.events.push({ id: "hand-raised", name: "hand-raised", int: 0, float: 0, string: "" });
  doc.animations.push({
    id: action, name: action, duration: positions.length / 10, timelines,
    events: action === "wave" ? [{ time: 0.2, event: "hand-raised" }] : [],
  });
  if (validate(doc).some(issue => issue.level === "error")) throw animationIssue("invalid_openbone_rig");
  return doc;
}

function render(recipe: z.infer<typeof recipeSchema>, spec: AssetSpec) {
  const { action, direction, color } = recipe;
  const doc = rig(action);
  const source = doc.animations[0]!;
  const eventKeys = eventsBetween(doc, source, -0.001, source.duration, false);
  const bake = bakeConstraints(doc, { animation: action, fps: 10, tolerance: 0 });
  for (const op of bake.ops) applyOp(doc, "setKeys", op);
  if (!bake.constraints.includes("arm_ik") || !bake.bones.includes("forearm")) throw animationIssue("openbone_ik_not_baked");
  const skeleton = new Skeleton(doc);
  const animation = doc.animations[0]!;
  const directionsSign = direction === "E" ? 1 : -1;
  const onCanvas = ([x, y]: Point): Point => [Math.round(pivot[0] + x * directionsSign), Math.round(pivot[1] - y)];
  const world = (boneId: string) => skeleton.findBone(boneId)!.world;
  let maxError = 0;
  const frames = poses[action].map((_, index) => {
    seekAnimation(skeleton, animation, index / 10);
    const rawHand = apply(world("forearm"), 10, 0);
    const target = world("target");
    maxError = Math.max(maxError, Math.hypot(rawHand[0] - target.x, rawHand[1] - target.y));
    const ops: DrawOp[] = [];
    function plate(boneId: string, x: number, y: number, w: number, h: number, fill: string) {
      const transform = world(boneId);
      const points = ([[x, y], [x + w, y], [x + w, y + h], [x, y + h]] as Point[])
        .map(([a, b]) => onCanvas(apply(transform, a, b)));
      ops.push({ op: "polygon", points, color: fill });
    }
    plate("foot_left", -3, 0, 5, 14, "#22283a");
    plate("foot_right", -2, 0, 8, 16, "#2f354d");
    plate("foot_right", 1, 1, 6, 3, "#9c7350");
    plate("body", -11, -9, 6, 19, "#302b41");
    plate("body", -7, -9, 15, 20, "#29293c");
    plate("body", -5, -7, 11, 16, color);
    plate("body", -4, 3, 10, 4, "#d89658");
    plate("head", -8, -6, 16, 17, "#29293c");
    plate("head", -6, -4, 13, 13, "#b57d51");
    plate("head", -4, 0, 12, 6, "#34364a");
    plate("head", 0, 1, 6, 4, "#8ee9e2");
    plate("head", -4, 10, 2, 4, "#b57d51");
    plate("upper_arm", 0, -3, 10, 6, "#26283c");
    plate("upper_arm", 1, -1, 7, 3, "#b68252");
    plate("forearm", 0, -3, 11, 6, "#26283c");
    plate("forearm", 1, -1, 8, 3, "#d89658");
    plate("forearm", 9, -2, 3, 4, "#8ee9e2");
    return { name: `f${index + 1}`, ops, anchors: { main_hand: onCanvas(rawHand), ground: pivot },
      durationMs: Math.round(sampleStep * 1000),
      events: eventKeys.filter(event => Math.round(event.time * 10) === index).map(event => event.name) };
  });
  if (maxError > 1) throw animationIssue("openbone_ik_target_missed");
  const pixels = renderPixelFrames(size, frames.map(({ name, ops }) => ({ name, ops })), spec.palette);
  return animationGraphic(spec, frames.map(({ anchors, durationMs, events }, i) => ({ anchors, durationMs, events,
    pivot, pixels: pixels[i]! })), action === "wave" ? "once" : "loop", {
    sourceDigest: characterSourceDigest(spec, version, color), archetype, mirrored: direction === "W",
    source: { preset: archetype, version, color },
    bake: { samples: bake.samples, bones: bake.bones, constraints: bake.constraints,
      keys: bake.ops.reduce((total, timeline) => total + timeline.keys.length, 0),
      maxTargetErrorPx: Number(maxError.toFixed(4)) },
    bakedTracks: bake.ops,
  });
}

export const openboneEngine: AssetEngine = {
  id: "openbone", version,
  capabilities: () => [capability],
  supports: spec => spec.profile === capability.profile && spec.form === capability.form && spec.production === capability.production &&
    spec.size === size && spec.archetype === archetype && directions.some(direction => direction === spec.variant.direction) &&
    actions.some(action => action === spec.variant.action),
  estimate: () => ({ modelRuns: 0, outputBytes: 32 * 1024 }),
  async prepare(spec) {
    return recipeSchema.parse({ direction: spec.variant.direction, action: spec.variant.action,
      color: (spec.variant.color ?? spec.color ?? "#647478").toLowerCase() });
  },
  generate: (recipe, spec) => render(recipeSchema.parse(recipe), spec),
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};
