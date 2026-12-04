import { PROP_SIZES, type PropBrief, type PropIssue, type PropSpec } from "@/contracts/static-prop";

const templates = {
  potion: /药水瓶|药剂|药水|药瓶|\bpotions?\b|\bvials?\b/u,
  coin: /金币|硬币|钱币|\bcoins?\b/u,
  key: /钥匙|\bkeys?\b/u,
};
const colors = {
  red: /红|\bred\b/u,
  blue: /蓝|\bblue\b/u,
  gold: /金色|金黄|黄|\bgold(?:en)?\b|\byellow\b/u,
  green: /绿|\bgreen\b/u,
  purple: /紫|\bpurple\b|\bviolet\b/u,
  silver: /银|灰|白|\bsilver\b|\bgr[ae]y\b|\bwhite\b/u,
};
const defaults: Record<PropSpec["template"], PropSpec["color"]> = { potion: "red", coin: "gold", key: "silver" };

function matches<K extends string>(text: string, rules: Record<K, RegExp>): K[] {
  return (Object.keys(rules) as K[]).filter((key) => rules[key].test(text));
}

export function interpretPropBrief(brief: PropBrief) {
  const text = brief.prompt.normalize("NFKC").toLowerCase();
  const issues: PropIssue[] = [];
  const candidates = matches(text, templates);
  const unsupportedTemplate = /地图|场景|角色|动画|瓦片|\b(?:maps?|scenes?|characters?|animations?|tilesets?)\b/u.test(text);
  const template = !unsupportedTemplate && candidates.length === 1 ? candidates[0]! : null;
  if (!template) issues.push({ field: "template", code: !unsupportedTemplate && candidates.length > 1 ? "ambiguous" : "unsupported" });

  const colorCandidates = matches(text, colors);
  const unsupportedColor = /粉色|橙色|棕色|黑色|\b(?:pink|orange|brown|black)\b/u.test(text);
  const color = unsupportedColor || colorCandidates.length > 1 ? null : colorCandidates[0] ?? (template ? defaults[template] : null);
  if (!color && (unsupportedColor || colorCandidates.length > 1)) {
    issues.push({ field: "color", code: unsupportedColor ? "unsupported" : "ambiguous" });
  }

  const dimensions = [...text.matchAll(/(\d+)\s*(?:x|×|\*)\s*(\d+)|(\d+)\s*(?:px\b|像素)/gu)];
  const sizes = new Set(dimensions.map(([, width, height, pixels]) => width === height ? Number(width) : pixels ? Number(pixels) : 0));
  const requestedSize = sizes.values().next().value ?? 32;
  const size = sizes.size <= 1 ? PROP_SIZES.find((value) => value === requestedSize) ?? null : null;
  if (!size) issues.push({ field: "size", code: sizes.size > 1 ? "ambiguous" : "unsupported" });

  if (/不透明背景|纯色背景|\b(?:solid|opaque|colored|coloured) background\b/u.test(text)) {
    issues.push({ field: "transparent", code: "unsupported" });
  }
  return { spec: { template, color, size, transparent: true as const }, issues };
}
