// Evaluate the *composited* sprite. Covered base pixels are not evidence
// that a feature, a reflection, or the separation of two materials survived.
export function surfaceProof(
  pixels: Uint8Array,
  size: number,
  owner: Int8Array,
  parts: { id: string; material: string }[],
) {
  const hist = parts.map(() => ({
    left: size,
    right: -1,
    top: size,
    bottom: -1,
    visible: 0,
    tones: new Map<number, number>(),
  }));
  const edges = new Map<number, { count: number; near: number }>();
  const color = (i: number) => (pixels[i * 4]! << 16) | (pixels[i * 4 + 1]! << 8) | pixels[i * 4 + 2]!;
  for (let i = 0; i < owner.length; i++) {
    const at = owner[i]!,
      h = hist[at];
    if (!h) continue;
    const x = i % size,
      y = Math.floor(i / size),
      rgb = color(i);
    h.visible++;
    h.left = Math.min(h.left, x);
    h.right = Math.max(h.right, x);
    h.top = Math.min(h.top, y);
    h.bottom = Math.max(h.bottom, y);
    h.tones.set(rgb, (h.tones.get(rgb) ?? 0) + 1);
    for (const j of [x ? i - 1 : -1, i - size]) {
      const other = owner[j] ?? -1;
      if (other < 0 || parts[at]!.material === parts[other]!.material) continue;
      const key = Math.min(at, other) * parts.length + Math.max(at, other);
      const edge = edges.get(key) ?? { count: 0, near: 0 };
      edges.set(key, edge);
      edge.count++;
      const c = color(j);
      if (
        Math.abs((rgb >> 16) - (c >> 16)) +
          Math.abs(((rgb >> 8) & 255) - ((c >> 8) & 255)) +
          Math.abs((rgb & 255) - (c & 255)) <
        70
      )
        edge.near++;
    }
  }
  const read = hist.map((h, i) => {
    const tones = [...h.tones].sort((a, b) => b[1] - a[1]);
    const main = tones[0]?.[0];
    return {
      part: parts[i]!.id,
      span: h.visible ? [h.right - h.left + 1, h.bottom - h.top + 1] : [0, 0],
      visible: h.visible,
      main: main === undefined ? null : "#" + main.toString(16).padStart(6, "0"),
      tones: tones.length,
    };
  });
  const contacts = [...edges.entries()].flatMap(([key, e]) => {
    const left = read[Math.floor(key / parts.length)]!,
      right = read[key % parts.length]!;
    return e.count >= 2 && (left.main === right.main || e.near * 2 >= e.count) ? [[left.part, right.part]] : [];
  });
  return { read, contacts };
}
export const surfaceLayout = [
  "Design for recognition before texture. Reserve a separate readable area in FINAL pixels for every explicitly named component. When two overlapping objects are requested, show each object's independent outer contour and function; avoid a single merged outline. A distinctive opening must be open through all underlying shapes. A small round edge needs stepped corners and visible curved midtones.",
  "Choose distinct LOCAL midtones for touching materials even within a narrow palette. Distinguish matte fittings and polished trim at 1x by reserving at least 2 pixels of width for a short bright reflection beside a darker contact, separating the silhouettes. Keep matte areas subdued. Glazed or glass surfaces need a connected, curving reflection spanning about one third of their visible width, plus transmitted or bounce light on the opposite side. Do not scatter single glints.",
  "For built structures block out requested scale anchors before the roof and ground planes. Separate suspended and projecting details from the facade with a visible support and negative space behind them. Include distinct planes for repeating levels and describe each in pixels. Keep detail.marks for deliberate local silhouettes and readable joins.",
].join(" ");
export const surfaceReview =
  "Inspect surfaceProof. Spans are final visible bounds. Contacts list distinct materials with low separation, possibly intentional. Check the brief against the actual material, span and silhouette of each named piece at native size; distinguish touching materials by a change of MIDTONE and highlight geometry. If a named cue was lost or is only a few pixels, relocate or enlarge that cue rather than adding decoration. Leave intact details alone.";
