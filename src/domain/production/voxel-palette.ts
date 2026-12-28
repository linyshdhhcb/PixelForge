import type { StylePayload } from "@/contracts/style";
import { defaultStyle } from "@/domain/style-presets";

const stock = defaultStyle().palette;
const ink = "#171525", glint = "#fff6db";

/** Only the untouched, advisory starter swatches can be replaced by artwork-specific ramps. */
export function canPlanVoxelPalette(style: StylePayload, pack?: string[]) {
  const { palette, guide } = style;
  return !pack && palette.policy === "guided" && palette.name === stock.name &&
    !style.locks?.includes("palette") && (!guide?.sources.palette || guide.sources.palette === "default") &&
    !style.references.length && !style.exceptions.some(e => e.rule === "palette_extension" || e.rule === "reserved_focus_color") &&
    palette.colors.length === stock.colors.length &&
    palette.colors.every((c, i) => !c.name && c.hex.toLowerCase() === stock.colors[i]!.hex);
}

function channels(hex: string) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}
function mix(base: string, target: string, fraction: number) {
  const to = channels(target);
  return "#" + channels(base).map((c, i) => Math.round(c + (to[i]! - c) * fraction)
    .toString(16).padStart(2, "0")).join("");
}
function value(color: string) {
  const [r, g, b] = channels(color);
  return 0.299 * r! + 0.587 * g! + 0.114 * b!;
}
function ramp(mid: string) {
  const shade = "#21183b";
  const weight = Math.max(0.35, 24 / (value(mid) - value(shade)));
  return [mix(mid, shade, weight), mid, mix(mid, "#fff3ca", 0.48)];
}
// Lift local hue before mixing in warm light. A flat white mix washed
// saturated reds into pastel pink and turned dark foliage grey.
function chromaticRamp(mid:string) {
  const [dark] = ramp(mid);
  const warm = channels("#fff3d7");
  const light = channels(mid).map((c,i) =>
    Math.min(255,Math.round(c*1.06 + warm[i]!*.24)).toString(16).padStart(2,"0")).join("");
  return [dark!,mid,"#"+light];
}
function materialRamp(base: string) {
  // Keep space for a cool shadow and a warm edge even on nearly black or white materials.
  const y = value(base);
  const mid = y < 76 ? mix(base, "#b6c6e8", (76-y)/(value("#b6c6e8")-y)) :
    y > 186 ? mix(base, "#292440", (y-186)/(y-value("#292440"))) : base.toLowerCase();
  return chromaticRamp(mid);
}

/** One-based material indices: ink, three dark/base/light ramps, focal accent, specular glint. */
export function isVoxelRampPalette(colors: readonly string[]) {
  return colors.length === 12 && colors[0] === ink && colors[11] === glint &&
    [ramp,chromaticRamp].some(build => [1, 4, 7].every(start =>
      build(colors[start+1]!).every((tone, i) => colors[start+i] === tone)));
}

export function voxelMaterialPalette(materials?: { main: string; secondary: string; trim: string; accent: string }) {
  const result = [ink];
  // Keep a complete, readable palette when a provider omits swatches or repeats a material.
  const alternatives = ["#9c5740", "#7589ad", "#d69934", "#28b6ab", "#ac4770", "#629244", "#694cb1", "#eee1c7"];
  for (const proposed of [materials?.main, materials?.secondary, materials?.trim]) {
    const chosen = [proposed, ...alternatives].find(c => c && materialRamp(c).every(tone => !result.includes(tone)))!;
    result.push(...materialRamp(chosen));
  }
  const accent = [materials?.accent.toLowerCase(), "#31cdd6", "#ec7159", ...alternatives]
    .find(c => c && !result.includes(c) && c !== glint)!;
  return [...result, accent, glint];
}
