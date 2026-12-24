import { expect, test } from "bun:test";
import { buildApi } from "../api";
import { makeTestStudio } from "../testing";
import { createProject, getStyleRevision, getProject } from "../catalog/catalog";
import { styleImpact } from "./workspace-style";
import { AssetIntent, PlanBrief } from "@/contracts/asset-plan";
import { compilePlan } from "@/domain/production/compile-plan";
import { routeEngine } from "../generation/engines/registry";

test("explicit locks survive style writes, reference rules, retries and stale sessions", async () => {
  const studio = makeTestStudio(), api = buildApi(studio);
  const {db,clock} = studio;
  try {
    const project = createProject(db, clock, {name:"Locked"});
    const other = createProject(db, clock, {name:"Other"});
    const initial = project.activeStyleRevisionId!;
    const url = "/api/v1/projects/"+project.id+"/style";
    const lock = (expectedActiveStyleRevisionId: string, locks: string[]) =>
      api.inject({ method:"PUT", url:url+"/locks", payload:{ expectedActiveStyleRevisionId, locks } });
    expect((await lock(other.activeStyleRevisionId!, ["palette"])).statusCode).toBe(404);
    expect((await lock(initial, ["palette","palette"])).statusCode).toBe(422);
    const first = await lock(initial, ["lighting","palette"]);
    expect(first.statusCode,first.body).toBe(200);
    const id = first.json().style.id;
    expect((await lock(id, ["palette","lighting"])).json().style.id).toBe(id);
    expect((await lock(initial, [])).statusCode).toBe(409);
    const current = getStyleRevision(db,project.id,id);
    const update = (expectedActiveStyleRevisionId: string, payload: object) =>
      api.inject({method:"PUT",url,payload:{expectedActiveStyleRevisionId,payload}});
    const change = { ...current.payload, lighting: { ...current.payload.lighting, lightFrom:"SE" as const } };
    expect(styleImpact(db,project.id,{from:id,draft:change}).lockedFields).toEqual(["lighting"]);
    expect((await update(id,change)).statusCode).toBe(409);
    expect((await update(id,{...change,locks:[]})).statusCode).toBe(409);
    expect((await update(id,{...current.payload,exceptions:[{family:"item",rule:"palette_extension",colors:["#ab0101"],notes:"extension"}]})).statusCode).toBe(409);
    expect((await api.inject({method:"POST",url:url+"/references",payload:{
      expected:id,source:{type:"rules"},lightFrom:"SE",
    }})).statusCode).toBe(409);
    // Even an invalid upload is rejected before decoding or contacting a vision provider.
    expect((await api.inject({method:"POST",url:url+"/references",payload:{
      expected:id,source:{type:"upload",name:"sample.png",png:"a".repeat(40),origin:"studio-owned",license:"sample",allowExternal:true},
      askVision:true,extract:true,
    }})).statusCode).toBe(409);
    expect(getProject(db,project.id).activeStyleRevisionId).toBe(id);
    const accepted = await update(id,{ ...current.payload, detailDensity:"high" });
    expect(accepted.statusCode).toBe(200);
    const unlocked = (await lock(accepted.json().style.id,[])).json().style;
    expect((await update(unlocked.id,{ ...unlocked.payload,lighting:change.lighting })).statusCode).toBe(200);
    expect(getStyleRevision(db,project.id,id).payload.locks).toEqual(["palette","lighting"]);
    expect(getStyleRevision(db,project.id,initial).payload.locks).toBeUndefined();
    const compile = (style: typeof current) => compilePlan({
      intent:AssetIntent.parse({ summary:"Hammer",assets:[{ key:"hammer",name:"Hammer",description:"Hammer",
        profile:"prop",production:"equipment",size:32,palette:["#aabbcc","#ffffff"] }] }),
      style:{ id:style.id,digest:style.payloadDigest,palette:style.payload.palette,payload:style.payload },
      budget: PlanBrief.parse({prompt:"Hammer",locale:"en"}).budget,route:spec=>routeEngine(spec),
    }).slots[0]!;
    expect(compile(current).blockedBy).toContain("style_conflict");
    expect(compile(current).spec.styleGuide?.sources.palette).toBe("locked");
    expect(compile(current).spec.styleGuide?.locks).toEqual(["palette","lighting"]);
    expect(compile(getStyleRevision(db,project.id,initial)).blockedBy).not.toContain("style_conflict");
  } finally { await api.close(); studio.cleanup(); }
});
