import currentCatalog from "../../resources/pixelbolt-art/library/catalog/current.json";

// Queued jobs keep this edition through retries.
export const previousReferencePack = "pixelbolt-0.23.0-r1" as const;
export const validatedReferencePack = "pixelbolt-0.23.0-r2" as const;
export const curatedReferencePack = "pixelbolt-0.23.0-r3" as const;
export type CatalogEdition = `pixelbolt-0.23.0-r4-${string}`;
export const referencePack: CatalogEdition = `pixelbolt-0.23.0-r4-${currentCatalog.digest}`;
export function isCatalogEdition(value: unknown): value is CatalogEdition {
  return typeof value === "string" && /^pixelbolt-0\.23\.0-r4-[a-f0-9]{64}$/.test(value);
}
