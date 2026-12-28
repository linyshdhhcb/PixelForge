import { z } from "zod";
import { VoxelDraft, VOXEL_LIMITS, type VoxelRecipe } from "@/contracts/voxel";
import { DomainFailure } from "@/server/errors";
import { compileVoxels, paintPrimitive } from "./grid";
import { sculpt } from "./sculpt";
import { openingViews } from "./sightlines";
import { weld } from "./weld";
import { hoop } from "./hoop";

const faces = ["front", "back", "left", "right", "top"] as const;
type Face = typeof faces[number];
type Op = Exclude<VoxelRecipe["parts"][number]["ops"][number], { op: "views" }>;
type Settings = Pick<VoxelRecipe, "grid" | "palette">;
const point = z.array(z.int().min(0).max(47)).length(3);
const stroke = z.strictObject({
  op: z.enum(["box","ellipsoid","erase","beam","arch","gable","taper","frameX","frameY","frameZ","loopLeft","loopRight","loopTop",...faces]),
  min: point, max: point, c: z.int().min(0).max(12),
  width: z.int().positive().max(48).optional(),
  steps: z.int().positive().max(48).optional(),
});
type Stroke = z.infer<typeof stroke>;
const draft = z.strictObject({
  revise: z.boolean().optional(),
  weld: z.int().min(0).max(2),
  parts: z.array(z.strictObject({
    id: VoxelDraft.shape.parts.element.shape.id,
    show: z.enum([...faces, "hole", "any"]).optional(),
    ops: z.array(stroke).min(1).max(VOXEL_LIMITS.operations),
  })).min(1).max(VOXEL_LIMITS.parts),
});
type Draft = z.infer<typeof draft>;

class StrokeIssue extends Error {
  constructor(public path: (string|number)[], message: string) { super(message); }
}
function isFace(s:string): s is Face { return faces.some(f => f === s); }
function frame(face: Face, n: number) {
  const side = face === "left" || face === "right";
  const top = face === "top";
  const positive = face !== "back" && face !== "left";
  const point = (u:number, v:number, d:number) => side ? [d,v,u] : top ? [u,d,v] : [u,v,d];
  const uStride = side ? n*n : 1, vStride = top ? n*n : n, depth = side ? 1 : top ? n : n*n;
  function first(grid: Uint8Array, u:number, v:number) {
    const base = u*uStride + v*vStride;
    for (let i = 0; i < n; i++) {
      const d = positive ? n-1-i : i;
      const at = base + d*depth;
      if (grid[at]) return {d,at};
    }
  }
  return { positive, point, first };
}

// Mount a rectangular relief on the nearest supporting plane under its footprint.
// Repeated strokes can layer several colours without guessing the absolute depth.
function relief(face: Face, {min,max,c}:Stroke, data: Uint8Array, n: number) {
  const u = face==="left" || face==="right" ? 2 : 0;
  const v = face==="top" ? 2 : 1;
  const u0=min[u]!, v0=min[v]!, u1=max[u]!, v1=max[v]!;
  const thickness = 1;
  const { first, point, positive } = frame(face,n);
  let support = positive ? -1 : n;
  for (let v=v0;v<=v1;v++) for(let u=u0;u<=u1;u++) {
    const hit = first(data,u,v);
    if (hit) support = positive ? Math.max(support,hit.d) : Math.min(support,hit.d);
  }
  if (support<0 || support>=n) throw Error("No support behind relief. Overlap the earlier body or add a bracket first.");
  // A stamp at the grid boundary is flush with the outer face.
  const end = positive ? Math.min(n-1,support+thickness) : Math.max(0,support-thickness);
  const low = positive ? Math.min(support+1,end) : end;
  const high = positive ? end : Math.max(support-1,end);
  return sculpt("box",point(u0,v0,low),point(u1,v1,high),c,undefined,n);
}

