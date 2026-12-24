import { compareParts, measurePart } from "./facing";
import { canonicalDigest } from "@/domain/canonical-json";
import type { AssetSpec } from "@/contracts/asset-plan";
import type { DrawOp } from "@/contracts/pixelbolt-recipe";
import { renderPixelFrames } from "../pixelbolt/pixelbolt";
import { animationGraphic } from "../animation/character-animation";
import { checkLoop } from "../animation/loop-continuity";
import { digest } from "../review/evidence";
import { requireIdentity as check, type Recipe, type Feature } from "./contract";
import type { Point } from "../ppae/ppae-raster";
import { animationFitsPixelBudget } from "@/lib/media/animation-budget";

function op(raw: number[], palette: string[], owner?: Feature): DrawOp {
  const [shape, i, ...c] = raw,
    color = palette[i!];
  const fail = "Invalid primitive " + raw.join(",") + " for " + (owner?.part ?? "accents");
  check(color && (!owner || owner.colors.includes(i!)), fail + ". Check part colors.");
  check(
    c.every((n) => n <= 63),
    fail,
  );
  const [x, y, a, b] = c as [number, number, number, number];
  if (shape === 0 && c.length === 2) return { op: "pixel", x, y, color };
  if (shape === 1 && c.length === 4) return { op: "line", x, y, x2: a, y2: b, color };
  if ((shape === 2 || shape === 3) && c.length === 4 && a > 0 && b > 0 && x + a <= 64 && y + b <= 64)
    return { op: shape === 2 ? "rect" : "ellipse", x, y, w: a, h: b, color };
  check(shape === 4 && c.length >= 6 && c.length % 2 === 0, fail + ". Check canvas and shape length.");
  return { op: "polygon", color, points: Array.from({ length: c.length / 2 }, (_, j) => [c[2 * j]!, c[2 * j + 1]!]) };
}
const luminosity = (color: string) =>
  [0.2126, 0.7152, 0.0722].reduce((v, c, i) => v + c * parseInt(color.slice(1 + i * 2, 3 + i * 2), 16), 0);
function fabric(palette: string[], target: string) {
  const l = luminosity(target);
  const scale = [...palette].sort((a, b) => luminosity(a) - luminosity(b));
  const dark = luminosity(scale[0]!);
  return palette.map((color) => {
    const light = luminosity(color);
    if (light === dark) return color;
    const desired = l * (0.55 + (0.45 * (light - dark)) / Math.max(1, luminosity(scale.at(-1)!) - dark));
    const dist = (c: string) =>
      Math.abs(luminosity(c) - desired) +
      [1, 3, 5].reduce(
        (d, j) => d + 0.2 * Math.abs(parseInt(c.slice(j, j + 2), 16) - parseInt(target.slice(j, j + 2), 16)),
        0,
      );
    return scale.reduce((a, b) => (dist(a) < dist(b) ? a : b));
  });
}
// Anchor the dye to the garment's own lightest cloth, not the global palette maximum.
// The darkest outline stays fixed. Earlier frozen plans retain the original transfer.
function dye(palette: string[], target: string, ink: number[][]) {
  const used = [...new Set(ink.map((atom) => palette[atom[1]!]!))].filter(Boolean);
  const min = Math.min(...palette.map(luminosity));
  const tones = used.filter((c) => luminosity(c) > min).sort((a, b) => luminosity(a) - luminosity(b));
  const rgb = (c: string) => [1, 3, 5].map((n) => parseInt(c.slice(n, n + 2), 16));
  const candidates = palette.includes(target) ? palette : [...palette, target];
  return palette.map((color) => {
    const rank = tones.indexOf(color);
    if (rank < 0) return color;
    if (rank === tones.length - 1) return target;
    const scaled = rgb(target).map((channel) => channel * (0.68 + (0.32 * rank) / (tones.length - 1)));
    const distance = (c: string) => rgb(c).reduce((d, n, i) => d + (n - scaled[i]!) ** 2, 0);
    return candidates.reduce((a, b) => (distance(a) < distance(b) ? a : b));
  });
}
function pixels(buf: Uint8Array) {
  const active: number[] = [];
  for (let i = 3; i < buf.length; i += 4) if (buf[i]) active.push(i >> 2);
  return active;
}
function bounds(points: number[]) {
  check(points.length > 0, "Empty character layer");
  const xs = points.map((i) => i % 64),
    ys = points.map((i) => i >> 6);
  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}
