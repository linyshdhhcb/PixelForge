import { apply, applyOp, createDocument, validate, type BoneData, type BoundingBoxAttachment, type Timeline } from "@openbone/core";
import { bakeConstraints, eventsBetween, seekAnimation, Skeleton } from "@openbone/runtime";
import { z } from "zod";
import type { AssetSpec } from "@/contracts/asset-plan";
import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import type { Joint, Pose } from "@/contracts/motion";
import { animationGraphic, animationIssue, characterSourceDigest } from "./character-animation";
import type { AssetEngine } from "../registry";
import { rasterImage, renderPixelFrames, type Graphic } from "../pixelbolt/pixelbolt";
import type { Point } from "../ppae/ppae-raster";

const version = "0.4.17+clockwork.3";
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
const elbow: BoundingBoxAttachment = {
  type: "boundingBox", name: "elbow-fabric", vertices: [6, -2, 12, -2, 12, 2, 6, 2],
  weights: [[6, -2, 0.85], [12, -2, 0.15], [12, 2, 0.15], [6, 2, 0.85]].map(([x, y, blend]) => [
    { bone: "upper_arm", x: x!, y: y!, weight: blend! },
    { bone: "forearm", x: x! - 9, y: y!, weight: 1 - blend! },
  ]),
};

function bone(id: string, parent: string | null, x: number, y: number, length = 0): BoneData {
  return { id, name: id, parent, x, y, length, rotation: 0, scaleX: 1, scaleY: 1, shearX: 0, shearY: 0, inherit: "normal" };
}

function rig(action: keyof typeof poses, edit?: AssetSpec["variant"]["frameEdit"]) {
  const doc = createDocument("PixelForge Clockwork Scout", { width: size, height: size, originX: pivot[0], originY: pivot[1], fps: 10 });
  doc.skeleton.bones = [
    bone("root", null, 0, 0), bone("body", "root", 0, 23), bone("head", "body", 2, 15),
    bone("upper_arm", "body", 7, 7, 9), bone("forearm", "upper_arm", 9, 0, 10),
    bone("hand", "forearm", 10, 0), bone("target", "root", 16, 19),
    bone("foot_left", "root", -4, 0), bone("foot_right", "root", 4, 0),
  ];
  doc.skeleton.ik.push({
    id: "arm_ik", name: "arm_ik", bones: ["upper_arm", "forearm"], target: "target", mix: 1,
    bendPositive: false, softness: 0, stretch: false, compress: false,
  });
  doc.skeleton.slots.push({ id: "elbow", name: "Elbow", bone: "upper_arm", color: "#ffffff", blend: "normal", attachment: null });
  const positions = poses[action].map(([x, y], index) => index === edit?.index && edit.handOffset
    ? [x + edit.handOffset[0], y + edit.handOffset[1]] : [x, y]);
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
  const edit = spec.variant.frameEdit;
  const doc = rig(action, edit);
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
  const joints: Joint[] = doc.skeleton.bones.filter(({ id }) => id !== "target").map(({ id, parent }) => ({
    jointId: id, parent, name: id.replaceAll("_", " "),
    anatomicalSide: id === "foot_left" ? "left" : ["upper_arm", "forearm", "hand", "foot_right"].includes(id) ? "right" : "center",
  }));
  const motionPoses: Pose[] = [];
  const skinnedOutline: Point[][] = [];
  const frames = poses[action].map((_, index) => {
    seekAnimation(skeleton, animation, index / 10);
    const rawHand = apply(world("forearm"), 10, 0);
    const target = world("target");
    maxError = Math.max(maxError, Math.hypot(rawHand[0] - target.x, rawHand[1] - target.y));
    const durationMs = index === edit?.index ? edit.durationMs : spec.variant.frameDurationMs ?? Math.round(sampleStep * 1000);
    motionPoses.push({ poseId: `f${index + 1}`, durationMs, joints: Object.fromEntries(joints.map(({ jointId }, zIndex) => {
      const { x, y } = world(jointId);
      const [canvasX, canvasY] = onCanvas([x, y]);
      return [jointId, { x: canvasX / size, y: canvasY / size, visible: true, zIndex }];
    })) });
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
    const deformed = skeleton.attachmentWorldVertices(skeleton.findSlot("elbow")!, elbow);
    const cuff = Array.from({ length: deformed.length / 2 }, (_, i) => onCanvas([deformed[i * 2]!, deformed[i * 2 + 1]!]));
    skinnedOutline.push(cuff);
    ops.push({ op: "polygon", points: cuff, color: "#855a51" });
    plate("forearm", 9, -2, 3, 4, "#8ee9e2");
    return { name: `f${index + 1}`, ops, anchors: { main_hand: onCanvas(rawHand), ground: pivot },
      durationMs: Math.round(sampleStep * 1000),
      events: eventKeys.filter(event => Math.round(event.time * 10) === index).map(event => event.name) };
  });
  if (maxError > 1) throw animationIssue("openbone_ik_target_missed");
  const pixels = renderPixelFrames(size, frames.map(({ name, ops }) => ({ name, ops })), spec.palette);
  const sourceDigest = characterSourceDigest(spec, version, color);
  const clip = animationGraphic(spec, frames.map(({ anchors, durationMs, events }, i) => ({ anchors, durationMs, events,
    pivot, pixels: pixels[i]! })), action === "wave" ? "once" : "loop", {
    sourceDigest, archetype, mirrored: direction === "W",
    source: { preset: archetype, version, color },
    bake: { samples: bake.samples, bones: bake.bones, constraints: bake.constraints,
      keys: bake.ops.reduce((total, timeline) => total + timeline.keys.length, 0),
      maxTargetErrorPx: Number(maxError.toFixed(4)) },
    bakedTracks: bake.ops, skinnedOutline, frameEdit: edit,
  });
  return {
    ...clip,
    riggedMotion: riggedMotion(sourceDigest, spec.name, direction, action, pixels[0]!, joints, motionPoses),
  };
}

