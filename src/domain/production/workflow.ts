export interface WorkflowNode {
  id: string;
  dependencies: readonly string[];
}

/** Reachable subgraph only. Dependencies outside it are frozen inputs. */
export function rerunOrder<T extends WorkflowNode>(nodes: readonly T[], roots: readonly string[], allowed: (node: T) => boolean) {
  const enabled = new Map<string, T>();
  const next = new Map<string, Set<string>>();
  for (const node of nodes) {
    if (!allowed(node)) continue;
    if (enabled.has(node.id)) return null;
    enabled.set(node.id, node);
    for (const parent of node.dependencies) {
      const children = next.get(parent) ?? new Set<string>();
      children.add(node.id);
      next.set(parent, children);
    }
  }
  const reached = new Set(roots);
  for (const id of reached) {
    if (!enabled.has(id)) return null;
    for (const child of next.get(id) ?? []) reached.add(child);
  }
  const pending = new Map<string, number>();
  const ordered: string[] = [];
  for (const id of reached) {
    const count = new Set(enabled.get(id)!.dependencies.filter(parent => reached.has(parent))).size;
    pending.set(id, count);
    if (!count) ordered.push(id);
  }
  for (const id of ordered) {
    for (const child of next.get(id) ?? []) {
      const left = pending.get(child)! - 1;
      pending.set(child, left);
      if (!left) ordered.push(child);
    }
  }
  return ordered.length === reached.size ? ordered : null;
}

import type { PlanIR } from "../../contracts/asset-plan";

export function compileWorkflow(plan: PlanIR, root:string, extra:string[]) {
  const ids=new Set(plan.slots.map(s=>s.id));
  const nodes=plan.slots.map(s=>s.id===root?{...s,dependencies:[...s.dependencies,...extra]}:s);
  if(!ids.has(root)||ids.size!==nodes.length||nodes.some(s=>new Set(s.dependencies).size!==s.dependencies.length ||
    s.dependencies.some(id=>!ids.has(id)||id===s.id))) return null;
  const sorted=rerunOrder(nodes,[...ids],()=>true);
  const ready=(s:PlanIR["slots"][number])=>!!s.engine&&!s.blockedBy.length&&s.requirement!=="excluded";
  const affected=rerunOrder(nodes,[root],ready);
  if(!sorted||!affected)return null;
  const map=new Map(nodes.map(s=>[s.id,s]));
  const selected=new Set(affected);
  for(const id of selected) {
    const s=map.get(id)!;
    if(!ready(s))return null;
    for(const parent of s.dependencies)selected.add(parent);
  }
  const slots=sorted.map(id=>map.get(id)!);
  const work=slots.filter(s=>selected.has(s.id));
  const calls=work.reduce((n,s)=>n+s.engine!.modelRuns,0);
  const bytes=work.reduce((n,s)=>n+s.engine!.outputBytes,0);
  if(calls>plan.budget.maxModelRuns||bytes>plan.budget.maxOutputBytes||work.length>plan.budget.maxVariants)return null;
  return {slots,affected,work,calls,bytes};
}
