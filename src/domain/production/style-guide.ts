import type { AssetRequest, AssetSpec, StyleSnapshot } from "@/contracts/asset-plan";
import type { StylePayload } from "@/contracts/style";
import { canonicalDigest } from "@/domain/canonical-json";
function rgb(c: string) {
  return [1, 3, 5].map((i) => Number.parseInt(c.slice(i, i + 2), 16));
}
const luma = (c: string) => {
  const [r, g, b] = rgb(c);
  return 3 * r! + 6 * g! + b!;
};
function distance(a: string, b: string) {
  const other = rgb(b);
  return rgb(a).reduce((sum, v, i) => sum + (v - other[i]!) ** 2, 0);
}
export function swatches(all: string[], required: string[], focus: string[]) {
  const list = [...new Set(all.map((c) => c.toLowerCase()))];
  if (list.length <= 12) return list;
  const chosen = new Set<string>();
  const sorted = list.slice().sort((a, b) => luma(a) - luma(b) || a.localeCompare(b));
  for (const c of [...required, ...focus.slice(0, 4), sorted[0]!, sorted.at(-1)!]) {
    if (list.includes(c.toLowerCase()) && chosen.size < 12) chosen.add(c.toLowerCase());
  }
  while (chosen.size < 12) {
    const score = (c: string) => Math.min(...[...chosen].map((s) => distance(c, s)));
    chosen.add(list.filter((c) => !chosen.has(c)).sort((a, b) => score(b) - score(a) || a.localeCompare(b))[0]!);
  }
  return list.filter((c) => chosen.has(c));
}
export function styleFamily(asset: AssetRequest) {
  return asset.profile === "effect"
    ? "vfx"
    : asset.profile === "character"
      ? "character"
      : asset.profile === "environment"
        ? "texture"
        : asset.profile === "ui" || asset.production === "icon"
          ? "ui"
          : "item";
}
// Pick relative color temperature, not absolute RGB targets: even a monochrome
// reference has a range of values. Ties preserve the project's indexed order.
function ramps(colors: string[], text: string) {
  const temperature = (c: string) => {
    const [r, g, b] = rgb(c) as [number, number, number];
    return r - b + 0.35 * (r - g);
  };
  const order = colors.slice().sort((a, b) => temperature(a) - temperature(b));
  const take = Math.max(2, Math.ceil(colors.length / 2));
  const groups: { role: string; tones: string[] }[] = [];
  const add = (role: string, candidates: string[]) => {
    const values = [...new Set(candidates)].sort((a, b) => luma(a) - luma(b));
    if (values.length < 2) return;
    const tones =
      values.length <= 4
        ? values
        : [
            values[0]!,
            values[Math.floor(values.length * 0.33)]!,
            values[Math.floor(values.length * 0.68)]!,
            values.at(-1)!,
          ];
    groups.push({ role, tones });
  };
  if (/釉|瓷|琉璃|水晶|玻璃|透光|玉石|crystal|glaze|ceramic|porcelain|glass|jade/i.test(text))
    add("glaze or optical body · cool relative to trim", order.slice(0, take));
  if (/铜|金属|金色|镀金|brass|bronze|copper|gold|gilt/i.test(text))
    add("warm metal · keep the local metal hue", order.slice(-take));
  if (/木|皮革|陶土|wood|leather|terracotta/i.test(text))
    add(
      "matte organic · reserve the brightest glint for glossy neighbors",
      order
        .slice(-take)
        .sort((a, b) => luma(a) - luma(b))
        .slice(0, Math.max(2, take - 2)),
    );
  return groups;
}
function drawingGuide(
  style: StylePayload,
  asset: AssetRequest,
  colors: string[],
): NonNullable<StyleSnapshot["drawing"]> {
  const view = style.camera.projection;
  const light = style.lighting.lightFrom;
  const optical =
    "Preserve explicitly named local materials before overall color dominance. Separate neighboring surfaces with distinct midtone families and highlight shapes. Suggested ramps are dark to light, share the darkest contour and peak reflection if helpful. For polished metal, strong local body color with a short sharp near-white edge beside a dark band. For glaze, broad curved off-white reflection on a smooth half-tone body, clearly different from trim. For glass, use an open transparent interior, light refracted through the far rim, a narrow curved glint on the near side. When emission is requested give the light its own visible body and changing aura independent from reflections.";
  const spatial =
    "Expose connected surfaces in perspective. " +
    (view.kind === "three_quarter"
      ? "At " +
        view.tiltDeg +
        " degrees a horizontal circular face projects to height " +
        Math.round(100 * Math.sin((view.tiltDeg * Math.PI) / 180)) +
        "% of its width. Expose upper planes AND one receding side, offset the visible ridge. "
      : "") +
    "Use visibly asymmetric plane brightness, top and " +
    light +
    " faces catch light, opposite planes in shadow. Check scale anchors in final pixels, reserve specified spans before detailing. At 1x, carve functional openings through all layers with clear interior space and enough margin to survive occlusion.";
  return {
    version: "surface/2",
    direction: spatial + " " + optical,
    ramps: ramps(colors, asset.name + " " + asset.description),
  };
}
function referenceHint(style: StylePayload, ref: StylePayload["references"][number]) {
  const facts = ref.proof?.facts;
  if (!facts || style.guide?.paletteRef === ref.revisionId) return ref.instruction;
  // These are suggestions only. Do not treat an unselected image palette as a whitelist.
  const hints =
    "Sample only: " +
    facts.alpha +
    " alpha; bounds " +
    facts.box.join("x") +
    "; estimated edge " +
    (facts.border || "unknown") +
    "; relative values " +
    facts.ramp.join(" ") +
    ".";
  return [ref.instruction, hints].join(" ").slice(0, 500);
}
export function selectStyle(
  style: StylePayload,
  digest: string,
  asset: AssetRequest,
  variant: AssetSpec["variant"],
  source: AssetSpec["palette"],
  origin: StyleSnapshot["paletteOrigin"],
) {
  const family = styleFamily(asset);
  const refs = style.references.flatMap((r) => (r.proof ? [r.proof] : []));
  const named = style.palette.colors
    .filter(
      (c) => c.name && [family, asset.production, asset.profile].some((v) => v && c.name!.toLowerCase().includes(v)),
    )
    .map((c) => c.hex);
  const focus = refs.flatMap((r) => r.facts.colors.slice(0, 3).map((v) => v.hex));
  const role = family === "vfx" ? "glow" : family === "texture" ? "natural" : "middle";
  const ranked = source.colors.slice().sort((a, b) => {
    function score(c: string) {
      const [r, g, b] = rgb(c) as [number, number, number];
      return role === "glow"
        ? luma(c) + Math.max(b, g) - r
        : role === "natural"
          ? 2 * g - r - b
          : Math.max(r, g, b) - Math.min(r, g, b);
    }
    return score(b) - score(a);
  });
  const materialTones = ramps(source.colors, asset.name + " " + asset.description).flatMap(({ tones }) => [
    tones[1]!,
    tones.at(-1)!,
  ]);
  const colors = swatches(
    source.colors,
    [asset.color, variant.color].filter((c): c is string => !!c),
    [...named, ...materialTones, ...ranked.slice(0, 2), ...focus],
  );
  const origins = style.palette.colors.map((c) => c.hex.toLowerCase());
  const guide: StyleSnapshot = {
    version: "style-guide/1",
    digest,
    drawing: drawingGuide(style, asset, colors),
    references: style.references.map((r) => r.proof?.sha256 ?? canonicalDigest(r.revisionId)),
    camera: style.camera,
    lighting: style.lighting,
    scale: style.scale,
    outline: style.outline,
    transparency: style.transparency,
    ...(style.locks?.length && { locks: [...style.locks], detailDensity: style.detailDensity }),
    sources: { ...style.guide?.sources,
      ...Object.fromEntries((style.locks ?? []).filter(k => k !== "references" && k !== "detailDensity").map(k => [k, "locked"])) },
    paletteOrigin: origin,
    colorIndices: colors.map((c) => origins.indexOf(c.toLowerCase())),
    rules: [...(style.guide?.rules ?? []), ...style.references.map((r) => referenceHint(style, r))],
    exceptionRules: style.exceptions.filter((e) => e.family === family).map((e) => e.rule),
    materials: refs.flatMap((r) => (r.facts.suggestion ? [r.facts.suggestion.material, r.facts.suggestion.view] : [])),
  };
  return { guide, palette: { ...source, colors } };
}
export function modelStyle(style: StylePayload): StylePayload {
  // Model context contains project rules but no storage IDs, filenames or licensing/consent records.
  return {
    ...style,
    ...(style.locks?.includes("palette") && { palette: { ...style.palette, policy: "strict" as const } }),
    ...(style.guide && {
      guide: { version: style.guide.version, sources: style.guide.sources, rules: style.guide.rules },
    }),
    references: style.references.map((r) => ({
      role: r.role,
      ordinal: r.ordinal,
      instruction: referenceHint(style, r),
      revisionId: "ref_" + r.ordinal,
    })),
    approvedExampleRevisionIds: [],
  };
}
