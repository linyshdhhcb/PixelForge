import type { Texture } from "@gltf-transform/core";
import sharp from "sharp";
import { rigIssue } from "./model";
import { accessorValues, type MeshPrimitive } from "./pose";

type Image = { data: Buffer; width: number; height: number };
type Surface = {
  indices: Uint32Array;
  color: number[];
  vertexColor?: Float32Array;
  colorSize: number;
  uv?: Float32Array;
  texture?: Image;
  wrapS: number;
  wrapT: number;
  cutoff: number;
};

export async function prepareSurfaces(meshes: MeshPrimitive[]): Promise<Surface[]> {
  const textures = new Map<Texture, Promise<Image>>();
  function loadTexture(source: Texture) {
    let pending = textures.get(source);
    if (!pending) {
      const bytes = source.getImage();
      if (!bytes || !["image/png", "image/jpeg"].includes(source.getMimeType())) throw rigIssue("unsupported_texture");
      pending = sharp(bytes, { limitInputPixels: 4_194_304, failOn: "error" }).toColourspace("srgb").ensureAlpha().raw()
        .toBuffer({ resolveWithObject: true })
        .then(({ data, info }) => ({ data, width: info.width, height: info.height }), () => { throw rigIssue("invalid_texture"); });
      textures.set(source, pending);
    }
    return pending;
  }
  return await Promise.all(meshes.map(async ({ primitive, indices }) => {
    const material = primitive.getMaterial();
    const color = material?.getBaseColorFactor() ?? [1, 1, 1, 1];
    const source = material?.getBaseColorTexture();
    const settings = material?.getBaseColorTextureInfo();
    const colorAccessor = primitive.getAttribute("COLOR_0");
    const colorSize = colorAccessor?.getElementSize() ?? 4;
    if (colorAccessor && colorSize !== 3 && colorSize !== 4) throw rigIssue("invalid_vertex_color");
    const uv = source && primitive.getAttribute(`TEXCOORD_${settings?.getTexCoord() ?? 0}`);
    if (source && !uv) throw rigIssue("missing_texture_coordinates");
    const texture = source ? await loadTexture(source) : undefined;
    return { indices, color, texture, colorSize, vertexColor: colorAccessor ? accessorValues(colorAccessor, colorSize) : undefined,
      uv: uv ? accessorValues(uv, 2) : undefined, wrapS: settings?.getWrapS() ?? 10497, wrapT: settings?.getWrapT() ?? 10497,
      cutoff: material?.getAlphaMode() === "MASK" ? material.getAlphaCutoff() : material?.getAlphaMode() === "BLEND" ? 0.5 : -1 };
  }));
}

export function projection(direction: "N" | "E" | "S" | "W") {
  const [cos, sin] = ({ S: [1, 0], E: [0, 1], N: [-1, 0], W: [0, -1] } as const)[direction];
  const pitch = Math.PI / 18;
  const c = Math.cos(pitch), s = Math.sin(pitch);
  return (positions: Float32Array) => {
    for (let i = 0; i < positions.length; i += 3) {
      const x = positions[i]!, y = positions[i + 1]!, z = positions[i + 2]!;
      const depth = sin * x + cos * z;
      positions[i] = cos * x - sin * z;
      positions[i + 1] = c * y - s * depth;
      positions[i + 2] = c * depth + s * y;
    }
    return positions;
  };
}

export type Screen = { scale: number; left: number; top: number; size: number };
const clamp = (n: number, min = 0, max = 1) => Math.max(min, Math.min(n, max));
const gamma = (v: number) => Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
const toLinear = Float32Array.from({ length: 256 }, (_, i) => {
  const v = i / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});

function wrapped(coordinate: number, mode: number) {
  if (mode === 33071) return clamp(coordinate);
  const base = Math.floor(coordinate);
  const fraction = coordinate - base;
  return mode === 33648 && Math.abs(base % 2) === 1 ? 1 - fraction : fraction;
}

