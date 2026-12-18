import sharp from "sharp";
import path from "node:path";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { randomInt, randomBytes } from "node:crypto";
import { ensure, load, save, sha } from "../quality-bench/base";
import { page } from "../quality-bench/report";
import { inferVision, renderBoard } from "../quality-bench/judge";
import { lockRun } from "../quality-bench/resume";
import type { Media } from "../quality-bench/media";

const phase = Bun.argv[2],
  version = Bun.argv[3] ?? "1";
ensure(phase && ["freeze", "judge", "report"].includes(phase) && /^[1-9][0-9]?$/.test(version), "args");
const root = path.resolve("artifacts/qa/asset-quality/07");
const dir = path.join(root, "roster-" + version);
mkdirSync(dir, { recursive: true });
const unlock = lockRun(dir);
type Sample = Media & { direction: string; action: string; identity: string; costume?: string };
type Pair = { alias: string; i: number };
type Trace = { alias: string; ms: number; times: [number, number][] };
type Vote = { group: string; action: string; direction: string; recognition: string };
try {
  const all = ["main-" + version, "contrast-1"].flatMap((g, index) => {
    const base = path.join(root, g);
    const approved = load<Sample[]>(path.join(base, "approved.json"));
    ensure(approved.length === (index ? 3 : 13), "roster");
    return approved.map((m) => {
      const png = readFileSync(path.join(base, "set", m.png));
      ensure(sha(png) === m.files[m.png]!.sha256, "changed_atlas");
      return {
        name: g + "-" + m.stage,
        png,
        m,
        group: index ? "other" : "same",
        card: { src: png.toString("base64"), size: 64, playback: m.playback, frames: m.frames },
      };
    });
  });
  ensure(new Set(all.map((r) => r.m.identity)).size === 2, "identity");
  const reference = await sharp(all[0]!.png)
    .extract({ left: 0, top: 0, width: 64, height: 64 })
    .resize(512, 512, { kernel: "nearest" })
    .png()
    .toBuffer();
  const stamp = sha(JSON.stringify(all.map((r) => [r.m.revisionId, r.card])));
  if (phase === "freeze") await Bun.write(path.join(dir, "reference.png"), reference);
  async function output(results?: {same:number;facing:number;motion:number}[]) {
    const report = results ? results.map((row,i)=> "评审 "+(i+1)+"　同一人 "+row.same+"/16　朝向 "+row.facing+"/12　动作 "+row.motion+"/12").join("　·　"):"匿名复核尚未完成";
    await Bun.write(
      path.join(dir, "report.html"),
      page({
        cards: all.map(({ m, card, name }) => ({
          ...card,
          alias: name,
          status: "已交付",
          reviews: [],
          prompt: [m.direction, m.action, m.costume ?? ""].join(" "),
        })),
        summary: { label: report },
      }).replace("PIXELFORGE / 01", "PIXELFORGE / 07"),
    );
  }
  async function examine(model: string, j: number) {
    const reviewer = "view" + j;
    const file = path.join(dir, "order-" + reviewer + ".json");
    if (!existsSync(file) && phase === "freeze") {
      const pairs = all.map((_, i) => ({ i, alias: randomBytes(4).toString("hex").toUpperCase() }));
      for (let k = pairs.length - 1; k > 0; k--) {
        const t = randomInt(k + 1);
        [pairs[t], pairs[k]] = [pairs[k]!, pairs[t]!];
      }
      save(file, { pairs, orderHash: sha(JSON.stringify([stamp, pairs, model])) });
    }
    const { pairs, orderHash } = load<{ pairs: Pair[]; orderHash: string }>(file);
    ensure(orderHash === sha(JSON.stringify([stamp, pairs, model])), "changed_order");
    if (phase === "freeze") {
      await Bun.write(
        path.join(dir, "blind-" + reviewer + ".html"),
        page({ reviewer, orderHash, cards: pairs.map(({ i, alias }) => ({ alias, ...all[i]!.card })) }),
      );
      return;
    }
    const playback = load<{ traces: Trace[]; orderHash: string; offline: boolean }>(
      path.join(dir, "playback-" + reviewer + ".json"),
    );
    ensure(playback.offline && playback.orderHash === orderHash && playback.traces.length === 16, "offline");
    const decisions = [];
    for (let k = 0; k < 16; k += 4) {
      const set = pairs.slice(k, k + 4);
      const group = await Promise.all(
        set.map(async ({ i, alias }) => ({
          alias,
          brief: "",
          png: await renderBoard(
            all[i]!.m.frames,
            64,
            alias,
            playback.traces.find((t) => t.alias === alias)!,
            all[i]!.png,
          ),
        })),
      );
      const votes = (await inferVision(
        dir,
        group,
        path.join(dir, reviewer + "-" + k + ".json"),
        orderHash,
        model,
        22,
        undefined,
        { offline: phase === "report" },
        undefined,
        reference,
      )) as Record<string, Vote>;
      for (const { alias, i } of set) {
        const sample = all[i]!,
          v = votes[alias]!;
        decisions.push({
          alias,
          i,
          name: sample.name,
          base: sample.group === "same" && !sample.m.costume,
          match: sample.group === v.group,
          facing: sample.m.direction === v.direction,
          motion: sample.m.action === v.action,
          v,
        });
      }
    }
    const tally = {
      same: decisions.filter((r) => r.match).length,
      facing: decisions.filter((r) => r.base && r.facing).length,
      motion: decisions.filter((r) => r.base && r.motion).length,
    };
    console.log(model, tally);
    save(path.join(dir, reviewer + "-result.json"), { stamp, orderHash, decisions, tally });
    return tally;
  }
  const results = await Promise.all(["gpt-6.3-astra", "gpt-6.2-astra"].map(examine));
  await output(phase==="freeze"?undefined:results.map(r=>{ensure(r,"missing_result");return r;}));
  if (phase !== "freeze")
    ensure(
      results.every((r) => r && r.same >= 15 && r.motion >= 11 && r.facing >= 11),
      "recognition_failed",
    );
} finally {
  unlock();
}
