import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { PlanBrief, type SlotOutput } from "@/contracts/asset-plan";
import { VOXEL_FILES, type VoxelRecipe } from "@/contracts/voxel";
import { canonicalDigest, canonicalJson } from "@/domain/canonical-json";
import { createProject, getRevision, reviewRevision } from "../../catalog/catalog";
import { DomainFailure } from "../../errors";
import { workspaceSummary } from "../../project-workspace/workspace-summary";
import { makeTestStudio } from "../../testing";
import { deliveryMismatch, registeredDelivery, verifyDeliveryFiles } from "../delivery-integrity";
import { voxelSectionEngine } from "../engines/voxel/engine";
import { inspectViews } from "../engines/voxel/bake";
import { createAssetPlan, readRun, requestPlanRun } from "../planning/asset-harness";
import { artifactBytes } from "../production-cache";

const enabled = process.env.PIXELFORGE_VOXEL;
beforeEach(() => { process.env.PIXELFORGE_VOXEL = "1"; });
afterEach(() => {
  if (enabled === undefined) delete process.env.PIXELFORGE_VOXEL;
  else process.env.PIXELFORGE_VOXEL = enabled;
});

async function fixture() {
  const studio = makeTestStudio();
  const project = createProject(studio.db, studio.clock, { name: "Voxel delivery" }).id;
  const { plan, planId } = await createAssetPlan(studio, project,
    PlanBrief.parse({ prompt: "Brass bell", locale: "en", voxel: { grid: 32, cellPx: 64 } }),
    { summary: "Bell", assets: [{ key: "bell", profile: "prop", production: "voxel-static", name: "Bell", description: "Brass bell" }] });
  const slot = plan.slots[0]!;
  const pixels = Buffer.alloc(32 * 32);
  for (let y=8; y<32; y++) for (let x=8; x<24; x++) pixels[y*32+x] = y<16 ? 2 : 1;
  const slices = Buffer.concat(Array(16).fill(pixels)).toString("base64");
  const recipe: VoxelRecipe = { version: "voxel-recipe/3", grid: 32, palette: slot.spec.palette.colors,
    parts: [], slices };
  const prepare = spyOn(voxelSectionEngine, "prepare").mockResolvedValue(recipe);
  const submit = (key: string, modelRuns = 1) => requestPlanRun(studio, project, {
    planId, digest: plan.digest, slotIds: [slot.id], modelRuns,
  }, key).job.id;
  const run = async (id: string) => {
    await studio.runner().runOnce();
    return readRun(studio, project, id);
  };
  return { studio, project, slot, recipe, prepare, submit, run, close() { prepare.mockRestore(); studio.cleanup(); } };
}