function supportedEdit(spec: AssetSpec) {
  const edit = spec.variant.frameEdit;
  const action = spec.variant.action;
  return !edit || ((action === "idle" || action === "wave") && edit.index < poses[action].length &&
    (!edit.handOffset || edit.index > 0));
}

function riggedMotion(source: string, name: string, direction: typeof directions[number], action: keyof typeof poses,
  firstFrame: Uint8Array, joints: Joint[], motionPoses: Pose[]): NonNullable<Graphic["riggedMotion"]> {
  const reflected = new Uint8Array(firstFrame.length);
  for (let y = 0; y < size; y++) {
    for (let x = 1; x < size; x++) {
      const src = (y * size + x) * 4;
      reflected.set(firstFrame.subarray(src, src + 4), (y * size + size - x) * 4);
    }
  }
  const east = direction === "E" ? firstFrame : reflected;
  const west = direction === "W" ? firstFrame : reflected;
  const views = new Uint8Array(firstFrame.length * 2);
  for (let y = 0; y < size; y++) {
    views.set(east.subarray(y * size * 4, (y + 1) * size * 4), y * size * 8);
    views.set(west.subarray(y * size * 4, (y + 1) * size * 4), y * size * 8 + size * 4);
  }
  return {
    name, source,
    base: {
      png: rasterImage(views, size * 2, size).png,
      payload: { logicalSize: [size, size], groundOrigin: pivot, state: "default", predecessorRevisionId: null,
        views: directions.map((facing, i) => ({ direction: facing, rect: [i * size, 0, size, size], sourceOffset: [0, 0], fileId: "reference" })) },
    },
    rig: {
      logicalCell: [size, size], groundOrigin: pivot, directions: [...directions],
      mirror: { policy: "explicit", pairs: [{ source: "E", target: "W" }] },
      slots: [{ slotId: "main-hand", label: "Main hand" }], parts: [{ partId: "body", label: "Body" }],
      sockets: [{ socketId: "main_hand", anatomicalSide: "right", purpose: "grip" }],
      stances: ["default"], socketTolerancePx: 1,
    },
    motion: { skeleton: { kind: "custom", joints }, generationCell: [size, size], direction, projection: "side", action,
      referencePose: motionPoses[0]!.joints, poses: motionPoses, loop: action === "idle" },
  };
}

export const openboneEngine: AssetEngine = {
  id: "openbone", version,
  capabilities: () => [capability],
  supports: spec => spec.profile === capability.profile && spec.form === capability.form && spec.production === capability.production &&
    spec.size === size && spec.archetype === archetype && directions.some(direction => direction === spec.variant.direction) &&
    actions.some(action => action === spec.variant.action) && supportedEdit(spec),
  estimate: () => ({ modelRuns: 0, outputBytes: 32 * 1024 }),
  async prepare(spec) {
    return recipeSchema.parse({ direction: spec.variant.direction, action: spec.variant.action,
      color: (spec.variant.color ?? spec.color ?? "#647478").toLowerCase() });
  },
  generate: (recipe, spec) => render(recipeSchema.parse(recipe), spec),
  inspect: ({ foreground, paletteColors }) => ({ foreground, paletteColors }),
};
