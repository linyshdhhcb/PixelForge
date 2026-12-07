export const projectSections = [
  ["overview", "概览", "Overview", "grid"],
  ["scope", "范围", "Scope", "layers"],
  ["style", "风格", "Style", "palette"],
  ["production", "生产", "Production", "play"],
  ["review", "验收", "Review", "list-check"],
  ["delivery", "交付", "Delivery", "package"],
] as const;

export type ProjectSection = typeof projectSections[number][0];

export function projectLink(projectId: string, section: ProjectSection | "agent" = "overview", query?: URLSearchParams) {
  return `/studio/projects/${encodeURIComponent(projectId)}/${section}${query?.size ? "?" + query : ""}`;
}

export function legacyProjectLink(projectId: string, hash: string, search?: URLSearchParams) {
  const query = new URLSearchParams(search);
  query.delete("project");
  switch (hash) {
    case "#plan": return projectLink(projectId, "scope", query);
    case "#run-history": return projectLink(projectId, "production", query);
    case "#quality": return projectLink(projectId, "review", query) + "#quality";
    case "#results": return projectLink(projectId, "review", query);
    case "#download": return projectLink(projectId, "delivery", query);
    default: return projectLink(projectId, "overview", query);
  }
}