function expand(s: Stroke, data: Uint8Array, n:number, view: Draft["parts"][number], index:number): Op[] {
  const {op,min,max,c,width,steps} = s;
  if (min.some((v,i)=>v>=n || max[i]!>=n || (op!=="beam" && v>max[i]!)))
    throw Error("Use ordered min and max corners within grid. Only beams allow reversed endpoints.");
  if (steps!==undefined && op!=="taper") throw Error("Only a taper takes steps.");
  if (op==="loopLeft" || op==="loopRight" || op==="loopTop") {
    const rim = hoop(op,min,max,c,width,data,n);
    view.show="hole";
    view.ops[index]={op:"frameZ",min:rim.min,max:rim.max,c};
    return rim.ops;
  }
  if (width!==undefined && op!=="beam" && !op.startsWith("frame")) throw Error("Only a beam, loop or frame takes width.");
  if (isFace(op)) return relief(op,s,data,n);
  const name = op==="erase" ? "cut" : op==="ellipsoid" ? "ball" : op;
  return sculpt(name,min,max,op==="erase"?0:c,width ?? steps,n);
}

// Bind a declared aperture to its projected rim. Another window must not satisfy a blocked loop.
function matchesOpening(h: ReturnType<typeof openingViews>[number], part: Draft["parts"][number], n:number) {
  if (!h.tilted || h.area<6) return false;
  const frames = part.ops.filter(s=>s.op==="frameX" || s.op==="frameZ");
  return !frames.length || frames.some(({op,min,max})=>{
    if (op.slice(-1).toLowerCase()!==h.axis) return false;
    const u=h.axis==="x"?2:0, d=h.axis==="x"?0:2;
    if (h.minU<=min[u]! || h.maxU>=max[u]!) return false;
    const matches = (lo:number,hi:number) => h.minV>=2*min[1]!+lo && h.maxV<=2*max[1]!+hi+2;
    return matches(min[d]!,max[d]!) || matches(n-1-max[d]!,n-1-min[d]!);
  });
}

// The baked camera looks down at atan(1/2). Project cell faces at half-row
// precision, front to back and top to bottom. An overhang can mask a face
// which is unobstructed in a horizontal orthographic projection.
function visibleParts(face: Face, n:number, data:Uint8Array, owners:Uint8Array) {
  const {first, positive} = frame(face,n);
  const ids = new Set<number>();
  if (face==="top") {
    for (let v=0;v<n;v++) for(let u=0;u<n;u++) {
      const hit=first(data,u,v);
      if (hit) ids.add(owners[hit.at]!);
    }
    return ids;
  }
  const mask = new Uint8Array(n*n*3);
  const acrossX = face==="front" || face==="back";
  for(let depth=0;depth<n;depth++) {
    const d=positive?n-1-depth:depth;
    for(let y=n-1;y>=0;y--) for(let u=0;u<n;u++) {
      const cell = acrossX ? u+n*(y+n*d) : d+n*(y+n*u);
      if (!data[cell]) continue;
      const row = 2*y+depth;
      for(let r=row;r<row+3;r++) {
        const at=n*r+u;
        if (mask[at]) continue;
        mask[at]=1;
        ids.add(owners[cell]!);
      }
    }
  }
  return ids;
}

function checkLandmarks(parts: Draft["parts"], n:number, data: Uint8Array, owners: Uint8Array) {
  let holes: ReturnType<typeof openingViews> | undefined;
  const visible = new Map<Face,Set<number>>();
  for(const [i,part] of parts.entries()) {
    const viewing = part.show;
    if (!viewing || viewing==="any") continue;
    if(viewing==="hole") {
      holes ??= openingViews(data,n);
      if (!holes.some(h=>matchesOpening(h,part,n)))
        throw new StrokeIssue(["parts",i],"No visible aperture. Extend the loop beyond the body outline. Make the rim thin in depth, leave 5 or more cells of air and no backing.");
      continue;
    }
    if (!visible.has(viewing)) visible.set(viewing,visibleParts(viewing,n,data,owners));
    if (!visible.get(viewing)!.has(i+1)) throw new StrokeIssue(["parts",i],
      "This part is completely hidden on its specified face. Put it outside the body, use a face relief last, and avoid covering it.");
  }
}

