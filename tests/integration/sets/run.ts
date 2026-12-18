import { Database } from "bun:sqlite";
import path from "node:path";
import { mkdirSync, readFileSync, cpSync, copyFileSync, existsSync } from "node:fs";
import { openBench } from "../../benchmarks/bench/live";
import { ensure, load, save, sha, type Run } from "../../benchmarks/bench/base";
import { JobRunner } from "@/server/jobs/runner";
import { GroundInput } from "@/contracts/revision-sets";
import { getRevision } from "@/server/catalog/assets";
import { binding } from "@/server/project-workspace/sets/world";
import { applyPatch } from "@/server/project-workspace/sets/patch";
import { inventory } from "@/server/project-workspace/sets/graph";
import { status } from "@/server/project-workspace/sets/store";
const run = Bun.argv[2] ?? "";
ensure(/^(pre|live)-[1-9]\d?$/.test(run), "run_name");
const root = path.resolve("artifacts/qa/asset-quality/08", run);
const base = path.resolve(root, "../../07/main-2");
const prior = path.resolve(root, "../../06/cool-4");
const project = load<Run>(path.join(base, "run.json")).units.set!.projectId;
type Asset = { stage: string; revisionId: string };
function read(folder: string, expected: string) {
  const file = path.join(folder, "approved.json");
  ensure(sha(readFileSync(file)) === expected, "base_changed");
  return load<Asset[]>(file);
}
const first = read(prior, "5fe780860ccb4a9e9276c2b6ba1dfc21a239b797e1b100893151e9416eb16959");
const takes = read(base, "4a39a743ce59301ad69ca91ddf2af5d695a39effe36a730e573c2cf2da5a4824");
const items = [...first, ...takes],
  ids = items.map((e) => e.revisionId);
const expect = {
  patch: items
    .filter((e) => e.stage === "P5" || (e.stage.startsWith("C") && !["C5", "C7"].includes(e.stage)))
    .map((e) => e.revisionId),
  reuse: items
    .filter((e) => e.stage !== "P5" && (!e.stage.startsWith("C") || ["C5", "C7"].includes(e.stage)))
    .map((e) => e.revisionId),
  project,
  items,
  instruction:
    "把春季树冠改成金秋色，信使所有基础动作换成之前的白袍。沿用房屋、道路、水岸、原动作节奏和现有白袍版本。其他都别改。",
};
const input = GroundInput.parse({
  kind: "ground",
  revisions: ids,
  terrain: "藏潮坊·青苔河岸",
  map: "藏潮坊·药铺街巷",
  brief:
    "藏潮坊俯视地图，陆地用低对比的烟青色石板和稀疏苔纹，东侧弯曲幽蓝水岸有细碎倒影，铜金色小径由南入口通到药铺门前。药铺放在 [4,3]，占 3×2，南门入口 [5,5]。灵果树在右侧空地 [9,7]，占 1×1。每件物品各放一个，树和房屋不遮挡道路。只使用项目色板。",
  tile: 16,
  layout: { columns: 14, rows: 12, waterSide: "east", entrance: [5, 11], cottage: [4, 3] },
  objects: [
    { revisionId: ids[4], footprint: [1, 1], anchor: [32, 60], occlusionAboveY: 48 },
    { revisionId: ids[5], footprint: [3, 2], anchor: [30, 55], occlusionAboveY: 40, door: 1 },
  ],
});
mkdirSync(root, { recursive: true });
const fresh = !existsSync(path.join(root, "run.json"));
const ctx = await openBench(root, 32, fresh, (folder) => {
  mkdirSync(folder, { recursive: true });
  const src = path.join(base, "local-data"),
    old = new Database(path.join(src, "studio.sqlite"), { readonly: true });
  try {
    old.query("VACUUM INTO ?").run(path.join(folder, "studio.sqlite"));
  } finally {
    old.close();
  }
  cpSync(path.join(src, "blobs"), path.join(folder, "blobs"), { recursive: true });
  copyFileSync(path.join(src, ".runtime-settings-key"), path.join(folder, ".runtime-settings-key"));
});
const { studio, post } = ctx;
try {
  if (fresh) {
    save(path.join(root, "expected.json"), expect);
    save(path.join(root, "ground.json"), input);
  }
  const inv = inventory(studio.db, project, ids);
  console.log("baseline", inv.entries.length, inv.links.length, inv.source, ctx.used());
  for (const [i, b] of input.objects.entries())
    await binding(studio, getRevision(studio.db, project, b.revisionId), b, i, 16);
  for (const e of takes.filter((e) => expect.patch.includes(e.revisionId))) {
    const changed = applyPatch(getRevision(studio.db, project, e.revisionId), {
      kind: "costume",
      color: "#e5fff5",
      example: takes[6]!.revisionId,
    });
    console.log(e.stage, changed.proof.protection?.slice(0, 9));
  }
  if (run.startsWith("live")) {
    const url = "/api/v1/projects/" + project + "/revision-sets";
    const result = await ctx.app.inject({ method: "POST", url, payload: input });
    ensure(result.statusCode === 202, result.body.slice(0, 400));
    const id = result.json().set.id;
    const lookup = () => status(studio, project, id);
    console.log("job", lookup().set?.jobId);
    const runner = new JobRunner(studio, {
      workerId: "revision-set-qa",
      heartbeatMs: Math.floor(studio.queue.options.leaseMs / 3),
    });
    while (["queued", "running"].includes(lookup().set!.state)) if (!(await runner.runOnce())) await Bun.sleep(450);
    const end = lookup();
    save(path.join(root, "spring.json"), end);
    console.log("spring", end.set!.state, end.set!.total, ctx.used());
    ensure(end.set!.state === "succeeded", studio.queue.getForProject(project, end.set!.jobId).error_json ?? "failed");
    if (!end.current.id) await post(url + "/apply", { id, expected: null, epoch: 0 });
    const zip = await ctx.app.inject({ url: url + "/" + id + "/download" });
    ensure(zip.statusCode === 200, "download_spring");
    await Bun.write(path.join(root, "spring.zip"), zip.rawPayload);
    console.log("spring download", sha(zip.rawPayload));
  }
} finally {
  await ctx.close();
}
