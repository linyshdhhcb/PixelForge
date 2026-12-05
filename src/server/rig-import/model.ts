import { NodeIO, type Animation, type Document, type JSONDocument, type Node } from "@gltf-transform/core";
import { MAX_RIG_SOURCE_BYTES, type RigSourceView } from "@/contracts/rig-import";
import { DomainFailure } from "../errors";

const limits = { nodes: 1024, joints: 255, triangles: 100_000, vertices: 100_000, clips: 64, keys: 200_000, duration: 30_000 };
const embeddedResource = /^data:(?:application\/(?:octet-stream|gltf-buffer)|image\/(?:png|jpeg));base64,[a-z\d+/=\r\n]+$/i;
const sizes: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

export function rigIssue(reason: string) {
  return new DomainFailure("validation_failed", "The rigged model could not be imported", { reason });
}

async function parseSource(bytes: Uint8Array): Promise<{ document: Document; format: "glb" | "gltf" }> {
  if (bytes.byteLength < 16 || bytes.byteLength > MAX_RIG_SOURCE_BYTES) throw rigIssue("invalid_size");
  const io = new NodeIO();
  const isBinary = new TextDecoder().decode(bytes.subarray(0, 4)) === "glTF";
  let source: JSONDocument;
  try {
    source = isBinary ? await io.binaryToJSON(bytes)
      : { json: JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), resources: {} };
    const json = source.json;
    if (json.asset?.version !== "2.0") throw rigIssue("gltf_version");
    if (json.extensionsRequired?.length) throw rigIssue("required_extension");
    const uris = [...(json.buffers ?? []), ...(json.images ?? [])].flatMap(resource => resource.uri === undefined ? [] : [resource.uri]);
    if (uris.some(uri => typeof uri !== "string" || !embeddedResource.test(uri))) throw rigIssue("external_resource");
    if ((json.nodes?.length ?? 0) > limits.nodes || (json.animations?.length ?? 0) > limits.clips ||
        (json.images?.length ?? 0) > 8 || (json.accessors?.length ?? 0) > 2_048 ||
        json.accessors?.some(accessor => !Number.isInteger(accessor.count) || accessor.count < 1 || accessor.count > limits.keys * 2) ||
        (json.accessors ?? []).reduce((total, item) => total + item.count * (sizes[item.type] ?? Infinity), 0) > 8_000_000 ||
        json.buffers?.some(buffer => !Number.isSafeInteger(buffer.byteLength) || buffer.byteLength < 0) ||
        (json.buffers ?? []).reduce((total, buffer) => total + buffer.byteLength, 0) > MAX_RIG_SOURCE_BYTES) {
      throw rigIssue("model_limits");
    }
    return { document: await io.readJSON(source), format: isBinary ? "glb" : "gltf" };
  } catch (error) {
    if (error instanceof DomainFailure) throw error;
    throw rigIssue("invalid_gltf");
  }
}

function inspectAnimation(animation: Animation, index: number, skeleton: ReadonlySet<Node>): RigSourceView["animations"][number] {
  let end = 0;
  let keyCount = 0;
  let relevant = false;
  const targets = new Map<Node, Set<string>>();
  for (const channel of animation.listChannels()) {
    const node = channel.getTargetNode();
    const path = channel.getTargetPath();
    const sampler = channel.getSampler();
    const input = sampler?.getInput();
    const output = sampler?.getOutput();
    if (!node || !path || !sampler || !input || !output || input.getType() !== "SCALAR") throw rigIssue("invalid_animation");
    const paths = targets.get(node) ?? new Set();
    if (paths.has(path)) throw rigIssue("invalid_animation");
    targets.set(node, paths.add(path));
    const keys = input.getCount();
    const multiplier = sampler.getInterpolation() === "CUBICSPLINE" ? 3 : 1;
    const targetCount = node.getMesh()?.listPrimitives()[0]?.listTargets().length ?? 0;
    const expected = path === "rotation" ? 4 : path === "weights" ? 1 : 3;
    if (output.getElementSize() !== expected || output.getCount() !== keys * multiplier * (path === "weights" ? targetCount : 1)) {
      throw rigIssue("invalid_animation_channel");
    }
    let previous = -1;
    for (let i = 0; i < keys; i++) {
      const time = input.getScalar(i);
      if (!Number.isFinite(time) || time < 0 || time <= previous) throw rigIssue("invalid_keyframe_time");
      previous = time;
    }
    end = Math.max(end, previous);
    keyCount += keys;
    relevant ||= skeleton.has(node) || Boolean(node.getMesh());
  }
  const durationMs = Math.round(end * 1000);
  return { index, name: animation.getName().trim().slice(0, 80) || `Animation ${index + 1}`, durationMs,
    available: relevant && keyCount <= limits.keys && durationMs >= 80 && durationMs <= limits.duration };
}

export async function loadRigSource(bytes: Uint8Array) {
  const { document, format } = await parseSource(bytes);
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw rigIssue("no_scene");
  const sceneNodes = new Set<Node>();
  const visit = (node: Node) => {
    if (sceneNodes.has(node)) throw rigIssue("invalid_node_hierarchy");
    sceneNodes.add(node);
    node.listChildren().forEach(visit);
  };
  scene.listChildren().forEach(visit);
  const meshNodes = [...sceneNodes].filter(node => node.getMesh());
  const joints = new Set<Node>();
  let vertices = 0;
  let triangles = 0, primitiveCount = 0;
  for (const node of meshNodes) {
    const skin = node.getSkin();
    if (skin) {
      const list = skin.listJoints();
      const bind = skin.getInverseBindMatrices();
      if (!list.length || (bind && (bind.getType() !== "MAT4" || bind.getCount() !== list.length))) throw rigIssue("invalid_skin");
      list.forEach(joint => {
        if (!sceneNodes.has(joint)) throw rigIssue("invalid_skin");
        joints.add(joint);
      });
    }
    for (const primitive of node.getMesh()!.listPrimitives()) {
      if (++primitiveCount > 128) throw rigIssue("mesh_limits");
      const position = primitive.getAttribute("POSITION");
      if (!position || position.getElementSize() !== 3 || primitive.getMode() !== 4) throw rigIssue("triangles_required");
      const count = position.getCount();
      const ids = primitive.getIndices();
      const total = ids?.getCount() ?? count;
      if (total % 3 !== 0) throw rigIssue("invalid_triangles");
      vertices += count;
      triangles += total / 3;
      if (vertices > limits.vertices || triangles > limits.triangles || primitive.listTargets().length > 16) throw rigIssue("mesh_limits");
      if (primitive.listAttributes().some(attribute => attribute.getCount() !== count)) throw rigIssue("invalid_attributes");
      if (skin && (!primitive.getAttribute("JOINTS_0") || !primitive.getAttribute("WEIGHTS_0"))) throw rigIssue("missing_skin_weights");
    }
  }
  if (!triangles || !joints.size) throw rigIssue("animated_skin_required");
  if (joints.size > limits.joints) throw rigIssue("joint_limit");
  const influenced = new Set<Node>([...joints, ...meshNodes]);
  for (const node of influenced) {
    const parent = node.getParentNode();
    if (parent) influenced.add(parent);
  }
  const animations = root.listAnimations().map((animation, index) => inspectAnimation(animation, index, influenced));
  if (!animations.some(animation => animation.available)) throw rigIssue("no_supported_animations");
  return { document, format, meshNodes, joints: Array.from(joints), animations, triangles, vertices };
}
