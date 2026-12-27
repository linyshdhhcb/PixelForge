import { expect, test } from "bun:test";
import { z } from "zod";
import { VoxelRecipe } from "@/contracts/voxel";
import { authoringSchema } from "./authoring";
import { compileVoxels } from "./grid";
import { openingViews } from "./sightlines";
import { renderVoxels } from "./render";

const palette = ["#141425", "#cc6145", "#cef4dd"];
const schema = authoringSchema({grid:32, palette});
const box = {op:"box" as const, min:[9,0,9], max:[22,17,22], c:1};
const core = {id:"body",ops:[box]};
const rim = {op:"loopRight",min:[23,4,15],max:[30,14,16],width:1,c:2};
const plate = {op:"front",min:[12,4,18],max:[18,10,18],c:3};
const build = (...parts:unknown[])=>schema.parse({weld:2,parts});
const at = (x:number,y:number,z:number)=> x+32*(y+32*z);

test("provider sees only bounded modelling parameters, not the frozen recipe fields", () => {
  const shape = z.toJSONSchema(schema,{io:"input"});
  expect(Object.keys(shape.properties!)).toEqual(["revise","weld","parts"]);
  expect(shape.additionalProperties).toBe(false);
  const recipe = build(core);
  expect(recipe).toEqual({version:"voxel-recipe/1",grid:32,palette,parts:[core]});
  expect(schema.safeParse({weld:0,parts:[core],palette:["#000000"]}).success).toBe(false);
});

test("side mounts find a genuine supporting face and leave the silhouette open on both sides", async () => {
  for (const op of ["loopLeft","loopRight"]) {
    const part = {id:"loop",show:"hole",ops:[{...rim,op}]};
    const recipe = build(core,part);
    const grid = compileVoxels(recipe);
    expect(grid.components).toBe(1);
    expect(openingViews(grid.data,32).filter(h=>h.axis==="z" && h.tilted)).toHaveLength(2);
    expect(grid.data[at(12,7,18)]).toBe(1);
    expect(recipe.parts[1]!.ops.every(o=>o.op==="box")).toBe(true);
    const { files } = await renderVoxels(recipe,64);
    expect(VoxelRecipe.parse(JSON.parse(Buffer.from(files["voxel-recipe"]).toString()))).toEqual(recipe);
  }
});

test("a second free window cannot satisfy a blocked named opening", () => {
  const first={id:"first",ops:[{...rim,op:"loopLeft"}]};
  const hidden={id:"hidden",ops:[rim]};
  const cover={id:"skin",ops:[{...box,min:[22,4,13],max:[30,14,14]}]};
  expect(()=>build(core,first,hidden,cover)).toThrow(/visible aperture/);
  expect(()=>build(core,{id:"outside",ops:[{...rim,min:[0,19,15],max:[7,29,16]}]})).toThrow();
  expect(()=>build({id:"wide",ops:[{...box,max:[29,17,22]}]},hidden)).toThrow();
});

test("relief projects from each requested side, layers in order and detects later occlusion", () => {
  const faces=["front","back","right","left","top"];
  const ops=faces.map(op=>({...plate,op,min:[12,11,13],max:[18,14,17]}));
  const recipe=build(core,...ops.map(command=>({id:command.op,show:command.op,ops:[command]})),
    {id:"inset",show:"front",ops:[{...plate,c:2,min:[14,11,13],max:[16,14,14]}]});
  const {data} = compileVoxels(recipe);
  for(const p of [[13,12,23],[13,12,8],[23,12,14],[8,12,14],[15,18,14]] as const)
    expect(data[at(p[0],p[1],p[2])]).toBe(3);
  expect(data[at(15,12,24)]).toBe(2);
  expect(()=>build(core,{id:"detail",show:"front",ops:[plate]},
    {id:"screen",ops:[{...box,min:[10,2,24],max:[20,12,25]}]})).toThrow(/hidden/);
  expect(()=>build({id:"floating",ops:[plate]})).toThrow(/No support/);
});

test("a chain of commands cannot inject unknown fields, escape grid, over-expand or persist disconnected parts", () => {
  const privateNote="sensitive-field";
  for (const bad of [{...box,op:privateNote},{...box,width:2},{...box,c:4},{...box,c:0},{...box,max:[32,31,31]},
    {...plate,min:[18,20,12],max:[4,15,15]},{...box,[privateNote]:1},{...box,op:"taper",steps:48}]) {
    const result=schema.safeParse({weld:2,parts:[{id:"test",ops:[bad]}]});
    expect(result.success).toBe(false);
  }
  expect(()=>build(core,core)).toThrow(/unique/);
  expect(()=>build(core,{id:"far",ops:[{...box,min:[29,0,0],max:[31,1,2]}]})).toThrow(/Disconnected/);
  expect(()=>build({id:"tooMany",ops:Array(80).fill({...box,op:"taper",steps:4})})).toThrow(/budget/);
  expect(()=>build({id:"scan",ops:Array(125).fill({...box,min:[0,0,0],max:[31,31,31]})})).toThrow(/budget/);
});

test("in-session corrections preserve adjacent parts and never share mutable state with other sessions", () => {
  const session=authoringSchema({grid:32,palette});
  const bad={id:"accent",show:"front",ops:[{...plate,op:"box"}]};
  const repair={revision:"test"};
  expect(session.safeParse({weld:0,parts:[core,bad]}).success).toBe(false);
  const correction={weld:0,revise:true,parts:[{...bad,ops:[plate]}]};
  expect(session.safeParse({...correction,parts:[{...bad,id:"unrelated"}]}).success).toBe(false);
  expect(session.safeParse({...correction,...repair}).success).toBe(false);
  const good=session.parse(correction);
  expect(good.parts[0]).toEqual(core);
  expect(good.parts[1]!.ops[0]).toMatchObject({min:[12,4,23],max:[18,10,23]});
  expect(authoringSchema({grid:32,palette}).safeParse(correction).success).toBe(false);
});

test("a horizontal sight line alone cannot clear the camera if an overhang hides the marking", () => {
  const mark = {id:"mark",show:"front",ops:[{op:"front", c:3, min:[12,16,21],max:[16,16,21]}]};
  const shade = {id:"shade",ops:[{...box,min:[8,18,8],max:[23,19,30]}]};
  expect(()=>build(core,mark,shade)).toThrow(/hidden/);
  const lowered = {...mark,ops:[{...plate,min:[12,6,21],max:[16,8,21]}]};
  expect(build(core,lowered,shade).parts).toHaveLength(3);
});