function onSide(r: Recipe, feature: Feature, x: number) {
  if (feature.side === "center" || !["S", "N"].includes(r.direction) || !["mark", "gear"].includes(feature.role))
    return;
  const sign = (feature.side === "right" ? 1 : -1) * (r.direction === "N" ? 1 : -1);
  check((x - r.pivot[0]) * sign > 0, feature.part + " crossed anatomical " + feature.side + " in " + r.direction);
}
function paintLayers(r:Recipe,spec:AssetSpec,visible:Feature[]) {
  return r.layers.map((l) => {
    const f = visible.find((f) => f.part === l.part)!;
    const palette =
      f.role === "garment" && r.wardrobe
        ? spec.character?.dye
          ? dye(r.palette, r.wardrobe.toLowerCase(), l.ink)
          : fabric(r.palette, r.wardrobe)
        : r.palette;
    const ops = l.ink.map((a) => op(a, palette, f));
    const [image] = renderPixelFrames(64, [{ name: l.part, ops }], spec.palette);
    const active = pixels(image!);
    const b = bounds(active);
    onSide(r, f, (b.x0 + b.x1) / 2);
    return { f, image: image!, active, b, hash: digest(image!) };
  });
}
export function referenceParts(r:Recipe,spec:AssetSpec) {
  return paintLayers(r,spec,r.body.features.filter(f=>f.views.includes(r.direction)))
    .map(l=>measurePart(l.f,l.image));
}
function standingLayers(r:Recipe,spec:AssetSpec,reference?:ReturnType<typeof referenceParts>){
  const {features}=r.body, direction=r.direction;

  const visible = features.filter((f) => f.views.includes(direction));
  const names = visible.map((f) => f.part);
  check(
    new Set(features.map((f) => f.part)).size === features.length &&
      features.every((f) => f.colors.every((i) => i < r.palette.length)),
    "Use unique parts and only valid palette indices.",
  );
  check(
    visible.length === r.layers.length && names.every((id) => r.layers.some((l) => l.part === id)),
    "Paint exactly one layer per visible part: " + names.join(","),
  );
  for (const role of ["head", "foot", "garment"])
    check(
      visible.some((f) => f.role === role),
      role + " must be visible in every direction.",
    );
  check(r.layers.reduce((s, l) => s + l.ink.length, 0) <= 480, "Reduce ink to <=480 primitives.");
  const layers = paintLayers(r,spec,visible);
  const parts=layers.map(l=>measurePart(l.f,l.image));
  const facing=reference && compareParts(reference,parts);
  for(const item of facing??[]) {
    if(item.role==="gear" || item.role==="garment")
      check(item.overlap>0,item.part+" lost all reference colors. Restore its original material tones.");
  }
  const standing = bounds(layers.flatMap((l) => l.active));
  const height = standing.y1 - standing.y0 + 1;
  const head = layers.find((l) => l.f.role === "head")!.b,
    headHeight = head.y1 - head.y0 + 1;
  check(
    standing.y1 === r.pivot[1] && Math.abs(height - r.height) <= 2 && Math.abs(headHeight - r.headHeight) <= 2,
    "Standing ink must end at y=" +
      r.pivot[1] +
      ", height " +
      r.height +
      " ±2, head " +
      r.headHeight +
      " ±2. Got bottom " +
      standing.y1 +
      ", height " +
      height +
      ", head " +
      headHeight,
  );
  return {layers,parts,facing,height,headHeight,names};
}

