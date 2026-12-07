import type { Node } from "@gltf-transform/core";
import { mat4 } from "gl-matrix";
import type { Joint, Pose } from "@/contracts/motion";
import type { RigBakeInput, RigSourceView } from "@/contracts/rig-import";
import { canonicalDigest } from "@/domain/canonical-json";
import { animationGraphic, type MotionFrame } from "../generation/engines/animation/character-animation";
import { rasterImage, type Graphic } from "../generation/engines/pixelbolt/pixelbolt";
import type { Point } from "../generation/engines/ppae/ppae-raster";
import { loadRigSource, rigIssue } from "./model";
import { animationSampler, meshPrimitives, worldPositions } from "./pose";
import { prepareSurfaces, projection, renderPixels, type Screen } from "./raster";

export const RIG_BAKER = "gltf-pixel-baker/1";

type Projector = ReturnType<typeof projection>;
const bound = (coordinate: number) => Math.max(0, Math.min(1, coordinate));

function hierarchy(nodes: Node[]) {
  const map = new Map(nodes.map((node, i) => [node, `joint-${i + 1}`]));
  const root: Joint = { jointId: "rig-root", name: "Rig root", parent: null, anatomicalSide: "center" };
  const joints: Joint[] = nodes.map(node => {
    let parent = node.getParentNode();
    while (parent && !map.has(parent)) parent = parent.getParentNode();
    const id = map.get(node)!;
    const name = node.getName().slice(0, 64).trim() || id;
    return { jointId: id, name, parent: parent ? map.get(parent)! : root.jointId, anatomicalSide: "center" };
  });
  return [root, ...joints];
}

type Frame = { geometry: Float32Array[]; joints: Float32Array };

function screenFor(frames: Frame[], size: number): Screen {
  let lowX = Infinity, highX = -Infinity, lowY = Infinity, highY = -Infinity;
  for (const frame of frames) for (const vertices of frame.geometry) {
    for (let i = 0; i < vertices.length; i += 3) {
      lowX = Math.min(lowX, vertices[i]!);
      highX = Math.max(highX, vertices[i]!);
      lowY = Math.min(lowY, vertices[i + 1]!);
      highY = Math.max(highY, vertices[i + 1]!);
    }
  }
  const pad = Math.max(2, Math.round(size * 0.09));
  const scale = (size - 2 * pad) / Math.max(highX - lowX, highY - lowY);
  if (!Number.isFinite(scale) || scale <= 0) throw rigIssue("empty_geometry");
  return { size, scale, left: (lowX + highX) / 2 - size / (2 * scale), top: lowY + (size - pad) / scale };
}

function individualPose(joints: Joint[], values: Float32Array, screen: Screen, pivot: Point): Pose["joints"] {
  const entries: Pose["joints"] = { "rig-root": { x: pivot[0] / screen.size, y: pivot[1] / screen.size, visible: true, zIndex: 0 } };
  const sorted = joints.slice(1).map((joint, i) => ({ joint, i })).sort((a, b) => values[a.i * 3 + 2]! - values[b.i * 3 + 2]!);
  sorted.forEach(({ joint, i }, zIndex) => {
    const x = (values[i * 3]! - screen.left) * screen.scale / screen.size;
    const y = (screen.top - values[i * 3 + 1]!) * screen.scale / screen.size;
    entries[joint.jointId] = { x: bound(x), y: bound(y), visible: x >= 0 && x <= 1 && y >= 0 && y <= 1, zIndex: zIndex + 1 };
  });
  return entries;
}