test("six voxel files are scoped, accounted and repaired from one recipe without another submission", async () => {
  const { studio, project, slot, recipe, prepare, submit, run, close } = await fixture();
  try {
    const id = submit("first");
    const result = await run(id);
    expect(result.job.error).toBeNull();
    const output = result.slots[0]!.artifact!;
    const rev = getRevision(studio.db, project, output.revisionId);
    expect(rev.status).toBe("approved");
    expect(rev.files).toHaveLength(6);
    for (const rule of Object.values(VOXEL_FILES)) {
      const file = rev.files.find(item => item.fileKey === rule.key)!;
      expect(file).toMatchObject({ role: rule.role, idx: 0, mime: rule.mime });
      expect(file.bytes).toBeLessThanOrEqual(rule.maxBytes);
    }
    expect(rev.technicalReport).toMatchObject({ voxelDigests: Object.fromEntries(rev.files.map(f => [f.fileKey, f.sha256])) });
    expect(output.modelFiles!.find(f => f.format === "voxel-recipe")!.sha256).toBe(canonicalDigest(recipe));
    expect(artifactBytes(output)).toBe(rev.files.reduce((n, f) => n + f.bytes, 0));
    expect(studio.queue.parts(id)[0]?.accounted_bytes).toBe(artifactBytes(output));
    expect(registeredDelivery(studio.db, project, output)).toBe(true);
    const other = createProject(studio.db, studio.clock, { name: "Other" }).id;
    expect(registeredDelivery(studio.db, other, output)).toBe(false);
    const metadata = Buffer.from(await studio.blobs.read(output.metadataSha256!)).toString();
    expect(canonicalJson(JSON.parse(metadata))).toBe(metadata);
    await inspectViews({ cover: await studio.blobs.read(output.sha256), atlas: await studio.blobs.read(output.auxiliary![0]!.sha256),
      metadata: JSON.parse(metadata) }, slot.spec.palette.colors, 64);
    expect(workspaceSummary(studio.db, project, { runId: id }).variants[0]?.artifact).toEqual(output);
    const incomplete: SlotOutput = { ...output, modelFiles: output.modelFiles!.slice(0, 2) };
    expect(deliveryMismatch(slot, incomplete)).toBe("invalid_voxel_models");
    expect(registeredDelivery(studio.db, project, incomplete)).toBe(false);
    const duplicate = { ...output, modelFiles: output.modelFiles!.map(() => output.modelFiles![0]!) };
    expect(registeredDelivery(studio.db, project, duplicate)).toBe(false);
    expect(deliveryMismatch(slot, duplicate)).toBe("invalid_voxel_models");
    expect((await run(submit("hit", 0))).slots[0]?.artifact).toEqual(output);
    for (const file of output.modelFiles!) {
      if (file.format === "glb") await writeFile(studio.blobs.pathFor(file.sha256), Buffer.alloc(file.bytes));
      else await studio.blobs.remove(file.sha256);
    }
    await studio.blobs.remove(output.auxiliary![0]!.sha256);
    expect(await verifyDeliveryFiles(studio.blobs, output)).toBe(false);
    const repaired = await run(submit("restore", 0));
    expect(repaired.job.error).toBeNull();
    expect(repaired.slots[0]?.artifact).toEqual(output);
    expect(await verifyDeliveryFiles(studio.blobs, output)).toBe(true);
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { close(); }
});

test("a failed local write preserves the paid checkpoint and rejects a changed recipe on resume", async () => {
  const { studio, project, recipe, prepare, submit, run, close } = await fixture();
  const store = spyOn(studio.blobs, "putBytes").mockRejectedValueOnce(new DomainFailure("storage_failed", "Local write failed."));
  try {
    const id = submit("write");
    await run(id);
    store.mockRestore();
    const saved = studio.queue.parts(id)[0]!;
    expect(saved.submit_count).toBe(1);
    expect(JSON.parse(saved.processed_json!)).toMatchObject({ recipe, recipeDigest: canonicalDigest(recipe) });
    expect(studio.db.all("SELECT * FROM asset_plan_outputs")).toHaveLength(0);
    const checkpoint = JSON.parse(saved.processed_json!);
    checkpoint.recipe.slices = "";
    const update = (value: string) => studio.db.run("UPDATE job_parts SET processed_json=:value WHERE job_id=:id", { value, id });
    update(JSON.stringify(checkpoint));
    // A transient storage error schedules an automatic retry under a new lease.
    studio.clock.advance(20_000);
    expect((await run(id)).job.error).toMatchObject({ code: "revision_conflict" });
    update(saved.processed_json!);
    studio.queue.retry(project, id);
    expect((await run(id)).job.error).toBeNull();
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { store.mockRestore(); close(); }
});

test("a stale file list rebuilds a revision and promoting its predecessor switches all six references", async () => {
  const { studio, project, prepare, submit, run, close } = await fixture();
  try {
    const initialJob = submit("initial");
    const original = (await run(initialJob)).slots[0]!.artifact!;
    const stale = { ...original, modelFiles: original.modelFiles!.slice(0, 2) };
    studio.db.run("UPDATE asset_plan_outputs SET output_json=:json WHERE revision_id=:id",
      { json: JSON.stringify(stale), id: original.revisionId });
    const job = submit("rebuild", 0);
    const rebuilt = (await run(job)).slots[0]!.artifact!;
    expect(rebuilt.revisionId).not.toBe(original.revisionId);
    expect(rebuilt.assetId).toBe(original.assetId);
    expect(rebuilt.auxiliary![0]!.fileId).not.toBe(original.auxiliary![0]!.fileId);
    expect(registeredDelivery(studio.db, project, { ...rebuilt, modelFiles: original.modelFiles })).toBe(false);
    const variant = (runId: string) => workspaceSummary(studio.db, project, { runId }).variants[0]!;
    expect(variant(initialJob)).toMatchObject({ artifact: rebuilt, originalVoxel: original });
    expect(variant(job).originalVoxel).toBeUndefined();
    reviewRevision(studio.db, studio.clock, { projectId: project, assetId: original.assetId, revisionId: original.revisionId,
      expectedActiveRevisionId: rebuilt.revisionId, decision: "promote", reason: null });
    expect(variant(job)).toMatchObject({ artifact: original, originalVoxel: rebuilt });
    expect(variant(initialJob).originalVoxel).toBeUndefined();
    studio.db.run(`UPDATE asset_revisions SET technical_report_json=json_set(technical_report_json, '$.license.status','blocked')
      WHERE id=:revision`, { revision: rebuilt.revisionId });
    expect(variant(job).originalVoxel).toBeUndefined();
    expect(variant(job).artifact).toEqual(original);
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { close(); }
});

test("a blocked license prevents recovery even when the cached recipe is intact", async () => {
  const { studio, project, prepare, submit, run, close } = await fixture();
  try {
    const original = (await run(submit("first"))).slots[0]!.artifact!;
    studio.db.run(`UPDATE asset_revisions SET technical_report_json=json_set(technical_report_json, '$.license.status','blocked')
      WHERE id=:revision`, { revision: original.revisionId });
    expect(registeredDelivery(studio.db, project, original)).toBe(false);
    expect((await run(submit("blocked", 0))).job.error).toMatchObject({ code: "coverage_incomplete" });
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { close(); }
});

test("the worker checks the actual six-file budget before staging any blob", async () => {
  const { studio, submit, run, close } = await fixture();
  const store = spyOn(studio.blobs, "putBytes");
  try {
    const id = submit("budget");
    studio.db.run("UPDATE jobs SET request_json=json_set(request_json, '$.outputBytes',1024) WHERE id=:id", { id });
    expect((await run(id)).job.error).toMatchObject({ code: "budget_exceeded" });
    expect(store).not.toHaveBeenCalled();
    expect(studio.db.all("SELECT * FROM asset_plan_outputs")).toHaveLength(0);
  } finally { store.mockRestore(); close(); }
});

test("an expired worker cannot publish even when all six files have been staged", async () => {
  const { studio, submit, run, close } = await fixture();
  const put = studio.blobs.putBytes.bind(studio.blobs);
  let staged = 0;
  const writer = spyOn(studio.blobs, "putBytes").mockImplementation(async bytes => {
    const result = await put(bytes);
    if (++staged === 6) studio.clock.advance(31_000);
    return result;
  });
  try {
    const id = submit("expired");
    await run(id);
    expect(staged).toBe(6);
    expect(studio.db.all("SELECT * FROM asset_plan_outputs")).toHaveLength(0);
    expect(studio.db.all("SELECT * FROM asset_revisions WHERE origin='generation'")).toHaveLength(0);
    expect(JSON.parse(studio.queue.parts(id)[0]!.processed_json!).recipe).toBeTruthy();
  } finally { writer.mockRestore(); close(); }
});

test("cancelling after staging keeps the recipe and permits an explicit zero-call resume", async () => {
  const { studio, project, prepare, submit, run, close } = await fixture();
  const id = submit("cancel");
  const put = studio.blobs.putBytes.bind(studio.blobs);
  const writer = spyOn(studio.blobs, "putBytes").mockImplementation(async bytes => {
    const result = await put(bytes);
    if (Buffer.from(bytes.subarray(0, 4)).toString() === "glTF") studio.queue.requestCancel(project, id);
    return result;
  });
  try {
    expect((await run(id)).job.state).toBe("cancelled");
    writer.mockRestore();
    expect(studio.db.all("SELECT * FROM asset_plan_outputs")).toHaveLength(0);
    expect(studio.db.all("SELECT * FROM asset_revisions WHERE origin='generation'")).toHaveLength(0);
    studio.queue.retry(project, id, { resumeCancelled: true });
    expect((await run(id)).job.state).toBe("succeeded");
    expect(prepare).toHaveBeenCalledTimes(1);
  } finally { writer.mockRestore(); close(); }
});
