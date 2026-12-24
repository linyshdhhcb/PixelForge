import { test, expect } from "bun:test";
import { rerunOrder } from "./workflow";
const node = (id: string, ...dependencies: string[]) => ({ id, dependencies });
test("repair includes a reversed diamond once, skipping blocked branches", () => {
  const graph = [node("output","a","b","a"),node("other"),node("c","blocked"),node("blocked","root"),
    node("a","root"),node("b","root","other"),node("root")];
  expect(rerunOrder(graph, ["output","root","root"], n => n.id !== "blocked")).toEqual(["root","a","b","output"]);
});
test("ambiguous and cyclic work cannot be submitted", () => {
  for (const graph of [[node("a","b"), node("b","a")], [node("a"),node("a")], []])
    expect(rerunOrder(graph, ["a"], () => true)).toBeNull();
});

import {compileWorkflow} from "./workflow";
import type {PlanIR} from "../../contracts/asset-plan";
test("workflow freezes original plan and validates the complete candidate",()=>{
  const plan={slots:[node("a"),node("b"),node("c","b"),node("d")].map(n=>({...n,blockedBy:[],engine:{modelRuns:1,outputBytes:2}})),
    budget:{maxVariants:4,maxModelRuns:4,maxOutputBytes:8}} as unknown as PlanIR;
  for(const bad of ["other/project","b","c"])expect(compileWorkflow(plan,"b",[bad])).toBeNull();
  expect(compileWorkflow(plan,"b",["a"])?.work.map(n=>n.id)).toEqual(["a","b","c"]);
  expect(plan.slots[1]!.dependencies).toEqual([]);
});
