import { groups, names, type Name } from "./shared-cases";
import { z } from "zod";

const verdict = z.object({ok:z.boolean(), notes:z.string().trim().min(1).max(2000)});
export const votes = z.record(z.string(), verdict);
type Votes = z.infer<typeof votes>;
export type Entry = {
  id:string; verified:boolean; ms:number; renderMs:number|null;
  modelUsage:Record<"plan"|"recipe", {
    sessions:number; reportedSessions:number; ms:number; inputTokens:number; outputTokens:number;
    cacheReadTokens:number; cacheWriteTokens:number;
  }>;
};
export type Reviews = { one:Votes; two:Votes; decisions:Votes };

export function score(entry: Entry | undefined, {one,two,decisions}: Reviews) {
  if (!entry) return {result:"missing",passed:false,pending:true};
  const {id,verified} = entry;
  if (!verified) return {result:"failed",passed:false,pending:false};
  const a = one[id], b = two[id];
  const split = a && b && a.ok !== b.ok;
  const decision = split ? decisions[id] : undefined;
  const pending = !a || !b || !!(split && !decision);
  const passed = !pending && (split ? !!decision?.ok : !!a?.ok && !!b?.ok);
  return {result:pending ? (split ? "disputed" : "unreviewed") : passed ? "pass" : "fail",
    passed,pending,one:a,two:b,decision};
}

export function aggregate(entries: Map<string,Entry>, reviews:Reviews) {
  for (const votes of Object.values(reviews)) for (const key of Object.keys(votes))
    if (!entries.has(key)) throw Error("Vote refers to a missing attempt");
  const rows = names.map(name => {
    const initial = entries.get(name), repair = entries.get(name+"-r");
    if (!initial && repair) throw Error("Repair without initial attempt");
    return {name, latest:(repair || initial)?.id, first:score(initial,reviews), final:score(repair || initial,reviews)};
  });
  function tally(keep: (name:Name)=>boolean) {
    const selected = rows.filter(row=>keep(row.name));
    return {
      count:selected.length, initialVerified:selected.filter(row=>entries.get(row.name)?.verified).length,
      initialPassed:selected.filter(row=>row.first.passed).length,
      repairs:selected.filter(row=>row.latest?.endsWith("-r")).length,
      finalVerified:selected.filter(row=>row.latest && entries.get(row.latest)?.verified).length,
      finalPassed:selected.filter(row=>row.final.passed).length,
      pending:selected.filter(row=>row.final.pending).length,
    };
  }
  const total = tally(()=>true);
  const categories = Object.fromEntries(groups.map(group=>[group,tally(name=>name.startsWith(group))]));
  const batches = {A:tally(name=>/[12]$/.test(name)), B:tally(name=>/[34]$/.test(name))};
  const meetsReviewThreshold = total.finalPassed >= 16 && total.pending === 0 &&
    Object.values(categories).every(group=>group.finalPassed >= 3);
  const attempts = Array.from(entries.values());
  const sessions = attempts.flatMap(item=>[item.modelUsage.plan,item.modelUsage.recipe]);
  const usage = Object.fromEntries((["sessions","reportedSessions","inputTokens","outputTokens","cacheReadTokens","cacheWriteTokens","ms"] as const)
    .map(key=>[key,sessions.reduce((sum,session)=>sum+session[key],0)]));
  function latency(values:number[]) {
    const list = values.sort((a,b)=>a-b);
    const mid = Math.floor(list.length/2);
    return { count:list.length, median:!list.length ? null : list.length%2 ? list[mid] :
      (list[mid-1]! + list[mid]!)/2, p95:list[Math.ceil(list.length * .95)-1] ?? null };
  }
  const latencyMs = {
    total:latency(attempts.map(item=>item.ms)),
    model:latency(attempts.map(item=>item.modelUsage.plan.ms+item.modelUsage.recipe.ms)),
    render:latency(attempts.flatMap(item=>item.renderMs == null ? [] : [item.renderMs])),
  };
  return {total,categories,batches,meetsReviewThreshold,attempts:attempts.length,usage,latencyMs,rows};
}
