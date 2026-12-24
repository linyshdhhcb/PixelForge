import type { AssetRequest, AssetSpec, CharacterLink, PlanSlot } from "@/contracts/asset-plan";
import { canonicalDigest } from "@/domain/canonical-json";

type Variant = AssetSpec["variant"];
type Row = { variant: Variant; requirement: PlanSlot["requirement"] };
export const characterDirections = ["S", "E", "N", "W", "NE", "SE", "SW", "NW"] as const;
export const isCharacterView = (v?: string) => characterDirections.some((d) => d === v);
export function wardrobeIssue(variant: Variant, rows: Row[], size: number | undefined) {
  if (variant.outfit !== "palette_swap") return;
  const originals = rows.filter(
    ({ variant: v, requirement }) =>
      requirement === "required" &&
      !v.outfit &&
      !v.expression &&
      v.action === variant.action &&
      v.direction === variant.direction,
  );
  if (
    size !== 64 ||
    !isCharacterView(variant.direction) ||
    !variant.color ||
    originals.length !== 1 ||
    variant.frameDurationMs !== originals[0]?.variant.frameDurationMs ||
    !variant.playback ||
    originals[0]?.variant.playback !== variant.playback
  )
    return "A clothing palette_swap needs size 64, a color, a supported facing and exactly one required matching base clip with the same playback and timing.";
}

// Use existing deliverables as checkpoints. A sparse request never creates new turns or extra idle clips.
export function organizeCharacter(asset: AssetRequest, rows: Row[], size: number, style: string) {
  if (asset.profile !== "character" || asset.production !== "npc" || size !== 64) return;
  const clips = rows.filter((r) => r.requirement !== "excluded" && !r.variant.expression);
  const base = clips.filter(({ variant: v, requirement }) => requirement === "required" && !v.outfit);
  if (
    !base.length ||
    clips.length < 2 ||
    clips.some(
      ({ variant: v }) =>
        !isCharacterView(v.direction) ||
        !v.action ||
        !v.playback ||
        v.frameEdit ||
        (v.outfit && v.outfit !== "palette_swap"),
    )
  )
    return;
  const score = ({ variant: v }: Row) => Number(v.direction !== "S") * 2 + Number(v.action !== "idle");
  const primary = [...base].sort((a, b) => score(a) - score(b))[0]!;
  const links = new Map<string, CharacterLink>();
  const namespace = canonicalDigest({
    kind: "identity/1",
    style,
    asset: asset.key,
    name: asset.name,
    seed: asset.seed,
    size,
  });
  function add(row: Row, role: CharacterLink["role"], source?: Row) {
    const { variant: v } = row;
    links.set(v.key, {
      version: "identity/1",
      role,
      namespace,
      ...(role==="identity" && {turns:characterDirections.filter(d=>d!==v.direction && base.some(r=>r.variant.direction===d))}),
      ...(source && { parent: asset.key + ":" + source.variant.key }),
      ...(role === "wardrobe" && {
        dye: "garment/2" as const,
        costume: canonicalDigest({ color: v.color, mode: v.outfit, dye: "garment/2" }),
      }),
    });
  }
  add(primary, "identity");
  for (const d of characterDirections) {
    const perView = base.filter((r) => r.variant.direction === d);
    if (!perView.length) continue;
    const master = perView.find((r) => r.variant.action === "idle") ?? perView[0]!;
    if (master !== primary) add(master, "view", primary);
    for (const r of clips.filter((r) => !r.variant.outfit && r.variant.direction === d && r !== master))
      add(r, "action", master);
    for (const r of clips.filter((r) => r.variant.outfit && r.variant.direction === d))
      add(
        r,
        "wardrobe",
        perView.find((b) => b.variant.action === r.variant.action),
      );
  }
  const order = [...links.keys()];
  const rank = (row: Row) => (links.has(row.variant.key) ? order.indexOf(row.variant.key) : order.length);
  rows.sort((a, b) => rank(a) - rank(b));
  return links;
}

export function validCharacter(spec: AssetSpec) {
  const link = spec.character,
    v = spec.variant;
  return (
    link?.version === "identity/1" &&
    spec.profile === "character" &&
    spec.production === "npc" &&
    spec.form === "clip" &&
    spec.size === 64 &&
    isCharacterView(v.direction) &&
    !!v.action &&
    !!v.playback &&
    !v.expression &&
    !v.frameEdit &&
    !v.effectStage &&
    (link.role === "identity" ? !link.parent : !!link.parent) &&
    (link.role === "wardrobe"
      ? v.outfit === "palette_swap" &&
        !!v.color &&
        link.costume === canonicalDigest({ color: v.color, mode: v.outfit, ...(link.dye && { dye: link.dye }) })
      : !v.outfit)
  );
}
