import { readNumberedAssets } from "@/agent/project-inventory";
import { PROJECT_ASSET_LIMIT } from "@/contracts/asset-plan";
import { RELEASE_GROUP_SIZE, type ReleaseInventoryInput } from "@/contracts/release";
import { DomainFailure } from "../errors";

function item(name: string, text: string) {
  const dependency = /[｜|]\s*(?:依赖|depends on)\s*[:：]\s*([^|｜\r\n]+)$/i.exec(text);
  return {
    name,
    brief: (dependency ? text.slice(0, dependency.index) : text).trim(),
    names: dependency?.[1]?.split(/[、;；]/).map(value => value.trim()).filter(Boolean) ?? [],
  };
}

export function readReleaseChecklist(input: ReleaseInventoryInput) {
  const numbered = readNumberedAssets(input.brief);
  if (numbered) return { shared: numbered.shared, entries: numbered.entries.map(({ name, brief }) => item(name!, brief)) };
  const shared: string[] = [];
  const entries = [];
  for (const line of input.brief.split(/\r?\n/)) {
    const separator = line.search(/[｜|]/);
    if (separator < 0) { if (line.trim()) shared.push(line.trim()); continue; }
    const entry = item(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
    if (!entry.name || !entry.brief) throw new DomainFailure("validation_failed", "Each launch inventory item needs a name and a brief.");
    entries.push(entry);
  }
  return { shared: shared.join("\n"), entries };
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