/** The authoring language is local to the planner. Only canonical v1 operations enter storage. */
function lowerDraft(input: Draft, settings: Settings): VoxelRecipe {
  const {grid, palette} = settings;
  const parts: VoxelRecipe["parts"] = [];
  const data = new Uint8Array(grid**3), owners = new Uint8Array(data.length);
  let count=0, scanned=0;
  const names = new Set<string>();
  const landmarks: Draft["parts"] = [];
  for(const [i,part] of input.parts.entries()) {
    if(names.has(part.id)) throw new StrokeIssue(["parts",i,"id"],"Use a unique id for every part.");
    names.add(part.id);
    const ops: Op[] = [];
    const landmark = {...part, ops:[...part.ops]};
    landmarks.push(landmark);
    for(const [j,command] of part.ops.entries()) {
      const path = ["parts",i,"ops",j];
      let strokes: Op[];
      try { strokes = expand(command,data,grid,landmark,j); }
      catch(err) {
        // Geometry functions emit constant diagnostics and never interpolate input.
        if (!(err instanceof Error) || err.constructor !== Error) throw err;
        throw new StrokeIssue(path,err.message==="Invalid voxel shape" ?
          "Invalid shape. Use a nonzero colour for solids, leave an opening wider than twice the wall, and keep steps <= height." : err.message);
      }
      for (const op of strokes) {
        if (op.op==="repeat" || op.op==="mirror") throw new StrokeIssue(path,"Only plain primitives may be expanded.");
        if (op.op!=="erase" && op.c>palette.length) throw new StrokeIssue(path,"Choose a supplied colour index.");
        scanned += op.max.reduce((size,v,k)=>size*(v-op.min[k]!+1),1);
        if (++count>VOXEL_LIMITS.operations || scanned>VOXEL_LIMITS.scanned) throw new StrokeIssue(path,
          "Expanded operation budget exceeded. Shorten beams or simplify detail.");
        paintPrimitive(data,grid,op);
        paintPrimitive(owners,grid,op.op==="erase"?op:{...op,c:i+1});
        ops.push(op);
      }
    }
    parts.push({id:part.id,ops});
  }
  const recipe: VoxelRecipe = { version:"voxel-recipe/1",grid,palette,parts };
  const joints = input.weld ? weld(data,grid,input.weld) : [];
  if (joints.length) parts.at(-1)!.ops.push(...joints);
  const result = compileVoxels(recipe);
  if (result.components!==1) throw new StrokeIssue(["parts"],
    "Disconnected parts. Join all solids by at least one face, overlap the body by two cells, remove stray trim or use weld 2.");
  checkLandmarks(landmarks,grid,result.data,owners);
  return recipe;
}

// Retain only the last bounded, structurally valid draft in THIS planner
// session. A correction replaces whole named parts in place, then all
// operations and all visibility constraints are rechecked from scratch.
export function authoringSchema(settings:Settings) {
  let previous: Draft | undefined;
  return draft.transform((value,ctx)=>{
    try {
      if (value.revise) {
        if (!previous) throw new StrokeIssue(["parts"],"Submit a full draft first.");
        const replacements = new Map(value.parts.map(p=>[p.id,p]));
        if (replacements.size!==value.parts.length ||
            value.parts.some(p=>!previous!.parts.some(base=>base.id===p.id)))
          throw new StrokeIssue(["parts"],"Replace existing ids only, or resubmit the whole object with revise=false.");
        value.parts = previous.parts.map(p=>replacements.get(p.id) ?? p);
      }
      previous=value;
      return lowerDraft(value,settings);
    } catch(err) {
      if (err instanceof StrokeIssue) ctx.addIssue({code:"custom",path:err.path,message:err.message});
      else if (err instanceof DomainFailure) ctx.addIssue({code:"custom",path:["parts"],
        message:err.details?.reason === "voxel_not_grounded" ? "Rest the base on Y=0." : "Invalid or oversized volume. Simplify the geometry."});
      else throw err;
      return z.NEVER;
    }
  });
}