export async function bakeRig(bytes: Uint8Array, source: RigSourceView, options: RigBakeInput, checkpoint: () => void): Promise<Graphic> {
  const { document, meshNodes, joints, animations, triangles, vertices } = await loadRigSource(bytes);
  const { size, fps, direction, animation, playback } = options;
  const details = animations[animation];
  if (!details?.available) throw rigIssue("animation_unavailable");
  const sourceAnimation = document.getRoot().listAnimations()[animation]!;
  const apply = animationSampler(sourceAnimation);
  const outputName = source.name.replace(/\.[^.]+$/, "");
  const jointTree = hierarchy(joints);
  const frameCount = Math.min(64, Math.max(2, Math.round(details.durationMs * fps / 1000)));
  if (vertices * (frameCount + 1) > 3_000_000) throw rigIssue("sampling_budget");
  const mesh = meshPrimitives(meshNodes);
  const surfaces = await prepareSurfaces(mesh);
  const project: Projector = projection(direction);
  function sample(): Frame {
    const worlds = new Map([...meshNodes, ...joints].map(node => [node, mat4.clone(node.getWorldMatrix())]));
    const coordinates = Float32Array.from(joints.flatMap(node => {
      const world = worlds.get(node)!;
      const position = [world[12]!, world[13]!, world[14]!];
      if (position.some(value => !Number.isFinite(value))) throw rigIssue("non_finite_geometry");
      return position;
    }));
    return { geometry: mesh.map(item => project(worldPositions(item, worlds))), joints: project(coordinates) };
  }
  checkpoint();
  const base = sample();
  const samples: Frame[] = [];
  for (let i = 0; i < frameCount; i++) {
    checkpoint();
    const denominator = playback === "loop" ? frameCount : frameCount - 1;
    apply(i * (details.durationMs / 1000) / denominator);
    samples.push(sample());
    await Bun.sleep(0);
  }
  const screen = screenFor([base, ...samples], size);
  const pad = Math.max(2, Math.round(size * 0.09));
  const pivot: Point = [Math.floor(size / 2), size - pad];
  const budget = { remaining: 50_000_000 };
  const frames: MotionFrame[] = [];
  const poses: Pose[] = [];
  for (const [i, frame] of samples.entries()) {
    checkpoint();
    const durationMs = Math.round(details.durationMs * (i + 1) / frameCount) - Math.round(details.durationMs * i / frameCount);
    const pixels = renderPixels(surfaces, frame.geometry, screen, budget);
    frames.push({ pixels, durationMs, pivot, anchors: { ground: pivot } });
    poses.push({ poseId: `f${i + 1}`, durationMs, joints: individualPose(jointTree, frame.joints, screen, pivot) });
    await Bun.sleep(0);
  }
  const action = `clip-${animation + 1}`;
  const result = animationGraphic({ key: "imported-rig", name: outputName, description: details.name, profile: "character",
    form: "clip", size, palette: { policy: "guided", colors: [] }, variant: { key: action, label: details.name, action, direction } },
  frames, playback, {
    renderer: RIG_BAKER, source, sourceAnimation: details, skinnedJoints: joints.length, triangles, sampledFrames: frameCount,
    timingPolicy: "uniform sampling at requested FPS, capped at 64 frames",
  }, { minColors: 1, allowIdenticalPixels: true });
  const baseImage = rasterImage(renderPixels(surfaces, base.geometry, screen, budget), size, size, { minColors: 1 });
  return {
    ...result,
    riggedMotion: {
      source: canonicalDigest({ sha: source.sha256, direction, renderer: RIG_BAKER, screen }),
      name: outputName,
      base: { png: baseImage.png, payload: {
        logicalSize: [size, size], groundOrigin: pivot, state: "default", predecessorRevisionId: null,
        views: [{ direction, fileId: "reference", rect: [0, 0, size, size], sourceOffset: [0, 0] }],
      } },
      rig: { logicalCell: [size, size], groundOrigin: pivot, directions: [direction], mirror: { policy: "none" },
        parts: [{ partId: "body", label: "Body" }], slots: [{ slotId: "body", label: "Body" }], sockets: [],
        stances: ["default"], socketTolerancePx: 1 },
      motion: { action, direction, projection: "three_quarter", generationCell: [size, size], loop: playback === "loop",
        referencePose: individualPose(jointTree, base.joints, screen, pivot), poses, skeleton: { kind: "custom", joints: jointTree } },
      jointSockets: [],
    },
  };
}