export function renderPixels(surfaces: Surface[], geometry: Float32Array[], screen: Screen, budget: { remaining: number },
    flatShade?: (rgb:number, light:number)=>number) {
  const { size, scale, left, top } = screen;
  const rgba = new Uint8Array(size * size * 4);
  const depths = new Float32Array(size * size).fill(-Infinity);
  surfaces.forEach(({ indices, color, vertexColor, colorSize, uv, texture, wrapS, wrapT, cutoff }, surfaceIndex) => {
    const vertices = geometry[surfaceIndex]!;
    const zBuffer = depths;
    for (let t = 0; t < indices.length; t += 3) {
      const a = indices[t]!, b = indices[t + 1]!, c = indices[t + 2]!;
      const x = (vertices[a * 3]! - left) * scale, y = (top - vertices[a * 3 + 1]!) * scale;
      const ux = (vertices[b * 3]! - left) * scale - x, uy = (top - vertices[b * 3 + 1]!) * scale - y;
      const vx = (vertices[c * 3]! - left) * scale - x, vy = (top - vertices[c * 3 + 1]!) * scale - y;
      const area = ux * vy - uy * vx;
      if (Math.abs(area) < 0.0001) continue;
      const minX = Math.max(0, Math.floor(x + Math.min(0, ux, vx)));
      const minY = Math.max(0, Math.floor(y + Math.min(0, uy, vy)));
      const maxX = Math.min(size - 1, Math.ceil(x + Math.max(0, ux, vx)) - 1);
      const maxY = Math.min(size - 1, Math.ceil(y + Math.max(0, uy, vy)) - 1);
      budget.remaining -= (maxX - minX + 1) * (maxY - minY + 1);
      if (budget.remaining < 0) throw rigIssue("raster_budget");
      const z = vertices[a * 3 + 2]!;
      const uz = (vertices[b * 3 + 2]! - z) * scale, vz = (vertices[c * 3 + 2]! - z) * scale;
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz;
      const facing = area < 0 ? -1 : 1;
      const light = 0.52 + 0.48 * clamp(facing * (-0.35 * nx - 0.45 * ny + 0.82 * area) / Math.hypot(nx, ny, area));
      for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
          const dx = px + 0.5 - x, dy = py + 0.5 - y;
          const w1 = (dx * vy - dy * vx) / area;
          const w2 = (ux * dy - uy * dx) / area;
          const w0 = 1 - w1 - w2;
          if (Math.min(w0, w1, w2) < -0.00001) continue;
          const index = py * size + px;
          const depth = z + (uz * w1 + vz * w2) / scale;
          if (depth <= zBuffer[index]!) continue;
          let texel = 0;
          if (texture && uv) {
            const u = wrapped(uv[a * 2]! * w0 + uv[b * 2]! * w1 + uv[c * 2]! * w2, wrapS);
            const v = wrapped(uv[a * 2 + 1]! * w0 + uv[b * 2 + 1]! * w1 + uv[c * 2 + 1]! * w2, wrapT);
            texel = (Math.min(texture.height - 1, Math.floor(v * texture.height)) * texture.width
              + Math.min(texture.width - 1, Math.floor(u * texture.width))) * 4;
          }
          const vertex = (channel: number) => vertexColor && channel < colorSize
            ? vertexColor[a * colorSize + channel]! * w0 + vertexColor[b * colorSize + channel]! * w1 + vertexColor[c * colorSize + channel]! * w2 : 1;
          if (cutoff >= 0 && color[3]! * vertex(3) * (texture ? texture.data[texel + 3]! / 255 : 1) < cutoff) continue;
          zBuffer[index] = depth;
          for (let channel = 0; channel < 3; channel++) {
            const tex = texture ? toLinear[texture.data[texel + channel]!]! : 1;
            rgba[index * 4 + channel] = gamma(clamp((flatShade ? 1 : light) * tex * color[channel]! * vertex(channel)));
          }
          if (flatShade) {
            const i = index * 4;
            const rgb = flatShade(rgba[i]! << 16 | rgba[i+1]! << 8 | rgba[i+2]!, light);
            rgba[i] = rgb >> 16;
            rgba[i+1] = rgb >> 8;
            rgba[i+2] = rgb;
          }
          rgba[index * 4 + 3] = 255;
        }
      }
    }
  });
  return rgba;
}
