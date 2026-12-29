// Layout selection never grants project access or changes generation capabilities.
export function canvasEnabled(query: Pick<URLSearchParams, "get">, enabledByDefault = false) {
  const view = query.get("workbench");
  return view === "canvas" || (view === null && enabledByDefault);
}

export function documentKey(projectId: string, artifact: {assetId: string; revisionId: string}) {
  return JSON.stringify([projectId, artifact.assetId, artifact.revisionId]);
}

export function canvasLink(path: string, query: Pick<URLSearchParams, "toString">, enabled: boolean) {
  const next = new URLSearchParams(query.toString());
  next.delete("layout");
  next.set("workbench", enabled ? "canvas" : "classic");
  return path + "?" + next.toString();
}

/** Explicit bookmarks for the specialized canvas and legacy UI remain usable. */
export function studioEnabled(query: Pick<URLSearchParams, "get">) {
  const mode = query.get("workbench");
  return mode !== "classic" && (mode !== "canvas" || query.get("layout") === "studio");
}
