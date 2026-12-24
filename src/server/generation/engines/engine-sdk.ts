import type { DrawingReference } from "@/agent/pixelbolt-references";
import type { AssetSpec, EffectStage, EngineChoice, SlotOutput } from "@/contracts/asset-plan";
import type { PropBrief } from "@/contracts/static-prop";
import type { Graphic } from "@/contracts/asset-ir";
import type { Execution } from "../../runtime-settings";

export type PrepareContext = { artReference?: DrawingReference; execution?: Execution; dataDir: string; locale: PropBrief["locale"]; signal: AbortSignal; dependencies: (SlotOutput & { slotId: string })[];
  saveFallbackRecipe?: (recipe: unknown) => void;
  readDependencyMetadata?: (slotId: string) => Promise<unknown>; readPreviousMetadata?: () => Promise<unknown> };
export type RenderContext = { dataDir?: string; workDir: string; stagingDir?: string; signal: AbortSignal; dependencies: readonly (SlotOutput & { slotId: string })[];
  readDependency: (slotId: string, format: "png" | "json") => Promise<Uint8Array>;
  readPreviousMetadata?: () => Promise<Uint8Array> };
export type Capability = { profile: AssetSpec["profile"]; form: AssetSpec["form"]; sizes: readonly number[]; production?: AssetSpec["production"];
  archetypes?: readonly string[]; directions?: readonly string[]; actions?: readonly string[];
  expressions?: readonly string[]; seasons?: readonly string[]; growth?: readonly string[];
  stages?: readonly EffectStage[]; elements?: readonly string[]; shapes?: readonly string[]; loops?: boolean };

export interface AssetEngine {
  id: string;
  version: string;
  capabilities(): Capability[];
  supports(spec: AssetSpec): boolean;
  estimate(spec: AssetSpec): Pick<EngineChoice, "modelRuns" | "outputBytes">;
  preflight?(context: Pick<PrepareContext, "dataDir" | "signal">): Promise<void>;
  validateInputs?(spec: AssetSpec, context: Pick<PrepareContext, "dependencies" | "readDependencyMetadata">): Promise<void>;
  prepare(spec: AssetSpec, context: PrepareContext): Promise<unknown>;
  generate(recipe: unknown, spec: AssetSpec, context: RenderContext): Graphic | Promise<Graphic>;
  inspect(output: Graphic): { foreground: number; paletteColors: number };
}

/** Trusted plugins are registered at composition time, in routing priority order.
 * Replay-only versions are addressable but never advertised for new work. */
export function engineCatalog(current: readonly AssetEngine[], replay: readonly AssetEngine[] = []) {
  const versions = new Map<string, Map<string, AssetEngine>>();
  for (const engine of [...current, ...replay]) {
    const { id, version } = engine;
    const group = versions.get(id) ?? new Map<string, AssetEngine>();
    if (!id.trim() || !version.trim() || group.has(version)) throw new Error("Invalid or duplicate engine: " + id + "@" + version);
    group.set(version, engine);
    versions.set(id, group);
  }
  const active = Object.freeze([...current]);
  return {
    active,
    select: (spec: AssetSpec, id?: string) => active.find(e => (id === undefined || e.id === id) && e.supports(spec)),
    lookup: (id: string, version: string) => versions.get(id)?.get(version),
  };
}
