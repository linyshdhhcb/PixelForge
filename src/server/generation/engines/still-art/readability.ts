// Local cues for the artist only. A wire, an antenna or a glint can be
// intentional. These measurements never rewrite a pixel or reject a draft.
export function thumbnailCues(pixels: Uint8Array, n: number, owner: Int8Array, names: string[], coating?: string) {
  const wide = new Uint8Array(n * n);
  // Mark only pixels that participate in a solid 4x4 footprint. Use the
  // composite silhouette so a part boundary is not mistaken for a gap.
  const heights = new Uint16Array(n);
  for (let y = 0; y < n; y++) {
    let run = 0;
    for (let x = 0; x < n; x++) {
      const k = y * n + x;
      heights[x] = pixels[k * 4 + 3] ? heights[x]! + 1 : 0;
      run = heights[x]! >= 4 ? run + 1 : 0;
      if (run >= 4) for (let h = 0; h < 4; h++) wide.fill(1, k - h * n - 3, k - h * n + 1);
    }
  }
  const parts = names.map((name) => ({ name, area: 0, narrow: 0, isolated: 0, left: n, top: n, right: 0, bottom: 0 }));
  let total = 0,
    narrow = 0;
  const colors = new DataView(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  for (let k = 0; k < n * n; k++) {
    if (!pixels[k * 4 + 3]) continue;
    const part = parts[owner[k]!]!;
    part.area++;
    total++;
    const x = k % n,
      y = Math.floor(k / n);
    if (!wide[k]) {
      part.narrow++;
      narrow++;
      part.left = Math.min(part.left, x);
      part.top = Math.min(part.top, y);
      part.right = Math.max(part.right, x);
      part.bottom = Math.max(part.bottom, y);
    }
    if (part.name !== coating) continue;
    let neighbor = false;
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (!(dx || dy) || x + dx < 0 || x + dx >= n || y + dy < 0 || y + dy >= n) continue;
        if (colors.getUint32(4 * (k + dy * n + dx)) === colors.getUint32(4 * k)) neighbor = true;
      }
    if (!neighbor) part.isolated++;
  }
  const texture = parts.find((p) => p.name === coating);
  const spans =
    narrow * 6 > total
      ? parts
          .filter((p) => p.name !== coating && p.narrow >= 8 && p.narrow * 5 >= p.area)
          .sort((a, b) => b.narrow - a.narrow)
          .slice(0, 4)
          .map(({ name, narrow, area, left, top, right, bottom }) => ({
            name,
            narrow,
            area,
            box: [left, top, right, bottom],
          }))
      : [];
  return {
    total,
    narrow,
    spans,
    ...(texture && { texture: { name: texture.name, isolated: texture.isolated, area: texture.area } }),
  };
}
export function thumbnailFeedback(cues: ReturnType<typeof thumbnailCues>) {
  const lines: string[] = [];
  if (cues.spans.length)
    lines.push(
      "Thin spans in the final silhouette (part and inclusive bounds): " +
        cues.spans.map((p) => p.name + " [" + p.box.join(",") + "]").join("; ") +
        ". Check on both backgrounds. On load-bearing spans keep two continuous midtone pixels inside the edge, especially diagonals and junctions. Broaden only on the free side. Preserve openings, intentional filaments, tapers and detached parts.",
    );
  const t = cues.texture;
  if (t && t.isolated >= 5 && t.isolated * 10 >= t.area)
    lines.push(
      "Surface " +
        t.name +
        " has " +
        t.isolated +
        " isolated colors among " +
        t.area +
        " visible pixels. Regroup scattered marks into connected, irregular value masses. Keep a few edge flecks; protect the substrate, intentional sparkle and texture.",
    );
  return lines.join("\n");
}