export function standingPixels(r:Recipe,spec:AssetSpec,reference:ReturnType<typeof referenceParts>){
  const {layers}=standingLayers(r,spec,reference);
  const pixels=Buffer.alloc(64*64*4);
  const owners=new Int16Array(4096).fill(-1);
  for(const [index,layer] of layers.entries())for(const i of layer.active){
    pixels.set(layer.image.subarray(i*4,i*4+4),i*4);
    owners[i]=index;
  }
  for(const [index,layer] of layers.entries()){
    if(layer.f.role!=="gear" || layer.active.length<16)continue;
    const visible=layer.active.filter(i=>owners[i]===index);
    const span=(points:number[])=>{
      if(!points.length)return 0;
      const b=bounds(points);
      return Math.max(b.x1-b.x0,b.y1-b.y0)+1;
    };
    check(visible.length>=layer.active.length*.22 && span(visible)>=span(layer.active)*.55,
      layer.f.part+" is hidden in "+r.direction+". Move it clear of the body or paint it in front. Keep blade and tip visible.");
  }
  return pixels;
}
export type CharacterPlane={part:string;role:string;frames:Uint8Array[]};
export function drawCharacter(r: Recipe, spec: AssetSpec, garmentMask?: (mask: Uint8Array) => void, reference?: ReturnType<typeof referenceParts>, planes?:CharacterPlane[]) {
  const {layers,parts,facing,height,headHeight,names}=standingLayers(r,spec,reference);
  if(planes){
    for(const {f} of layers)planes.push({part:f.part,role:f.role,frames:[]});
    if(r.poses.some(p=>p.accents?.length))planes.push({part:"accents",role:"effect",frames:[]});
  }
  const {direction,poses}=r;
  const playback = spec.variant.playback!;
  const trace: { ground: number; visible: Record<string, number>; markers: Record<string, number> }[] = [];
  let targetVisible = 0;
  const frames = poses.map((p, t) => {
    const image = new Uint8Array(64 * 64 * 4);
    for(const plane of planes??[])plane.frames.push(new Uint8Array(image.length));
    const owners = new Int16Array(4096).fill(-1);
    const anchors: Record<string, Point> = { ground: r.pivot };
    const moves = new Map(p.offsets.map((o) => [o.part, o]));
    check(
      moves.size === p.offsets.length && p.offsets.every((o) => names.includes(o.part)),
      "Pose " + t + " has duplicate or invisible offsets. Use only " + names.join(","),
    );
    let ground = -1;
    const markers: Record<string, number> = {};
    for (const [i, l] of layers.entries()) {
      const { x, y } = moves.get(l.f.part) ?? { x: 0, y: 0 };
      const { x0, y0, x1, y1 } = l.b;
      check(
        x0 + x >= 0 && y0 + y >= 0 && x1 + x < 64 && y1 + y < 64,
        "Pose " + t + ": keep " + l.f.part + " on canvas.",
      );
      if (l.f.role === "foot") ground = Math.max(ground, y1 + y);
      const cx = Math.floor((x0 + x1) / 2) + x;
      onSide(r, l.f, (x0 + x1) / 2 + x);
      if (l.f.role === "mark" || l.f.role === "gear") markers[l.f.part] = cx;
      anchors["part-" + i] = [cx, Math.floor((y0 + y1) / 2) + y];
      for (const pt of l.active) {
        const j = pt + x + y * 64;
        image.set(l.image.subarray(pt * 4, pt * 4 + 4), j * 4);
        planes?.[i]!.frames[t]!.set(l.image.subarray(pt*4,pt*4+4),j*4);
        owners[j] = i;
      }
    }
    check(
      Math.abs(ground - r.pivot[1]) <= 1,
      "Pose " + t + " needs a grounded foot at y=" + r.pivot[1] + " ±1, got " + ground,
    );
    if (p.accents?.length) {
      const [fx] = renderPixelFrames(64, [{ name: "fx", ops: p.accents.map((a) => op(a, r.palette)) }], spec.palette);
      for (const pt of pixels(fx!)) {
        const role = layers[owners[pt]!]?.f.role;
        if (role && ["head", "mark", "gear", "foot"].includes(role)) continue;
        image.set(fx!.subarray(pt * 4, pt * 4 + 4), pt * 4);
        planes?.[layers.length]!.frames[t]!.set(fx!.subarray(pt*4,pt*4+4),pt*4);
        owners[pt] = -1;
      }
    }
    if (r.wardrobe && spec.character?.dye) {
      const target = parseInt(r.wardrobe.slice(1), 16);
      for (const [point, owner] of owners.entries())
        if (
          owner >= 0 &&
          layers[owner]!.f.role === "garment" &&
          ((image[point * 4]! << 16) | (image[point * 4 + 1]! << 8) | image[point * 4 + 2]!) === target
        )
          targetVisible++;
    }
    if (garmentMask) {
      const mask = new Uint8Array(owners.length);
      for (const [point, owner] of owners.entries()) if (layers[owner]?.f.role === "garment") mask[point] = 1;
      garmentMask(mask);
    }
    const counts = layers.map(() => 0);
    for (const i of owners) if (i >= 0) counts[i] = counts[i]! + 1;
    for (const [i, l] of layers.entries())
      if (["mark", "gear", "head", "garment"].includes(l.f.role))
        check(
          counts[i]! >= Math.max(2, l.active.length * 0.1),
          "Pose " + t + ": " + l.f.part + " occluded. Keep its identifying area visible.",
        );
    trace.push({ ground, markers, visible: Object.fromEntries(layers.map((l, i) => [l.f.part, counts[i]!])) });
    return { pixels: image, pivot: r.pivot, anchors, durationMs: p.ms };
  });
  check(
    animationFitsPixelBudget(64, 64, frames.length) && (!spec.frameCount || spec.frameCount === frames.length),
    "Check frame budget/count.",
  );
  if (r.wardrobe && spec.character?.dye) check(targetVisible >= frames.length, "No visible target garment color");
  if (playback === "loop")
    checkLoop(
      frames.map((f) => f.pixels),
      64,
    );
  const protectedLayers = layers.filter((l) => l.f.role !== "garment").map((l) => [l.f.part, l.hash]);
  const wardrobeLayers = layers.filter((l) => l.f.role === "garment").map((l) => [l.f.part, l.hash]);
  const metadata = {
    source: "agent-authored-geometry",
    character: r,
    registration: {
      parts,
      ...(facing && { facing }),
      height,
      headHeight,
      trace,
      protectedHash: canonicalDigest({ protectedLayers, poses: r.poses }),
      garmentHash: canonicalDigest(wardrobeLayers),
      layers: protectedLayers,
    },
  };
  return animationGraphic(spec, frames, playback, metadata, { atlasColumns: 8 });
}
