import { readNumberedAssets, requestedAssetCount } from "@/agent/project-inventory";
import { PROJECT_ASSET_LIMIT, type PlanBrief } from "@/contracts/asset-plan";
import { MAX_RELEASE_ITEMS, RELEASE_GROUP_SIZE, ReleaseInventoryInput } from "@/contracts/release";
import { DomainFailure } from "../errors";
import { observe } from "../observability";

function item(name: string, text: string) {
  const dependency = /[｜|]\s*(?:依赖|depends on)\s*[:：]\s*([^|｜\r\n]+)$/i.exec(text);
  return {
    name,
    brief: (dependency ? text.slice(0, dependency.index) : text).trim(),
    names: dependency?.[1]?.split(/[、;；]/).map(value => value.trim()).filter(Boolean) ?? [],
  };
}

function nameAndBrief(line: string) {
  const separator = line.search(/[｜|]/);
  if (separator < 0) return null;
  return item(line.slice(0, separator).trim().replace(/^[-*+]\s+/, ""), line.slice(separator + 1).trim());
}

export function readReleaseChecklist(brief: string) {
  const numbered = readNumberedAssets(brief);
  if (numbered) {
    if (numbered.shared.split(/\r?\n/).some(line => nameAndBrief(line)?.name)) {
      throw new DomainFailure("coverage_incomplete", "Use a consistent list format for all assets.");
    }
    return { shared: numbered.shared, entries: numbered.entries.map(({ name, brief }) => item(name!, brief)) };
  }
  const shared: string[] = [];
  const entries = [];
  for (const line of brief.split(/\r?\n/)) {
    const entry = nameAndBrief(line);
    if (!entry) { if (line.trim()) shared.push(line.trim()); continue; }
    if (!entry.name || !entry.brief) throw new DomainFailure("validation_failed", "Each launch inventory item needs a name and a brief.");
    entries.push(entry);
  }
  return { shared: shared.join("\n"), entries };
}

export function recognizeReleaseInventory(brief: Pick<PlanBrief, "prompt" | "locale" | "productionMode">) {
  const numbered = readNumberedAssets(brief.prompt);
  if (!numbered) {
    const lines = brief.prompt.split(/\r?\n/);
    const firstEntry = lines.findIndex(line => Boolean(nameAndBrief(line)?.name));
    if (firstEntry === -1) return null;
    const candidates = lines.slice(firstEntry).filter(line => nameAndBrief(line)?.name).length;
    if (candidates < 2 && requestedAssetCount(lines.slice(0, firstEntry).join("\n")) === undefined) return null;
  }
  const checklist = readReleaseChecklist(brief.prompt);
  const listed = checklist.entries.length;
  const expected = requestedAssetCount(checklist.shared);
  if (expected !== undefined && listed !== expected) {
    observe("plan.inventory_rejected", { reason: "checklist", outcome: "blocked", listed, expected });
    throw new DomainFailure("coverage_incomplete", "The list does not match the requested item count.", { expected, listed });
  }
  const input = ReleaseInventoryInput.safeParse({
    brief: brief.prompt, locale: brief.locale, expectedCount: listed, productionMode: brief.productionMode,
  });
  if (!input.success) {
    throw new DomainFailure("budget_exceeded", "The release list exceeds the supported inventory size.", { listed, limit: MAX_RELEASE_ITEMS });
  }
  return input.data;
}

export function groupReleaseChecklist(entries: ReturnType<typeof readReleaseChecklist>["entries"]) {
  const normalize = (name: string) => name.normalize("NFKC").toLowerCase();
  const byName = new Map(entries.map((entry, index) => [normalize(entry.name), index]));
  if (byName.size !== entries.length) throw new DomainFailure("validation_failed", "Give each release deliverable a unique name.");
  const links = entries.map((entry, index) => {
    const dependencies = [...new Set(entry.names.map(name => byName.get(normalize(name))))];
    if (dependencies.length > 5 || dependencies.some(value => value === undefined || value === index)) {
      throw new DomainFailure("validation_failed", "An item must reference up to five other items by their exact names.", { item: index + 1 });
    }
    return dependencies as number[];
  });

  const children = entries.map(() => [] as number[]);
  const roots = links.flatMap((dependencies, index) => dependencies.length ? [] : [index]);
  const remaining = links.map(dependencies => dependencies.length);
  for (const [index, dependencies] of links.entries()) {
    for (const dependency of dependencies) children[dependency]!.push(index);
  }
  for (const parent of roots) {
    for (const child of children[parent]!) {
      remaining[child]!--;
      if (!remaining[child]) roots.push(child);
    }
  }
  if (roots.length !== entries.length) throw new DomainFailure("validation_failed", "Release dependencies contain a cycle.");

  const components: number[][] = [];
  const visited = new Set<number>();
  for (const index of entries.keys()) {
    if (visited.has(index)) continue;
    const component = [index];
    visited.add(index);
    for (const member of component) {
      for (const neighbor of [...links[member]!, ...children[member]!]) {
        if (visited.has(neighbor)) continue;
        visited.add(neighbor);
        component.push(neighbor);
      }
    }
    if (component.length > PROJECT_ASSET_LIMIT) {
      throw new DomainFailure("budget_exceeded", "A connected dependency set exceeds the planner's asset limit.", { item: index + 1 });
    }
    components.push(component);
  }
  const groupNumbers: number[] = [];
  let group = 1;
  let size = 0;
  for (const component of components) {
    if (size && size + component.length > RELEASE_GROUP_SIZE) { group++; size = 0; }
    for (const index of component) groupNumbers[index] = group;
    size += component.length;
  }
  return entries.map(({ name, brief }, index) => ({
    name, brief, number: groupNumbers[index]!, ordinal: index + 1, key: "release-" + (index + 1),
    dependsOn: links[index]!.map(dependency => "release-" + (dependency + 1)),
  }));
}
