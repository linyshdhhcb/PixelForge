import type { Accessor, Animation, Node, Primitive } from "@gltf-transform/core";
import { mat4, quat, vec3 } from "gl-matrix";
import { rigIssue } from "./model";

function finite(values: ArrayLike<number>) {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) throw rigIssue("non_finite_geometry");
  return values;
}

export function animationSampler(animation: Animation) {
  const channels = animation.listChannels().map(channel => {
    const node = channel.getTargetNode()!;
    const path = channel.getTargetPath()!;
    const sampler = channel.getSampler()!;
    const input = sampler.getInput()!;
    const output = sampler.getOutput()!;
    const mode = sampler.getInterpolation();
    const weights = path === "weights";
    const stride = weights ? node.getMesh()!.listPrimitives()[0]!.listTargets().length : output.getElementSize();
    const entries = (index: number, target: number[]) => {
      if (weights) {
        for (let i = 0; i < stride; i++) target[i] = output.getScalar(index * stride + i);
      } else output.getElement(index, target);
      finite(target);
      return target;
    };
    const a = Array<number>(stride), b = Array<number>(stride), out = Array<number>(stride);
    const ta = Array<number>(stride), tb = Array<number>(stride);
    return (seconds: number) => {
      let lo = 0;
      let hi = input.getCount() - 1;
      if (seconds <= input.getScalar(lo)) hi = lo;
      if (seconds >= input.getScalar(hi) && hi > lo) lo = hi;
      while (lo + 1 < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (seconds < input.getScalar(mid)) hi = mid;
        else lo = mid;
      }
      const span = input.getScalar(hi) - input.getScalar(lo);
      const t = span <= 0 ? 0 : Math.min(1, Math.max(0, (seconds - input.getScalar(lo)) / span));
      const cubic = mode === "CUBICSPLINE";
      entries(cubic ? lo * 3 + 1 : lo, a);
      if (lo === hi || mode === "STEP") {
        for (let i = 0; i < stride; i++) out[i] = a[i]!;
      } else {
        entries(cubic ? hi * 3 + 1 : hi, b);
        if (cubic) {
          entries(lo * 3 + 2, ta);
          entries(hi * 3, tb);
          const t2 = t * t, t3 = t2 * t;
          for (let i = 0; i < stride; i++) out[i] = (2 * t3 - 3 * t2 + 1) * a[i]!
            + (t3 - 2 * t2 + t) * span * ta[i]! + (-2 * t3 + 3 * t2) * b[i]! + (t3 - t2) * span * tb[i]!;
        } else if (path === "rotation") {
          quat.slerp(out as quat, a as quat, b as quat, t);
        } else {
          for (let i = 0; i < stride; i++) out[i] = a[i]! + (b[i]! - a[i]!) * t;
        }
      }
      if (path === "rotation") {
        if (quat.length(out as quat) < 0.00001) throw rigIssue("invalid_rotation");
        quat.normalize(out as quat, out as quat);
        node.setRotation(out.slice() as [number, number, number, number]);
      } else if (path === "translation") node.setTranslation(out.slice() as [number, number, number]);
      else if (path === "scale") node.setScale(out.slice() as [number, number, number]);
      else node.setWeights(out.slice());
    };
  });
  return (seconds: number) => { for (const channel of channels) channel(seconds); };
}

export interface MeshPrimitive {
  node: Node;
  primitive: Primitive;
  positions: Float32Array;
  indices: Uint32Array;
  morphs: (Float32Array | null)[];
  skin?: { nodes: Node[]; inverseBind: mat4[]; joints: Uint16Array; weights: Float32Array; influences: number };
}

function accessorValues(accessor: Accessor, componentCount: number) {
  if (accessor.getElementSize() !== componentCount) throw rigIssue("invalid_attributes");
  const values = new Float32Array(accessor.getCount() * componentCount);
  const element = Array<number>(componentCount);
  for (let i = 0; i < accessor.getCount(); i++) {
    accessor.getElement(i, element);
    finite(element);
    values.set(element, i * componentCount);
  }
  return values;
}

export { accessorValues };

