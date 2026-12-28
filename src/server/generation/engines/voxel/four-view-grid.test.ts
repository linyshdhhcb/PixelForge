import { expect, test } from "bun:test";
import { compileVoxels } from "./grid";
import type { VoxelRecipe } from "@/contracts/voxel";

function recipe(): VoxelRecipe {
  const view = Buffer.alloc(32 * 32, 1).toString("base64");
  return { version:"voxel-recipe/2", grid:32, palette:["#336699", "#ffffff"],
    parts:[{ id:"views", ops:[{op:"views",top:view,side:view,front:view,back:view}] }] };
}

test("compiles four frozen views into a connected grounded voxel grid", () => {
  const compiled = compileVoxels(recipe());
  expect(compiled.occupied).toBe(32 ** 3);
  expect(compiled.components).toBe(1);
  expect(new Set(compiled.data)).toEqual(new Set([1]));
});

test("world-coordinate back projection mirrors once and preserves older recipes", () => {
  const full = (n:number) => Buffer.alloc(32*32,n).toString("base64");
  const back = Buffer.alloc(32*32);
  for (let y=0;y<32;y++) for (let x=0;x<32;x++) back[y*32+x] = x<16 ? 2 : 3;
  const input:VoxelRecipe = {version:"voxel-recipe/2",grid:32,palette:["#ff0000","#00ff00","#0000ff"],
    parts:[{id:"views",ops:[{op:"views",surface:"orthographic/2",top:full(1),side:full(1),front:full(1),back:back.toString("base64")}]}]};
  const atBack = (r:VoxelRecipe,x:number) => compileVoxels(r).data[x + 32 * 16];
  expect(atBack(input,4)).toBe(3);
  expect(atBack(input,27)).toBe(2);
  const old = structuredClone(input), op=old.parts[0]!.ops[0]!;
  if (op.op !== "views") throw Error("fixture");
  op.surface = "orthographic/1";
  expect(atBack(old,4)).toBe(2);
  expect(atBack(old,27)).toBe(3);
});

test("rejects truncated, noncanonical and mixed view recipes", () => {
  expect(() => compileVoxels({...recipe(),version:"voxel-recipe/1"})).toThrow();
  expect(() => compileVoxels({version:"voxel-recipe/2", grid:32, palette:["#336699", "#ffffff"],
    parts:[{id:"legacy",ops:[{op:"box",min:[0,0,0],max:[1,1,1],c:1}]}]})).toThrow();
  const truncated = recipe();
  const op = truncated.parts[0]!.ops[0]!;
  if (op.op !== "views") throw Error("fixture");
  op.top = "AA==";
  expect(() => compileVoxels(truncated)).toThrow();
  const mixed = recipe();
  mixed.parts[0]!.ops.push({op:"box",min:[0,0,0],max:[1,1,1],c:1});
  expect(() => compileVoxels(mixed)).toThrow();
  const color = recipe();
  const bad = color.parts[0]!.ops[0]!;
  if (bad.op !== "views") throw Error("fixture");
  bad.side = Buffer.alloc(32 * 32, 3).toString("base64");
  expect(() => compileVoxels(color)).toThrow();
});

test("projects each supplied palette onto its visible orthographic surface", () => {
  const one = (n:number) => Buffer.alloc(32*32,n).toString("base64");
  const input:VoxelRecipe = {version:"voxel-recipe/2",grid:32,palette:["#ff0000","#00ff00","#0000ff","#ffff00"],
    parts:[{id:"views",ops:[{op:"views",surface:"orthographic/1",top:one(1),side:one(2),front:one(3),back:one(4)}]}]};
  const data = compileVoxels(input).data;
  const at = (x:number,y:number,z:number) => data[x + 32 * (y + 32 * z)];
  expect(at(16,31,16)).toBe(1); // top
  expect(at(0,16,16)).toBe(2); // side
  expect(at(16,16,31)).toBe(3); // front
  expect(at(16,16,0)).toBe(4); // back
  const legacy = structuredClone(input), op = legacy.parts[0]!.ops[0]!;
  if (op.op !== "views") throw Error("fixture");
  delete op.surface;
  expect(compileVoxels(legacy).data.some((value,index) => value !== data[index])).toBe(true);
});
test("shared layers preserve hidden depth, visible material and reject mismatched projections", () => {
  const layers = [
    {name:"body",shape:"box" as const,bounds:[4,0,4,20,20,20],color:1},
    {name:"inlay",shape:"box" as const,bounds:[6,10,21,8,12,21],color:2},
  ];
  const {views} = projectParts(layers,32,2);
  expect(Buffer.from(views.front,"base64")[21*32+7]).toBe(2);
  expect(Buffer.from(views.back,"base64")[21*32+24]).toBe(1);
  const input=recipe();
  input.parts[0]!.ops=[{op:"views",layers,...views}];
  expect(compileVoxels(input).data[7+32*(10+32*21)]).toBe(2);
  input.parts[0]!.ops=[{op:"views",layers,...views,front:views.back}];
  expect(()=>compileVoxels(input)).toThrow();
  expect(()=>projectParts(layers,32,1)).toThrow();
});
import { projectParts } from "./shared-parts";