export function meshPrimitives(nodes: Node[]): MeshPrimitive[] {
  return nodes.flatMap(node => {
    const skin = node.getSkin();
    const skinNodes = skin?.listJoints() ?? [];
    const bind = skin?.getInverseBindMatrices();
    const inverseBind = skinNodes.map((_, index) => {
      if (!bind) return mat4.create();
      const elements = Array<number>(16);
      bind.getElement(index, elements);
      finite(elements);
      return mat4.clone(elements as mat4);
    });
    return node.getMesh()!.listPrimitives().map(primitive => {
      const source = primitive.getAttribute("POSITION")!;
      const count = source.getCount();
      const positions = accessorValues(source, 3);
      const sourceIndices = primitive.getIndices();
      const indices = Uint32Array.from({ length: sourceIndices?.getCount() ?? count }, (_, i) => {
        const index = sourceIndices?.getScalar(i) ?? i;
        if (!Number.isInteger(index) || index < 0 || index >= count) throw rigIssue("invalid_triangle_index");
        return index;
      });
      const morphs = primitive.listTargets().map(target => {
        const positions = target.getAttribute("POSITION");
        if (positions && positions.getCount() !== count) throw rigIssue("invalid_morph_target");
        return positions ? accessorValues(positions, 3) : null;
      });
      const result: MeshPrimitive = { node, primitive, positions, indices, morphs };
      if (!skin) return result;
      const extra = primitive.getAttribute("JOINTS_1");
      if (Boolean(extra) !== Boolean(primitive.getAttribute("WEIGHTS_1")) ||
          primitive.listSemantics().some(name => /^(?:JOINTS|WEIGHTS)_[2-9]/.test(name))) throw rigIssue("unsupported_skin_influences");
      const influences = extra ? 8 : 4;
      const joints = new Uint16Array(count * influences);
      const weights = new Float32Array(count * influences);
      for (let set = 0; set < influences / 4; set++) {
        const ids = accessorValues(primitive.getAttribute(`JOINTS_${set}`)!, 4);
        const factors = accessorValues(primitive.getAttribute(`WEIGHTS_${set}`)!, 4);
        for (let i = 0; i < count * 4; i++) {
          const index = ids[i]!, weight = factors[i]!;
          if (!Number.isInteger(index) || index < 0 || index >= skinNodes.length || weight < 0) throw rigIssue("invalid_skin_weights");
          const offset = Math.floor(i / 4) * influences + set * 4 + i % 4;
          joints[offset] = index;
          weights[offset] = weight;
        }
      }
      for (let offset = 0; offset < weights.length; offset += influences) {
        let sum = 0;
        for (let k = 0; k < influences; k++) sum += weights[offset + k]!;
        if (sum < 0.000001) throw rigIssue("unweighted_vertex");
        for (let k = 0; k < influences; k++) weights[offset + k] = weights[offset + k]! / sum;
      }
      result.skin = { nodes: skinNodes, inverseBind, influences, joints, weights };
      return result;
    });
  });
}

export function worldPositions(mesh: MeshPrimitive, worlds: ReadonlyMap<Node, mat4>) {
  const { node, positions, morphs, skin } = mesh;
  const matrix = worlds.get(node)!;
  const bind = skin?.nodes.map((joint, i) => mat4.multiply(mat4.create(), worlds.get(joint)!, skin.inverseBind[i]!));
  const values = new Float32Array(positions.length);
  const p = vec3.create(), moved = vec3.create();
  const weights = node.getWeights().length ? node.getWeights() : node.getMesh()!.getWeights();
  for (let i = 0; i < positions.length; i += 3) {
    vec3.set(p, positions[i]!, positions[i + 1]!, positions[i + 2]!);
    for (let k = 0; k < morphs.length; k++) {
      const target = morphs[k], weight = weights[k] ?? 0;
      if (target && weight) vec3.set(p, p[0]! + weight * target[i]!, p[1]! + weight * target[i + 1]!, p[2]! + weight * target[i + 2]!);
    }
    if (skin && bind) {
      const offset = (i / 3) * skin.influences;
      for (let k = offset; k < offset + skin.influences; k++) {
        const weight = skin.weights[k]!;
        if (!weight) continue;
        vec3.transformMat4(moved, p, bind[skin.joints[k]!]!);
        for (let c = 0; c < 3; c++) values[i + c] = values[i + c]! + moved[c]! * weight;
      }
    } else {
      vec3.transformMat4(moved, p, matrix);
      values.set(moved, i);
    }
  }
  finite(values);
  return values;
}
